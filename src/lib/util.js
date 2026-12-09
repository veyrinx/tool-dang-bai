"use strict";

const { spawn } = require("node:child_process");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

/** ISO local, cùng dạng với datetime.now().isoformat(timespec="seconds") của Python. */
function localIso(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}` +
    `T${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

function todayIso(date = new Date()) {
  return localIso(date).slice(0, 10);
}

/** Bỏ dấu tiếng Việt và ký tự lạ, gần giống secure_filename của Werkzeug. */
function secureFilename(name) {
  let s = String(name || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E]/g, "");
  s = s.replace(/[\\/]/g, " ").replace(/[^A-Za-z0-9_.-]/g, "_");
  return s.replace(/^[._\s]+|[._\s]+$/g, "");
}

/** CRC32 giống zlib.crc32 để chọn CTA ổn định như bản Python. */
function crc32(str) {
  let crc = 0xFFFFFFFF;
  const buf = Buffer.from(str, "utf8");
  for (const byte of buf) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1));
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function openBrowser(url) {
  const platform = process.platform;
  const cmd = platform === "win32" ? "cmd" : platform === "darwin" ? "open" : "xdg-open";
  const args = platform === "win32" ? ["/c", "start", "", url] : [url];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
    child.on("error", () => {});
    child.unref();
  } catch {
    // Không mở được trình duyệt thì người dùng tự mở URL in ra.
  }
}

module.exports = { sleep, localIso, todayIso, secureFilename, crc32, openBrowser };
