"use strict";

/**
 * Chép dữ liệu từ Postgres/Neon (DATABASE_URL) về SQLite data.db của bản Node.
 * Dùng khi chuyển từ bản web cũ dùng Postgres sang bản Node chạy local.
 *
 * Cách dùng:
 *   npm run import:neon            # chỉ chép khi data.db đang trống
 *   npm run import:neon -- --force # xoá dữ liệu cũ trong data.db rồi chép lại
 *   npm run import:neon -- --dry-run
 *   npm run import:neon -- --data-dir /duong/dan/data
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
const FORCE = has("--force");
const SOURCE_URL = process.env.DATABASE_URL || valueOf("--url");

const TABLES = [
  { name: "settings", key: ["key"] },
  { name: "platform_accounts", key: ["id"], serial: "id" },
  { name: "accounts", key: ["id"], serial: "id" },
  { name: "images", key: ["name"] },
  { name: "posts", key: ["id"], serial: "id" },
  { name: "post_targets", key: ["post_id", "platform"] },
  { name: "upload_cache", key: ["name"], create: "CREATE TABLE IF NOT EXISTS upload_cache (name TEXT PRIMARY KEY, mtime REAL, url TEXT, uploaded_at TEXT)" },
];

const INT_TYPES = new Set(["smallint", "integer", "bigint"]);
const NULL_FALLBACK = { accounts: { token: "" } };

function normalize(value, type) {
  if (value === null || value === undefined) return null;
  if (INT_TYPES.has(type)) return Number(value);
  if (type === "double precision" || type === "real") return Number(value);
  return value;
}

function cellValue(table, col, row, type) {
  const value = normalize(row[col], type);
  const fallback = NULL_FALLBACK[table] && NULL_FALLBACK[table][col];
  return value === null && fallback !== undefined ? fallback : value;
}

function quote(name) {
  return '"' + String(name).replace(/"/g, '""') + '"';
}

async function main() {
  if (!SOURCE_URL) {
    console.error("Thiếu DATABASE_URL (đặt trong .env hoặc truyền --url).");
    process.exit(1);
  }

  const db = core.db();
  for (const t of TABLES) if (t.create) db.exec(t.create);
  db.exec("CREATE TABLE IF NOT EXISTS upload_cache (name TEXT PRIMARY KEY, mtime REAL, url TEXT, uploaded_at TEXT)");

  if (!DRY) {
    const total = ["accounts", "posts", "post_targets", "settings", "images", "platform_accounts", "upload_cache"]
      .map((t) => Number(db.get("SELECT COUNT(*) c FROM " + quote(t)).c))
      .reduce((a, b) => a + b, 0);
    if (total > 0 && !FORCE) {
      console.error(`data.db đang có dữ liệu (${total} dòng). Chạy lại với --force để xoá và chép đè.`);
      process.exit(1);
    }
  }

  const isLocal = /(^|@)(localhost|127\.0\.0\.1|\[::1\])(:|\/)/.test(SOURCE_URL);
  const client = new Client({ connectionString: SOURCE_URL, ssl: isLocal ? undefined : { rejectUnauthorized: false } });
  await client.connect();
  console.log(`Nguồn: ${new URL(SOURCE_URL).host} -> ${core.DB_FILE}`);

  const schema = await client.query(
    "SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name, ordinal_position"
  );
  const types = new Map();
  for (const r of schema.rows) {
    if (!types.has(r.table_name)) types.set(r.table_name, new Map());
    types.get(r.table_name).set(r.column_name, r.data_type);
  }

  const plan = [];
  for (const t of TABLES) {
    if (!types.has(t.name)) continue;
    const targetCols = new Set(db.all("PRAGMA table_info(" + quote(t.name) + ")").map((c) => c.name));
    const cols = [...types.get(t.name).keys()].filter((c) => targetCols.has(c));
    if (!cols.length) continue;
    const rows = (await client.query('SELECT ' + cols.map(quote).join(",") + ' FROM public.' + quote(t.name))).rows;
    plan.push({ table: t, cols, rows });
    console.log(`  ${t.name}: ${rows.length} dòng (${cols.length} cột)`);
  }

  if (DRY) {
    await client.end();
    console.log("Dry run: chưa ghi gì vào data.db.");
    return;
  }

  const synced = plan.map((p) => p.table.name);
  db.exec("BEGIN");
  try {
    if (FORCE) {
      for (const table of [...synced].reverse()) db.exec("DELETE FROM " + quote(table));
    }
    for (const { table, cols, rows } of plan) {
      const sql = "INSERT OR REPLACE INTO " + quote(table.name) + " (" + cols.map(quote).join(",") + ") VALUES (" +
        cols.map(() => "?").join(",") + ")";
      for (const row of rows) db.run(sql, cols.map((c) => cellValue(table.name, c, row, types.get(table.name).get(c))));
      if (table.serial) {
        const max = Number(db.get("SELECT COALESCE(MAX(" + quote(table.serial) + "),0) m FROM " + quote(table.name)).m);
        const up = db.run("UPDATE sqlite_sequence SET seq=? WHERE name=?", [max, table.name]);
        if (!up.changes) db.run("INSERT INTO sqlite_sequence (name, seq) VALUES (?,?)", [table.name, max]);
      }
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  } finally {
    await client.end();
  }

  console.log("Đã chép xong:");
  for (const table of synced) console.log(`  ${table}: ${Number(db.get("SELECT COUNT(*) c FROM " + quote(table)).c)} dòng`);
  console.log("Chạy lại tool bằng: npm start");
}

main().catch((err) => {
  console.error("Lỗi import:", err.message);
  process.exit(1);
});
