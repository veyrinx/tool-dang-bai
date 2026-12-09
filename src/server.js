"use strict";

/**
 * Web server Node.js cho Threads Studio. Giữ nguyên toàn bộ API của bản Flask (tool/app.py)
 * để dùng lại giao diện tool/static/index.html.
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const multer = require("multer");
if (require.main === module) require("./lib/env").loadEnv();
if (process.env.VERCEL && !process.env.THREADS_STUDIO_DATA_DIR) {
  process.env.THREADS_STUDIO_DATA_DIR = path.join(os.tmpdir(), "threads-studio");
}
const core = require("./lib/core");
const { usePostgres } = require("./lib/db");
const generator = require("./lib/generator");
const platforms = require("./lib/platforms");
const platformConfig = require("./lib/platformConfig");
const platformAccounts = require("./lib/platformAccounts");
const { secureFilename, openBrowser } = require("./lib/util");

const HOST = process.env.HOST || "127.0.0.1";
const PORT = parseInt(process.env.PORT || "5050", 10);
const PUBLIC_DEPLOY = !!process.env.VERCEL || process.env.THREADS_STUDIO_DISABLE_SECRET_REVEAL === "1";
const PUBLIC_DIR = path.join(__dirname, "public");
const IMG_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"]);
const MAX_UPLOAD_MB = parseInt(process.env.MAX_UPLOAD_MB || "4096", 10);
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

const app = express();
app.use(express.json({ limit: "2mb" }));

function sendFail(res, msg, code = 400) {
  return res.status(code).json({ error: msg });
}

function cleanImages(names) {
  /** Chỉ nhận tên ảnh có trong kho, bỏ trùng, tối đa MAX_IMAGES. */
  if (typeof names === "string") names = core.splitImages(names);
  const out = [];
  for (const n of core.existingImages(names || [])) {
    if (!out.includes(n)) out.push(n);
  }
  return out.slice(0, core.MAX_IMAGES);
}

function cleanVideo(name) {
  name = secureFilename(name || "");
  return name && fs.existsSync(path.join(core.VIDEO_DIR, name)) ? name : "";
}

function cleanTargetAccounts(value, targets) {
  const all = core.cleanTargetAccounts(value);
  const out = {};
  for (const t of targets || []) {
    if (all[t]) out[t] = all[t];
  }
  return out;
}

function postDict(r, results = []) {
  const d = { ...r };
  d.images = core.existingImages(core.splitImages(d.image));
  delete d.image;
  d.targets = core.splitTargets(d.targets);
  if (!d.targets.length) d.targets = ["threads"];
  d.target_accounts = core.cleanTargetAccounts(d.target_accounts);
  d.video = d.video || "";
  d.results = results || [];
  d.parts = core.splitParts(d.thread_parts);
  delete d.thread_parts;
  d.spoiler = !!d.spoiler;
  return d;
}

function cleanParts(parts) {
  /** Các phần của chuỗi bài: bỏ phần trống, tối đa 10 phần. */
  if (typeof parts === "string") parts = parts.split(core.THREAD_SEP);
  return (parts || []).map((p) => String(p || "").trim()).filter(Boolean).slice(0, 10);
}

function partsProblems(parts) {
  const out = [];
  parts.forEach((p, i) => {
    for (const e of core.problems(p, false)) out.push(`phần ${i + 1}: ${e}`);
  });
  return out;
}

function partsJson(parts) {
  return parts && parts.length ? JSON.stringify(parts) : "";
}

function allText(text, parts) {
  return [text, ...(parts || [])].filter(Boolean).join("\n\n");
}

function splitCompose(text) {
  /** Ô soạn bài: phần trước dòng '---' đầu tiên là bài chính, các phần sau là chuỗi bài trả lời nối tiếp. */
  const chunks = ("\n" + String(text || "").trim() + "\n")
    .split(/\n\s*---\s*\n/)
    .map((c) => c.trim())
    .filter(Boolean);
  return [chunks[0] || "", cleanParts(chunks.slice(1))];
}

function accountIdFrom(value) {
  /** Tài khoản được chọn; không chọn thì lấy tài khoản chính. */
  if (value === null || value === undefined || value === "" || value === "all") return core.defaultAccountId();
  const aid = Number(value);
  if (!Number.isInteger(aid)) throw new core.PostError("Tài khoản không hợp lệ.");
  core.getAccount(aid); // báo lỗi nếu không tồn tại
  return aid;
}

function intParam(value) {
  const n = Number(value);
  if (!Number.isInteger(n)) throw new core.PostError("Giá trị phải là số nguyên.");
  return n;
}

// ---------------------------------------------------------------- ảnh/video tĩnh

app.get("/anh/:name", (req, res) => {
  const file = path.join(core.IMAGE_DIR, path.basename(req.params.name));
  if (!fs.existsSync(file)) return res.status(404).end();
  res.sendFile(file);
});

app.get("/video/:name", (req, res) => {
  const file = path.join(core.VIDEO_DIR, path.basename(req.params.name));
  if (!fs.existsSync(file)) return res.status(404).end();
  res.sendFile(file);
});

// ---------------------------------------------------------------- trạng thái

app.get("/api/state", (req, res) => {
  core.syncImages();
  const con = core.db();
  const results = {};
  for (const r of con.all("SELECT * FROM post_targets ORDER BY platform")) {
    if (!results[r.post_id]) results[r.post_id] = [];
    results[r.post_id].push(r);
  }
  const posts = con.all("SELECT * FROM posts ORDER BY id DESC").map((r) => postDict(r, results[r.id] || []));
  const images = con.all("SELECT name, added_at FROM images ORDER BY added_at DESC")
    .filter((r) => fs.existsSync(path.join(core.IMAGE_DIR, r.name)))
    .map((r) => ({ name: r.name, added_at: r.added_at }));
  const used = new Set(posts.map((p) => p.text));
  const usedFirst = new Set(posts.map((p) => core.firstLine(p.text)));
  const bank = core.loadBank();
  const bankLeft = bank.filter((c) => !used.has(c.text) && !usedFirst.has(core.firstLine(c.text))).length;
  const bankOverused = bank.length > 0 && !core.bankPick();
  const accounts = core.listAccounts();
  for (const a of accounts) {
    a.posted = con.get("SELECT COUNT(*) AS c FROM posts WHERE account_id=? AND status='posted'", [a.id]).c;
  }
  res.json({
    posts, images, videos: core.listVideos(),
    platforms: platforms.platformStatus(), platform_configs: platformConfig.getMasked(),
    platform_accounts: platformAccounts.list(), data_dir: core.DATA_DIR,
    bank_left: bankLeft, bank_total: bank.length, bank_overused: bankOverused,
    secrets_allowed: !PUBLIC_DEPLOY,
    database: usePostgres() ? "neon" : "sqlite",
    angles: Object.keys(generator.ANGLES), styles: generator.STYLES,
    accounts, max_images: core.MAX_IMAGES,
  });
});

// ---------------------------------------------------------------- tài khoản

app.get("/api/secrets", (req, res) => {
  /** Chỉ trả khi người dùng bấm xem trong giao diện; API trạng thái vẫn che bí mật.
   * Trên bản deploy công khai thì chặn để không lộ token cho người lạ. */
  if (PUBLIC_DEPLOY) return res.status(403).json({ error: "Bản chạy công khai không cho xem lại token. Chạy tool trên máy để xem." });
  res.set("Cache-Control", "no-store");
  const accounts = {};
  for (const a of core.listAccounts(true)) accounts[a.id] = a.token || "";
  const platform_configs = {};
  for (const key of Object.keys(platformConfig.FIELDS)) platform_configs[key] = platformConfig.values(key);
  const platform_accounts = {};
  for (const a of platformAccounts.list()) platform_accounts[a.id] = platformAccounts.values(a.id);
  res.json({ accounts, platform_configs, platform_accounts });
});

app.get("/api/accounts", (req, res) => {
  res.json({ accounts: core.listAccounts() });
});

app.post("/api/accounts", async (req, res) => {
  const d = req.body || {};
  const aid = await core.addAccount(d.label || "", d.token || "");
  res.json({ id: aid });
});

app.put("/api/accounts/:aid", async (req, res) => {
  const aid = intParam(req.params.aid);
  await core.updateAccount(aid, req.body || {});
  res.json({ ok: true });
});

app.delete("/api/accounts/:aid", (req, res) => {
  const aid = intParam(req.params.aid);
  const con = core.db();
  if (con.get("SELECT 1 AS x FROM posts WHERE account_id=? AND status='posted'", [aid])) {
    return sendFail(res, "Tài khoản này đã có bài đăng qua tool, không xoá được để giữ lịch sử. Hãy tắt tài khoản thay vì xoá.");
  }
  core.deleteAccount(aid);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- caption

app.post("/api/generate", (req, res) => {
  const d = req.body || {};
  const r = generator.generate({ angle: d.angle || null, style: d.style || null });
  if (!r) return sendFail(res, "Không ghép được caption đạt yêu cầu, thử lại nhé.");
  res.json({ angle: r[0], text: r[1], parts: r[2], images: core.randomImages() });
});

app.post("/api/bank", (req, res) => {
  const c = core.bankPick();
  if (!c) {
    const total = core.loadBank().length;
    const error = total
      ? "Các bài viết sẵn đã dùng quá nhiều lần. Ghép caption mới để tránh lặp nội dung."
      : "Kho caption viết sẵn đang trống. Kiểm tra file 02_Caption_tuyen_creator.md.";
    return res.json({ empty: true, overused: total > 0, error });
  }
  res.json({ angle: c.title, text: c.text, images: core.randomImages(), recycled: !!c.recycled });
});

app.post("/api/random-images", (req, res) => {
  res.json({ images: core.randomImages() });
});

app.post("/api/check", (req, res) => {
  const d = req.body || {};
  const targets = core.cleanTargets(d.targets);
  const targetAccounts = core.cleanTargetAccounts(d.target_accounts);
  const [main, parts] = splitCompose(d.text || "");
  let problems = core.problems(main, Array.isArray(d.images) ? d.images.length > 0 : !!d.images);
  problems = problems.concat(partsProblems(parts));
  problems = problems.concat(core.targetProblems(targets, d.video || "", d.images || [], allText(main, parts), targetAccounts));
  res.json({ problems, parts: parts.length });
});

// ---------------------------------------------------------------- cài đặt

app.get("/api/settings", (req, res) => {
  res.json(core.getSettings(accountIdFrom(req.query.account_id)));
});

app.put("/api/settings", (req, res) => {
  const d = req.body || {};
  const aid = accountIdFrom(d.account_id);
  res.json(core.saveSettings(aid, d));
});

// ---------------------------------------------------------------- bài viết

app.post("/api/posts", (req, res) => {
  const d = req.body || {};
  let [text, parts] = splitCompose(d.text || "");
  if (d.parts) parts = cleanParts(d.parts);
  const status = d.status || "draft";
  if (status !== "draft" && status !== "approved") return sendFail(res, "Trạng thái không hợp lệ.");
  const images = cleanImages(d.images);
  const targets = core.cleanTargets(d.targets);
  const targetAccounts = cleanTargetAccounts(d.target_accounts, targets);
  const video = cleanVideo(d.video);
  const errs = core.problems(text, images.length > 0)
    .concat(partsProblems(parts), core.targetProblems(targets, video, images, allText(text, parts), targetAccounts));
  if (status === "approved" && errs.length) return sendFail(res, "Bài chưa đạt: " + errs.join("; "));
  const aid = accountIdFrom(d.account_id);
  const con = core.db();
  const ts = core.now();
  const info = con.run(
    "INSERT INTO posts (text, angle, image, video, targets, target_accounts, status, created_at, approved_at, " +
    "account_id, thread_parts, spoiler) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
    [text, d.angle || "", images.join("|"), video, targets.join("|"), JSON.stringify(targetAccounts), status, ts,
      status === "approved" ? ts : null, aid, partsJson(parts), d.spoiler ? 1 : 0]
  );
  res.json({ id: Number(info.lastInsertRowid) });
});

app.put("/api/posts/:pid", (req, res) => {
  const pid = intParam(req.params.pid);
  const d = req.body || {};
  const con = core.db();
  const p = con.get("SELECT * FROM posts WHERE id=?", [pid]);
  if (!p) return sendFail(res, "Không tìm thấy bài.", 404);
  if (p.status === "posted") return sendFail(res, "Bài đã đăng thì không sửa được nữa.");
  let text, parts;
  if ("text" in d) [text, parts] = splitCompose(d.text);
  else [text, parts] = [p.text, core.splitParts(p.thread_parts)];
  const images = "images" in d ? cleanImages(d.images) : cleanImages(p.image);
  const targets = "targets" in d ? core.cleanTargets(d.targets) : core.cleanTargets(p.targets);
  const targetAccounts = "target_accounts" in d
    ? cleanTargetAccounts(d.target_accounts, targets)
    : cleanTargetAccounts(p.target_accounts, targets);
  const video = "video" in d ? cleanVideo(d.video) : (p.video || "");
  const spoiler = "spoiler" in d ? (d.spoiler ? 1 : 0) : (p.spoiler || 0);
  let status = d.status !== undefined ? d.status : p.status;
  if (status === "failed") status = "draft";
  const errs = core.problems(text, images.length > 0)
    .concat(partsProblems(parts), core.targetProblems(targets, video, images, allText(text, parts), targetAccounts));
  if (status === "approved" && errs.length) return sendFail(res, "Bài chưa đạt: " + errs.join("; "));
  let approvedAt = p.approved_at;
  if (status === "approved" && p.status !== "approved") approvedAt = core.now();
  con.run(
    "UPDATE posts SET text=?, image=?, video=?, targets=?, target_accounts=?, status=?, approved_at=?, error='', " +
    "thread_parts=?, spoiler=? WHERE id=?",
    [text, images.join("|"), video, targets.join("|"), JSON.stringify(targetAccounts), status, approvedAt, partsJson(parts), spoiler, pid]
  );
  res.json({ ok: true });
});

app.delete("/api/posts/:pid", (req, res) => {
  const pid = intParam(req.params.pid);
  const con = core.db();
  const info = con.run("DELETE FROM posts WHERE id=? AND status != 'posted'", [pid]);
  if (info.changes) con.run("DELETE FROM post_targets WHERE post_id=?", [pid]);
  res.json({ ok: true });
});

app.post("/api/posts/:pid/publish", async (req, res) => {
  const pid = intParam(req.params.pid);
  const results = await core.publishPlatforms(pid);
  const permalink = Object.values(results).map((r) => r.permalink).find(Boolean) || "";
  const errors = Object.entries(results).filter(([, v]) => !v.ok).map(([k, v]) => `${k}: ${v.error || ""}`);
  if (errors.length && !Object.values(results).some((r) => r.ok)) {
    return sendFail(res, errors.join("; "));
  }
  res.json({ results, permalink, errors });
});

app.get("/api/platforms", (req, res) => {
  res.json({ platforms: platforms.platformStatus(), data_dir: core.DATA_DIR });
});

app.put("/api/platform-config/:key", (req, res) => {
  const configs = platformConfig.save(req.params.key, req.body || {});
  res.json({ ok: true, configs });
});

app.delete("/api/platform-config/:key", (req, res) => {
  const configs = platformConfig.clear(req.params.key);
  res.json({ ok: true, configs });
});

app.get("/api/platform-accounts", (req, res) => {
  res.json({ accounts: platformAccounts.list(req.query.platform || null) });
});

app.post("/api/platform-accounts", (req, res) => {
  const d = req.body || {};
  const account = platformAccounts.save(d.platform, d);
  res.json({ ok: true, account });
});

app.put("/api/platform-accounts/:paid", (req, res) => {
  const d = req.body || {};
  d.id = intParam(req.params.paid);
  const account = platformAccounts.save(d.platform, d);
  res.json({ ok: true, account });
});

app.delete("/api/platform-accounts/:paid", (req, res) => {
  platformAccounts.remove(intParam(req.params.paid));
  res.json({ ok: true });
});

app.post("/api/metrics", async (req, res) => {
  const d = req.body || {};
  const aid = d.account_id === null || d.account_id === undefined || d.account_id === "" || d.account_id === "all"
    ? null
    : accountIdFrom(d.account_id);
  const n = await core.refreshMetrics(aid);
  res.json({ updated: n });
});

// ---------------------------------------------------------------- upload ảnh/video

function makeStorage(dir, defaultStem, maxStem) {
  return multer.diskStorage({
    destination: (req, file, cb) => cb(null, dir),
    filename: (req, file, cb) => {
      const raw = file.originalname || "";
      const ext = path.extname(raw).toLowerCase();
      const stem = secureFilename(path.basename(raw, path.extname(raw))).slice(0, maxStem) || defaultStem;
      let name = `${stem}${ext}`;
      let i = 1;
      while (fs.existsSync(path.join(dir, name))) {
        name = `${stem}_${i}${ext}`;
        i++;
      }
      cb(null, name);
    },
  });
}

const uploadImages = multer({
  storage: makeStorage(core.IMAGE_DIR, "anh", 40),
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (IMG_EXT.has(ext)) return cb(null, true);
    (req.skipped || (req.skipped = [])).push(file.originalname);
    cb(null, false);
  },
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

const uploadVideos = multer({
  storage: makeStorage(core.VIDEO_DIR, "video", 60),
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (core.VIDEO_EXT.has(ext)) return cb(null, true);
    (req.skipped || (req.skipped = [])).push(file.originalname);
    cb(null, false);
  },
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

app.post("/api/images", uploadImages.array("files"), (req, res) => {
  const files = req.files || [];
  const saved = [];
  if (files.length) {
    const con = core.db();
    for (const f of files) {
      con.run("INSERT INTO images (name, public_url, added_at) VALUES (?,?,?) " +
        "ON CONFLICT(name) DO UPDATE SET public_url=excluded.public_url, added_at=excluded.added_at",
        [f.filename, "", core.now()]);
      saved.push(f.filename);
    }
  }
  if (!saved.length) return sendFail(res, "Không có ảnh hợp lệ (nhận jpg, png, webp, gif, bmp).");
  res.json({ saved, skipped: req.skipped || [] });
});

app.delete("/api/images/:name", (req, res) => {
  const name = req.params.name;
  const con = core.db();
  for (const r of con.all("SELECT image FROM posts WHERE status IN ('draft','approved','failed')")) {
    if (core.splitImages(r.image).includes(name)) {
      return sendFail(res, "Ảnh đang được gắn vào bài chưa đăng. Bỏ ảnh khỏi bài đó trước rồi xoá.");
    }
  }
  con.run("DELETE FROM images WHERE name=?", [name]);
  const file = path.join(core.IMAGE_DIR, path.basename(name));
  if (fs.existsSync(file)) fs.unlinkSync(file);
  res.json({ ok: true });
});

app.post("/api/videos", uploadVideos.array("files"), (req, res) => {
  const files = req.files || [];
  if (!files.length) return sendFail(res, "Không có video hợp lệ (nhận mp4, mov, webm, m4v).");
  res.json({ saved: files.map((f) => f.filename), skipped: req.skipped || [] });
});

app.delete("/api/videos/:name", (req, res) => {
  const name = secureFilename(req.params.name);
  const file = path.join(core.VIDEO_DIR, name);
  if (!name || !fs.existsSync(file)) return sendFail(res, "Không tìm thấy video.", 404);
  const con = core.db();
  for (const r of con.all("SELECT video FROM posts WHERE status IN ('draft','approved','failed')")) {
    if (r.video === name) {
      return sendFail(res, "Video đang gắn vào bài chưa đăng. Bỏ video khỏi bài đó trước rồi xoá.");
    }
  }
  fs.unlinkSync(file);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- giao diện + lỗi

app.get("/favicon.ico", (req, res) => res.status(204).end());
app.use(express.static(PUBLIC_DIR));

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof multer.MulterError) {
    const msg = err.code === "LIMIT_FILE_SIZE"
      ? `File vượt quá giới hạn ${MAX_UPLOAD_MB} MB.`
      : err.message;
    return res.status(400).json({ error: msg });
  }
  if (err instanceof core.PostError) return res.status(400).json({ error: err.message });
  console.error(err);
  return res.status(err.status || 500).json({ error: err.message || "Có lỗi xảy ra" });
});

function start({ host = HOST, port = PORT, noBrowser = false } = {}) {
  core.db();
  core.migrateOldLog();
  const url = `http://${host}:${port}`;
  const server = app.listen(port, host, () => {
    console.log(`Threads Studio (Node.js) đang chạy tại ${url}`);
    console.log(`Dữ liệu: ${core.DATA_DIR}`);
    console.log(`Cơ sở dữ liệu: ${usePostgres() ? "Neon/Postgres (DATABASE_URL)" : "SQLite " + core.DB_FILE}`);
    if (!noBrowser) setTimeout(() => openBrowser(url), 1200);
  });
  server.on("error", (e) => {
    if (e.code === "EADDRINUSE") {
      console.log(`Cổng ${port} đang được dùng, có thể tool đã chạy sẵn. Mở ${url}`);
      if (!noBrowser) openBrowser(url);
      process.exit(0);
    }
    console.error("Lỗi server:", e.message);
    process.exit(1);
  });
  return server;
}

module.exports = app;
module.exports.app = app;
module.exports.start = start;

if (require.main === module) {
  start();
}
