"use strict";

/**
 * Mã worker chạy trong worker_threads để biến Postgres (Neon) async thành API đồng bộ.
 * Nội dung hàm được serialize sang worker bằng eval, nên chỉ dùng require/workerData.
 */

function workerMain() {
  const fs = require("node:fs");
  const path = require("node:path");
  const v8 = require("node:v8");
  const { createRequire } = require("node:module");
  const { parentPort, workerData } = require("node:worker_threads");

  const req = createRequire(workerData.requireFrom);
  const { Client, types } = req("pg");
  const dir = workerData.dir;
  const connectionString = workerData.connectionString;

  types.setTypeParser(20, (v) => Number(v));
  types.setTypeParser(1700, (v) => Number(v));

  let client = null;
  let chain = Promise.resolve();

  const CONN_CODES = new Set(["ECONNRESET", "EPIPE", "08000", "08003", "08006", "57P01", "57P02", "57P03", "53300"]);

  function isConnError(err) {
    return !!(err && (CONN_CODES.has(err.code) || /connection terminated|connection closed|timeout/i.test(String(err.message))));
  }

  async function connect() {
    const isLocal = /(^|@)(localhost|127\.0\.0\.1|\[::1\])(:|\/)/.test(connectionString);
    let cs = connectionString;
    if (!isLocal) {
      try {
        const u = new URL(cs);
        u.searchParams.delete("sslmode");
        cs = u.toString();
      } catch { /* giữ nguyên nếu URL lạ */ }
    }
    const c = new Client({
      connectionString: cs,
      ssl: isLocal ? undefined : { rejectUnauthorized: false },
      connectionTimeoutMillis: 20000,
      keepAlive: true,
      application_name: "threads-studio-node",
    });
    c.on("error", () => {
      if (client === c) client = null;
    });
    await c.connect();
    client = c;
    return c;
  }

  async function ensureClient() {
    return client || connect();
  }

  async function resetClient() {
    const old = client;
    client = null;
    if (old) {
      try { await old.end(); } catch { /* bỏ qua */ }
    }
  }

  async function withClient(fn) {
    let c = await ensureClient();
    try {
      return await fn(c);
    } catch (err) {
      if (!isConnError(err)) throw err;
      await resetClient();
      c = await ensureClient();
      return fn(c);
    }
  }

  function toPg(sql) {
    let out = "";
    let quote = "";
    let n = 0;
    for (let i = 0; i < sql.length; i++) {
      const ch = sql[i];
      if (quote) {
        out += ch;
        if (ch === quote) {
          if (sql[i + 1] === quote) {
            out += sql[++i];
          } else {
            quote = "";
          }
        }
        continue;
      }
      if (ch === "'" || ch === '"') {
        quote = ch;
        out += ch;
        continue;
      }
      if (ch === "?") {
        n += 1;
        out += "$" + n;
        continue;
      }
      out += ch;
    }
    return out;
  }

  function normalizeParams(params) {
    return (params || []).map((v) => {
      if (typeof v === "boolean") return v ? 1 : 0;
      if (v === undefined) return null;
      return v;
    });
  }

  function insertTable(sql) {
    const m = /^\s*INSERT\s+INTO\s+(?:"?public"?\.)?"?([a-zA-Z_][\w]*)"?/i.exec(sql);
    return m ? m[1].toLowerCase() : "";
  }

  function withReturningId(sql) {
    if (/\breturning\b/i.test(sql)) return sql;
    const table = insertTable(sql);
    if (!["accounts", "posts", "platform_accounts"].includes(table)) return sql;
    return sql + " RETURNING id";
  }

  function reply(id, payload) {
    const tmp = path.join(dir, `${id}.${process.pid}.tmp`);
    const file = path.join(dir, `${id}.bin`);
    fs.writeFileSync(tmp, v8.serialize(payload), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  async function handle(msg) {
    if (msg.type === "close") {
      await resetClient();
      reply(msg.id, { result: true });
      Atomics.store(msg.signal, 0, 1);
      Atomics.notify(msg.signal, 0);
      setTimeout(() => process.exit(0), 10);
      return;
    }
    if (msg.type === "init") {
      await connect();
      reply(msg.id, { result: true });
      Atomics.store(msg.signal, 0, 1);
      Atomics.notify(msg.signal, 0);
      return;
    }
    try {
      if (msg.method === "exec") {
        await withClient((c) => c.query(msg.sql));
        reply(msg.id, { result: true });
      } else if (msg.method === "run") {
        const sql = withReturningId(toPg(msg.sql));
        const res = await withClient((c) => c.query(sql, normalizeParams(msg.params)));
        reply(msg.id, {
          result: {
            changes: res.rowCount || 0,
            lastInsertRowid: res.rows && res.rows[0] ? res.rows[0].id : undefined,
          },
        });
      } else {
        const sql = toPg(msg.sql);
        const res = await withClient((c) => c.query(sql, normalizeParams(msg.params)));
        reply(msg.id, { result: msg.method === "get" ? res.rows[0] : res.rows });
      }
    } catch (err) {
      reply(msg.id, { error: { message: err.message, code: err.code } });
    }
    Atomics.store(msg.signal, 0, 1);
    Atomics.notify(msg.signal, 0);
  }

  parentPort.on("message", (msg) => {
    chain = chain.then(() => handle(msg)).catch((err) => {
      try {
        reply(msg.id, { error: { message: err.message, code: err.code } });
        Atomics.store(msg.signal, 0, 1);
        Atomics.notify(msg.signal, 0);
      } catch { /* không còn cách báo lỗi */ }
    });
  });
}

module.exports = "(" + workerMain.toString() + ")();\n";
