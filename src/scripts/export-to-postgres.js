"use strict";

/**
 * Đẩy dữ liệu từ SQLite data.db lên Postgres/Neon (DATABASE_URL).
 * Dùng upsert theo khoá chính: bài mới được thêm, bài trùng id được cập nhật.
 * Không xoá bài/tài khoản chỉ có trên Neon.
 *
 * Cách dùng:
 *   npm run sync:neon
 *   npm run sync:neon -- --dry-run
 *   npm run sync:neon -- --data-dir /duong/dan/data
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const args = process.argv.slice(2);
const has = (name) => args.includes(name);
const valueOf = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : "";
};

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m || process.env[m[1]] !== undefined) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    process.env[m[1]] = v;
  }
}

loadEnv(path.join(ROOT, ".env"));
if (valueOf("--data-dir")) process.env.THREADS_STUDIO_DATA_DIR = path.resolve(valueOf("--data-dir"));
process.env.THREADS_STUDIO_DB = "sqlite";

const core = require("../lib/core");

let Client;
try {
  ({ Client } = require("pg"));
} catch {
  console.error("Thiếu gói pg. Cài bằng: npm install pg");
  process.exit(1);
}

const DRY = has("--dry-run");
const SOURCE_URL = process.env.DATABASE_URL || valueOf("--url");

const TABLES = [
  { name: "settings", key: ["key"] },
  { name: "platform_accounts", key: ["id"], serial: "id" },
  { name: "accounts", key: ["id"], serial: "id" },
  { name: "images", key: ["name"] },
  { name: "posts", key: ["id"], serial: "id" },
  { name: "post_targets", key: ["post_id", "platform"] },
  { name: "upload_cache", key: ["name"] },
];
const EXTRA_COLUMNS = { accounts: { auto_slots: "TEXT" } };
const CHUNK_PARAMS = 30000;

function quote(name) {
  return '"' + String(name).replace(/"/g, '""') + '"';
}

async function ensureColumns(client, target) {
  for (const [table, cols] of Object.entries(EXTRA_COLUMNS)) {
    if (!target.has(table)) continue;
    for (const [col, type] of Object.entries(cols)) {
      if (target.get(table).has(col)) continue;
      console.log(`  Thêm cột ${table}.${col} trên Neon`);
      if (!DRY) await client.query(`ALTER TABLE public.${quote(table)} ADD COLUMN IF NOT EXISTS ${quote(col)} ${type}`);
      target.get(table).add(col);
    }
  }
}

async function main() {
  if (!SOURCE_URL) {
    console.error("Thiếu DATABASE_URL (đặt trong .env hoặc truyền --url).");
    process.exit(1);
  }

  const db = core.db();
  const isLocal = /(^|@)(localhost|127\.0\.0\.1|\[::1\])(:|\/)/.test(SOURCE_URL);
  const client = new Client({ connectionString: SOURCE_URL, ssl: isLocal ? undefined : { rejectUnauthorized: false } });
  await client.connect();
  console.log(`Nguồn: ${core.DB_FILE} -> ${new URL(SOURCE_URL).host}`);

  try {
    const schema = await client.query(
      "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='public'"
    );
    const target = new Map();
    for (const r of schema.rows) {
      if (!target.has(r.table_name)) target.set(r.table_name, new Set());
      target.get(r.table_name).add(r.column_name);
    }
    await ensureColumns(client, target);

    const plan = [];
    for (const t of TABLES) {
      if (!target.has(t.name)) {
        console.log(`  Bỏ qua ${t.name}: bảng chưa có trên Neon`);
        continue;
      }
      const localCols = db.all("PRAGMA table_info(" + quote(t.name) + ")").map((c) => c.name);
      const missing = localCols.filter((c) => !target.get(t.name).has(c));
      if (missing.length) console.log(`  ${t.name}: bỏ qua cột Neon chưa có: ${missing.join(", ")}`);
      const cols = localCols.filter((c) => target.get(t.name).has(c));
      if (!cols.some((c) => t.key.includes(c))) {
        console.log(`  Bỏ qua ${t.name}: thiếu cột khoá`);
        continue;
      }
      const rows = db.all("SELECT " + cols.map(quote).join(",") + " FROM " + quote(t.name));
      const count = (await client.query("SELECT COUNT(*)::int c FROM public." + quote(t.name))).rows[0].c;
      plan.push({ table: t, cols, rows });
      console.log(`  ${t.name}: ${rows.length} dòng local, ${count} dòng Neon`);
    }

    const tokenById = new Map();
    for (const r of (await client.query("SELECT id, token FROM public.accounts")).rows) {
      if (r.token) tokenById.set(Number(r.id), r.token);
    }
    let preserved = 0;
    const accounts = plan.find((p) => p.table.name === "accounts");
    if (accounts) {
      for (const row of accounts.rows) {
        if (!row.token && tokenById.has(Number(row.id))) {
          row.token = tokenById.get(Number(row.id));
          preserved += 1;
        }
      }
    }
    if (preserved) console.log(`  Giữ lại ${preserved} token đang có trên Neon (local để trống).`);

    if (DRY) {
      console.log("Dry run: chưa ghi gì lên Neon.");
      return;
    }

    await client.query("BEGIN");
    try {
      for (const { table, cols, rows } of plan) {
        if (!rows.length) continue;
        const updateCols = cols.filter((c) => !table.key.includes(c));
        const conflict = table.key.map(quote).join(",");
        const update = updateCols.length
          ? " DO UPDATE SET " + updateCols.map((c) => `${quote(c)} = EXCLUDED.${quote(c)}`).join(", ")
          : " DO NOTHING";
        const chunk = Math.max(1, Math.floor(CHUNK_PARAMS / cols.length));
        for (let i = 0; i < rows.length; i += chunk) {
          const slice = rows.slice(i, i + chunk);
          const values = [];
          const tuples = [];
          for (const row of slice) {
            const holders = cols.map((c) => {
              values.push(row[c]);
              return "$" + values.length;
            });
            tuples.push("(" + holders.join(",") + ")");
          }
          await client.query(
            "INSERT INTO public." + quote(table.name) + " (" + cols.map(quote).join(",") + ") VALUES " +
            tuples.join(",") + " ON CONFLICT (" + conflict + ")" + update,
            values
          );
        }
        if (table.serial) {
          const seq = (await client.query("SELECT pg_get_serial_sequence($1,$2) s", ["public." + table.name, table.serial])).rows[0].s;
          if (seq) {
            const max = (await client.query("SELECT MAX(" + quote(table.serial) + ") m FROM public." + quote(table.name))).rows[0].m;
            if (max !== null && max !== undefined) {
              await client.query("SELECT setval($1::regclass, $2::bigint, true)", [seq, max]);
            }
          }
        }
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }

    console.log("Đã đẩy xong lên Neon:");
    for (const { table } of plan) {
      const n = (await client.query("SELECT COUNT(*)::int c FROM public." + quote(table.name))).rows[0].c;
      console.log(`  ${table.name}: ${n} dòng`);
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("Lỗi đồng bộ:", err.message);
  process.exit(1);
});
