#!/usr/bin/env node
"use strict";

/**
 * Threads Studio - bản web Node.js chạy nội bộ.
 *
 *   node cli.js                    # mở web tại http://127.0.0.1:5050
 *   node cli.js --port 8080        # đổi cổng
 *   node cli.js --auth youtube     # cấp quyền YouTube
 *   node cli.js --auth tiktok      # cấp quyền TikTok (thêm --manual nếu redirect không phải localhost)
 */

const path = require("node:path");
const pkg = require("./package.json");

function usage() {
  console.log(`Threads Studio ${pkg.version} (Node.js)

Cách dùng:
  node cli.js [tùy chọn]

Tùy chọn:
  --port <số>           Cổng web (mặc định 5050, hoặc biến môi trường PORT)
  --host <địa chỉ>      Địa chỉ bind (mặc định 127.0.0.1; muốn máy khác trong LAN vào thì dùng 0.0.0.0)
  --data-dir <path>     Thư mục dữ liệu (mặc định <repo>/data; đặt trỏ tới tool để dùng chung dữ liệu bản Python)
  --auth <kênh>         Cấp quyền/kiểm tra: youtube, tiktok, x, linkedin, pinterest,
                        instagram, telegram, discord, mastodon, bluesky, webhook
  --auth-port <số>      Cổng nhận callback (8765 YouTube, 8766 TikTok, 8767 X, 8768 LinkedIn, 8769 Pinterest)
  --client-secret <f>   (YouTube) file OAuth client JSON, mặc định youtube_client_secret.json trong thư mục dữ liệu
  --redirect-uri <url>  Redirect URI đã đăng ký trong app (TikTok/X/LinkedIn/Pinterest)
  --board-id <id>       (Pinterest) chọn board đăng bài, bỏ qua bước chọn tương tác
  --chat-id <id>        (Telegram) chat ID hoặc @username kênh
  --manual              Dán URL callback thủ công khi cấp quyền
  --no-scheduler        Không chạy lịch tự đăng kèm web
  --scheduler-interval <phút>  Khoảng cách kiểm tra lịch (mặc định 5)
  --no-browser          Không tự mở trình duyệt
  -v, --version         In phiên bản
  -h, --help            In trợ giúp

Dữ liệu (data.db, token.txt, imgbb_key.txt, kho_anh, kho_video và file cấu hình
từng nền tảng như fb_token.txt, x_token.json, telegram_bot_token.txt...) nằm trong --data-dir.`);
}

const AUTH_PLATFORMS = [
  "youtube", "tiktok", "x", "linkedin", "pinterest",
  "instagram", "telegram", "discord", "mastodon", "bluesky", "webhook",
];

function parseArgs(argv) {
  const out = {
    port: process.env.PORT || "5050",
    host: "",
    dataDir: "",
    noBrowser: false,
    auth: "",
    authPort: "",
    clientSecret: "",
    redirectUri: "",
    boardId: "",
    chatId: "",
    manual: false,
    noScheduler: false,
    schedulerInterval: 5,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = a.includes("=") ? a.slice(a.indexOf("=") + 1) : argv[++i];
      if (!v) throw new Error(`Thiếu giá trị cho ${a.split("=")[0]}`);
      return v;
    };
    if (a === "-h" || a === "--help") {
      usage();
      process.exit(0);
    } else if (a === "-v" || a === "--version") {
      console.log(pkg.version);
      process.exit(0);
    } else if (a === "--no-browser") {
      out.noBrowser = true;
    } else if (a === "--manual") {
      out.manual = true;
    } else if (a === "--no-scheduler") {
      out.noScheduler = true;
    } else if (a === "--scheduler-interval" || a.startsWith("--scheduler-interval=")) {
      out.schedulerInterval = Number(value());
    } else if (a === "--auth" || a.startsWith("--auth=")) {
      const v = value();
      if (!AUTH_PLATFORMS.includes(v)) throw new Error("--auth chỉ nhận: " + AUTH_PLATFORMS.join(", "));
      out.auth = v;
    } else if (a === "--port" || a.startsWith("--port=")) {
      out.port = value();
    } else if (a === "--host" || a.startsWith("--host=")) {
      out.host = value();
    } else if (a === "--data-dir" || a.startsWith("--data-dir=")) {
      out.dataDir = value();
    } else if (a === "--auth-port" || a.startsWith("--auth-port=")) {
      out.authPort = value();
    } else if (a === "--client-secret" || a.startsWith("--client-secret=")) {
      out.clientSecret = value();
    } else if (a === "--redirect-uri" || a.startsWith("--redirect-uri=")) {
      out.redirectUri = value();
    } else if (a === "--board-id" || a.startsWith("--board-id=")) {
      out.boardId = value();
    } else if (a === "--chat-id" || a.startsWith("--chat-id=")) {
      out.chatId = value();
    } else {
      throw new Error(`Tùy chọn không hợp lệ: ${a}`);
    }
  }
  const port = Number(out.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("--port phải là số từ 1 đến 65535");
  if (out.authPort) {
    const ap = Number(out.authPort);
    if (!Number.isInteger(ap) || ap < 1 || ap > 65535) throw new Error("--auth-port phải là số từ 1 đến 65535");
    out.authPort = ap;
  }
  if (!Number.isFinite(out.schedulerInterval) || out.schedulerInterval < 1) {
    throw new Error("--scheduler-interval phải là số phút từ 1 trở lên");
  }
  return out;
}

async function main() {
  require("./lib/env").loadEnv();
  const opts = parseArgs(process.argv.slice(2));
  if (opts.dataDir) process.env.THREADS_STUDIO_DATA_DIR = path.resolve(opts.dataDir);
  if (opts.host) process.env.HOST = opts.host;
  process.env.PORT = String(Number(opts.port));

  // core đọc biến môi trường lúc require, nên phải set xong mới require.
  const core = require("./lib/core");

  if (opts.auth) {
    const auth = require("./lib/auth");
    const defaultPorts = { youtube: 8765, tiktok: 8766, x: 8767, linkedin: 8768, pinterest: 8769 };
    const port = opts.authPort || defaultPorts[opts.auth];
    const oauth = {
      port,
      redirectUri: opts.redirectUri,
      manual: opts.manual,
      noBrowser: opts.noBrowser,
    };
    if (opts.auth === "youtube") {
      await auth.youtubeAuth({
        port: port || 8765,
        clientSecret: opts.clientSecret || path.join(core.DATA_DIR, "youtube_client_secret.json"),
        noBrowser: opts.noBrowser,
      });
    } else if (opts.auth === "tiktok") {
      await auth.tiktokAuth(oauth);
    } else if (opts.auth === "x") {
      await auth.xAuth(oauth);
    } else if (opts.auth === "linkedin") {
      await auth.linkedinAuth(oauth);
    } else if (opts.auth === "pinterest") {
      await auth.pinterestAuth({ ...oauth, boardId: opts.boardId });
    } else if (opts.auth === "instagram") {
      await auth.instagramAuth();
    } else if (opts.auth === "telegram") {
      await auth.telegramAuth({ chatId: opts.chatId });
    } else if (opts.auth === "discord") {
      await auth.discordAuth();
    } else if (opts.auth === "mastodon") {
      await auth.mastodonAuth();
    } else if (opts.auth === "bluesky") {
      await auth.blueskyAuth();
    } else if (opts.auth === "webhook") {
      await auth.webhookAuth();
    }
    return;
  }

  const { start } = require("./server");
  start({
    host: opts.host || process.env.HOST || "127.0.0.1",
    port: Number(opts.port),
    noBrowser: opts.noBrowser,
  });
  if (!opts.noScheduler) {
    const { startLoop } = require("./lib/scheduler");
    startLoop(opts.schedulerInterval);
  }
}

main().catch((e) => {
  console.error("Lỗi: " + e.message);
  process.exit(1);
});
