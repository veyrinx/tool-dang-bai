"use strict";

/**
 * Tiện ích test dùng chung: thư mục dữ liệu tạm, file caption mẫu và mock Threads API.
 * Không gọi Internet, không cần token thật.
 */

const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

process.env.THREADS_STUDIO_DB = "sqlite";

const CAPTION_FIXTURE = `# Kho caption test

### #1 – Đốt tiền khoá học (thông điệp gốc)
Mấy ông bà ơi đừng đốt tiền mua khoá học edit nữa nha
Học xong biết keyframe, biết chỉnh màu, mà hỏi kiếm tiền từ đâu thì vẫn ngồi gãi đầu =))
Mấy bà đang kẹt ở bước nào khi làm mẫu?

---

### #2 – Tự giễu: nghiện edit mà chưa ra tiền
Ai nghiện edit CapCut mà chưa kiếm được đồng nào giơ tay =))
Kỹ năng thì có, chỉ là chưa ai chỉ chỗ để nó ra tiền thôi.
Có ai ở đây cũng đang tự mò làm mẫu giống tui không?
`;

function makeDataDir(prefix = "ts-test-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  fs.mkdirSync(path.join(dir, "kho_anh"), { recursive: true });
  fs.mkdirSync(path.join(dir, "kho_video"), { recursive: true });
  fs.writeFileSync(path.join(dir, "caption.md"), CAPTION_FIXTURE, "utf8");
  return dir;
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

function json(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body), ...headers });
  res.end(body);
}

async function startMockThreads() {
  const state = {
    accounts: { u1: { id: "u1", username: "tester" }, u2: { id: "u2", username: "other" } },
    topicError: false,
    webhookStatus: 200,
    insights: { views: 1200, likes: 45, replies: 7, reposts: 3, quotes: 1 },
  };
  const requests = [];
  const creations = new Map();
  const published = new Map();
  let seq = 0;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://mock");
    const raw = await readBody(req);
    const text = raw.toString("utf8");
    const contentType = String(req.headers["content-type"] || "");
    let form = {};
    let body = null;
    if (contentType.includes("application/x-www-form-urlencoded") || (!contentType && text.includes("="))) {
      form = Object.fromEntries(new URLSearchParams(text));
    } else if (contentType.includes("application/json") || (text.trim().startsWith("{") && !contentType.includes("multipart"))) {
      try { body = JSON.parse(text); } catch { body = null; }
    }
    requests.push({ method: req.method, path: url.pathname, query: url.search, form, body, headers: req.headers, raw: text });
    const last = () => requests[requests.length - 1];
    last().json = body;

    if (req.method === "GET" && /^\/v1\.0\/me\/?$/.test(url.pathname)) {
      const token = url.searchParams.get("access_token") || "";
      const key = token === "bad-token" ? "u2" : "u1";
      return json(res, 200, state.accounts[key] || state.accounts.u1);
    }

    const create = url.pathname.match(/^\/v1\.0\/([^/]+)\/threads\/?$/);
    if (req.method === "POST" && create) {
      if (state.topicError && form.topic_tag) {
        return json(res, 400, { error: { message: "Invalid parameter: topic_tag", code: 100 } });
      }
      seq += 1;
      const id = `c${seq}`;
      creations.set(id, { ...form });
      return json(res, 200, { id });
    }

    const publish = url.pathname.match(/^\/v1\.0\/([^/]+)\/threads_publish\/?$/);
    if (req.method === "POST" && publish) {
      seq += 1;
      const id = `p${seq}`;
      published.set(id, form.creation_id);
      return json(res, 200, { id });
    }

    const item = url.pathname.match(/^\/v1\.0\/(c\d+|p\d+)\/?$/);
    if (req.method === "GET" && item) {
      const id = item[1];
      if (id.startsWith("c")) return json(res, 200, { status: "FINISHED" });
      return json(res, 200, { permalink: `https://threads.net/@tester/post/${id}` });
    }

    const insights = url.pathname.match(/^\/v1\.0\/(p\d+)\/insights\/?$/);
    if (req.method === "GET" && insights) {
      return json(res, 200, {
        data: Object.entries(state.insights).map(([name, value]) => ({ name, values: [{ value }] })),
      });
    }

    if (req.method === "POST" && url.pathname === "/webhook") {
      if (state.webhookStatus >= 400) return json(res, state.webhookStatus, { error: "mock webhook lỗi" });
      return json(res, 200, { id: "evt-1", permalink: "https://hooks.test/evt-1" });
    }

    return json(res, 404, { error: `Không có route ${req.method} ${url.pathname}`, body: text.slice(0, 200) });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    server,
    base,
    requests,
    state,
    creations,
    published,
    close: () => new Promise((resolve) => server.close(resolve)),
    creationsFor: (pathname) => [...creations.entries()].filter(([, form]) => form),
    publishedCount: () => published.size,
  };
}

function seedAccount(core, extra = {}) {
  const values = {
    label: "Tài khoản test",
    username: "tester",
    threads_user_id: "u1",
    token: "good-token",
    enabled: 1,
    per_hour: 5,
    per_day: 50,
    min_gap: 0,
    auto_mode: 0,
    post_windows: "",
    auto_slots: "",
    topic_tag: "",
    first_comment: "",
    paused_until: "",
    blur_auto: 0,
    auto_targets: "threads",
    ...extra,
  };
  const info = core.db().run(
    "INSERT INTO accounts (label, username, threads_user_id, token, enabled, per_hour, per_day, " +
    "min_gap, auto_mode, post_windows, auto_slots, topic_tag, first_comment, paused_until, blur_auto, auto_targets, created_at) " +
    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [values.label, values.username, values.threads_user_id, values.token, values.enabled, values.per_hour,
      values.per_day, values.min_gap, values.auto_mode, values.post_windows, values.auto_slots, values.topic_tag,
      values.first_comment, values.paused_until, values.blur_auto, values.auto_targets, core.now()]
  );
  return Number(info.lastInsertRowid);
}

function seedImage(core, name, url = "") {
  const file = path.join(core.IMAGE_DIR, name);
  fs.writeFileSync(file, "fake-image");
  core.db().run("INSERT OR REPLACE INTO images (name, public_url, added_at) VALUES (?,?,?)", [name, "", core.now()]);
  if (url) {
    const st = fs.statSync(file);
    core.db().exec("CREATE TABLE IF NOT EXISTS upload_cache (name TEXT PRIMARY KEY, mtime REAL, url TEXT, uploaded_at TEXT)");
    core.db().run("INSERT OR REPLACE INTO upload_cache (name, mtime, url, uploaded_at) VALUES (?,?,?,?)",
      [name, st.mtimeMs / 1000, url, core.now()]);
  }
  return file;
}

function seedPost(core, data = {}) {
  const p = {
    text: "Bài test không viết tắt, không emoji.",
    angle: "",
    image: "",
    video: "",
    targets: "threads",
    target_accounts: "",
    status: "approved",
    created_at: core.now(),
    approved_at: core.now(),
    account_id: data.account_id || 1,
    thread_parts: "",
    spoiler: 0,
    ...data,
  };
  const info = core.db().run(
    "INSERT INTO posts (text, angle, image, video, targets, target_accounts, status, created_at, approved_at, " +
    "posted_at, account_id, thread_parts, spoiler) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [p.text, p.angle, p.image, p.video, p.targets, p.target_accounts, p.status, p.created_at,
      p.status === "posted" ? p.created_at : p.approved_at, p.status === "posted" ? p.created_at : null,
      p.account_id, p.thread_parts, p.spoiler]
  );
  return Number(info.lastInsertRowid);
}

module.exports = {
  CAPTION_FIXTURE,
  makeDataDir,
  startMockThreads,
  seedAccount,
  seedImage,
  seedPost,
};
