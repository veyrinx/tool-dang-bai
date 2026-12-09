"use strict";

/**
 * Test lõi bản Node: luật caption, giờ đăng, tài khoản, sinh bài và đăng Threads qua API giả.
 * Chạy: npm test (không gọi Internet, không cần token thật).
 */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, before, after } = require("node:test");

const helpers = require("./helpers");

let DATA;
let mock;
let core;
let gen;

before(async () => {
  DATA = helpers.makeDataDir("ts-core-");
  process.env.THREADS_STUDIO_DATA_DIR = DATA;
  process.env.THREADS_STUDIO_CAPTION_FILE = path.join(DATA, "caption.md");
  process.env.THREADS_WAIT_MS = "0";
  process.env.THREADS_POLL_MS = "10";
  process.env.THREADS_BANK_MAX_USES = "3";
  process.env.THREADS_BANK_COOLDOWN_DAYS = "0";
  mock = await helpers.startMockThreads();
  process.env.THREADS_API_BASE = mock.base + "/v1.0";
  process.env.LITTERBOX_URL = mock.base + "/litterbox";
  core = require("../lib/core");
  gen = require("../lib/generator");
});

after(async () => {
  try { core.closeDb(); } catch { /* ignore */ }
  if (mock) await mock.close();
  fs.rmSync(DATA, { recursive: true, force: true });
});

function account(extra = {}) {
  return helpers.seedAccount(core, extra);
}

function post(extra = {}) {
  return helpers.seedPost(core, extra);
}

test("luật caption: câu kêu gọi, viết tắt, emoji, số tiền, giới hạn ký tự", () => {
  assert.ok(core.problems('Bình luận "MẪU" để nhận link').some((e) => e.includes("kêu gọi")));
  assert.ok(core.problems("mn ơi vào xem nha").some((e) => e.includes("viết tắt")));
  assert.ok(core.problems("Chào mọi người 😀").some((e) => e.includes("emoji")));
  assert.ok(core.problems("Tháng này kiếm 5 triệu").some((e) => e.includes("thu nhập")));
  assert.equal(core.problems("Tháng này kiếm 5 triệu", true).some((e) => e.includes("thu nhập")), false);
  assert.ok(core.problems("a".repeat(501)).some((e) => e.includes("500")));
  assert.ok(core.problems("điền chỗ này [tên]").some((e) => e.includes("chỗ trống")));
  assert.deepEqual(core.problems("Bài sạch, không viết tắt, không emoji, không số tiền."), []);
});

test("chuẩn hoá viết tắt và thay câu kêu gọi ổn định theo seed", () => {
  assert.equal(core.normalizeText("mn ơi cmt cho mình"), "mọi người ơi bình luận cho mình");
  assert.equal(core.normalizeText("Ko sao đâu"), "Không sao đâu");
  const raw = 'Bài viết hay\nBình luận "MẪU" để nhận link nha';
  const a = core.rewriteBait(raw, "seed-1");
  const b = core.rewriteBait(raw, "seed-1");
  assert.equal(a, b);
  assert.equal(/MẪU/.test(a), false);
  assert.ok(core.QUESTION_CTAS.includes(a.split("\n")[1]));
});

test("giờ đăng: khung qua nửa đêm, chuỗi rỗng là cả ngày, dữ liệu sai bị chặn", () => {
  assert.deepEqual(core.parseWindows("11:00-14:00,19:30-01:00"), [[660, 840], [1170, 60]]);
  assert.deepEqual(core.parseWindows(""), []);
  assert.throws(() => core.parseWindows("11h-14h"), /Giờ đăng không đúng/);
  assert.throws(() => core.parseWindows("25:00-26:00"), /Giờ đăng không đúng|không hợp lệ/);

  const acc = { post_windows: "11:00-14:00,19:30-01:00" };
  assert.equal(core.inPostWindow(acc, new Date("2026-12-09T12:00:00")), true);
  assert.equal(core.inPostWindow(acc, new Date("2026-12-09T20:00:00")), true);
  assert.equal(core.inPostWindow(acc, new Date("2026-12-09T00:30:00")), true);
  assert.equal(core.inPostWindow(acc, new Date("2026-12-09T15:00:00")), false);
  assert.equal(core.inPostWindow({ post_windows: "" }, new Date("2026-12-09T15:00:00")), true);
});

test("ngày tạm nghỉ tính tới hết ngày", () => {
  const when = new Date("2026-12-09T20:00:00");
  assert.equal(core.isPaused({ paused_until: "2026-12-09" }, when), true);
  assert.equal(core.isPaused({ paused_until: "2026-12-10" }, when), true);
  assert.equal(core.isPaused({ paused_until: "2026-12-08" }, when), false);
  assert.equal(core.isPaused({ paused_until: "" }, when), false);
});

test("chuẩn hoá nền tảng, tài khoản nền tảng và chuỗi bài", () => {
  assert.deepEqual(core.cleanTargets("threads|facebook|threads|la"), ["threads", "facebook"]);
  assert.deepEqual(core.cleanTargets([]), ["threads"]);
  assert.deepEqual(core.cleanTargetAccounts({ telegram: "3", threads: 9, x: "abc", facebook: 0 }), { telegram: 3 });
  assert.deepEqual(core.splitImages("a.jpg|b.jpg||c.jpg"), ["a.jpg", "b.jpg", "c.jpg"]);
  assert.deepEqual(core.splitParts(JSON.stringify(["phần 2", "", "phần 3"])), ["phần 2", "phần 3"]);
  assert.deepEqual(core.splitParts("không phải json"), []);
  assert.equal(core.firstLine("  Dòng đầu  \nDòng sau"), "dòng đầu");
});

test("kiểm tra nền tảng cần video/ảnh và tài khoản nền tảng hợp lệ", () => {
  let errs = core.targetProblems(["youtube"], "", [], "abc", {});
  assert.ok(errs.some((e) => e.includes("cần video")));
  errs = core.targetProblems(["youtube"], "missing.mp4", [], "abc", {});
  assert.ok(errs.some((e) => e.includes("không còn trong kho")));
  errs = core.targetProblems(["instagram"], "", [], "abc", {});
  assert.ok(errs.some((e) => e.includes("Instagram cần")));
  const accounts = require("../lib/platformAccounts");
  const saved = accounts.save("telegram", { label: "Kênh test", fields: { bot_token: "1:a", chat_id: "@x" } });
  errs = core.targetProblems(["telegram"], "", [], "abc", { telegram: 99999 });
  assert.ok(errs.length > 0);
  errs = core.targetProblems(["telegram"], "", [], "abc", { telegram: saved.id });
  assert.deepEqual(errs, []);
  accounts.remove(saved.id);
});

test("kho caption viết sẵn đọc được và không lặp bài đã dùng", () => {
  const bank = core.loadBank();
  assert.equal(bank.length, 2);
  for (const c of bank) assert.deepEqual(core.problems(c.text), []);
  const first = core.bankPick();
  assert.equal(first.title, bank[0].title);
  post({ text: first.text, status: "draft" });
  const second = core.bankPick();
  assert.equal(second.title, bank[1].title);
  post({ text: second.text, status: "draft" });
  const third = core.bankPick();
  assert.equal(third.recycled, true);
  assert.equal(third.title, bank[0].title, "dùng xong thì lấy lại bài cũ lâu nhất");
  assert.equal(core.bankPick({ maxUses: 1 }), null, "bài đã dùng đủ số lần thì không lấy lại nữa");
});

test("khung giờ tự đăng: mỗi khung tối đa 1 bài/ngày", () => {
  const aid = account({ label: "Khung giờ", auto_slots: "08:00,12:30,20:00" });
  assert.deepEqual(core.parseSlots("20:00, 08:00;12:30,08:00"), [480, 750, 1200]);
  assert.throws(() => core.parseSlots("24:00"), /không hợp lệ/);
  assert.throws(() => core.parseSlots("8h"), /không đúng dạng/);

  const early = core.slotState(core.getAccount(aid), new Date(2026, 11, 15, 7, 30));
  assert.equal(early.due, false);
  assert.equal(early.next, "08:00");

  const morning = core.slotState(core.getAccount(aid), new Date(2026, 11, 15, 8, 5));
  assert.equal(morning.due, true);
  assert.equal(morning.label, "08:00");

  post({ account_id: aid, status: "posted", text: "Bài đúng khung sáng.", created_at: "2026-12-15T08:05:00" });
  assert.equal(core.slotState(core.getAccount(aid), new Date(2026, 11, 15, 8, 30)).due, false);
  assert.equal(core.slotState(core.getAccount(aid), new Date(2026, 11, 15, 12, 31)).due, true);
});

test("sinh caption: mọi công thức đều ra bài đạt luật", () => {
  assert.deepEqual(gen.STYLES, [
    "Bài tuyển dài", "Khoe ngắn", "Tổng kết tuần", "Sai lầm, cho đến khi",
    "Quan điểm tranh cãi", "Hỏi ý kiến", "Chuỗi hướng dẫn",
  ]);
  for (const style of gen.STYLES) {
    for (let i = 0; i < 20; i++) {
      const r = gen.generate({ style });
      assert.ok(r, `không sinh được ${style}`);
      const [label, text, parts] = r;
      if (style === "Bài tuyển dài") assert.ok(Object.keys(gen.ANGLES).includes(label));
      else assert.equal(label, style);
      assert.deepEqual(core.problems(text), [], `${style}: ${text}`);
      assert.ok(text.length <= core.MAX_CHARS);
      for (const p of parts) assert.deepEqual(core.problems(p), [], `${style} phần: ${p}`);
      if (style === "Chuỗi hướng dẫn") assert.equal(parts.length, 5);
      else assert.equal(parts.length, 0);
    }
  }
});

test("tài khoản: mặc định, cập nhật hợp lệ và chặn dữ liệu sai", async () => {
  const aid = account({ label: "Tài khoản A" });
  const acc = core.getAccount(aid);
  assert.equal(acc.enabled, 1);
  assert.equal(acc.post_windows, "");
  assert.equal(acc.topic_tag, "");

  await core.updateAccount(aid, {
    label: "Tài khoản A2", enabled: false, topic_tag: "#CapCut.", post_windows: "11:00-14:00",
    paused_until: "2026-12-11", auto_targets: "threads|facebook|la",
  });
  const updated = core.getAccount(aid);
  assert.equal(updated.label, "Tài khoản A2");
  assert.equal(updated.enabled, 0);
  assert.equal(updated.topic_tag, "CapCut");
  assert.equal(updated.paused_until, "2026-12-11");
  assert.equal(updated.auto_targets, "threads|facebook");

  await assert.rejects(() => core.updateAccount(aid, { post_windows: "sai" }), /Giờ đăng/);
  await assert.rejects(() => core.updateAccount(aid, { first_comment: "x".repeat(501) }), /giới hạn/);
  await assert.rejects(() => core.updateAccount(aid, { paused_until: "11/12/2026" }), /năm-tháng-ngày/);

  await core.updateAccount(aid, { token: "good-token" });
  assert.equal(core.getAccount(aid).token, "good-token");
  await assert.rejects(() => core.updateAccount(aid, { token: "bad-token" }), /không phải @tester/);
});

test("giới hạn đăng theo giờ, theo ngày và khoảng cách tối thiểu", () => {
  const aid = account({ label: "Giới hạn ngày", per_day: 1, per_hour: 10, min_gap: 0 });
  post({ account_id: aid, status: "posted", created_at: core.now() });
  assert.throws(() => core.checkLimits(aid), /bài\/ngày/);

  const aid2 = account({ label: "Giới hạn giờ", per_hour: 1, per_day: 10, min_gap: 0 });
  post({ account_id: aid2, status: "posted", created_at: core.now() });
  assert.throws(() => core.checkLimits(aid2), /bài\/giờ/);

  const aid3 = account({ label: "Giới hạn gap", per_hour: 10, per_day: 10, min_gap: 10 });
  post({ account_id: aid3, status: "posted", created_at: core.now() });
  assert.throws(() => core.checkLimits(aid3), /cách ít nhất 10 phút/);
});

test("đăng Threads dạng chữ: lưu link, trạng thái và số liệu", async () => {
  const aid = account({ label: "Đăng chữ" });
  const pid = post({ account_id: aid, text: "Bài chữ sạch sẽ, không viết tắt và không emoji." });
  const permalink = await core.publishPost(pid);
  assert.match(permalink, /^https:\/\/threads\.net\/@tester\/post\/p\d+$/);
  const row = core.db().get("SELECT status, thread_id, permalink FROM posts WHERE id=?", [pid]);
  assert.equal(row.status, "posted");
  assert.equal(row.permalink, permalink);
  assert.match(row.thread_id, /^p\d+$/);
  const create = mock.requests.filter((r) => r.method === "POST" && /\/threads$/.test(r.path) && r.form.media_type === "TEXT").pop();
  assert.equal(create.form.text, "Bài chữ sạch sẽ, không viết tắt và không emoji.");

  const n = await core.refreshMetrics(aid);
  assert.equal(n, 1);
  const metrics = core.db().get("SELECT views, likes, replies, reposts, quotes, metrics_at FROM posts WHERE id=?", [pid]);
  assert.equal(metrics.views, 1200);
  assert.equal(metrics.likes, 45);
  assert.equal(metrics.replies, 7);
  assert.ok(metrics.metrics_at);
});

test("đăng Threads 1 ảnh: gửi ảnh, thẻ chủ đề và làm mờ", async () => {
  const aid = account({ label: "Đăng ảnh", topic_tag: "CapCut" });
  helpers.seedImage(core, "mot.jpg", "https://img.test/mot.jpg");
  const pid = post({ account_id: aid, image: "mot.jpg", spoiler: 1, text: "Ảnh làm mờ để người xem tò mò bấm vào." });
  await core.publishPost(pid);
  const create = mock.requests.filter((r) => r.method === "POST" && /\/threads$/.test(r.path)).pop();
  assert.equal(create.form.media_type, "IMAGE");
  assert.equal(create.form.image_url, "https://img.test/mot.jpg");
  assert.equal(create.form.topic_tag, "CapCut");
  assert.equal(create.form.is_spoiler_media, "true");
});

test("đăng Threads album: tạo từng ảnh con rồi container CAROUSEL", async () => {
  const aid = account({ label: "Đăng album" });
  helpers.seedImage(core, "hai-1.jpg", "https://img.test/hai-1.jpg");
  helpers.seedImage(core, "hai-2.jpg", "https://img.test/hai-2.jpg");
  const pid = post({ account_id: aid, image: "hai-1.jpg|hai-2.jpg", text: "Album hai ảnh cho bài viết này nha." });
  const before = mock.requests.length;
  await core.publishPost(pid);
  const calls = mock.requests.slice(before).filter((r) => r.method === "POST" && /\/threads$/.test(r.path));
  const children = calls.filter((r) => r.form.is_carousel_item === "true");
  assert.equal(children.length, 2);
  const carousel = calls.find((r) => r.form.media_type === "CAROUSEL");
  assert.ok(carousel);
  assert.equal(carousel.form.children.split(",").length, 2);
});

test("đăng Threads: chuỗi bài trả lời nối tiếp và bình luận link đầu", async () => {
  const aid = account({ label: "Chuỗi bài", first_comment: "Nhóm hướng dẫn miễn phí: https://zalo.me/g/test" });
  const parts = ["Phần hai của chuỗi hướng dẫn.", "Phần ba của chuỗi hướng dẫn."];
  const pid = post({ account_id: aid, thread_parts: JSON.stringify(parts), text: "Phần một của chuỗi hướng dẫn." });
  const before = mock.requests.length;
  await core.publishPost(pid);
  const creates = mock.requests.slice(before)
    .filter((r) => r.method === "POST" && /\/threads$/.test(r.path) && r.form.media_type === "TEXT");
  assert.equal(creates.length, 4);
  assert.equal(creates[0].form.text, "Phần một của chuỗi hướng dẫn.");
  assert.equal(creates[0].form.reply_to_id, undefined);
  assert.equal(creates[1].form.text, parts[0]);
  assert.ok(creates[1].form.reply_to_id);
  assert.equal(creates[2].form.text, parts[1]);
  assert.notEqual(creates[2].form.reply_to_id, creates[1].form.reply_to_id);
  assert.equal(creates[3].form.text, "Nhóm hướng dẫn miễn phí: https://zalo.me/g/test");
});

test("Threads từ chối thẻ chủ đề thì đăng lại không kèm tham số phụ", async () => {
  const aid = account({ label: "Thẻ lỗi", topic_tag: "bad-tag" });
  mock.state.topicError = true;
  try {
    const pid = post({ account_id: aid, text: "Bài này thử thẻ chủ đề bị Threads từ chối." });
    const before = mock.requests.length;
    await core.publishPost(pid);
    const creates = mock.requests.slice(before).filter((r) => r.method === "POST" && /\/threads$/.test(r.path));
    assert.equal(creates.length, 2);
    assert.equal(creates[0].form.topic_tag, "bad-tag");
    assert.equal(creates[1].form.topic_tag, undefined);
  } finally {
    mock.state.topicError = false;
  }
});

test("đăng nhiều kênh: kênh lỗi được thử lại, kênh xong được bỏ qua", async () => {
  const aid = account({ label: "Nhiều kênh" });
  fs.writeFileSync(path.join(DATA, "webhook_url.txt"), mock.base + "/webhook\n");
  const pid = post({ account_id: aid, targets: "threads|webhook", text: "Bài đăng nhiều kênh qua webhook." });
  mock.state.webhookStatus = 500;
  let results = await core.publishPlatforms(pid);
  assert.equal(results.threads.ok, true);
  assert.equal(results.webhook.ok, false);
  assert.equal(core.db().get("SELECT status FROM posts WHERE id=?", [pid]).status, "failed");
  const threadsAfterFirst = mock.requests.filter((r) => r.method === "POST" && /threads_publish$/.test(r.path)).length;

  mock.state.webhookStatus = 200;
  results = await core.publishPlatforms(pid);
  assert.equal(results.threads.ok, true);
  assert.equal(results.threads.skipped, true);
  assert.equal(results.webhook.ok, true);
  assert.equal(core.db().get("SELECT status FROM posts WHERE id=?", [pid]).status, "posted");
  const threadsAfter = mock.requests.filter((r) => r.method === "POST" && /threads_publish$/.test(r.path)).length;
  assert.equal(threadsAfter, threadsAfterFirst, "không đăng lại Threads khi đã thành công");
});

test("lịch tự đăng lấy bài đã duyệt cũ nhất", async () => {
  const aid = account({ label: "Hàng chờ" });
  const first = post({ account_id: aid, text: "Bài duyệt cũ nhất của tài khoản này.", approved_at: "2026-01-01T10:00:00" });
  post({ account_id: aid, text: "Bài duyệt mới hơn của tài khoản này.", approved_at: "2026-01-02T10:00:00" });
  const r = await core.postNextApproved(aid);
  assert.equal(r[0], first);
  assert.match(r[1], /threads\.net/);
  assert.equal(core.db().get("SELECT status FROM posts WHERE id=?", [first]).status, "posted");
});

test("tự học công thức từ số liệu và tạo bài tự động đạt luật", () => {
  const aid = account({ label: "Tự học" });
  for (let i = 0; i < 6; i++) {
    post({
      account_id: aid, status: "posted", angle: "Khoe ngắn",
      created_at: core.now(),
    });
    core.db().run("UPDATE posts SET views=?, replies=? WHERE id=(SELECT MAX(id) FROM posts)", [5000 + i, 40]);
  }
  const weights = core.styleWeights(aid);
  assert.ok(Math.abs(Object.values(weights).reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.ok(weights["Khoe ngắn"] > weights["Bài tuyển dài"]);

  for (let i = 0; i < 5; i++) {
    const [angle, text, images, parts] = core.makeAutoPost(aid);
    assert.ok(angle.startsWith("Tự động – "));
    assert.deepEqual(core.problems(text), [], text);
    for (const p of parts) assert.deepEqual(core.problems(p), [], p);
    assert.ok(Array.isArray(images));
  }
});

test("tài khoản chưa có token: báo lỗi rõ, không tạo bài và không đánh dấu thất bại", async () => {
  const aid = account({ label: "Thiếu token", token: "", auto_mode: 1 });
  const count = core.db().get("SELECT COUNT(*) AS c FROM posts").c;
  await assert.rejects(() => core.autoPost(aid), /chưa có token/);
  assert.equal(core.db().get("SELECT COUNT(*) AS c FROM posts").c, count);

  const pid = post({ account_id: aid, text: "Bài chờ duyệt của tài khoản thiếu token." });
  await assert.rejects(() => core.publishPost(pid), /chưa có token/);
  assert.equal(core.db().get("SELECT status FROM posts WHERE id=?", [pid]).status, "approved");
});
