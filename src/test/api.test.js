"use strict";

/**
 * Test API HTTP của bản Node (Express) qua mock Threads.
 * Chạy: npm test (không gọi Internet, không cần token thật).
 */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, after } = require("node:test");
const sharp = require("sharp");

const helpers = require("./helpers");

let DATA;
let mock;
let core;
let server;
let BASE;
let accountId = 0;
let uploadedImage = "";
let uploadedVideo = "";
let publishedPost = 0;
let draftWithImage = 0;

before(async () => {
  DATA = helpers.makeDataDir("ts-api-");
  process.env.THREADS_STUDIO_DATA_DIR = DATA;
  process.env.THREADS_STUDIO_CAPTION_FILE = path.join(DATA, "caption.md");
  process.env.THREADS_WAIT_MS = "0";
  process.env.THREADS_POLL_MS = "10";
  process.env.THREADS_BANK_MAX_USES = "3";
  process.env.THREADS_BANK_COOLDOWN_DAYS = "0";
  mock = await helpers.startMockThreads();
  process.env.THREADS_API_BASE = mock.base + "/v1.0";
  core = require("../lib/core");
  const { start } = require("../server");
  server = start({ host: "127.0.0.1", port: 0, noBrowser: true });
  await new Promise((resolve) => {
    if (server.listening) resolve();
    else server.once("listening", resolve);
  });
  BASE = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  try { core.closeDb(); } catch { /* ignore */ }
  if (mock) await mock.close();
  fs.rmSync(DATA, { recursive: true, force: true });
});

async function api(method, p, body, options = {}) {
  const init = { method };
  if (body !== undefined) {
    if (body instanceof FormData) init.body = body;
    else {
      init.body = JSON.stringify(body);
      init.headers = { "Content-Type": "application/json" };
    }
  }
  const res = await fetch(BASE + p, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, json, text, headers: res.headers };
}

test("trang chủ và trạng thái ban đầu", async () => {
  const page = await api("GET", "/");
  assert.equal(page.status, 200);
  assert.match(page.text, /Threads Studio/);
  assert.match(page.text, /rel="icon"/);
  assert.equal((await api("GET", "/favicon.ico")).status, 204);

  const s = await api("GET", "/api/state");
  assert.equal(s.status, 200);
  assert.equal(Object.keys(s.json.platforms).length, 13);
  assert.equal(s.json.max_images, 10);
  assert.equal(s.json.data_dir, DATA);
  assert.equal(s.json.bank_left, 2);
  assert.equal(s.json.bank_total, 2);
  assert.equal(s.json.bank_overused, false);
  assert.equal(s.json.secrets_allowed, true);
  assert.deepEqual(s.json.accounts, []);
  assert.ok(Array.isArray(s.json.platform_configs.telegram.fields));
  assert.ok(Array.isArray(s.json.platform_accounts));
});

test("thêm tài khoản Threads, chặn trùng và cập nhật cài đặt", async () => {
  const created = await api("POST", "/api/accounts", { label: "Tài khoản API", token: "good-token" });
  assert.equal(created.status, 200);
  accountId = created.json.id;
  assert.ok(accountId > 0);

  const dup = await api("POST", "/api/accounts", { label: "Trùng", token: "good-token" });
  assert.equal(dup.status, 400);
  assert.match(dup.json.error, /đã có trong tool/);

  const list = await api("GET", "/api/accounts");
  const acc = list.json.accounts.find((a) => a.id === accountId);
  assert.equal(acc.username, "tester");
  assert.equal(acc.token, undefined, "không trả token ra API trạng thái");

  const secrets = await api("GET", "/api/secrets");
  assert.equal(secrets.status, 200);
  assert.equal(secrets.json.accounts[accountId], "good-token", "chỉ trả token khi gọi API xem thông tin");

  const bad = await api("PUT", `/api/accounts/${accountId}`, { post_windows: "sai" });
  assert.equal(bad.status, 400);
  const badSlots = await api("PUT", `/api/accounts/${accountId}`, { auto_slots: "25:00" });
  assert.equal(badSlots.status, 400);

  const updated = await api("PUT", `/api/accounts/${accountId}`, {
    label: "Tài khoản API 2", post_windows: "00:00-23:59", auto_slots: "20:00,08:00,12:30",
    topic_tag: "#CapCut", first_comment: "Nhóm miễn phí: https://zalo.me/g/test", auto_targets: "threads|facebook",
  });
  assert.equal(updated.status, 200);
  const after = (await api("GET", "/api/accounts")).json.accounts.find((a) => a.id === accountId);
  assert.equal(after.label, "Tài khoản API 2");
  assert.equal(after.auto_slots, "08:00,12:30,20:00");
  assert.equal(after.topic_tag, "CapCut");
  assert.equal(after.auto_targets, "threads|facebook");

  const badSettings = await api("PUT", "/api/settings", { account_id: accountId, per_day: 0 });
  assert.equal(badSettings.status, 400);
  const settings = await api("PUT", "/api/settings", {
    account_id: accountId, per_hour: 5, per_day: 50, min_gap: 0, auto_mode: 1,
    auto_targets: ["threads", "telegram"],
  });
  assert.equal(settings.status, 200);
  assert.equal(settings.json.auto_targets, "threads|telegram");
  const got = await api("GET", `/api/settings?account_id=${accountId}`);
  assert.equal(got.json.per_hour, 5);
  assert.equal(got.json.auto_mode, 1);
  assert.equal(got.json.auto_targets, "threads|telegram");
});

test("ghép caption, kho caption và kiểm tra bài", async () => {
  const gen = await api("POST", "/api/generate", { style: "Khoe ngắn" });
  assert.equal(gen.status, 200);
  assert.equal(gen.json.angle, "Khoe ngắn");
  assert.deepEqual(core.problems(gen.json.text), []);

  const bank = await api("POST", "/api/bank");
  assert.equal(bank.status, 200);
  assert.match(bank.json.angle, /^#1/);

  const check = await api("POST", "/api/check", {
    text: 'Bài chính sạch sẽ\n---\nPhần hai cũng sạch sẽ, không viết tắt.',
    images: [],
    targets: ["threads", "instagram"],
    video: "",
  });
  assert.equal(check.status, 200);
  assert.equal(check.json.parts, 1);
  assert.ok(check.json.problems.some((e) => e.includes("Instagram cần")));

  const bait = await api("POST", "/api/check", { text: 'Bình luận "MẪU" nha', targets: ["threads"] });
  assert.ok(bait.json.problems.some((e) => e.includes("kêu gọi")));
});

test("kho caption hết thì dùng lại bài cũ, không lỗi", async () => {
  for (const c of core.loadBank()) helpers.seedPost(core, { text: c.text, account_id: accountId, status: "draft" });
  const state = await api("GET", "/api/state");
  assert.equal(state.json.bank_left, 0);
  assert.equal(state.json.bank_total, 2);
  const r = await api("POST", "/api/bank");
  assert.equal(r.status, 200);
  assert.equal(r.json.recycled, true);
  assert.ok(r.json.text);

  for (const c of core.loadBank()) {
    for (let i = 0; i < 2; i++) helpers.seedPost(core, { text: c.text, account_id: accountId, status: "draft" });
  }
  const over = await api("POST", "/api/bank");
  assert.equal(over.status, 200);
  assert.equal(over.json.empty, true);
  assert.equal(over.json.overused, true);
  assert.match(over.json.error, /quá nhiều/);
  const stateOver = await api("GET", "/api/state");
  assert.equal(stateOver.json.bank_overused, true);
});

test("tải ảnh lên kho và chặn xoá ảnh đang gắn vào bài", async () => {
  const jpeg = await sharp({ create: { width: 32, height: 24, channels: 3, background: "#ff8800" } }).jpeg().toBuffer();
  const form = new FormData();
  form.append("files", new Blob([jpeg], { type: "image/jpeg" }), "ảnh test.jpg");
  const up = await api("POST", "/api/images", form);
  assert.equal(up.status, 200, up.text);
  assert.equal(up.json.saved.length, 1);
  uploadedImage = up.json.saved[0];
  assert.match(uploadedImage, /\.jpg$/);

  const state = await api("GET", "/api/state");
  assert.ok(state.json.images.some((i) => i.name === uploadedImage));

  const bad = new FormData();
  bad.append("files", new Blob(["không phải ảnh"], { type: "text/plain" }), "file.txt");
  const refused = await api("POST", "/api/images", bad);
  assert.equal(refused.status, 400);

  const created = await api("POST", "/api/posts", {
    text: "Bài nháp có gắn ảnh để thử chặn xoá ảnh.",
    images: [uploadedImage],
    targets: ["threads"],
    account_id: accountId,
    status: "draft",
  });
  assert.equal(created.status, 200);
  draftWithImage = created.json.id;

  const del = await api("DELETE", `/api/images/${encodeURIComponent(uploadedImage)}`);
  assert.equal(del.status, 400);
  assert.match(del.json.error, /đang được gắn vào bài chưa đăng/);

  await api("DELETE", `/api/posts/${draftWithImage}`);
});

test("tải video lên kho và xoá được", async () => {
  const form = new FormData();
  form.append("files", new Blob([Buffer.from("fake-mp4")], { type: "video/mp4" }), "clip thử.mp4");
  const up = await api("POST", "/api/videos", form);
  assert.equal(up.status, 200, up.text);
  uploadedVideo = up.json.saved[0];
  let state = await api("GET", "/api/state");
  assert.ok(state.json.videos.some((v) => v.name === uploadedVideo));

  const del = await api("DELETE", `/api/videos/${encodeURIComponent(uploadedVideo)}`);
  assert.equal(del.status, 200);
  state = await api("GET", "/api/state");
  assert.equal(state.json.videos.some((v) => v.name === uploadedVideo), false);
});

test("tạo, duyệt, sửa và đăng bài nhiều phần lên Threads", async () => {
  const created = await api("POST", "/api/posts", {
    text: "Phần chính của bài API.\n---\nPhần trả lời thứ nhất.\n---\nPhần trả lời thứ hai.",
    images: [],
    targets: ["threads"],
    video: "",
    spoiler: false,
    account_id: accountId,
    status: "draft",
  });
  assert.equal(created.status, 200, created.text);
  publishedPost = created.json.id;

  let state = await api("GET", "/api/state");
  let p = state.json.posts.find((x) => x.id === publishedPost);
  assert.equal(p.parts.length, 2);
  assert.deepEqual(p.targets, ["threads"]);
  assert.equal(p.status, "draft");

  const badApprove = await api("PUT", `/api/posts/${publishedPost}`, {
    text: 'Bình luận "MẪU" nha', status: "approved",
  });
  assert.equal(badApprove.status, 400);

  const edited = await api("PUT", `/api/posts/${publishedPost}`, {
    text: "Phần chính đã sửa cho bài API.\n---\nPhần trả lời đã sửa.",
    status: "approved",
  });
  assert.equal(edited.status, 200, edited.text);

  state = await api("GET", "/api/state");
  p = state.json.posts.find((x) => x.id === publishedPost);
  assert.equal(p.status, "approved");
  assert.equal(p.parts.length, 1);
  assert.match(p.text, /đã sửa/);

  const pub = await api("POST", `/api/posts/${publishedPost}/publish`);
  assert.equal(pub.status, 200, pub.text);
  assert.equal(pub.json.results.threads.ok, true);
  assert.match(pub.json.results.threads.permalink, /threads\.net/);

  const again = await api("POST", `/api/posts/${publishedPost}/publish`);
  assert.equal(again.status, 200);
  assert.equal(again.json.results.threads.skipped, true);

  state = await api("GET", "/api/state");
  p = state.json.posts.find((x) => x.id === publishedPost);
  assert.equal(p.status, "posted");
  assert.ok(p.posted_at);
});

test("cập nhật số liệu bài đã đăng", async () => {
  const r = await api("POST", "/api/metrics", { account_id: accountId });
  assert.equal(r.status, 200);
  assert.ok(r.json.updated >= 1);
  const state = await api("GET", "/api/state");
  const p = state.json.posts.find((x) => x.id === publishedPost);
  assert.equal(p.views, 1200);
  assert.equal(p.likes, 45);
});

test("lưu và xoá cấu hình kênh, không trả lại giá trị bí mật", async () => {
  const saved = await api("PUT", "/api/platform-config/telegram", {
    bot_token: "123:secret", chat_id: "@kenh_test",
  });
  assert.equal(saved.status, 200);
  const token = saved.json.configs.telegram.fields.find((f) => f.key === "bot_token");
  assert.equal(token.set, true);
  assert.equal(token.value, "");
  assert.equal(saved.json.configs.telegram.fields.find((f) => f.key === "chat_id").value, "@kenh_test");

  const state = await api("GET", "/api/state");
  assert.equal(state.json.platforms.telegram.configured, true);

  const secrets = await api("GET", "/api/secrets");
  assert.equal(secrets.json.platform_configs.telegram.bot_token, "123:secret");
  assert.equal(secrets.json.platform_configs.telegram.chat_id, "@kenh_test");

  const bad = await api("PUT", "/api/platform-config/discord", { webhook_url: "ftp://nope" });
  assert.equal(bad.status, 400);

  const cleared = await api("DELETE", "/api/platform-config/telegram");
  assert.equal(cleared.status, 200);
  assert.equal(cleared.json.configs.telegram.fields.every((f) => !f.set), true);
});

test("nhiều tài khoản kênh: thêm, sửa, che bí mật và xoá", async () => {
  const created = await api("POST", "/api/platform-accounts", {
    platform: "telegram", label: "Bot phụ", enabled: true,
    fields: { bot_token: "9:secret", chat_id: "@phu" },
  });
  assert.equal(created.status, 200, created.text);
  const acc = created.json.account;
  assert.equal(acc.ready, true);
  assert.equal(acc.fields.find((f) => f.key === "bot_token").value, "");

  const updated = await api("PUT", `/api/platform-accounts/${acc.id}`, {
    platform: "telegram", label: "Bot phụ 2", enabled: true, fields: { chat_id: "@phu2" },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.json.account.label, "Bot phụ 2");
  assert.equal(updated.json.account.ready, true);

  const list = await api("GET", "/api/platform-accounts?platform=telegram");
  assert.ok(list.json.accounts.some((a) => a.id === acc.id));

  const secrets = await api("GET", "/api/secrets");
  assert.equal(secrets.json.platform_accounts[acc.id].bot_token, "9:secret");
  assert.equal(secrets.json.platform_accounts[acc.id].chat_id, "@phu2");

  const del = await api("DELETE", `/api/platform-accounts/${acc.id}`);
  assert.equal(del.status, 200);
  assert.equal((await api("GET", "/api/platform-accounts?platform=telegram")).json.accounts.some((a) => a.id === acc.id), false);
});

test("xoá bài: bài đã đăng được giữ lại, bài nháp xoá được", async () => {
  const delPosted = await api("DELETE", `/api/posts/${publishedPost}`);
  assert.equal(delPosted.status, 200);
  let state = await api("GET", "/api/state");
  assert.ok(state.json.posts.some((p) => p.id === publishedPost));

  const draft = await api("POST", "/api/posts", {
    text: "Bài nháp để xoá.", targets: ["threads"], account_id: accountId, status: "draft",
  });
  const delDraft = await api("DELETE", `/api/posts/${draft.json.id}`);
  assert.equal(delDraft.status, 200);
  state = await api("GET", "/api/state");
  assert.equal(state.json.posts.some((p) => p.id === draft.json.id), false);
});

test("API nền tảng và dữ liệu trả về đủ 13 kênh", async () => {
  const r = await api("GET", "/api/platforms");
  assert.equal(r.status, 200);
  assert.equal(Object.keys(r.json.platforms).length, 13);
  assert.equal(r.json.data_dir, DATA);
  assert.equal(r.json.platforms.youtube.need, "video");
  assert.equal(r.json.platforms.instagram.need, "media");
});
