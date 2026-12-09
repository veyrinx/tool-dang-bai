"use strict";

/**
 * Mở database: Neon/Postgres khi có DATABASE_URL (mặc định), hoặc SQLite local
 * khi đặt THREADS_STUDIO_DB=sqlite (test, script chuyển dữ liệu, chạy offline).
 */

const fs = require("node:fs");
const { Database } = require("node-sqlite3-wasm");
const { PgSyncDatabase } = require("./pgSync");

const SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  angle TEXT DEFAULT '',
  image TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TEXT, approved_at TEXT, posted_at TEXT,
  thread_id TEXT DEFAULT '', permalink TEXT DEFAULT '',
  views INTEGER, likes INTEGER, replies INTEGER, reposts INTEGER, quotes INTEGER,
  metrics_at TEXT, error TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS images (
  name TEXT PRIMARY KEY, public_url TEXT DEFAULT '', added_at TEXT);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT DEFAULT '', username TEXT DEFAULT '', threads_user_id TEXT DEFAULT '',
  token TEXT NOT NULL, enabled INTEGER DEFAULT 1,
  per_hour INTEGER, per_day INTEGER, min_gap INTEGER, auto_mode INTEGER,
  created_at TEXT, error TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS post_targets (
  post_id INTEGER NOT NULL,
  platform TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  external_id TEXT DEFAULT '', permalink TEXT DEFAULT '',
  error TEXT DEFAULT '', posted_at TEXT,
  PRIMARY KEY (post_id, platform));
CREATE TABLE IF NOT EXISTS platform_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  label TEXT DEFAULT '',
  config TEXT DEFAULT '{}',
  enabled INTEGER DEFAULT 1,
  created_at TEXT);
CREATE TABLE IF NOT EXISTS upload_cache (
  name TEXT PRIMARY KEY, mtime REAL, url TEXT, uploaded_at TEXT);
`;

const PG_SCHEMA = `
CREATE TABLE IF NOT EXISTS posts (
  id BIGSERIAL PRIMARY KEY,
  text TEXT NOT NULL,
  angle TEXT DEFAULT '',
  image TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TEXT, approved_at TEXT, posted_at TEXT,
  thread_id TEXT DEFAULT '', permalink TEXT DEFAULT '',
  views BIGINT, likes BIGINT, replies BIGINT, reposts BIGINT, quotes BIGINT,
  metrics_at TEXT, error TEXT DEFAULT '',
  account_id BIGINT DEFAULT 1, targets TEXT DEFAULT 'threads',
  video TEXT DEFAULT '', thread_parts TEXT DEFAULT '',
  spoiler BIGINT DEFAULT 0, target_accounts TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS images (
  name TEXT PRIMARY KEY, public_url TEXT DEFAULT '', added_at TEXT);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS accounts (
  id BIGSERIAL PRIMARY KEY,
  label TEXT DEFAULT '', username TEXT DEFAULT '', threads_user_id TEXT DEFAULT '',
  token TEXT NOT NULL DEFAULT '', enabled BIGINT DEFAULT 1,
  per_hour BIGINT, per_day BIGINT, min_gap BIGINT, auto_mode BIGINT,
  created_at TEXT, error TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS post_targets (
  post_id BIGINT NOT NULL,
  platform TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  external_id TEXT DEFAULT '', permalink TEXT DEFAULT '',
  error TEXT DEFAULT '', posted_at TEXT,
  PRIMARY KEY (post_id, platform));
CREATE TABLE IF NOT EXISTS platform_accounts (
  id BIGSERIAL PRIMARY KEY,
  platform TEXT NOT NULL,
  label TEXT DEFAULT '',
  config TEXT DEFAULT '{}',
  enabled BIGINT DEFAULT 1,
  created_at TEXT);
CREATE TABLE IF NOT EXISTS upload_cache (
  name TEXT PRIMARY KEY, mtime DOUBLE PRECISION, url TEXT, uploaded_at TEXT);
ALTER TABLE posts ADD COLUMN IF NOT EXISTS account_id BIGINT DEFAULT 1;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS targets TEXT DEFAULT 'threads';
ALTER TABLE posts ADD COLUMN IF NOT EXISTS target_accounts TEXT DEFAULT '';
ALTER TABLE posts ADD COLUMN IF NOT EXISTS video TEXT DEFAULT '';
ALTER TABLE posts ADD COLUMN IF NOT EXISTS thread_parts TEXT DEFAULT '';
ALTER TABLE posts ADD COLUMN IF NOT EXISTS spoiler BIGINT DEFAULT 0;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS post_windows TEXT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS auto_slots TEXT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS topic_tag TEXT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS first_comment TEXT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS paused_until TEXT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS blur_auto BIGINT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS auto_targets TEXT DEFAULT 'threads';
`;

function migrateSqlite(con) {
  const cols = new Set(con.all("PRAGMA table_info(posts)").map((r) => r.name));
  if (!cols.has("account_id")) con.exec("ALTER TABLE posts ADD COLUMN account_id INTEGER DEFAULT 1");
  if (!cols.has("targets")) con.exec("ALTER TABLE posts ADD COLUMN targets TEXT DEFAULT 'threads'");
  if (!cols.has("target_accounts")) con.exec("ALTER TABLE posts ADD COLUMN target_accounts TEXT DEFAULT ''");
  if (!cols.has("video")) con.exec("ALTER TABLE posts ADD COLUMN video TEXT DEFAULT ''");
  if (!cols.has("thread_parts")) con.exec("ALTER TABLE posts ADD COLUMN thread_parts TEXT DEFAULT ''");
  if (!cols.has("spoiler")) con.exec("ALTER TABLE posts ADD COLUMN spoiler INTEGER DEFAULT 0");
  const acols = new Set(con.all("PRAGMA table_info(accounts)").map((r) => r.name));
  for (const [name, ddl] of [
    ["post_windows", "TEXT"], ["auto_slots", "TEXT"], ["topic_tag", "TEXT"], ["first_comment", "TEXT"],
    ["paused_until", "TEXT"], ["blur_auto", "INTEGER"], ["auto_targets", "TEXT DEFAULT 'threads'"],
  ]) {
    if (!acols.has(name)) con.exec(`ALTER TABLE accounts ADD COLUMN ${name} ${ddl}`);
  }
}

function usePostgres() {
  return !!process.env.DATABASE_URL && process.env.THREADS_STUDIO_DB !== "sqlite";
}

function openDatabase(file) {
  if (usePostgres()) {
    const con = new PgSyncDatabase(process.env.DATABASE_URL);
    con.exec(PG_SCHEMA);
    return con;
  }
  fs.mkdirSync(require("node:path").dirname(file), { recursive: true });
  const con = new Database(file);
  con.exec(SQLITE_SCHEMA);
  migrateSqlite(con);
  return con;
}

module.exports = { openDatabase, usePostgres };
