import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR, ensureDirectories } from './utils.js';

ensureDirectories();

const dbPath = path.join(DATA_DIR, 'sipas.db');
export const db = new DatabaseSync(dbPath);

db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');

export function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS stos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      region TEXT NOT NULL,
      operation_mode TEXT NOT NULL CHECK(operation_mode IN ('12/5', '24/7')),
      has_monthly_tank INTEGER NOT NULL DEFAULT 0,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      geofence_radius_m INTEGER NOT NULL DEFAULT 300,
      assigned_officer TEXT NOT NULL,
      korlap_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sto_points (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sto_id INTEGER NOT NULL REFERENCES stos(id) ON DELETE CASCADE,
      type TEXT NOT NULL CHECK(type IN ('sumur', 'EGB', 'IGB')),
      name TEXT NOT NULL,
      location_room TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL DEFAULT 'System',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS patrol_slots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sto_id INTEGER NOT NULL REFERENCES stos(id) ON DELETE CASCADE,
      shift_date TEXT NOT NULL,
      slot_label TEXT NOT NULL,
      slot_number INTEGER NOT NULL,
      opened_at TEXT NOT NULL,
      deadline_at TEXT NOT NULL,
      reminder_count INTEGER NOT NULL DEFAULT 0,
      last_reminder_at TEXT,
      status TEXT NOT NULL CHECK(status IN ('OPEN', 'HIJAU', 'TEMUAN', 'TERLEWAT')),
      submitted_at TEXT,
      officer_name TEXT,
      korlap_notified INTEGER NOT NULL DEFAULT 0,
      gps_lat REAL,
      gps_lng REAL,
      gps_accuracy REAL,
      gps_verified INTEGER NOT NULL DEFAULT 0,
      notes TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS patrol_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slot_id INTEGER NOT NULL REFERENCES patrol_slots(id) ON DELETE CASCADE,
      category TEXT NOT NULL CHECK(category IN ('grounding', 'solar_harian', 'solar_bulanan')),
      point_id INTEGER REFERENCES sto_points(id) ON DELETE SET NULL,
      point_type TEXT NOT NULL,
      point_name TEXT NOT NULL,
      location_room TEXT DEFAULT '',
      status TEXT NOT NULL CHECK(status IN ('ada', 'tidak_ada')),
      notes TEXT NOT NULL DEFAULT '',
      photo_path TEXT NOT NULL,
      captured_at TEXT NOT NULL,
      gps_lat REAL NOT NULL,
      gps_lng REAL NOT NULL,
      gps_accuracy REAL,
      is_anomaly INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS findings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      source TEXT NOT NULL CHECK(source IN ('slot_anomali', 'lapor_darurat')),
      sto_id INTEGER NOT NULL REFERENCES stos(id) ON DELETE CASCADE,
      slot_id INTEGER REFERENCES patrol_slots(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      urgency TEXT NOT NULL DEFAULT 'normal' CHECK(urgency IN ('normal', 'tinggi', 'kritis')),
      reported_by TEXT NOT NULL,
      reported_at TEXT NOT NULL,
      gps_lat REAL,
      gps_lng REAL,
      gps_accuracy REAL,
      photos_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL CHECK(status IN ('LAPORAN_OM', 'VERIFIKASI', 'ESKALASI', 'DITUTUP')),
      verified_by TEXT,
      verified_at TEXT,
      verification_notes TEXT,
      escalated_to TEXT,
      escalated_at TEXT,
      escalation_notes TEXT,
      closed_by TEXT,
      closed_at TEXT,
      resolution_notes TEXT,
      reminder_count INTEGER NOT NULL DEFAULT 0,
      last_reminder_at TEXT
    );

    CREATE TABLE IF NOT EXISTS telegram_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient_role TEXT NOT NULL CHECK(recipient_role IN ('TIM_OM', 'KORLAP')),
      event_type TEXT NOT NULL CHECK(event_type IN ('PATROLI_SELESAI', 'ANOMALI_PATROLI', 'LAPOR_DARURAT', 'SLOT_TERLEWAT', 'REMINDER_SLA', 'REMINDER_TEMUAN', 'UPDATE_OM')),
      sto_id INTEGER REFERENCES stos(id) ON DELETE SET NULL,
      slot_id INTEGER REFERENCES patrol_slots(id) ON DELETE SET NULL,
      finding_id INTEGER REFERENCES findings(id) ON DELETE SET NULL,
      message_text TEXT NOT NULL,
      photos_json TEXT NOT NULL DEFAULT '[]',
      delivery_mode TEXT NOT NULL,
      delivery_status TEXT NOT NULL,
      telegram_response TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS security_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sto_id INTEGER REFERENCES stos(id) ON DELETE SET NULL,
      slot_id INTEGER REFERENCES patrol_slots(id) ON DELETE SET NULL,
      officer_name TEXT NOT NULL,
      event_type TEXT NOT NULL,
      reason TEXT NOT NULL,
      lat REAL,
      lng REAL,
      accuracy REAL,
      distance_to_sto_m REAL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bot_subscribers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id TEXT UNIQUE NOT NULL,
      chat_type TEXT NOT NULL DEFAULT 'private',
      display_name TEXT NOT NULL DEFAULT '',
      username TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'ALL',
      active INTEGER NOT NULL DEFAULT 1,
      subscribed_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS unit_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      unit_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('Petugas Lapangan', 'Korlap', 'Tim OM', 'Admin STO')),
      sto_code TEXT NOT NULL DEFAULT 'ALL',
      full_name TEXT NOT NULL,
      telegram_id TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
  `);

  // Idempotent migrations for existing local SQLite databases
  const findingCols = db.prepare('PRAGMA table_info(findings)').all().map((c) => c.name);
  if (!findingCols.includes('reminder_count')) {
    db.exec('ALTER TABLE findings ADD COLUMN reminder_count INTEGER NOT NULL DEFAULT 0;');
  }
  if (!findingCols.includes('last_reminder_at')) {
    db.exec('ALTER TABLE findings ADD COLUMN last_reminder_at TEXT;');
  }

  const tgMeta = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'telegram_logs'")
    .get();
  if (tgMeta?.sql && (!tgMeta.sql.includes('REMINDER_TEMUAN') || !tgMeta.sql.includes('PATROLI_SELESAI'))) {
    db.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE telegram_logs_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        recipient_role TEXT NOT NULL CHECK(recipient_role IN ('TIM_OM', 'KORLAP')),
        event_type TEXT NOT NULL CHECK(event_type IN ('PATROLI_SELESAI', 'ANOMALI_PATROLI', 'LAPOR_DARURAT', 'SLOT_TERLEWAT', 'REMINDER_SLA', 'REMINDER_TEMUAN', 'UPDATE_OM')),
        sto_id INTEGER REFERENCES stos(id) ON DELETE SET NULL,
        slot_id INTEGER REFERENCES patrol_slots(id) ON DELETE SET NULL,
        finding_id INTEGER REFERENCES findings(id) ON DELETE SET NULL,
        message_text TEXT NOT NULL,
        photos_json TEXT NOT NULL DEFAULT '[]',
        delivery_mode TEXT NOT NULL,
        delivery_status TEXT NOT NULL,
        telegram_response TEXT DEFAULT '',
        created_at TEXT NOT NULL
      );
      INSERT INTO telegram_logs_new (id, recipient_role, event_type, sto_id, slot_id, finding_id, message_text, photos_json, delivery_mode, delivery_status, telegram_response, created_at)
      SELECT id, recipient_role, event_type, sto_id, slot_id, finding_id, message_text, photos_json, delivery_mode, delivery_status, telegram_response, created_at FROM telegram_logs;
      DROP TABLE telegram_logs;
      ALTER TABLE telegram_logs_new RENAME TO telegram_logs;
      PRAGMA foreign_keys = ON;
    `);
  }
}

export function ensureDefaultPointsForSto(stoId) {
  const types = [
    { type: 'sumur', name: 'Sumur Grounding Utama', room: 'Halaman Depan / Outdoor' },
    { type: 'EGB', name: 'EGB (External Grounding Bar)', room: 'Area Genset / Luar Ruang' },
    { type: 'IGB', name: 'IGB (Internal Grounding Bar)', room: 'Ruang MDF / Rectifier Lt. 1' },
  ];
  const existing = db.prepare('SELECT type FROM sto_points WHERE sto_id = ?').all(stoId);
  const existingTypes = new Set(existing.map((r) => r.type));
  const insert = db.prepare(
    'INSERT INTO sto_points (sto_id, type, name, location_room, is_default, created_by, created_at) VALUES (?, ?, ?, ?, 1, ?, ?)'
  );
  const now = new Date().toISOString();
  for (const item of types) {
    if (!existingTypes.has(item.type)) {
      insert.run(stoId, item.type, item.name, item.room, 'System', now);
    }
  }
}

export function seedInitialData() {
  // Start completely clean from zero: only ensure default system settings exist.
  const upsertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  upsertSetting.run('telegram_bot_token', '');
  upsertSetting.run('telegram_bot_username', '');
  upsertSetting.run('telegram_om_chat_id', '');
  upsertSetting.run('telegram_korlap_chat_id', '');
  upsertSetting.run('sla_minutes', '60');
  upsertSetting.run('reminder_1_minutes', '30');
  upsertSetting.run('reminder_2_minutes', '50');
  upsertSetting.run('finding_reminder_minutes', '30');
  upsertSetting.run('gsheet_spreadsheet_id', '1XZ6-ZmWA70TGZa0vfUxoJVRGDE7zq1dhDkDz_C016z4');
  upsertSetting.run(
    'gsheet_webhook_url',
    'https://script.google.com/macros/s/AKfycbxv3yzttw8iuEifWjHoe94QBRBJbZtNwrYtZsbExUTBD1llKcFJhMJO2zMkWz6WCYo/exec'
  );
  upsertSetting.run('gsheet_last_sync_at', '');
}
