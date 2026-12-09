"use strict";

/**
 * Nhiều tài khoản cho từng nền tảng (Facebook Page, Telegram, Mastodon...).
 * Cấu hình lưu trong bảng platform_accounts; giá trị bí mật chỉ trả về trạng thái đã lưu.
 */

const core = require("./core");
const config = require("./platformConfig");

const REQUIRED = {
  facebook: ["page_id", "token"],
  instagram: ["ig_user_id", "ig_token"],
  x: ["token_json"],
  linkedin: ["token_json"],
  pinterest: ["token_json", "board_id"],
  youtube: ["token_json"],
  tiktok: ["token_json"],
  telegram: ["bot_token", "chat_id"],
  discord: ["webhook_url"],
  mastodon: ["instance", "token"],
  bluesky: ["handle", "app_password"],
  webhook: ["url"],
};

function platformDefs(platform) {
  return config.FIELDS[platform] || [];
}

function parseConfig(text) {
  try {
    const data = JSON.parse(text || "{}");
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function missingFields(platform, values) {
  return (REQUIRED[platform] || []).filter((key) => !String((values || {})[key] || "").trim());
}

function view(row) {
  const values = parseConfig(row.config);
  const missing = missingFields(row.platform, values);
  return {
    id: row.id,
    platform: row.platform,
    label: row.label || "",
    enabled: !!row.enabled,
    created_at: row.created_at || "",
    fields: config.fieldViews(row.platform, values),
    missing,
    ready: missing.length === 0,
  };
}

function getRow(id) {
  return core.db().get("SELECT * FROM platform_accounts WHERE id=?", [Number(id) || 0]);
}

function values(id) {
  /** Giá trị thật của một tài khoản kênh, dùng cho nút xem thông tin đã lưu trong giao diện. */
  const row = getRow(id);
  return row ? parseConfig(row.config) : {};
}

function list(platform = null) {
  const rows = platform
    ? core.db().all("SELECT * FROM platform_accounts WHERE platform=? ORDER BY id", [platform])
    : core.db().all("SELECT * FROM platform_accounts ORDER BY id");
  return rows.map(view);
}

function mergeFields(platform, values, incoming) {
  const defs = platformDefs(platform);
  for (const def of defs) {
    if (!incoming || !(def.key in incoming)) continue;
    const text = config.normalize(def, incoming[def.key]);
    if (text) values[def.key] = text;
  }
  return values;
}

function save(platform, data) {
  data = data || {};
  if (!platformDefs(platform).length || platform === "threads") {
    throw new core.PostError("Nền tảng không hỗ trợ nhiều tài khoản.");
  }
  const con = core.db();
  const id = Number(data.id || 0);
  if (id) {
    const row = getRow(id);
    if (!row) throw new core.PostError("Không tìm thấy tài khoản nền tảng.");
    const values = mergeFields(row.platform, parseConfig(row.config), data.fields || {});
    const label = data.label == null ? row.label : String(data.label).trim();
    const enabled = data.enabled == null ? row.enabled : (data.enabled ? 1 : 0);
    con.run("UPDATE platform_accounts SET label=?, config=?, enabled=? WHERE id=?",
      [label, JSON.stringify(values), enabled, id]);
    return view(getRow(id));
  }
  const values = mergeFields(platform, {}, data.fields || {});
  const label = String(data.label || "").trim();
  const enabled = data.enabled == null ? 1 : (data.enabled ? 1 : 0);
  const info = con.run(
    "INSERT INTO platform_accounts (platform, label, config, enabled, created_at) VALUES (?,?,?,?,?)",
    [platform, label, JSON.stringify(values), enabled, core.now()]
  );
  return view(getRow(Number(info.lastInsertRowid)));
}

function remove(id) {
  const row = getRow(id);
  if (!row) throw new core.PostError("Không tìm thấy tài khoản nền tảng.");
  core.db().run("DELETE FROM platform_accounts WHERE id=?", [row.id]);
  return { ok: true };
}

function problems(platform, id) {
  if (!id) return [];
  const row = getRow(id);
  if (!row) return [`tài khoản ${platform} #${id} không tồn tại`];
  if (row.platform !== platform) return [`tài khoản #${id} không thuộc ${platform}`];
  const label = row.label || `#${id}`;
  const out = [];
  if (!row.enabled) out.push(`tài khoản ${label} đang tắt`);
  const missing = missingFields(platform, parseConfig(row.config));
  if (missing.length) {
    const names = missing.map((key) => {
      const def = platformDefs(platform).find((d) => d.key === key);
      return def ? def.label : key;
    });
    out.push(`tài khoản ${label} thiếu: ${names.join(", ")}`);
  }
  return out;
}

function resolve(platform, id) {
  const errs = problems(platform, id);
  if (errs.length) throw new core.PostError(errs.join("; "));
  const row = getRow(id);
  const values = parseConfig(row.config);
  const defs = platformDefs(platform);
  const files = {};
  for (const def of defs) {
    if (values[def.key] != null && String(values[def.key]).trim()) files[def.file] = String(values[def.key]);
  }
  const onChange = (file, content) => {
    const def = defs.find((d) => d.file === file);
    if (!def) return;
    const latest = parseConfig((getRow(id) || {}).config);
    latest[def.key] = String(content || "").trim();
    core.db().run("UPDATE platform_accounts SET config=? WHERE id=?", [JSON.stringify(latest), id]);
  };
  return { files, onChange, label: row.label || `#${id}` };
}

module.exports = { REQUIRED, list, getRow, values, save, remove, problems, resolve };
