"use strict";

/**
 * Test mock cho registry 13 nền tảng và các publisher.
 * Chạy: npm test (không cần token thật, không gọi Internet).
 */

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test, before, after } = require("node:test");
const sharp = require("sharp");

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "ts-platforms-"));
process.env.THREADS_STUDIO_DB = "sqlite";
process.env.THREADS_STUDIO_DATA_DIR = DATA;
process.env.THREADS_STUDIO_CAPTION_FILE = path.join(DATA, "caption.md");

let server;
let BASE;
let core;
let platforms;
const requests = [];

function sendJson(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body), ...headers });
  res.end(body);
}

function route(req, res, url, body) {
  const p = url.pathname;
  if (req.method === "POST" && p === "/graph/v27.0/page-1/feed") return sendJson(res, 200, { id: "fb-1" });
  if (req.method === "POST" && p === "/x/2/tweets") return sendJson(res, 201, { data: { id: "tweet-1" } });
  if (req.method === "GET" && p === "/x/2/users/me") return sendJson(res, 200, { data: { id: "u1", username: "tester" } });
  if (req.method === "GET" && p === "/linkedin/v2/userinfo") return sendJson(res, 200, { sub: "person-1", name: "Tester" });
  if (req.method === "POST" && p === "/linkedin/rest/posts") {
    return sendJson(res, 201, {}, { "x-restli-id": "urn:li:share:1" });
  }
  if (req.method === "POST" && p === "/pinterest/v5/pins") return sendJson(res, 201, { id: "pin-1" });
  if (req.method === "POST" && p === "/telegram/bot123:abc/sendMessage") {
    return sendJson(res, 200, { ok: true, result: { message_id: 42 } });
  }
  if (req.method === "POST" && p === "/telegram/bot123:abc/getMe") {
    return sendJson(res, 200, { ok: true, result: { id: 1, username: "testbot" } });
  }
  if (p === "/discord-hook" && req.method === "GET") {
    return sendJson(res, 200, { id: "wh-1", name: "Test", channel_id: "chan-1", guild_id: "guild-1" });
  }
  if (p === "/discord-hook" && req.method === "POST") return sendJson(res, 200, { id: "msg-1" });
  if (req.method === "POST" && p === "/mastodon/api/v1/statuses") {
    return sendJson(res, 200, { id: "status-1", url: "https://mastodon.test/@test/1" });
  }
  if (req.method === "POST" && p === "/bsky/xrpc/com.atproto.server.createSession") {
    return sendJson(res, 200, { accessJwt: "jwt", did: "did:plc:test", handle: "test.bsky.social" });
  }
  if (req.method === "POST" && p === "/bsky/xrpc/com.atproto.repo.createRecord") {
    return sendJson(res, 200, { uri: "at://did:plc:test/app.bsky.feed.post/abc", cid: "cid-1" });
  }
  if (req.method === "POST" && p === "/webhook") {
    return sendJson(res, 200, { id: "evt-1", permalink: "https://hooks.test/evt-1" });
  }
  return sendJson(res, 404, { error: `Không có route ${req.method} ${p}`, body: body.slice(0, 200) });
}

before(async () => {
  server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const url = new URL(req.url, "http://localhost");
      const body = Buffer.concat(chunks).toString("utf8");
      requests.push({ method: req.method, path: url.pathname, query: url.search, headers: req.headers, body });
      route(req, res, url, body);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  BASE = `http://127.0.0.1:${server.address().port}`;

  process.env.GRAPH_BASE = BASE + "/graph";
  process.env.X_API_BASE = BASE + "/x";
  process.env.LINKEDIN_API_BASE = BASE + "/linkedin";
  process.env.PINTEREST_API_BASE = BASE + "/pinterest";
  process.env.TELEGRAM_API_BASE = BASE + "/telegram";
  process.env.BLUESKY_PDS = BASE + "/bsky";

  fs.mkdirSync(path.join(DATA, "kho_anh"), { recursive: true });
  fs.mkdirSync(path.join(DATA, "kho_video"), { recursive: true });
  fs.writeFileSync(path.join(DATA, "fb_page_id.txt"), "page-1\n");
  fs.writeFileSync(path.join(DATA, "fb_token.txt"), "fb-token\n");
  fs.writeFileSync(path.join(DATA, "x_token.json"), JSON.stringify({
    client_id: "cid", access_token: "x-token", expires_at: Date.now() / 1000 + 3600,
  }, null, 2));
  fs.writeFileSync(path.join(DATA, "linkedin_token.json"), JSON.stringify({
    client_id: "lid", client_secret: "ls", access_token: "li-token",
    expires_at: Date.now() / 1000 + 3600, author_urn: "urn:li:person:person-1",
  }, null, 2));
  fs.writeFileSync(path.join(DATA, "pinterest_token.json"), JSON.stringify({
    client_id: "pid", client_secret: "ps", access_token: "pin-token",
    expires_at: Date.now() / 1000 + 3600,
  }, null, 2));
  fs.writeFileSync(path.join(DATA, "pinterest_board_id.txt"), "board-1\n");
  fs.writeFileSync(path.join(DATA, "telegram_bot_token.txt"), "123:abc\n");
  fs.writeFileSync(path.join(DATA, "telegram_chat_id.txt"), "@testchan\n");
  fs.writeFileSync(path.join(DATA, "discord_webhook_url.txt"), BASE + "/discord-hook\n");
  fs.writeFileSync(path.join(DATA, "mastodon_instance.txt"), BASE + "/mastodon\n");
  fs.writeFileSync(path.join(DATA, "mastodon_token.txt"), "mastodon-token\n");
  fs.writeFileSync(path.join(DATA, "bluesky_handle.txt"), "test.bsky.social\n");
  fs.writeFileSync(path.join(DATA, "bluesky_app_password.txt"), "app-pass\n");
  fs.writeFileSync(path.join(DATA, "webhook_url.txt"), BASE + "/webhook\n");
  fs.writeFileSync(path.join(DATA, "webhook_secret.txt"), "shh\n");

  const imageFile = path.join(DATA, "kho_anh", "test.jpg");
  await sharp({ create: { width: 20, height: 20, channels: 3, background: "#ffffff" } }).jpeg().toFile(imageFile);

  core = require("../lib/core");
  const st = fs.statSync(imageFile);
  core.db().exec("CREATE TABLE IF NOT EXISTS upload_cache (name TEXT PRIMARY KEY, mtime REAL, url TEXT, uploaded_at TEXT)");
  core.db().run("INSERT OR REPLACE INTO upload_cache (name, mtime, url, uploaded_at) VALUES (?,?,?,?)",
    ["test.jpg", st.mtimeMs / 1000, "https://example.test/test.jpg", core.now()]);

  platforms = require("../lib/platforms");
});

after(() => {
  if (server) server.close();
  try { core.closeDb(); } catch { /* ignore */ }
  fs.rmSync(DATA, { recursive: true, force: true });
});

function bodyOf(method, p) {
  const r = requests.filter((x) => x.method === method && x.path === p).pop();
  return r ? r.body : "";
}

function post(extra = {}) {
  return { id: 1, text: "Xin chào", angle: "", image: "", video: "", parts: [], spoiler: 0, ...extra };
}

test("registry có đủ 13 nền tảng và đánh dấu nhu cầu media", () => {
  const s = platforms.platformStatus();
  assert.deepEqual(Object.keys(s), [
    "threads", "facebook", "instagram", "x", "linkedin", "pinterest",
    "youtube", "tiktok", "telegram", "discord", "mastodon", "bluesky", "webhook",
  ]);
  assert.equal(s.youtube.need, "video");
  assert.equal(s.tiktok.need, "video");
  assert.equal(s.instagram.need, "media");
  assert.equal(s.pinterest.need, "image");
  assert.equal(s.x.need, "");
  assert.equal(s.facebook.configured, true);
  assert.equal(s.telegram.configured, true);
  assert.equal(s.discord.configured, true);
  assert.equal(s.mastodon.configured, true);
  assert.equal(s.bluesky.configured, true);
  assert.equal(s.webhook.configured, true);
});

test("checkTargets chặn thiếu media và vượt giới hạn ký tự", () => {
  const missing = platforms.checkTargets(["instagram", "pinterest"], { text: "abc", imageCount: 0, video: "" });
  assert.equal(missing.length, 2);
  assert.ok(missing.some((e) => e.includes("Instagram")));
  assert.ok(missing.some((e) => e.includes("Pinterest")));

  assert.deepEqual(platforms.checkTargets(["pinterest"], { imageCount: 1, text: "abc" }), []);
  assert.deepEqual(platforms.checkTargets(["instagram"], { imageCount: 1, text: "abc" }), []);
  assert.ok(platforms.checkTargets(["linkedin"], { text: "a".repeat(3001) }).some((e) => e.includes("LinkedIn")));
  assert.deepEqual(platforms.checkTargets(["linkedin"], { text: "a".repeat(3000) }), []);
  assert.deepEqual(platforms.checkTargets(["x", "bluesky", "telegram", "discord", "mastodon"], { text: "Ngắn" }), []);
});

test("Facebook đăng chữ qua Graph API", async () => {
  const r = await platforms.publish("facebook", post());
  assert.equal(r.id, "fb-1");
  assert.match(bodyOf("POST", "/graph/v27.0/page-1/feed"), /message=Xin\+ch%C3%A0o/);
});

test("X đăng tweet và trả link", async () => {
  const r = await platforms.publish("x", post());
  assert.equal(r.id, "tweet-1");
  assert.equal(r.permalink, "https://x.com/i/web/status/tweet-1");
  assert.match(bodyOf("POST", "/x/2/tweets"), /Xin chào/);
});

test("LinkedIn đăng bài qua Posts API", async () => {
  const r = await platforms.publish("linkedin", post({ text: "Xin chào #test" }));
  assert.equal(r.id, "urn:li:share:1");
  assert.match(r.permalink, /linkedin\.com\/feed\/update\/urn:li:share:1/);
  const body = JSON.parse(bodyOf("POST", "/linkedin/rest/posts"));
  assert.equal(body.author, "urn:li:person:person-1");
  assert.equal(body.commentary, "Xin chào \\#test");
});

test("Pinterest tạo Pin từ ảnh có sẵn", async () => {
  const r = await platforms.publish("pinterest", post({ text: "Tiêu đề\nMô tả", image: "test.jpg" }));
  assert.equal(r.id, "pin-1");
  const body = JSON.parse(bodyOf("POST", "/pinterest/v5/pins"));
  assert.equal(body.board_id, "board-1");
  assert.equal(body.title, "Tiêu đề");
  assert.equal(body.media_source.source_type, "image_url");
  assert.equal(body.media_source.url, "https://example.test/test.jpg");
});

test("Telegram gửi tin nhắn và trả link kênh", async () => {
  const r = await platforms.publish("telegram", post());
  assert.equal(r.id, "42");
  assert.equal(r.permalink, "https://t.me/testchan/42");
  assert.match(bodyOf("POST", "/telegram/bot123:abc/sendMessage"), /"chat_id":"@testchan"/);
});

test("Discord gửi qua webhook và ghép link kênh", async () => {
  const r = await platforms.publish("discord", post());
  assert.equal(r.id, "msg-1");
  assert.equal(r.permalink, "https://discord.com/channels/guild-1/chan-1/msg-1");
  assert.match(bodyOf("POST", "/discord-hook"), /"content":"Xin chào"/);
});

test("Mastodon đăng status chữ", async () => {
  const r = await platforms.publish("mastodon", post());
  assert.equal(r.id, "status-1");
  assert.equal(r.permalink, "https://mastodon.test/@test/1");
  const body = JSON.parse(bodyOf("POST", "/mastodon/api/v1/statuses"));
  assert.equal(body.status, "Xin chào");
  assert.equal(body.visibility, "public");
});

test("Bluesky tạo record và trả link bsky.app", async () => {
  const r = await platforms.publish("bluesky", post());
  assert.match(r.id, /^at:\/\//);
  assert.equal(r.permalink, "https://bsky.app/profile/test.bsky.social/post/abc");
  const body = JSON.parse(bodyOf("POST", "/bsky/xrpc/com.atproto.repo.createRecord"));
  assert.equal(body.record.text, "Xin chào");
  assert.equal(body.record.$type, "app.bsky.feed.post");
});

test("Webhook gửi JSON có chữ ký HMAC", async () => {
  const r = await platforms.publish("webhook", post());
  assert.equal(r.id, "evt-1");
  assert.equal(r.permalink, "https://hooks.test/evt-1");
  const req = requests.filter((x) => x.method === "POST" && x.path === "/webhook").pop();
  const expected = "sha256=" + crypto.createHmac("sha256", "shh").update(req.body).digest("hex");
  assert.equal(req.headers["x-threads-studio-signature"], expected);
  const payload = JSON.parse(req.body);
  assert.equal(payload.event, "post.publish");
  assert.equal(payload.platform, "webhook");
  assert.equal(payload.text, "Xin chào");
});

test("cấu hình kênh lưu file, che bí mật và xoá được", () => {
  const pc = require("../lib/platformConfig");
  pc.save("telegram", { bot_token: "999:secret", chat_id: "-100123" });
  const view = () => pc.getMasked().telegram.fields;
  const token = view().find((f) => f.key === "bot_token");
  assert.equal(token.value, "");
  assert.equal(token.set, true);
  assert.equal(view().find((f) => f.key === "chat_id").value, "-100123");
  assert.throws(() => pc.save("x", { token_json: "không phải json" }), /JSON/);
  assert.throws(() => pc.save("discord", { webhook_url: "ftp://x" }), /http/);
  pc.clear("telegram");
  assert.equal(view().every((f) => !f.set), true);
});

test("nhiều tài khoản nền tảng: lưu, che bí mật và chọn tài khoản khi đăng", async () => {
  const accounts = require("../lib/platformAccounts");
  const acc = accounts.save("telegram", {
    label: "Kênh phụ",
    fields: { bot_token: "123:abc", chat_id: "@acct" },
  });
  assert.equal(acc.ready, true);
  assert.equal(acc.missing.length, 0);

  const listed = accounts.list("telegram").find((a) => a.id === acc.id);
  assert.equal(listed.label, "Kênh phụ");
  const token = listed.fields.find((f) => f.key === "bot_token");
  assert.equal(token.value, "");
  assert.equal(token.set, true);
  assert.deepEqual(accounts.problems("telegram", acc.id), []);

  const updated = accounts.save("telegram", {
    id: acc.id, platform: "telegram", label: "Kênh phụ 2", fields: { chat_id: "@acct2" },
  });
  assert.equal(updated.ready, true, "cập nhật chỉ chat_id vẫn giữ bot_token cũ");

  const info = core.db().run(
    "INSERT INTO posts (text, image, video, targets, target_accounts, status, created_at, account_id) " +
    "VALUES (?,?,?,?,?,?,?,?)",
    ["Xin chào", "", "", "telegram", JSON.stringify({ telegram: acc.id }), "approved", core.now(), 1]
  );
  const r = await core.publishPlatform({
    id: Number(info.lastInsertRowid),
    text: "Xin chào",
    image: "",
    video: "",
    target_accounts: JSON.stringify({ telegram: acc.id }),
  }, "telegram");
  assert.equal(r.id, "42");
  const req = requests.filter((x) => x.method === "POST" && x.path === "/telegram/bot123:abc/sendMessage").pop();
  assert.match(req.body, /"chat_id":"@acct2"/);

  accounts.save("telegram", { id: acc.id, platform: "telegram", enabled: false, fields: {} });
  assert.ok(accounts.problems("telegram", acc.id).some((e) => e.includes("đang tắt")));

  accounts.remove(acc.id);
  assert.equal(accounts.list("telegram").some((a) => a.id === acc.id), false);
});
