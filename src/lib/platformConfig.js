"use strict";

/**
 * Cấu hình từng nền tảng lưu trong thư mục dữ liệu, cho phép sửa ngay trên giao diện.
 * Giá trị bí mật chỉ trả về trạng thái "đã lưu", không trả về nội dung.
 */

const fs = require("node:fs");
const path = require("node:path");
const core = require("./core");

const FIELDS = {
  threads: [],
  facebook: [
    { key: "page_id", label: "Page ID", file: "fb_page_id.txt", placeholder: "Ví dụ 1234567890" },
    { key: "token", label: "Page access token", file: "fb_token.txt", secret: true, placeholder: "Dán Page access token dài hạn" },
  ],
  instagram: [
    { key: "ig_user_id", label: "Instagram User ID", file: "ig_user_id.txt", placeholder: "Để trống để tự dò từ Page ID" },
    { key: "ig_token", label: "Instagram token", file: "ig_token.txt", secret: true, placeholder: "Để trống nếu dùng fb_token.txt" },
  ],
  x: [
    { key: "client_id", label: "Client ID", file: "x_client_id.txt", placeholder: "OAuth 2.0 Client ID" },
    { key: "client_secret", label: "Client secret", file: "x_client_secret.txt", secret: true, placeholder: "OAuth 2.0 Client secret" },
    { key: "max_chars", label: "Số ký tự mỗi phần", file: "x_max_chars.txt", type: "number", min: 25, max: 25000, placeholder: "280" },
    { key: "token_json", label: "Token JSON (nâng cao)", file: "x_token.json", type: "json", secret: true, wide: true, placeholder: "Thường dùng node cli.js --auth x; chỉ dán JSON nếu đã có token." },
  ],
  linkedin: [
    { key: "client_id", label: "Client ID", file: "linkedin_client_id.txt", placeholder: "LinkedIn app Client ID" },
    { key: "client_secret", label: "Client secret", file: "linkedin_client_secret.txt", secret: true, placeholder: "LinkedIn app Client secret" },
    { key: "token_json", label: "Token JSON (nâng cao)", file: "linkedin_token.json", type: "json", secret: true, wide: true, placeholder: "Thường dùng node cli.js --auth linkedin; chỉ dán JSON nếu đã có token." },
  ],
  pinterest: [
    { key: "client_id", label: "Client ID", file: "pinterest_client_id.txt", placeholder: "Pinterest app Client ID" },
    { key: "client_secret", label: "Client secret", file: "pinterest_client_secret.txt", secret: true, placeholder: "Pinterest app Client secret" },
    { key: "board_id", label: "Board ID", file: "pinterest_board_id.txt", placeholder: "Chạy --auth pinterest để chọn board" },
    { key: "token_json", label: "Token JSON (nâng cao)", file: "pinterest_token.json", type: "json", secret: true, wide: true, placeholder: "Thường dùng node cli.js --auth pinterest; chỉ dán JSON nếu đã có token." },
  ],
  youtube: [
    { key: "client_secret_json", label: "Client secret JSON", file: "youtube_client_secret.json", type: "json", secret: true, wide: true, placeholder: "Dán nội dung file OAuth client Desktop tải từ Google Cloud." },
    { key: "token_json", label: "Token JSON (nâng cao)", file: "youtube_token.json", type: "json", secret: true, wide: true, placeholder: "Thường dùng node cli.js --auth youtube; chỉ dán JSON nếu đã có token." },
  ],
  tiktok: [
    { key: "client_key", label: "Client key", file: "tiktok_client_key.txt", placeholder: "TikTok app Client key" },
    { key: "client_secret", label: "Client secret", file: "tiktok_client_secret.txt", secret: true, placeholder: "TikTok app Client secret" },
    { key: "token_json", label: "Token JSON (nâng cao)", file: "tiktok_token.json", type: "json", secret: true, wide: true, placeholder: "Thường dùng node cli.js --auth tiktok; chỉ dán JSON nếu đã có token." },
  ],
  telegram: [
    { key: "bot_token", label: "Bot token", file: "telegram_bot_token.txt", secret: true, placeholder: "Ví dụ 123456:ABC-DEF..." },
    { key: "chat_id", label: "Chat ID / @username", file: "telegram_chat_id.txt", placeholder: "Ví dụ @kenh_cua_ban hoặc -1001234567890" },
  ],
  discord: [
    { key: "webhook_url", label: "Webhook URL", file: "discord_webhook_url.txt", secret: true, wide: true, url: true, placeholder: "https://discord.com/api/webhooks/..." },
  ],
  mastodon: [
    { key: "instance", label: "Instance", file: "mastodon_instance.txt", placeholder: "Ví dụ mastodon.social" },
    { key: "token", label: "Access token", file: "mastodon_token.txt", secret: true, placeholder: "Access token của tài khoản Mastodon" },
    { key: "max_chars", label: "Số ký tự mỗi phần", file: "mastodon_max_chars.txt", type: "number", min: 100, max: 100000, placeholder: "500" },
    { key: "visibility", label: "Chế độ hiển thị", file: "mastodon_visibility.txt", type: "select", options: ["public", "unlisted", "private", "direct"], placeholder: "public" },
  ],
  bluesky: [
    { key: "handle", label: "Handle", file: "bluesky_handle.txt", placeholder: "Ví dụ ten.bsky.social" },
    { key: "app_password", label: "App Password", file: "bluesky_app_password.txt", secret: true, placeholder: "Tạo trong Settings > App Passwords" },
    { key: "pds", label: "PDS (tùy chọn)", file: "bluesky_pds.txt", placeholder: "Mặc định https://bsky.social" },
  ],
  webhook: [
    { key: "url", label: "Webhook URL", file: "webhook_url.txt", secret: true, wide: true, url: true, placeholder: "https://n8n.example.com/webhook/..." },
    { key: "secret", label: "HMAC secret (tùy chọn)", file: "webhook_secret.txt", secret: true, placeholder: "Dùng để ký header X-Threads-Studio-Signature" },
  ],
};

function filePath(name) {
  return path.join(core.DATA_DIR, name);
}

function rawValue(def) {
  try {
    if (!fs.existsSync(filePath(def.file))) return "";
    return fs.readFileSync(filePath(def.file), "utf8").replace(/^\uFEFF/, "").trim();
  } catch {
    return "";
  }
}

function fieldView(def) {
  const raw = rawValue(def);
  const view = { ...def, set: !!raw, value: def.secret ? "" : raw };
  if (def.secret && raw) view.placeholder = "Đã lưu — nhập giá trị mới để thay đổi";
  return view;
}

function fieldViews(platform, config = {}) {
  const defs = FIELDS[platform] || [];
  return defs.map((def) => {
    const raw = String((config && config[def.key]) || "").trim();
    const view = { ...def, set: !!raw, value: def.secret ? "" : raw };
    if (def.secret && raw) view.placeholder = "Đã lưu — nhập giá trị mới để thay đổi";
    return view;
  });
}

function getMasked() {
  const out = {};
  for (const [key, defs] of Object.entries(FIELDS)) {
    out[key] = { fields: defs.map(fieldView) };
  }
  return out;
}

function values(key) {
  /** Trả giá trị thật để giao diện hiện lại khi người dùng bấm xem (chỉ dùng nội bộ). */
  const defs = FIELDS[key] || [];
  const out = {};
  for (const def of defs) out[def.key] = rawValue(def);
  return out;
}

function writeConfig(file, text) {
  fs.mkdirSync(core.DATA_DIR, { recursive: true });
  const value = text.endsWith("\n") ? text : text + "\n";
  fs.writeFileSync(filePath(file), value, { mode: 0o600 });
  try { fs.chmodSync(filePath(file), 0o600); } catch { /* Windows không hỗ trợ chmod */ }
}

function normalize(def, value) {
  let text = String(value == null ? "" : value).trim();
  if (!text) return "";
  if (def.type === "json") {
    try {
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("object");
      return JSON.stringify(parsed, null, 2);
    } catch {
      throw new core.PostError(`${def.label} phải là JSON dạng object hợp lệ.`);
    }
  }
  if (def.type === "number") {
    const num = Number(text);
    if (!Number.isFinite(num) || !Number.isInteger(num)) throw new core.PostError(`${def.label} phải là số nguyên.`);
    if (def.min != null && num < def.min) throw new core.PostError(`${def.label} phải từ ${def.min}.`);
    if (def.max != null && num > def.max) throw new core.PostError(`${def.label} không vượt quá ${def.max}.`);
    return String(num);
  }
  if (def.type === "select" && (!def.options || !def.options.includes(text))) {
    throw new core.PostError(`${def.label} không hợp lệ.`);
  }
  if (def.url) {
    try {
      const url = new URL(text);
      if (!/^https?:$/.test(url.protocol)) throw new Error("protocol");
    } catch {
      throw new core.PostError(`${def.label} phải là URL http/https hợp lệ.`);
    }
  }
  return text;
}

function save(key, values) {
  const defs = FIELDS[key];
  if (!defs) throw new core.PostError("Nền tảng không hỗ trợ cấu hình.");
  values = values || {};
  const pending = [];
  for (const def of defs) {
    if (!(def.key in values)) continue;
    const text = normalize(def, values[def.key]);
    if (text) pending.push({ def, text });
  }
  if (!pending.length) throw new core.PostError("Chưa nhập thông tin mới nào.");
  for (const item of pending) writeConfig(item.def.file, item.text);
  return getMasked();
}

function clear(key) {
  const defs = FIELDS[key];
  if (!defs) throw new core.PostError("Nền tảng không hỗ trợ cấu hình.");
  for (const def of defs) {
    try { fs.unlinkSync(filePath(def.file)); } catch { /* file chưa có */ }
  }
  return getMasked();
}

module.exports = { FIELDS, getMasked, values, fieldViews, normalize, save, clear };
