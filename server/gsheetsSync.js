import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { db, ensureDefaultPointsForSto } from './db.js';
import { IS_VERCEL } from './utils.js';

const execFileAsync = promisify(execFile);

export const DEFAULT_SPREADSHEET_ID = '1XZ6-ZmWA70TGZa0vfUxoJVRGDE7zq1dhDkDz_C016z4';

export const SHEET_HEADERS = {
  Master_STO: [
    'id',
    'code',
    'name',
    'region',
    'operation_mode',
    'has_monthly_tank',
    'lat',
    'lng',
    'geofence_radius_m',
    'assigned_officer',
    'korlap_name',
    'created_at',
  ],
  Titik_Referensi: [
    'id',
    'sto_id',
    'sto_code',
    'type',
    'name',
    'location_room',
    'is_default',
    'created_by',
    'created_at',
  ],
  Patrol_Slots: [
    'id',
    'sto_id',
    'sto_code',
    'sto_name',
    'shift_date',
    'slot_label',
    'slot_number',
    'opened_at',
    'deadline_at',
    'reminder_count',
    'last_reminder_at',
    'status',
    'submitted_at',
    'officer_name',
    'korlap_notified',
    'gps_lat',
    'gps_lng',
    'gps_accuracy',
    'notes',
  ],
  Detail_Patroli: [
    'id',
    'slot_id',
    'sto_code',
    'category',
    'point_id',
    'point_type',
    'point_name',
    'location_room',
    'status',
    'notes',
    'photo_path',
    'captured_at',
    'gps_lat',
    'gps_lng',
    'gps_accuracy',
    'is_anomaly',
  ],
  Temuan_OM: [
    'id',
    'code',
    'source',
    'sto_id',
    'sto_code',
    'slot_id',
    'title',
    'description',
    'urgency',
    'reported_by',
    'reported_at',
    'gps_lat',
    'gps_lng',
    'status',
    'verified_by',
    'verified_at',
    'verification_notes',
    'escalated_to',
    'escalated_at',
    'escalation_notes',
    'closed_by',
    'closed_at',
    'resolution_notes',
  ],
  Log_Telegram: [
    'id',
    'recipient_role',
    'event_type',
    'sto_code',
    'slot_id',
    'finding_id',
    'message_text',
    'delivery_mode',
    'delivery_status',
    'telegram_response',
    'created_at',
  ],
  Log_Keamanan: [
    'id',
    'sto_code',
    'slot_id',
    'officer_name',
    'event_type',
    'reason',
    'lat',
    'lng',
    'accuracy',
    'distance_to_sto_m',
    'created_at',
  ],
};

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  if (!map.gsheet_webhook_url && process.env.GSHEET_WEBHOOK_URL) {
    map.gsheet_webhook_url = process.env.GSHEET_WEBHOOK_URL;
  }
  if (process.env.GSHEET_SPREADSHEET_ID) {
    map.gsheet_spreadsheet_id = process.env.GSHEET_SPREADSHEET_ID;
  }
  return map;
}

export function extractSpreadsheetId(input) {
  if (!input) return DEFAULT_SPREADSHEET_ID;
  const match = String(input).match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  return match ? match[1] : String(input).trim() || DEFAULT_SPREADSHEET_ID;
}

export function getAppsScriptSource() {
  const gsPath = path.resolve(import.meta.dirname, '..', 'scripts', 'google-apps-script.gs');
  return fs.existsSync(gsPath) ? fs.readFileSync(gsPath, 'utf8') : '';
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function buildSnapshotTables() {
  const stos = db.prepare('SELECT * FROM stos ORDER BY id ASC').all();
  const points = db
    .prepare(
      `SELECT p.*, s.code AS sto_code FROM sto_points p JOIN stos s ON s.id = p.sto_id ORDER BY p.sto_id ASC, p.id ASC`
    )
    .all();
  const slots = db
    .prepare(
      `SELECT ps.*, s.code AS sto_code, s.name AS sto_name
       FROM patrol_slots ps JOIN stos s ON s.id = ps.sto_id ORDER BY ps.id ASC`
    )
    .all();
  const items = db
    .prepare(
      `SELECT pi.*, s.code AS sto_code
       FROM patrol_items pi
       JOIN patrol_slots ps ON ps.id = pi.slot_id
       JOIN stos s ON s.id = ps.sto_id
       ORDER BY pi.id ASC`
    )
    .all();
  const findings = db
    .prepare(
      `SELECT f.*, s.code AS sto_code
       FROM findings f JOIN stos s ON s.id = f.sto_id ORDER BY f.id ASC`
    )
    .all();
  const telegramLogs = db
    .prepare(
      `SELECT tl.*, s.code AS sto_code
       FROM telegram_logs tl LEFT JOIN stos s ON s.id = tl.sto_id ORDER BY tl.id ASC`
    )
    .all();
  const securityLogs = db
    .prepare(
      `SELECT sl.*, s.code AS sto_code
       FROM security_logs sl LEFT JOIN stos s ON s.id = sl.sto_id ORDER BY sl.id ASC`
    )
    .all();

  const val = (v) => (v === null || v === undefined ? '' : String(v));
  const safeCellPhoto = (p) => {
    const s = val(p);
    return s.length > 48000 ? '[Foto Real-Time Terlampir di SIPAS]' : s;
  };

  return {
    Master_STO: [
      SHEET_HEADERS.Master_STO,
      ...stos.map((r) => [
        val(r.id),
        val(r.code),
        val(r.name),
        val(r.region),
        val(r.operation_mode),
        r.has_monthly_tank ? 'YA' : 'TIDAK',
        val(r.lat),
        val(r.lng),
        val(r.geofence_radius_m),
        val(r.assigned_officer),
        val(r.korlap_name),
        val(r.created_at),
      ]),
    ],
    Titik_Referensi: [
      SHEET_HEADERS.Titik_Referensi,
      ...points.map((r) => [
        val(r.id),
        val(r.sto_id),
        val(r.sto_code),
        val(r.type),
        val(r.name),
        val(r.location_room),
        r.is_default ? 'YA' : 'TIDAK',
        val(r.created_by),
        val(r.created_at),
      ]),
    ],
    Patrol_Slots: [
      SHEET_HEADERS.Patrol_Slots,
      ...slots.map((r) => [
        val(r.id),
        val(r.sto_id),
        val(r.sto_code),
        val(r.sto_name),
        val(r.shift_date),
        val(r.slot_label),
        val(r.slot_number),
        val(r.opened_at),
        val(r.deadline_at),
        val(r.reminder_count),
        val(r.last_reminder_at),
        val(r.status),
        val(r.submitted_at),
        val(r.officer_name),
        r.korlap_notified ? 'YA' : 'TIDAK',
        val(r.gps_lat),
        val(r.gps_lng),
        val(r.gps_accuracy),
        val(r.notes),
      ]),
    ],
    Detail_Patroli: [
      SHEET_HEADERS.Detail_Patroli,
      ...items.map((r) => [
        val(r.id),
        val(r.slot_id),
        val(r.sto_code),
        val(r.category),
        val(r.point_id),
        val(r.point_type),
        val(r.point_name),
        val(r.location_room),
        val(r.status),
        val(r.notes),
        safeCellPhoto(r.photo_path),
        val(r.captured_at),
        val(r.gps_lat),
        val(r.gps_lng),
        val(r.gps_accuracy),
        r.is_anomaly ? 'YA' : 'TIDAK',
      ]),
    ],
    Temuan_OM: [
      SHEET_HEADERS.Temuan_OM,
      ...findings.map((r) => [
        val(r.id),
        val(r.code),
        val(r.source),
        val(r.sto_id),
        val(r.sto_code),
        val(r.slot_id),
        val(r.title),
        val(r.description),
        val(r.urgency),
        val(r.reported_by),
        val(r.reported_at),
        val(r.gps_lat),
        val(r.gps_lng),
        val(r.status),
        val(r.verified_by),
        val(r.verified_at),
        val(r.verification_notes),
        val(r.escalated_to),
        val(r.escalated_at),
        val(r.escalation_notes),
        val(r.closed_by),
        val(r.closed_at),
        val(r.resolution_notes),
      ]),
    ],
    Log_Telegram: [
      SHEET_HEADERS.Log_Telegram,
      ...telegramLogs.map((r) => [
        val(r.id),
        val(r.recipient_role),
        val(r.event_type),
        val(r.sto_code),
        val(r.slot_id),
        val(r.finding_id),
        val(r.message_text),
        val(r.delivery_mode),
        val(r.delivery_status),
        val(r.telegram_response),
        val(r.created_at),
      ]),
    ],
    Log_Keamanan: [
      SHEET_HEADERS.Log_Keamanan,
      ...securityLogs.map((r) => [
        val(r.id),
        val(r.sto_code),
        val(r.slot_id),
        val(r.officer_name),
        val(r.event_type),
        val(r.reason),
        val(r.lat),
        val(r.lng),
        val(r.accuracy),
        val(r.distance_to_sto_m),
        val(r.created_at),
      ]),
    ],
  };
}

function parseJsonOrExplainAppsScriptError(text) {
  const trimmed = String(text || '').trim();
  if (trimmed.startsWith('<')) {
    throw new Error(
      'Apps Script mengembalikan halaman HTML/Login. Pastikan saat Deploy Web App pilihan "Who has access" diset ke "Anyone".'
    );
  }
  const json = JSON.parse(trimmed || '{}');
  if (json.ok === false) {
    throw new Error(json.error || 'Apps Script mengembalikan error');
  }
  return json;
}

export async function testAppsScriptWebhook(urlInput, spreadsheetIdInput) {
  const webhookUrl = String(urlInput || '').trim();
  if (!webhookUrl) {
    throw new Error('URL Web App Apps Script wajib diisi');
  }
  const spreadsheetId = extractSpreadsheetId(spreadsheetIdInput || getSettings().gsheet_spreadsheet_id);
  const sep = webhookUrl.includes('?') ? '&' : '?';
  const res = await fetch(
    `${webhookUrl}${sep}action=ping&spreadsheetId=${encodeURIComponent(spreadsheetId)}`,
    { method: 'GET', redirect: 'follow' }
  );
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} dari Apps Script`);
  return parseJsonOrExplainAppsScriptError(text);
}

export async function syncAllToGoogleSheet() {
  if (process.env.SIPAS_DISABLE_GSHEET_SYNC === '1') {
    return { ok: true, mode: 'SKIPPED_IN_TEST' };
  }
  const settings = getSettings();
  const spreadsheetId = extractSpreadsheetId(settings.gsheet_spreadsheet_id);
  const webhookUrl = (settings.gsheet_webhook_url || '').trim();
  const tables = buildSnapshotTables();
  const nowIso = new Date().toISOString();

  // Mode 1: Apps Script Web App URL (standalone anywhere, even without Antigravity)
  if (webhookUrl) {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'syncAll', spreadsheetId, tables }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Apps Script HTTP ${res.status}: ${text.slice(0, 200)}`);
    const parsed = parseJsonOrExplainAppsScriptError(text);
    db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run('gsheet_last_sync_at', nowIso);
    return { ok: true, mode: 'APPS_SCRIPT', spreadsheetId, synced: parsed.synced || [] };
  }

  // Mode 2: Local gsheets plugin CLI (works inside Antigravity session)
  const ops = [];
  for (const [sheetName, rows] of Object.entries(tables)) {
    ops.push({ op: 'clear', range: `${sheetName}!A2:Z2000` });
    ops.push({ op: 'write', range: `${sheetName}!A1`, data: rows });
  }
  const tmpFile = path.join(os.tmpdir(), `sipas-gsheets-batch-${Date.now()}.json`);
  fs.writeFileSync(tmpFile, JSON.stringify(ops));
  try {
    await execFileAsync('gsheets', ['mutate', 'batch', spreadsheetId, '-f', tmpFile], { timeout: 25000 });
    db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run('gsheet_last_sync_at', nowIso);
    return { ok: true, mode: 'GSHEETS_CLI', spreadsheetId };
  } catch (err) {
    throw new Error(
      `Sinkronisasi via plugin Antigravity gagal dan Apps Script Web App URL belum diisi. Pasang Apps Script untuk mode standalone (${err.message}).`
    );
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
}

let syncTimer = null;
export function queueSheetSync() {
  if (process.env.SIPAS_DISABLE_GSHEET_SYNC === '1') return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncAllToGoogleSheet().catch((err) => {
      console.warn('Background Google Sheet sync note:', err.message);
    });
  }, 600);
}

export async function flushOrQueueSheetSync() {
  if (process.env.SIPAS_DISABLE_GSHEET_SYNC === '1') return;
  if (IS_VERCEL) {
    try {
      await syncAllToGoogleSheet();
    } catch (err) {
      console.warn('Vercel Google Sheet sync warning:', err.message);
    }
    return;
  }
  queueSheetSync();
}

let hydrationDone = false;
let hydrationPromise = null;
export async function ensureHydratedFromGoogleSheet() {
  if (process.env.SIPAS_DISABLE_GSHEET_SYNC === '1') return;
  if (!IS_VERCEL && process.env.SIPAS_HYDRATE_ON_START !== '1') return;
  if (hydrationDone) return;
  const stoCount = db.prepare('SELECT COUNT(*) AS c FROM stos').get().c;
  if (stoCount > 0) {
    hydrationDone = true;
    return;
  }
  if (!hydrationPromise) {
    hydrationPromise = (async () => {
      try {
        await pullMasterFromGoogleSheet();
      } catch (err) {
        console.warn('Cold-start Google Sheet hydration note:', err.message);
      } finally {
        hydrationDone = true;
        hydrationPromise = null;
      }
    })();
  }
  await hydrationPromise;
}

async function fetchSheetCsvRows(spreadsheetId, sheetName) {
  const url = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(
    sheetName
  )}`;
  const res = await fetch(url);
  if (res.ok) {
    const text = await res.text();
    const parsed = parseCsv(text);
    if (parsed.length > 0) return parsed;
  }
  const { stdout } = await execFileAsync(
    'gsheets',
    ['readonly', 'read', spreadsheetId, `${sheetName}!A1:Z1000`, '--json'],
    { timeout: 20000 }
  );
  return JSON.parse(stdout || '[]');
}

export async function pullMasterFromGoogleSheet() {
  const settings = getSettings();
  const spreadsheetId = extractSpreadsheetId(settings.gsheet_spreadsheet_id);
  const webhookUrl = (settings.gsheet_webhook_url || '').trim();

  let stoRows = [];
  let ptRows = [];
  let sourceMode = 'PUBLIC_CSV';

  if (webhookUrl) {
    const sep = webhookUrl.includes('?') ? '&' : '?';
    const res = await fetch(
      `${webhookUrl}${sep}action=pullMaster&spreadsheetId=${encodeURIComponent(spreadsheetId)}`,
      { method: 'GET', redirect: 'follow' }
    );
    const text = await res.text();
    if (!res.ok) throw new Error(`Apps Script HTTP ${res.status}`);
    const data = parseJsonOrExplainAppsScriptError(text);
    stoRows = data.masterRows || [];
    ptRows = data.pointRows || [];
    sourceMode = 'APPS_SCRIPT';
  } else {
    stoRows = await fetchSheetCsvRows(spreadsheetId, 'Master_STO');
    try {
      ptRows = await fetchSheetCsvRows(spreadsheetId, 'Titik_Referensi');
    } catch {
      ptRows = [];
    }
  }

  if (stoRows.length < 2) {
    return {
      ok: true,
      mode: sourceMode,
      importedStos: 0,
      importedPoints: 0,
      message: 'Sheet Master_STO masih kosong (hanya header).',
    };
  }

  const headers = stoRows[0].map((h) => String(h).trim().toLowerCase());
  const idx = (name) => headers.indexOf(name);

  let importedStos = 0;
  const nowIso = new Date().toISOString();

  for (const row of stoRows.slice(1)) {
    const code = String(row[idx('code')] || '').trim().toUpperCase();
    const name = String(row[idx('name')] || '').trim();
    if (!code || !name) continue;

    const region = String(row[idx('region')] || 'Witel Regional').trim();
    const opMode = String(row[idx('operation_mode')] || '24/7').trim() === '12/5' ? '12/5' : '24/7';
    const monthlyRaw = String(row[idx('has_monthly_tank')] || '').trim().toUpperCase();
    const hasMonthly = monthlyRaw === 'YA' || monthlyRaw === '1' || monthlyRaw === 'TRUE' ? 1 : 0;
    const lat = Number(row[idx('lat')]) || -6.2;
    const lng = Number(row[idx('lng')]) || 106.8166;
    const radius = Number(row[idx('geofence_radius_m')]) || 350;
    const officer = String(row[idx('assigned_officer')] || 'Petugas Lapangan').trim();
    const korlap = String(row[idx('korlap_name')] || 'Korlap Area').trim();

    const existing = db.prepare('SELECT id FROM stos WHERE code = ?').get(code);
    let stoId;
    if (existing) {
      stoId = existing.id;
      db.prepare(
        `UPDATE stos SET name = ?, region = ?, operation_mode = ?, has_monthly_tank = ?, lat = ?, lng = ?, geofence_radius_m = ?, assigned_officer = ?, korlap_name = ? WHERE id = ?`
      ).run(name, region, opMode, hasMonthly, lat, lng, radius, officer, korlap, stoId);
    } else {
      const info = db
        .prepare(
          `INSERT INTO stos (code, name, region, operation_mode, has_monthly_tank, lat, lng, geofence_radius_m, assigned_officer, korlap_name, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(code, name, region, opMode, hasMonthly, lat, lng, radius, officer, korlap, nowIso);
      stoId = Number(info.lastInsertRowid);
    }
    ensureDefaultPointsForSto(stoId);
    importedStos++;
  }

  let importedPoints = 0;
  if (ptRows.length >= 2) {
    const pHeaders = ptRows[0].map((h) => String(h).trim().toLowerCase());
    const pIdx = (name) => pHeaders.indexOf(name);
    for (const row of ptRows.slice(1)) {
      const stoCode = String(row[pIdx('sto_code')] || '').trim().toUpperCase();
      const type = String(row[pIdx('type')] || '').trim();
      const name = String(row[pIdx('name')] || '').trim();
      const room = String(row[pIdx('location_room')] || '').trim();
      if (!stoCode || !['sumur', 'EGB', 'IGB'].includes(type) || !room) continue;
      const sto = db.prepare('SELECT id FROM stos WHERE code = ?').get(stoCode);
      if (!sto) continue;
      const exists = db
        .prepare('SELECT id FROM sto_points WHERE sto_id = ? AND type = ? AND location_room = ?')
        .get(sto.id, type, room);
      if (!exists) {
        db.prepare(
          `INSERT INTO sto_points (sto_id, type, name, location_room, is_default, created_by, created_at)
           VALUES (?, ?, ?, ?, 0, ?, ?)`
        ).run(sto.id, type, name || `${type.toUpperCase()} — ${room}`, room, 'Google Sheet Import', nowIso);
        importedPoints++;
      }
    }
  }

  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run('gsheet_last_sync_at', nowIso);

  return { ok: true, mode: sourceMode, importedStos, importedPoints, spreadsheetId };
}
