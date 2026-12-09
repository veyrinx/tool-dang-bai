"use strict";

/**
 * Phần lõi dùng chung cho web app và lịch tự đăng: dữ liệu, nhiều tài khoản Threads, ảnh, giới hạn đăng.
 * Bản Node.js port từ tool/core.py, dùng chung schema data.db với bản Python.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { sleep, localIso, todayIso, crc32 } = require("./util");

const ROOT = path.resolve(__dirname, "..", "..");
// Thư mục dữ liệu chỉnh được bằng biến môi trường; mặc định là <repo>/data.
// Muốn dùng chung dữ liệu với bản Python: THREADS_STUDIO_DATA_DIR=<repo>/tool
const DATA_DIR = path.resolve(process.env.THREADS_STUDIO_DATA_DIR || path.join(ROOT, "data"));
const DB_FILE = path.join(DATA_DIR, "data.db");
const TOKEN_FILE = path.join(DATA_DIR, "token.txt");
const IMAGE_DIR = path.join(DATA_DIR, "kho_anh");
const IMGBB_KEY_FILE = path.join(DATA_DIR, "imgbb_key.txt");
const OLD_LOG = path.join(DATA_DIR, "posted_log.json");
const CAPTION_FILE = (() => {
  if (process.env.THREADS_STUDIO_CAPTION_FILE) return path.resolve(process.env.THREADS_STUDIO_CAPTION_FILE);
  const candidates = [
    path.join(ROOT, "02_Caption_tuyen_creator.md"),
    path.join(__dirname, "..", "02_Caption_tuyen_creator.md"),
    path.join(process.cwd(), "02_Caption_tuyen_creator.md"),
  ];
  return candidates.find((p) => fs.existsSync(p)) || candidates[0];
})();
const VIDEO_DIR = path.join(DATA_DIR, "kho_video");
const VIDEO_EXT = new Set([".mp4", ".mov", ".webm", ".m4v"]);
const PLATFORMS = require("./platformKeys");
let BANK_FALLBACK = "";
try { BANK_FALLBACK = require("./captionBank"); } catch { /* chưa chạy npm run sync:bank */ }

const API = (process.env.THREADS_API_BASE || "https://graph.threads.net/v1.0").replace(/\/+$/, "");
const WAIT_INITIAL_MS = parseInt(process.env.THREADS_WAIT_MS || "3000", 10);
const WAIT_POLL_MS = parseInt(process.env.THREADS_POLL_MS || "5000", 10);
const LITTERBOX = process.env.LITTERBOX_URL || "https://litterbox.catbox.moe/resources/internals/api.php";
const IMGBB_API = process.env.IMGBB_API || "https://api.imgbb.com/1/upload";
const MAX_CHARS = 500;
const MAX_IMAGES = 10;
const LIMIT_KEYS = ["per_hour", "per_day", "min_gap", "auto_mode"];
const DEFAULT_SETTINGS = { per_hour: 5, per_day: 120, min_gap: 10, auto_mode: 1 }; // tài khoản chính cũ
const NEW_ACCOUNT_SETTINGS = { per_hour: 2, per_day: 30, min_gap: 20, auto_mode: 1 }; // tài khoản thêm mới
const API_DAILY_CAP = 250; // giới hạn của chính Threads API, tính riêng cho từng tài khoản

const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u2600-\u27BF\u2B00-\u2BFF\uFE0F\u200D]|\p{Extended_Pictographic}/u;
const MONEY_RE = /\d[\d.,]*\s*(k|tr|triệu|trieu|đ|vnđ|vnd|usd|đô)\b|\d[\d.,]*\s*\$|\$\s*\d/i;

// Mẹo viral: hạn chế viết tắt để người đọc có thiện cảm -> tự đổi sang chữ đầy đủ
const ABBREVIATIONS = {
  cmt: "bình luận", lun: "luôn", ko: "không", hok: "không", dc: "được", "đc": "được",
  mn: "mọi người", mng: "mọi người", ib: "nhắn tin", vs: "với", bt: "bình thường",
};
const ABBREV_RE = new RegExp(
  "(?<![\\w])(" + Object.keys(ABBREVIATIONS).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")(?![\\w])",
  "gi"
);
// Câu kêu gọi tương tác lộ liễu (engagement bait) mà Threads có thể bóp
const BAIT_RE = /(bình luận|comment|cmt)[^\n]{0,12}["“”]\s*MẪU|["“]MẪU["”]|thả tim (để|nếu)|like (để|nếu)/i;
// Câu hỏi tự nhiên thay cho "bình luận MẪU"
const QUESTION_CTAS = [
  "Mấy bà đã từng thử làm mẫu CapCut chưa?",
  "Mấy bà nghĩ sao về chuyện làm mẫu để có thêm thu nhập?",
  "Có ai ở đây cũng đang tự mò làm mẫu giống tui không?",
  "Nếu được chỉ từ đầu, mấy bà có muốn thử không?",
  "Mấy bà đang kẹt ở bước nào khi làm mẫu?",
  "Ai từng như vậy thì kể tui nghe với.",
  "Theo mấy bà, học khoá edit có đáng tiền không?",
];

// Mặc định cho các cài đặt mới của từng tài khoản
const DEFAULT_WINDOWS = "11:00-14:00,19:30-01:00"; // giờ vàng: trưa và 19h30 tới 1h sáng
const ACCOUNT_EXTRA = {
  post_windows: DEFAULT_WINDOWS, topic_tag: "CapCut", first_comment: "",
  paused_until: "", blur_auto: 1, auto_targets: "threads",
};
const THREAD_SEP = "\n---\n"; // trong ô soạn bài, các phần của chuỗi bài ngăn nhau bằng một dòng ---

const IMAGE_FILE_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"]);
const UPLOAD_REUSE_HOURS = 22; // link ImgBB tự xoá sau 24 giờ -> dùng lại trong 22 giờ cho an toàn
const IMGBB_PAUSE_HOURS = 2; // ImgBB báo vượt giới hạn thì ngừng tải ảnh 2 giờ

fs.mkdirSync(IMAGE_DIR, { recursive: true });
fs.mkdirSync(VIDEO_DIR, { recursive: true });

class PostError extends Error {}

// ---------------------------------------------------------------- dữ liệu

let _db = null;

function openDatabase(file) {
  try {
    const { DatabaseSync } = require("node:sqlite");
    const native = new DatabaseSync(file);
    const args = (values) => (Array.isArray(values) ? values : values == null ? [] : [values]);
    return {
      exec: (sql) => native.exec(sql),
      run: (sql, values) => native.prepare(sql).run(...args(values)),
      all: (sql, values) => native.prepare(sql).all(...args(values)),
      get: (sql, values) => native.prepare(sql).get(...args(values)),
      close: () => native.close(),
    };
  } catch (err) {
    if (err.code !== "ERR_UNKNOWN_BUILTIN_MODULE" && err.code !== "MODULE_NOT_FOUND") throw err;
    const { Database } = require("node-sqlite3-wasm");
    return new Database(file);
  }
}

function db() {
  if (_db) return _db;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const con = openDatabase(DB_FILE);
  con.exec(`CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    angle TEXT DEFAULT '',
    image TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft',
    created_at TEXT, approved_at TEXT, posted_at TEXT,
    thread_id TEXT DEFAULT '', permalink TEXT DEFAULT '',
    views INTEGER, likes INTEGER, replies INTEGER, reposts INTEGER, quotes INTEGER,
    metrics_at TEXT, error TEXT DEFAULT '')`);
  con.exec(`CREATE TABLE IF NOT EXISTS images (
    name TEXT PRIMARY KEY, public_url TEXT DEFAULT '', added_at TEXT)`);
  con.exec("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)");
  con.exec(`CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    label TEXT DEFAULT '', username TEXT DEFAULT '', threads_user_id TEXT DEFAULT '',
    token TEXT NOT NULL, enabled INTEGER DEFAULT 1,
    per_hour INTEGER, per_day INTEGER, min_gap INTEGER, auto_mode INTEGER,
    created_at TEXT, error TEXT DEFAULT '')`);
  con.exec(`CREATE TABLE IF NOT EXISTS post_targets (
    post_id INTEGER NOT NULL,
    platform TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    external_id TEXT DEFAULT '', permalink TEXT DEFAULT '',
    error TEXT DEFAULT '', posted_at TEXT,
    PRIMARY KEY (post_id, platform))`);
  con.exec(`CREATE TABLE IF NOT EXISTS platform_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    platform TEXT NOT NULL,
    label TEXT DEFAULT '',
    config TEXT DEFAULT '{}',
    enabled INTEGER DEFAULT 1,
    created_at TEXT)`);
  const cols = new Set(con.all("PRAGMA table_info(posts)").map((r) => r.name));
  if (!cols.has("account_id")) con.exec("ALTER TABLE posts ADD COLUMN account_id INTEGER DEFAULT 1");
  if (!cols.has("targets")) con.exec("ALTER TABLE posts ADD COLUMN targets TEXT DEFAULT 'threads'");
  if (!cols.has("target_accounts")) con.exec("ALTER TABLE posts ADD COLUMN target_accounts TEXT DEFAULT ''");
  if (!cols.has("video")) con.exec("ALTER TABLE posts ADD COLUMN video TEXT DEFAULT ''");
  if (!cols.has("thread_parts")) con.exec("ALTER TABLE posts ADD COLUMN thread_parts TEXT DEFAULT ''");
  if (!cols.has("spoiler")) con.exec("ALTER TABLE posts ADD COLUMN spoiler INTEGER DEFAULT 0");
  const acols = new Set(con.all("PRAGMA table_info(accounts)").map((r) => r.name));
  for (const [name, ddl] of [
    ["post_windows", "TEXT"], ["topic_tag", "TEXT"], ["first_comment", "TEXT"],
    ["paused_until", "TEXT"], ["blur_auto", "INTEGER"], ["auto_targets", "TEXT DEFAULT 'threads'"],
  ]) {
    if (!acols.has(name)) con.exec(`ALTER TABLE accounts ADD COLUMN ${name} ${ddl}`);
  }
  _db = con;
  return con;
}

function closeDb() {
  if (_db) {
    try { _db.close(); } catch { /* đã đóng */ }
    _db = null;
  }
}

function withDefaults(acc) {
  for (const [k, v] of Object.entries(ACCOUNT_EXTRA)) {
    if (acc[k] === null || acc[k] === undefined) acc[k] = v;
  }
  return acc;
}

function parseWindows(text) {
  /** '11:00-14:00,19:30-01:00' -> [[660,840],[1170,60]] tính bằng phút trong ngày. Chuỗi rỗng = cả ngày. */
  const out = [];
  for (let part of String(text || "").replace(/;/g, ",").split(",")) {
    part = part.trim();
    if (!part) continue;
    const m = part.match(/^(\d{1,2})(?::(\d{2}))?\s*-\s*(\d{1,2})(?::(\d{2}))?$/);
    if (!m) {
      throw new PostError(`Giờ đăng không đúng dạng: '${part}'. Ví dụ đúng: 11:00-14:00,19:30-01:00`);
    }
    const h1 = Number(m[1]), m1 = Number(m[2] || 0), h2 = Number(m[3]), m2 = Number(m[4] || 0);
    if (h1 > 24 || h2 > 24 || m1 > 59 || m2 > 59) throw new PostError(`Giờ đăng không hợp lệ: '${part}'.`);
    out.push([((h1 * 60 + m1) % 1440), ((h2 * 60 + m2) % 1440)]);
  }
  return out;
}

function inPostWindow(acc, when = new Date()) {
  /** Đang ở trong giờ vàng của tài khoản không. Khung qua nửa đêm (19:30-01:00) được hỗ trợ. */
  const wins = parseWindows(withDefaults({ ...acc }).post_windows);
  if (!wins.length) return true;
  const m = when.getHours() * 60 + when.getMinutes();
  for (const [a, b] of wins) {
    if (a === b || (a < b && a <= m && m < b) || (a > b && (m >= a || m < b))) return true;
  }
  return false;
}

function isPaused(acc, when = new Date()) {
  /** Tài khoản đang tạm nghỉ (tới hết ngày paused_until). */
  const until = String(withDefaults({ ...acc }).paused_until || "").trim();
  if (!until) return false;
  return todayIso(when) <= until;
}

function now() {
  return localIso();
}

function firstLine(text) {
  return String(text || "").trim().split("\n", 1)[0].trim().toLowerCase();
}

function splitImages(value) {
  return String(value || "").split("|").filter(Boolean);
}

function existingImages(names) {
  /** Chỉ giữ ảnh còn nằm trong kho (file còn trên máy). */
  return (names || []).filter((n) => fs.existsSync(path.join(IMAGE_DIR, n)));
}

function splitTargets(value) {
  const names = String(value || "").split("|").filter(Boolean);
  return names.filter((x) => PLATFORMS.includes(x));
}

function cleanTargets(values) {
  /** Chuẩn hoá danh sách nền tảng, mặc định Threads. */
  if (typeof values === "string") values = values.split("|");
  const out = [];
  for (const v of values || []) {
    if (PLATFORMS.includes(v) && !out.includes(v)) out.push(v);
  }
  return out.length ? out : ["threads"];
}

function cleanTargetAccounts(value) {
  /** JSON nền tảng -> id tài khoản nền tảng; 0/bỏ trống là dùng cấu hình mặc định trong file. */
  let data = value;
  if (typeof value === "string") {
    try { data = JSON.parse(value || "{}"); } catch { data = {}; }
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  const out = {};
  for (const [platform, raw] of Object.entries(data)) {
    if (!PLATFORMS.includes(platform) || platform === "threads") continue;
    const id = parseInt(raw, 10);
    if (Number.isInteger(id) && id > 0) out[platform] = id;
  }
  return out;
}

function targetProblems(targets, video, images = [], text = "", targetAccounts = {}) {
  /** Lỗi chặn duyệt: nền tảng cần video/ảnh hoặc vượt giới hạn ký tự của nền tảng đã chọn. */
  const errs = [];
  if (!targets || !targets.length) errs.push("chưa chọn nền tảng đăng");
  const needVideo = (targets || []).some((t) => t === "youtube" || t === "tiktok");
  if (needVideo) {
    if (!video) errs.push("YouTube/TikTok cần video, chọn video trong kho trước");
    else if (!fs.existsSync(path.join(VIDEO_DIR, video))) errs.push("video đã chọn không còn trong kho");
  }
  try {
    const platforms = require("./platforms");
    const imageCount = Array.isArray(images) ? images.length : (images ? 1 : 0);
    errs.push(...platforms.checkTargets(targets || [], { video: video || "", imageCount, text: String(text || "") }));
  } catch (e) {
    errs.push(`không kiểm tra được nền tảng: ${e.message}`);
  }
  try {
    const accounts = require("./platformAccounts");
    for (const platform of targets || []) {
      const id = Number(targetAccounts && targetAccounts[platform]);
      if (!id) continue;
      errs.push(...accounts.problems(platform, id));
    }
  } catch (e) {
    errs.push(`không kiểm tra được tài khoản nền tảng: ${e.message}`);
  }
  return errs;
}

function listVideos() {
  const items = [];
  for (const name of fs.readdirSync(VIDEO_DIR)) {
    const p = path.join(VIDEO_DIR, name);
    const st = fs.statSync(p);
    if (st.isFile() && VIDEO_EXT.has(path.extname(name).toLowerCase())) {
      items.push({ name, size: st.size, added_at: localIso(new Date(st.mtimeMs)) });
    }
  }
  items.sort((a, b) => b.added_at.localeCompare(a.added_at));
  return items;
}

function existingVideos(names) {
  return (names || []).filter((n) => fs.existsSync(path.join(VIDEO_DIR, n)));
}

function readTokenFile() {
  if (!fs.existsSync(TOKEN_FILE)) return null;
  for (let line of fs.readFileSync(TOKEN_FILE, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/)) {
    line = line.trim();
    if (line && !line.startsWith("#")) return line;
  }
  return null;
}

function readToken() {
  /** Token Threads của tài khoản chính (platforms.js dùng để biết Threads đã cấu hình chưa). */
  let accs = [];
  try {
    accs = listAccounts(true).filter((a) => a.token);
  } catch {
    accs = [];
  }
  return accs.length ? accs[0].token : readTokenFile();
}

// ---------------------------------------------------------------- tài khoản

function ensureDefaultAccount() {
  /** Lần đầu chạy bản nhiều tài khoản: chuyển token trong token.txt và giới hạn cũ thành tài khoản số 1. */
  const con = db();
  if (con.get("SELECT COUNT(*) AS c FROM accounts").c) return;
  const token = readTokenFile();
  if (!token) return;
  const s = { ...DEFAULT_SETTINGS };
  for (const r of con.all("SELECT key, value FROM settings")) {
    if (r.key in s) s[r.key] = parseInt(r.value, 10);
  }
  con.run(
    "INSERT INTO accounts (id, label, token, enabled, per_hour, per_day, min_gap, auto_mode, created_at) " +
    "VALUES (1, 'Tài khoản chính', ?, 1, ?, ?, ?, ?, ?)",
    [token, s.per_hour, s.per_day, s.min_gap, s.auto_mode, now()]
  );
  con.run("UPDATE posts SET account_id=1 WHERE account_id IS NULL");
  // Lấy tên tài khoản sau, không chặn lần chạy đầu nếu mạng lỗi.
  me(token)
    .then((info) => {
      db().run("UPDATE accounts SET username=?, threads_user_id=? WHERE id=1", [info.username, info.id]);
    })
    .catch(() => {});
}

function listAccounts(includeToken = false) {
  ensureDefaultAccount();
  const rows = db().all("SELECT * FROM accounts ORDER BY id").map(withDefaults);
  if (!includeToken) for (const r of rows) delete r.token;
  return rows;
}

function getAccount(aid) {
  ensureDefaultAccount();
  const r = db().get("SELECT * FROM accounts WHERE id=?", [aid]);
  if (!r) throw new PostError("Không tìm thấy tài khoản này. Thêm tài khoản ở tab Tài khoản.");
  return withDefaults(r);
}

function defaultAccountId() {
  const accs = listAccounts();
  if (!accs.length) throw new PostError("Chưa có tài khoản Threads nào. Vào tab Tài khoản để thêm token.");
  return accs[0].id;
}

async function addAccount(label, token) {
  token = String(token || "").trim();
  if (!token) throw new PostError("Chưa dán token.");
  const info = await me(token); // kiểm tra token có dùng được không
  const con = db();
  if (con.get("SELECT 1 AS x FROM accounts WHERE threads_user_id=? OR username=?", [info.id, info.username])) {
    throw new PostError(`Tài khoản @${info.username} đã có trong tool. Muốn đổi token thì sửa ở dòng của tài khoản đó.`);
  }
  const s = NEW_ACCOUNT_SETTINGS;
  const infoInsert = con.run(
    "INSERT INTO accounts (label, username, threads_user_id, token, enabled, per_hour, per_day, " +
    "min_gap, auto_mode, created_at) VALUES (?,?,?,?,1,?,?,?,?,?)",
    [String(label || "").trim() || info.username, info.username, info.id, token,
      s.per_hour, s.per_day, s.min_gap, s.auto_mode, now()]
  );
  return Number(infoInsert.lastInsertRowid);
}

async function updateAccount(aid, values) {
  const acc = getAccount(aid);
  const con = db();
  if (values.token !== undefined && String(values.token || "").trim()) {
    const token = String(values.token).trim();
    const info = await me(token);
    if (acc.threads_user_id && info.id !== acc.threads_user_id) {
      throw new PostError(`Token này là của @${info.username}, không phải @${acc.username}.`);
    }
    con.run("UPDATE accounts SET token=?, username=?, threads_user_id=?, error='' WHERE id=?",
      [token, info.username, info.id, aid]);
  }
  if ("label" in values) con.run("UPDATE accounts SET label=? WHERE id=?", [String(values.label || "").trim(), aid]);
  if ("enabled" in values) con.run("UPDATE accounts SET enabled=? WHERE id=?", [values.enabled ? 1 : 0, aid]);
  if ("post_windows" in values) {
    const wins = String(values.post_windows || "").trim();
    parseWindows(wins); // báo lỗi nếu sai dạng
    con.run("UPDATE accounts SET post_windows=? WHERE id=?", [wins, aid]);
  }
  if ("topic_tag" in values) {
    const tag = String(values.topic_tag || "").trim().replace(/^#/, "").replace(/\./g, "").replace(/&/g, "").slice(0, 50);
    con.run("UPDATE accounts SET topic_tag=? WHERE id=?", [tag, aid]);
  }
  if ("first_comment" in values) {
    const fc = String(values.first_comment || "").trim();
    if (fc.length > MAX_CHARS) throw new PostError(`Bình luận đầu dài ${fc.length} ký tự, Threads giới hạn ${MAX_CHARS}.`);
    con.run("UPDATE accounts SET first_comment=? WHERE id=?", [fc, aid]);
  }
  if ("paused_until" in values) {
    const until = String(values.paused_until || "").trim();
    if (until) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(until) || Number.isNaN(Date.parse(until))) {
        throw new PostError("Ngày nghỉ phải có dạng năm-tháng-ngày, ví dụ 2026-12-11.");
      }
    }
    con.run("UPDATE accounts SET paused_until=? WHERE id=?", [until, aid]);
  }
  if ("blur_auto" in values) con.run("UPDATE accounts SET blur_auto=? WHERE id=?", [values.blur_auto ? 1 : 0, aid]);
  if ("auto_targets" in values) {
    const targets = cleanTargets(values.auto_targets);
    con.run("UPDATE accounts SET auto_targets=? WHERE id=?", [targets.join("|"), aid]);
  }
  if (LIMIT_KEYS.some((k) => k in values)) saveSettings(aid, values);
}

function deleteAccount(aid) {
  getAccount(aid);
  const con = db();
  con.run("DELETE FROM posts WHERE account_id=? AND status IN ('draft','approved','failed')", [aid]);
  con.run("DELETE FROM accounts WHERE id=?", [aid]);
}

function getSettings(aid = null) {
  const acc = getAccount(aid || defaultAccountId());
  const out = {};
  for (const k of LIMIT_KEYS) out[k] = parseInt(acc[k] !== null && acc[k] !== undefined ? acc[k] : DEFAULT_SETTINGS[k], 10);
  const targets = splitTargets(acc.auto_targets);
  out.auto_targets = (targets.length ? targets : ["threads"]).join("|");
  return out;
}

function saveSettings(aid, values) {
  const s = getSettings(aid);
  for (const k of LIMIT_KEYS) {
    if (k in values) {
      const v = Number(values[k]);
      if (!Number.isInteger(v)) throw new PostError("Giá trị phải là số nguyên.");
      if (v < 0) throw new PostError("Giá trị không được âm.");
      s[k] = v;
    }
  }
  if (s.per_hour < 1 || s.per_day < 1) throw new PostError("Số bài mỗi giờ và mỗi ngày phải từ 1 trở lên.");
  s.auto_mode = s.auto_mode ? 1 : 0;
  if (s.per_day > API_DAILY_CAP) throw new PostError(`Threads API chỉ cho tối đa ${API_DAILY_CAP} bài/ngày cho mỗi tài khoản.`);
  db().run("UPDATE accounts SET per_hour=?, per_day=?, min_gap=?, auto_mode=? WHERE id=?",
    [s.per_hour, s.per_day, s.min_gap, s.auto_mode, aid]);
  if ("auto_targets" in values) {
    const targets = cleanTargets(values.auto_targets);
    db().run("UPDATE accounts SET auto_targets=? WHERE id=?", [targets.join("|"), aid]);
    s.auto_targets = targets.join("|");
  }
  return s;
}

function migrateOldLog() {
  /** Đưa bài đã đăng bằng tool cũ (posted_log.json) vào cơ sở dữ liệu, chỉ chạy một lần. */
  if (!fs.existsSync(OLD_LOG)) return;
  const con = db();
  if (con.get("SELECT COUNT(*) AS c FROM posts").c) return;
  const caps = new Map(loadBank().map((c) => [c.title, c.text]));
  let entries;
  try {
    entries = JSON.parse(fs.readFileSync(OLD_LOG, "utf8"));
  } catch {
    return;
  }
  for (const e of entries || []) {
    if (e.dry_run || !e.id) continue;
    con.run(
      "INSERT INTO posts (text, angle, status, created_at, posted_at, thread_id, account_id) VALUES (?,?,?,?,?,?,1)",
      [e.text || caps.get(e.title) || e.title, e.title, "posted", e.time, e.time, e.id]
    );
  }
}

// ---------------------------------------------------------------- caption

function loadBank() {
  /** Caption viết sẵn trong 02_Caption_tuyen_creator.md, hoặc bản nhúng sẵn khi deploy thiếu file. */
  let content = "";
  if (fs.existsSync(CAPTION_FILE)) content = fs.readFileSync(CAPTION_FILE, "utf8");
  else if (typeof BANK_FALLBACK === "string") content = BANK_FALLBACK;
  if (!content) return [];
  const caps = [];
  for (const block of content.split("\n### ").slice(1)) {
    const nl = block.indexOf("\n");
    const title = (nl >= 0 ? block.slice(0, nl) : block).trim();
    let body = nl >= 0 ? block.slice(nl + 1) : "";
    body = rewriteBait(body.split("\n---")[0].trim(), title);
    if (body && problems(body).length === 0) caps.push({ title, text: body });
  }
  return caps;
}

function normalizeText(text) {
  /** Đổi chữ viết tắt sang chữ đầy đủ (cmt -> bình luận, lun -> luôn...). */
  return String(text).replace(ABBREV_RE, (m) => {
    const full = ABBREVIATIONS[m.toLowerCase()];
    return m[0] !== m[0].toLowerCase() ? full[0].toUpperCase() + full.slice(1) : full;
  });
}

function rewriteBait(text, seed = "") {
  /** Thay dòng kêu gọi kiểu "bình luận MẪU" bằng một câu hỏi tự nhiên, rồi bỏ viết tắt.
   * seed giữ cho cùng một bài luôn ra cùng một câu (để nhận biết bài đã dùng). */
  const lines = String(text).split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (BAIT_RE.test(lines[i])) {
      lines[i] = QUESTION_CTAS[crc32(seed || lines[i]) % QUESTION_CTAS.length];
    }
  }
  return normalizeText(lines.join("\n"));
}

function splitParts(value) {
  /** Chuỗi bài lưu dạng JSON trong cột thread_parts. */
  if (!value) return [];
  try {
    const arr = JSON.parse(value);
    return arr.filter((p) => String(p || "").trim());
  } catch {
    return [];
  }
}

function problems(text, hasImages = false) {
  /** Lỗi chặn đăng. Số tiền cụ thể chỉ được phép khi bài có gắn ảnh (ảnh chụp thu nhập thật làm bằng chứng). */
  const errs = [];
  text = String(text || "");
  if (BAIT_RE.test(text)) {
    errs.push('có câu kêu gọi kiểu "bình luận MẪU" (Threads dễ bóp), hãy dùng câu hỏi tự nhiên');
  }
  const abbr = [...new Set((text.match(ABBREV_RE) || []).map((m) => m.toLowerCase()))].sort();
  if (abbr.length) errs.push("có chữ viết tắt (" + abbr.join(", ") + "), nên viết đầy đủ");
  if (!text.trim()) errs.push("bài trống");
  if (text.length > MAX_CHARS) errs.push(`dài ${text.length} ký tự, Threads giới hạn ${MAX_CHARS}`);
  if (text.includes("[") || text.includes("]")) errs.push("còn chỗ trống [...] chưa điền");
  if (EMOJI_RE.test(text)) errs.push("có emoji");
  if (MONEY_RE.test(text) && !hasImages) {
    errs.push("có con số thu nhập cụ thể mà chưa gắn ảnh chụp thu nhập thật làm bằng chứng");
  }
  return errs;
}

function bankPick() {
  /** Lấy bài viết sẵn chưa từng dùng ở bất kỳ tài khoản nào, theo thứ tự trong file.
   * Khi đã dùng hết, lấy lại bài cũ lâu nhất để kho không bao giờ cạn. */
  const rows = db().all("SELECT id, text FROM posts ORDER BY id DESC");
  const used = new Set(rows.map((r) => r.text));
  const usedFirst = new Set(rows.map((r) => firstLine(r.text)));
  const bank = loadBank();
  const fresh = bank.filter((c) => !used.has(c.text) && !usedFirst.has(firstLine(c.text)));
  if (fresh.length) return fresh[0];
  if (!bank.length) return null;
  const lastUse = new Map();
  for (const r of rows) {
    const first = firstLine(r.text);
    if (!lastUse.has(first)) lastUse.set(first, r.id);
  }
  let best = bank[0], bestId = Infinity;
  for (const c of bank) {
    const id = lastUse.get(firstLine(c.text));
    const usedAt = id === undefined ? 0 : id;
    if (usedAt < bestId) { best = c; bestId = usedAt; }
  }
  return { ...best, recycled: true };
}

function syncImages() {
  /** Ảnh chép thẳng vào thư mục kho_anh cũng được đưa vào kho; ảnh đã bị xoá khỏi thư mục thì bỏ ra. */
  const con = db();
  const onDisk = new Set(
    fs.readdirSync(IMAGE_DIR)
      .filter((n) => IMAGE_FILE_EXT.has(path.extname(n).toLowerCase()) && fs.statSync(path.join(IMAGE_DIR, n)).isFile())
  );
  const inDb = new Set(con.all("SELECT name FROM images").map((r) => r.name));
  for (const n of onDisk) {
    if (!inDb.has(n)) con.run("INSERT INTO images (name, public_url, added_at) VALUES (?,?,?)", [n, "", now()]);
  }
  for (const n of inDb) {
    if (!onDisk.has(n)) con.run("DELETE FROM images WHERE name=?", [n]);
  }
}

function randomImages(k = null) {
  const names = existingImages(db().all("SELECT name FROM images").map((r) => r.name));
  if (!names.length) return [];
  const count = k || (Math.random() < 0.5 ? 1 : 2);
  for (let i = names.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [names[i], names[j]] = [names[j], names[i]];
  }
  return names.slice(0, Math.min(count, names.length));
}

// ---------------------------------------------------------------- ảnh

async function prepareImage(filePath) {
  /** Đổi ảnh sang JPEG, cạnh dài tối đa 1920px, để Threads nhận được (JPEG/PNG, tối đa 8MB). */
  return sharp(filePath)
    .rotate()
    .resize({ width: 1920, height: 1920, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 90 })
    .toBuffer();
}

function readImgbbKey() {
  if (!fs.existsSync(IMGBB_KEY_FILE)) return null;
  for (let line of fs.readFileSync(IMGBB_KEY_FILE, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/)) {
    line = line.trim();
    if (line && !line.startsWith("#")) return line;
  }
  return null;
}

async function uploadImgbb(data, key, name) {
  /** Tải ảnh lên ImgBB, tự xoá sau 1 ngày. Trả về link ảnh trực tiếp. */
  const body = new URLSearchParams({ image: data.toString("base64"), name });
  const url = IMGBB_API + "?" + new URLSearchParams({ key, expiration: "86400" }).toString();
  let last = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { method: "POST", body, headers: { "User-Agent": "ThreadsStudio/1.0" } });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* không phải JSON */ }
      const link = (json && json.data && json.data.url) || "";
      if (res.ok && json && json.success && String(link).startsWith("https://")) return link;
      last = res.ok ? text.slice(0, 200) : `HTTP ${res.status}: ${text.slice(0, 200)}`;
      if ([400, 401, 403].includes(res.status)) break; // key sai hoặc ảnh bị từ chối thì thử lại vô ích
    } catch (e) {
      last = e.message;
    }
    await sleep(3000 * (attempt + 1));
  }
  throw new PostError(`Không tải được ảnh ${name} lên ImgBB: ${last}`);
}

function setting(key, value) {
  const con = db();
  if (value === undefined) {
    const r = con.get("SELECT value FROM settings WHERE key=?", [key]);
    return r ? r.value : null;
  }
  con.run("INSERT OR REPLACE INTO settings (key, value) VALUES (?,?)", [key, value]);
  return null;
}

function cachedUpload(filePath) {
  /** Link đã tải lên gần đây của đúng ảnh này (cùng tên, cùng thời điểm sửa file), còn hạn dùng lại. */
  const con = db();
  con.exec("CREATE TABLE IF NOT EXISTS upload_cache (name TEXT PRIMARY KEY, mtime REAL, url TEXT, uploaded_at TEXT)");
  const r = con.get("SELECT mtime, url, uploaded_at FROM upload_cache WHERE name=?", [path.basename(filePath)]);
  if (!r || Math.abs((r.mtime || 0) - fs.statSync(filePath).mtimeMs / 1000) > 1) return null;
  if (Date.now() - Date.parse(r.uploaded_at) > UPLOAD_REUSE_HOURS * 3600 * 1000) return null;
  return r.url;
}

function saveUpload(filePath, url) {
  db().run("INSERT OR REPLACE INTO upload_cache (name, mtime, url, uploaded_at) VALUES (?,?,?,?)",
    [path.basename(filePath), fs.statSync(filePath).mtimeMs / 1000, url, now()]);
}

async function uploadTemp(filePath) {
  /** Đưa ảnh lên chỗ trung gian để Threads có link công khai mà tải về.
   * Có key ImgBB (imgbb_key.txt) thì dùng ImgBB; chưa có thì dùng Litterbox.
   * Mỗi ảnh chỉ tải lên một lần rồi dùng lại link trong 22 giờ. */
  const cached = cachedUpload(filePath);
  if (cached) return cached;
  const key = readImgbbKey();
  if (key) {
    const until = setting("imgbb_paused_until");
    if (until && Date.now() < Date.parse(until)) {
      throw new PostError(`ImgBB đang tạm chặn vì tải quá nhiều, tool ngừng tải ảnh tới ${until.slice(11, 16)}`);
    }
    try {
      const url = await uploadImgbb(await prepareImage(filePath), key, path.parse(filePath).name.slice(0, 60));
      saveUpload(filePath, url);
      return url;
    } catch (e) {
      if (String(e.message).toLowerCase().includes("rate limit")) {
        setting("imgbb_paused_until", localIso(new Date(Date.now() + IMGBB_PAUSE_HOURS * 3600 * 1000)));
      }
      throw e;
    }
  }
  const data = await prepareImage(filePath);
  const form = new FormData();
  form.append("reqtype", "fileupload");
  form.append("time", "24h");
  form.append("fileToUpload", new Blob([data], { type: "image/jpeg" }), `${crypto.randomUUID().slice(0, 12)}.jpg`);
  let last = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(LITTERBOX, { method: "POST", body: form, headers: { "User-Agent": "ThreadsStudio/1.0" } });
      const url = (await res.text()).trim();
      if (url.startsWith("https://")) {
        saveUpload(filePath, url);
        return url;
      }
      last = url.slice(0, 200);
    } catch (e) {
      last = e.message;
    }
    await sleep(3000 * (attempt + 1));
  }
  throw new PostError(`Không tải được ảnh ${path.basename(filePath)} lên Litterbox để lấy link: ${last}`);
}

async function uploadVideoTemp(filePath) {
  /** Đưa video lên Litterbox để lấy link công khai cho Instagram Reels / Telegram / webhook.
   * Litterbox giữ file 72 giờ; dùng lại link trong 22 giờ như ảnh. */
  const cached = cachedUpload(filePath);
  if (cached) return cached;
  const mime = {
    ".mp4": "video/mp4", ".m4v": "video/mp4",
    ".mov": "video/quicktime", ".webm": "video/webm",
  }[path.extname(filePath).toLowerCase()] || "application/octet-stream";
  const data = fs.readFileSync(filePath);
  const form = new FormData();
  form.append("reqtype", "fileupload");
  form.append("time", "72h");
  form.append("fileToUpload", new Blob([data], { type: mime }), path.basename(filePath).replace(/[^\w.-]+/g, "_"));
  let last = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(LITTERBOX, { method: "POST", body: form, headers: { "User-Agent": "ThreadsStudio/1.0" } });
      const url = (await res.text()).trim();
      if (url.startsWith("https://")) {
        saveUpload(filePath, url);
        return url;
      }
      last = url.slice(0, 200);
    } catch (e) {
      last = e.message;
    }
    await sleep(3000 * (attempt + 1));
  }
  throw new PostError(`Không tải được video ${path.basename(filePath)} lên Litterbox để lấy link: ${last}`);
}

// ---------------------------------------------------------------- Threads API

async function _call(method, apiPath, params, token) {
  if (!token) throw new PostError("Tài khoản chưa có token.");
  const body = new URLSearchParams({ ...params, access_token: token });
  const url = `${API}/${apiPath}`;
  try {
    const res = method === "GET"
      ? await fetch(url + "?" + body.toString())
      : await fetch(url, { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded" } });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    if (!res.ok) {
      let msg = text;
      try { msg = data.error.message; } catch { /* giữ body */ }
      throw new PostError(`Threads báo lỗi (${res.status}): ${msg}`);
    }
    return data;
  } catch (e) {
    if (e instanceof PostError) throw e;
    throw new PostError(`Không kết nối được Threads: ${e.message}`);
  }
}

async function me(token) {
  return _call("GET", "me", { fields: "id,username" }, token);
}

async function waitReady(containerId, token, timeout = 120) {
  /** Chờ Threads xử lý xong container (ảnh cần vài giây để tải về). */
  const start = Date.now();
  await sleep(WAIT_INITIAL_MS);
  while (true) {
    const info = await _call("GET", containerId, { fields: "status,error_message" }, token);
    const status = info.status;
    if (status === "FINISHED" || status === "PUBLISHED") return;
    if (status === "ERROR" || status === "EXPIRED") {
      throw new PostError(`Threads không xử lý được bài: ${info.error_message || status}`);
    }
    if (Date.now() - start > timeout * 1000) throw new PostError("Threads xử lý bài quá lâu, thử đăng lại sau.");
    await sleep(WAIT_POLL_MS);
  }
}

function checkLimits(aid) {
  const s = getSettings(aid);
  const con = db();
  const who = `@${getAccount(aid).username || aid}`;
  const nDay = con.get(
    "SELECT COUNT(*) AS c FROM posts WHERE account_id=? AND status='posted' AND posted_at LIKE ?",
    [aid, todayIso() + "%"]
  ).c;
  if (nDay >= Math.min(s.per_day, API_DAILY_CAP)) {
    throw new PostError(`${who}: hôm nay đã đăng ${nDay} bài, chạm giới hạn ${s.per_day} bài/ngày.`);
  }
  const hourAgo = localIso(new Date(Date.now() - 3600 * 1000));
  const nHour = con.get(
    "SELECT COUNT(*) AS c FROM posts WHERE account_id=? AND status='posted' AND posted_at > ?",
    [aid, hourAgo]
  ).c;
  if (nHour >= s.per_hour) {
    throw new PostError(`${who}: đã đăng ${nHour} bài trong 60 phút qua, chạm giới hạn ${s.per_hour} bài/giờ.`);
  }
  const last = con.get(
    "SELECT posted_at FROM posts WHERE account_id=? AND status='posted' ORDER BY posted_at DESC LIMIT 1",
    [aid]
  );
  if (last && s.min_gap) {
    const mins = (Date.now() - Date.parse(last.posted_at)) / 60000;
    if (mins < s.min_gap) {
      throw new PostError(`${who}: bài gần nhất mới đăng ${Math.trunc(mins)} phút trước, cần cách ít nhất ${s.min_gap} phút.`);
    }
  }
}

async function publishPost(postId) {
  /** Đăng một bài lên Threads bằng tài khoản của bài (chữ, 1 ảnh, hoặc album). Trả về permalink. */
  const con = db();
  const p = con.get("SELECT * FROM posts WHERE id=?", [postId]);
  if (!p) throw new PostError("Không tìm thấy bài.");
  if (p.status === "posted") throw new PostError("Bài này đã đăng rồi.");
  const acc = getAccount(p.account_id || defaultAccountId());
  if (!acc.enabled) throw new PostError(`Tài khoản @${acc.username} đang tạm tắt.`);
  const token = acc.token;
  let images = existingImages(splitImages(p.image)).slice(0, MAX_IMAGES);
  const errs = problems(p.text, images.length > 0);
  for (const [i, part] of splitParts(p.thread_parts).entries()) {
    for (const e of problems(part, false)) errs.push(`phần ${i + 1}: ${e}`);
  }
  if (errs.length) throw new PostError("Bài chưa đạt: " + errs.join("; "));
  checkLimits(acc.id);
  const userId = acc.threads_user_id || (await me(token)).id;

  // Ảnh nào tải lên không được thì bỏ ảnh đó; không tải được ảnh nào thì đăng dạng chữ.
  const urls = [];
  const kept = [];
  for (const n of images) {
    try {
      urls.push(await uploadTemp(path.join(IMAGE_DIR, n)));
      kept.push(n);
    } catch (e) {
      console.warn(`Cảnh báo: bỏ ảnh ${n} vì ${e.message}`);
    }
  }
  if (images.length && !urls.length) console.warn("Cảnh báo: không tải được ảnh nào, bài được đăng dạng chữ.");
  images = kept;

  // Thẻ chủ đề (1 thẻ/bài) và làm mờ ảnh: tham số phụ, Threads không nhận thì đăng lại không kèm
  const extras = {};
  if (acc.topic_tag) extras.topic_tag = acc.topic_tag;
  const spoiler = !!p.spoiler && urls.length > 0;
  let res;
  try {
    let c;
    if (!urls.length) {
      c = await createContainer(userId, { media_type: "TEXT", text: p.text }, extras, token);
    } else if (urls.length === 1) {
      c = await createContainer(
        userId,
        { media_type: "IMAGE", image_url: urls[0], text: p.text },
        { ...extras, ...(spoiler ? { is_spoiler_media: "true" } : {}) },
        token
      );
    } else {
      const children = [];
      for (const u of urls) {
        const item = await _call("POST", `${userId}/threads`,
          { media_type: "IMAGE", image_url: u, is_carousel_item: "true" }, token);
        await waitReady(item.id, token);
        children.push(item.id);
      }
      c = await createContainer(
        userId,
        { media_type: "CAROUSEL", children: children.join(","), text: p.text },
        { ...extras, ...(spoiler ? { is_spoiler_media: "true" } : {}) },
        token
      );
    }
    await waitReady(c.id, token);
    res = await _call("POST", `${userId}/threads_publish`, { creation_id: c.id }, token);
  } catch (e) {
    con.run("UPDATE posts SET status='failed', error=? WHERE id=?", [String(e.message), postId]);
    throw e;
  }

  let permalink = "";
  try {
    permalink = (await _call("GET", res.id, { fields: "permalink" }, token)).permalink || "";
  } catch {
    // không lấy được link thì thôi, bài vẫn tính là đã đăng
  }
  con.run("UPDATE posts SET status='posted', posted_at=?, thread_id=?, permalink=?, image=?, error='' WHERE id=?",
    [now(), res.id, permalink, images.join("|"), postId]);

  // Chuỗi bài: từng phần trả lời nối tiếp phần trước. Bình luận link đầu nằm ở cuối chuỗi.
  let lastId = res.id;
  for (const [i, part] of splitParts(p.thread_parts).entries()) {
    try {
      lastId = await reply(userId, lastId, part, token);
    } catch (e) {
      console.warn(`Cảnh báo: không đăng được phần ${i + 1} của chuỗi bài ${postId}: ${e.message}`);
      break;
    }
  }
  if (acc.first_comment) {
    try {
      await reply(userId, lastId, acc.first_comment, token);
    } catch (e) {
      console.warn(`Cảnh báo: không đăng được bình luận link đầu cho bài ${postId} ` +
        `(cần quyền threads_manage_replies và token mới): ${e.message}`);
    }
  }
  return permalink;
}

async function createContainer(userId, params, extras, token) {
  /** Tạo container kèm tham số phụ; Threads báo không nhận tham số phụ thì tạo lại không kèm. */
  if (!Object.keys(extras).length) return _call("POST", `${userId}/threads`, params, token);
  try {
    return await _call("POST", `${userId}/threads`, { ...params, ...extras }, token);
  } catch (e) {
    const msg = String(e.message).toLowerCase();
    if (msg.includes("(400)") && ["param", "topic", "spoiler", "invalid", "unknown", "not"].some((k) => msg.includes(k))) {
      console.warn(`Cảnh báo: Threads không nhận ${Object.keys(extras).join(", ")} (${e.message}); đăng lại không kèm.`);
      return _call("POST", `${userId}/threads`, params, token);
    }
    throw e;
  }
}

async function reply(userId, replyToId, text, token) {
  /** Đăng một trả lời (bình luận) dưới bài replyToId. Trả về id của trả lời vừa đăng. */
  const errs = problems(text, false).filter((e) => !e.includes("con số thu nhập"));
  if (errs.length) throw new PostError("nội dung chưa đạt: " + errs.join("; "));
  const c = await _call("POST", `${userId}/threads`,
    { media_type: "TEXT", text, reply_to_id: replyToId }, token);
  await waitReady(c.id, token);
  return (await _call("POST", `${userId}/threads_publish`, { creation_id: c.id }, token)).id;
}

async function refreshMetrics(aid = null, sinceDays = null) {
  /** Lấy lượt xem, tim, trả lời... của các bài đã đăng. Cần quyền threads_manage_insights. */
  const con = db();
  const tokens = new Map(listAccounts(true).map((a) => [a.id, a.token]));
  let q = "SELECT id, thread_id, permalink, account_id FROM posts WHERE status='posted' AND thread_id != ''";
  const args = [];
  if (aid) { q += " AND account_id=?"; args.push(aid); }
  if (sinceDays) {
    q += " AND posted_at >= ?";
    args.push(localIso(new Date(Date.now() - sinceDays * 86400 * 1000)));
  }
  const rows = con.all(q, args);
  let updated = 0;
  for (const r of rows) {
    const token = tokens.get(r.account_id);
    if (!token) continue;
    if (!r.permalink) {
      try {
        const link = (await _call("GET", r.thread_id, { fields: "permalink" }, token)).permalink || "";
        con.run("UPDATE posts SET permalink=? WHERE id=?", [link, r.id]);
      } catch {
        // không lấy được link cũng không sao
      }
    }
    let data;
    try {
      data = await _call("GET", `${r.thread_id}/insights`, { metric: "views,likes,replies,reposts,quotes" }, token);
    } catch (e) {
      const msg = String(e.message).toLowerCase();
      if (msg.includes("permission") || msg.includes("(403)") || msg.includes("(400)")) {
        throw new PostError("Chưa lấy được số liệu. App Meta cần bật quyền threads_manage_insights " +
          "rồi tạo lại token. Chi tiết: " + e.message);
      }
      throw e;
    }
    const vals = {};
    for (const m of data.data || []) vals[m.name] = ((m.values || [{}])[0] || {}).value || 0;
    con.run("UPDATE posts SET views=?, likes=?, replies=?, reposts=?, quotes=?, metrics_at=? WHERE id=?",
      [vals.views ?? null, vals.likes ?? null, vals.replies ?? null, vals.reposts ?? null, vals.quotes ?? null, now(), r.id]);
    updated++;
  }
  return updated;
}

function saveTarget(con, postId, platform, status, externalId = "", permalink = "", error = "") {
  con.run(
    `INSERT INTO post_targets (post_id, platform, status, external_id, permalink, error, posted_at)
     VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(post_id, platform) DO UPDATE SET
     status=excluded.status, external_id=excluded.external_id,
     permalink=excluded.permalink, error=excluded.error, posted_at=excluded.posted_at`,
    [postId, platform, status, externalId || "", permalink || "", error || "",
      status === "posted" ? now() : null]
  );
}

async function publishPlatform(post, platform) {
  if (platform === "threads") {
    const permalink = await publishPost(post.id); // dùng tài khoản Threads của bài
    const row = db().get("SELECT thread_id, permalink FROM posts WHERE id=?", [post.id]);
    return {
      id: (row && row.thread_id) || "",
      permalink: permalink || ((row && row.permalink) || ""),
    };
  }
  const platforms = require("./platforms");
  const targetAccounts = cleanTargetAccounts(post.target_accounts);
  const accountId = Number(targetAccounts[platform] || 0);
  if (!accountId) return platforms.publish(platform, post);
  const accounts = require("./platformAccounts");
  const common = require("./publishers/common");
  const ctx = accounts.resolve(platform, accountId);
  return common.withCredentials(ctx.files, ctx.onChange, () => platforms.publish(platform, post));
}

async function publishPlatforms(postId) {
  /** Đăng lên đúng các nền tảng đã chọn, bỏ qua nền tảng đã đăng thành công trước đó. */
  const con = db();
  const p = con.get("SELECT * FROM posts WHERE id=?", [postId]);
  if (!p) throw new PostError("Không tìm thấy bài.");
  const targets = splitTargets(p.targets);
  if (!targets.length) targets.push("threads");
  if (targets.includes("threads")) checkLimits(p.account_id || defaultAccountId()); // chạm giới hạn thì giữ bài trong hàng chờ
  const results = {};
  for (const platform of targets) {
    const rec = con.get("SELECT status, external_id, permalink FROM post_targets WHERE post_id=? AND platform=?",
      [postId, platform]);
    if (rec && rec.status === "posted") {
      results[platform] = { ok: true, skipped: true, id: rec.external_id, permalink: rec.permalink };
      continue;
    }
    try {
      const r = await publishPlatform(p, platform);
      saveTarget(con, postId, platform, "posted", r.id || "", r.permalink || "");
      results[platform] = { ok: true, id: r.id || "", permalink: r.permalink || "" };
    } catch (e) {
      const msg = e instanceof PostError ? e.message : `${e.name}: ${e.message}`;
      saveTarget(con, postId, platform, "failed", "", "", msg);
      results[platform] = { ok: false, error: msg };
    }
  }
  const errors = Object.entries(results).filter(([, v]) => !v.ok).map(([k, v]) => `${k}: ${v.error || ""}`);
  if (errors.length) {
    con.run("UPDATE posts SET status='failed', error=? WHERE id=?", [errors.join("; ").slice(0, 1000), postId]);
  } else {
    const row = con.get("SELECT posted_at FROM posts WHERE id=?", [postId]);
    con.run("UPDATE posts SET status='posted', posted_at=?, error='' WHERE id=?",
      [(row && row.posted_at) || now(), postId]);
  }
  return results;
}

async function postNextApproved(aid) {
  /** Dùng cho lịch tự đăng: đăng bài đã duyệt lâu nhất của một tài khoản lên các nền tảng đã chọn. */
  const p = db().get(
    "SELECT id FROM posts WHERE status='approved' AND account_id=? ORDER BY approved_at ASC, id ASC LIMIT 1",
    [aid]
  );
  if (!p) return null;
  const results = await publishPlatforms(p.id);
  if (!Object.values(results).some((r) => r.ok)) {
    throw new PostError(Object.entries(results).filter(([, v]) => !v.ok).map(([k, v]) => `${k}: ${v.error || ""}`).join("; "));
  }
  const permalink = Object.values(results).map((r) => r.permalink).find(Boolean) || "";
  return [p.id, permalink];
}

function styleOf(angle) {
  /** Nhận ra công thức của một bài từ cột angle (bài cũ không có tên công thức thì là bài tuyển dài). */
  const generator = require("./generator");
  const a = angle || "";
  for (const s of generator.STYLES) {
    if (s !== "Bài tuyển dài" && a.includes(s)) return s;
  }
  return "Bài tuyển dài";
}

function styleWeights(aid, days = 14) {
  /** Trọng số chọn công thức cho bài tự động, học từ số liệu thật của chính tài khoản.
   * Điểm = lượt xem TB + 20 x bình luận TB trong 14 ngày gần nhất. */
  const generator = require("./generator");
  const since = localIso(new Date(Date.now() - days * 86400 * 1000));
  const rows = db().all(
    "SELECT angle, views, replies FROM posts WHERE account_id=? AND status='posted' " +
    "AND views IS NOT NULL AND posted_at >= ?", [aid, since]
  );
  const stats = new Map();
  for (const r of rows) {
    const s = styleOf(r.angle);
    if (!stats.has(s)) stats.set(s, []);
    stats.get(s).push((r.views || 0) + 20 * (r.replies || 0));
  }
  const avg = (v) => v.reduce((a, b) => a + b, 0) / v.length;
  const known = [...stats.values()].filter((v) => v.length >= 5).map(avg);
  const def = known.length ? Math.max(...known) : 1.0; // công thức mới được thử ngang công thức tốt nhất
  const scores = {};
  for (const s of generator.STYLES) {
    const v = stats.get(s) || [];
    scores[s] = v.length >= 5 ? avg(v) : def * (generator.STYLE_PRIOR[s] ?? 1.0);
  }
  const total = Object.values(scores).reduce((a, b) => a + b, 0) || 1.0;
  const floor = 0.04;
  const n = Object.keys(scores).length;
  const weights = {};
  for (const [s, sc] of Object.entries(scores)) weights[s] = floor + (1 - floor * n) * (sc / total);
  return weights;
}

function weightedChoice(items, weights) {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (let i = 0; i < items.length; i++) {
    r -= weights[i];
    if (r < 0) return items[i];
  }
  return items[items.length - 1];
}

function makeAutoPost(aid) {
  /** Tự tạo một bài mới kèm 1-2 ảnh ngẫu nhiên. Trả về [góc bài, caption, ảnh, các phần chuỗi bài]. */
  const generator = require("./generator");
  const con = db();
  const rows = con.all("SELECT text, angle, account_id FROM posts ORDER BY id DESC");
  const nAcc = Math.max(1, con.get("SELECT COUNT(*) AS c FROM accounts WHERE enabled=1").c);
  const usedTexts = new Set(rows.map((r) => r.text.trim()));
  const usedFirst = new Set(rows.map((r) => firstLine(r.text)));
  const recentOpeners = new Set(rows.slice(0, 3 + nAcc).map((r) => firstLine(r.text)));
  const weights = styleWeights(aid);
  const style = weightedChoice(Object.keys(weights), Object.values(weights));

  if (style === "Bài tuyển dài") {
    const c = bankPick();
    if (c) return [`Tự động – ${c.title}`, c.text, randomImages(), []];
  }
  for (let i = 0; i < 80; i++) {
    const r = generator.generate({ style });
    if (!r) continue;
    const [angle, text, parts] = r;
    const first = firstLine(text);
    if (usedTexts.has(text.trim()) || recentOpeners.has(first)) continue;
    if (style === "Chuỗi hướng dẫn" && usedFirst.has(first) && Math.random() < 0.7) continue;
    return [`Tự động – ${angle}`, text, randomImages(), parts];
  }
  throw new PostError("Không ghép được caption mới không trùng bài cũ. Nhắn Claude bổ sung kho câu hoặc viết thêm bài.");
}

async function autoPost(aid) {
  /** Dùng cho lịch tự đăng khi hàng chờ của tài khoản trống và tài khoản đang bật Tự động đăng. */
  checkLimits(aid); // kiểm tra trước để không tạo bài thừa khi đang chạm giới hạn
  const [angle, text, images, parts] = makeAutoPost(aid);
  const acc = getAccount(aid);
  // Mẹo viral: ảnh mờ khiến người lướt dừng lại -> làm mờ ảnh ở bài khoe kết quả nếu tài khoản bật
  const spoiler = acc.blur_auto && images.length && ["Khoe ngắn", "Tổng kết tuần"].includes(styleOf(angle)) ? 1 : 0;
  // Tự động đăng không có video, nên bỏ YouTube/TikTok khỏi danh sách kênh tự đăng.
  let targets = splitTargets(acc.auto_targets).filter((t) => t !== "youtube" && t !== "tiktok");
  if (!images.length) targets = targets.filter((t) => t !== "instagram" && t !== "pinterest");
  if (!targets.length) targets = ["threads"];
  const con = db();
  const ts = now();
  const info = con.run(
    "INSERT INTO posts (text, angle, image, status, created_at, approved_at, account_id, thread_parts, spoiler, targets) " +
    "VALUES (?,?,?,?,?,?,?,?,?,?)",
    [text, angle, images.join("|"), "approved", ts, ts, aid, parts.length ? JSON.stringify(parts) : "", spoiler,
      targets.join("|")]
  );
  const id = Number(info.lastInsertRowid);
  const results = await publishPlatforms(id);
  const bad = Object.entries(results).filter(([, v]) => !v.ok);
  if (bad.length) {
    throw new PostError(bad.map(([k, v]) => `${k}: ${v.error || ""}`).join("; "));
  }
  const permalink = Object.values(results).map((r) => r.permalink).find(Boolean) || "";
  return [id, permalink];
}

module.exports = {
  PostError, db, closeDb, now, firstLine,
  DATA_DIR, DB_FILE, TOKEN_FILE, IMAGE_DIR, IMGBB_KEY_FILE, CAPTION_FILE, VIDEO_DIR,
  VIDEO_EXT, PLATFORMS, MAX_CHARS, MAX_IMAGES, THREAD_SEP, DEFAULT_SETTINGS, NEW_ACCOUNT_SETTINGS,
  parseWindows, inPostWindow, isPaused,
  splitImages, existingImages, splitTargets, cleanTargets, cleanTargetAccounts, targetProblems,
  listVideos, existingVideos, readToken, readTokenFile,
  listAccounts, getAccount, defaultAccountId, addAccount, updateAccount, deleteAccount,
  getSettings, saveSettings, migrateOldLog,
  loadBank, bankPick, splitParts, problems, normalizeText, rewriteBait,
  syncImages, randomImages,
  prepareImage, uploadTemp, uploadVideoTemp,
  me, waitReady, checkLimits, publishPost, publishPlatform, publishPlatforms, postNextApproved,
  refreshMetrics, styleOf, styleWeights, makeAutoPost, autoPost,
  QUESTION_CTAS,
};
