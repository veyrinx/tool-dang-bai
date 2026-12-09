"use strict";

/**
 * Cầu đồng bộ Postgres/Neon: mỗi lệnh được worker chạy async rồi trả kết quả về
 * qua file tạm + Atomics.wait, nhờ vậy code SQLite hiện tại giữ nguyên kiểu gọi đồng bộ.
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const v8 = require("node:v8");
const { Worker } = require("node:worker_threads");

try { require("pg"); } catch { /* worker báo lỗi kết nối nếu thiếu gói */ }

const WORKER_SOURCE = require("./pgWorkerSource");

class PgSyncDatabase {
  constructor(connectionString) {
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), "threads-studio-pg-"));
    try { fs.chmodSync(this.dir, 0o700); } catch { /* không hỗ trợ */ }
    this.closed = false;
    this.seq = 0;
    this.timeout = Math.max(1000, parseInt(process.env.THREADS_STUDIO_DB_TIMEOUT_MS || "120000", 10));
    this.worker = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: {
        connectionString,
        dir: this.dir,
        requireFrom: __filename,
      },
    });
    this.worker.unref();
    try {
      this.request({ type: "init" });
    } catch (err) {
      try { this.worker.terminate(); } catch { /* bỏ qua */ }
      this.cleanup();
      throw new Error("Không kết nối được Neon: " + err.message);
    }
  }

  request(payload) {
    if (this.closed) throw new Error("Cơ sở dữ liệu đã đóng.");
    const id = ++this.seq;
    const signal = new Int32Array(new SharedArrayBuffer(4));
    this.worker.postMessage({ ...payload, id, signal });
    return this.wait(id, signal);
  }

  wait(id, signal) {
    const file = path.join(this.dir, `${id}.bin`);
    const deadline = Date.now() + this.timeout;
    while (!fs.existsSync(file)) {
      const remain = deadline - Date.now();
      if (remain <= 0) throw new Error("Neon không phản hồi kịp. Kiểm tra mạng/DATABASE_URL rồi thử lại.");
      Atomics.wait(signal, 0, 0, remain);
    }
    let data;
    try {
      data = v8.deserialize(fs.readFileSync(file));
    } finally {
      try { fs.unlinkSync(file); } catch { /* bỏ qua */ }
    }
    if (data.error) {
      const err = new Error(data.error.message);
      err.code = data.error.code;
      throw err;
    }
    return data.result;
  }

  exec(sql) {
    this.request({ method: "exec", sql: String(sql) });
  }

  get(sql, params = []) {
    return this.request({ method: "get", sql: String(sql), params });
  }

  all(sql, params = []) {
    return this.request({ method: "all", sql: String(sql), params });
  }

  run(sql, params = []) {
    return this.request({ method: "run", sql: String(sql), params });
  }

  cleanup() {
    try { fs.rmSync(this.dir, { recursive: true, force: true }); } catch { /* bỏ qua */ }
  }

  close() {
    if (this.closed) return;
    try {
      this.request({ type: "close" });
    } catch { /* worker có thể đã dừng */ }
    this.closed = true;
    try { this.worker.terminate(); } catch { /* bỏ qua */ }
    this.cleanup();
  }
}

module.exports = { PgSyncDatabase };
