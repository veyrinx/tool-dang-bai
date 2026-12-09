"use strict";

/**
 * Nạp biến môi trường từ .env ở thư mục gốc repo (không ghi đè biến đã có).
 * Chỉ dùng cho CLI/server/scheduler khi chạy trực tiếp; test tự set env riêng.
 */

const fs = require("node:fs");
const path = require("node:path");

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m || process.env[m[1]] !== undefined) continue;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[m[1]] = value;
  }
}

function loadEnv() {
  const root = path.resolve(__dirname, "..", "..");
  loadEnvFile(path.join(root, ".env"));
  loadEnvFile(path.join(root, "node", ".env"));
}

module.exports = { loadEnv, loadEnvFile };
