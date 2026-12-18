import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { db, ensureDefaultPointsForSto } from './db.js';
import { IS_VERCEL, runInVercelBackground } from './utils.js';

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
    'reminder_count',
    'last_reminder_at',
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
  Bot_Subscribers: [
    'chat_id',
    'chat_type',
    'display_name',
    'username',
    'role',
    'active',
    'subscribed_at',
    'last_seen_at',
  ],
  Akun_Unit: [
    'id',
    'username',
    'unit_name',
    'role',
    'sto_code',
    'full_name',
    'telegram_id',
    'password_hash',
    'active',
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
  const subscribers = db.prepare('SELECT * FROM bot_subscribers ORDER BY id ASC').all();
  const unitUsers = db.prepare('SELECT * FROM unit_users ORDER BY id ASC').all();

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
        val(r.reminder_count ?? 0),
        val(r.last_reminder_at),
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
    Bot_Subscribers: [
      SHEET_HEADERS.Bot_Subscribers,
      ...subscribers.map((r) => [
        val(r.chat_id),
        val(r.chat_type),
        val(r.display_name),
        val(r.username),
        val(r.role),
        r.active ? 'YA' : 'TIDAK',
        val(r.subscribed_at),
        val(r.last_seen_at),
      ]),
    ],
    Akun_Unit: [
      SHEET_HEADERS.Akun_Unit,
      ...unitUsers.map((r) => [
        val(r.id),
        val(r.username),
        val(r.unit_name),
        val(r.role),
        val(r.sto_code),
        val(r.full_name),
        val(r.telegram_id),
        val(r.password_hash),
        r.active ? 'YA' : 'TIDAK',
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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(
      `${webhookUrl}${sep}action=ping&spreadsheetId=${encodeURIComponent(spreadsheetId)}`,
      { method: 'GET', redirect: 'follow', signal: controller.signal }
    );
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status} dari Apps Script`);
    return parseJsonOrExplainAppsScriptError(text);
  } finally {
    clearTimeout(timer);
  }
}

export async function checkAppsScriptBridgeStatus() {
  const settings = getSettings();
  const webhookUrl = (settings.gsheet_webhook_url || '').trim();
  if (!webhookUrl) {
    return {
      configured: false,
      reachable: false,
      bridgeVersion: null,
      triggerActive: false,
      urlFetchAuthorized: null,
      lastBridgeError: '',
      lastSweepAt: '',
    };
  }
  try {
    const ping = await testAppsScriptWebhook(webhookUrl, settings.gsheet_spreadsheet_id);
    const bridge = ping.bridge || {};
    return {
      configured: true,
      reachable: true,
      spreadsheetName: ping.spreadsheetName || '',
      service: ping.service || '',
      bridgeVersion: bridge.bridgeVersion || 'legacy',
      triggerActive: Boolean(bridge.triggerActive),
      urlFetchAuthorized:
        typeof bridge.urlFetchAuthorized === 'boolean' ? bridge.urlFetchAuthorized : null,
      hasBotToken: Boolean(bridge.hasBotToken),
      autoOpenShifts: Boolean(bridge.autoOpenShifts),
      lastSweepAt: bridge.lastSweepAt || '',
      lastBridgeError: bridge.authError || bridge.lastBridgeError || bridge.triggerError || '',
    };
  } catch (err) {
    return {
      configured: true,
      reachable: false,
      bridgeVersion: null,
      triggerActive: false,
      urlFetchAuthorized: null,
      lastBridgeError: err.name === 'AbortError' ? 'Timeout menghubungi Apps Script' : err.message,
      lastSweepAt: '',
    };
  }
}

export async function syncAllToGoogleSheet(tableNames = null) {
  if (process.env.SIPAS_DISABLE_GSHEET_SYNC === '1') {
    return { ok: true, mode: 'SKIPPED_IN_TEST' };
  }
  const settings = getSettings();
  const spreadsheetId = extractSpreadsheetId(settings.gsheet_spreadsheet_id);
  const webhookUrl = (settings.gsheet_webhook_url || '').trim();
  const allTables = buildSnapshotTables();
  const targetNames =
    Array.isArray(tableNames) && tableNames.length > 0
      ? [...new Set(tableNames)].filter((name) =>
          Object.prototype.hasOwnProperty.call(allTables, name)
        )
      : Object.keys(allTables);
  const tables = {};
  for (const name of targetNames) {
    tables[name] = allTables[name];
  }
  if (Object.keys(tables).length === 0) {
    return { ok: true, mode: 'NO_TARGET_TABLES', spreadsheetId, synced: [] };
  }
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
let pendingAllTables = false;
const pendingTableNames = new Set();

export function queueSheetSync(tableNames = null) {
  if (process.env.SIPAS_DISABLE_GSHEET_SYNC === '1') return;
  if (Array.isArray(tableNames) && tableNames.length > 0) {
    if (!pendingAllTables) {
      for (const name of tableNames) pendingTableNames.add(name);
    }
  } else {
    pendingAllTables = true;
    pendingTableNames.clear();
  }
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    const tablesToSync = pendingAllTables ? null : [...pendingTableNames];
    pendingAllTables = false;
    pendingTableNames.clear();
    syncTimer = null;
    syncAllToGoogleSheet(tablesToSync).catch((err) => {
      console.warn('Background Google Sheet sync note:', err.message);
    });
  }, 600);
}

export async function flushOrQueueSheetSync(tableNames = null, { forceAwait = false } = {}) {
  if (process.env.SIPAS_DISABLE_GSHEET_SYNC === '1') return;
  if (IS_VERCEL) {
    const runSync = () =>
      syncAllToGoogleSheet(tableNames).catch((err) => {
        console.warn('Vercel Google Sheet sync warning:', err.message);
      });
    if (!forceAwait && runInVercelBackground(runSync)) {
      return;
    }
    await runSync();
    return;
  }
  queueSheetSync(tableNames);
}

let hydrationDone = false;
let hydrationPromise = null;
let lastHydratedAtMs = 0;

export function isSheetHydrationReady() {
  if (process.env.SIPAS_DISABLE_GSHEET_SYNC === '1') return true;
  if (!IS_VERCEL && process.env.SIPAS_HYDRATE_ON_START !== '1') return true;
  if (!hydrationDone) return false;
  return db.prepare('SELECT COUNT(*) AS c FROM stos').get().c > 0;
}

export function scheduleBackgroundSheetRefresh({ maxAgeMs = 30000, skipDetails = true } = {}) {
  if (process.env.SIPAS_DISABLE_GSHEET_SYNC === '1' || !IS_VERCEL) return false;
  if (hydrationPromise || Date.now() - lastHydratedAtMs < maxAgeMs) return false;
  return runInVercelBackground(() =>
    ensureHydratedFromGoogleSheet({ refreshIfStale: true, maxAgeMs, skipDetails })
  );
}

export async function ensureHydratedFromGoogleSheet({
  refreshIfStale = false,
  maxAgeMs = 15000,
  skipDetails = false,
} = {}) {
  if (process.env.SIPAS_DISABLE_GSHEET_SYNC === '1') return;
  if (!IS_VERCEL && process.env.SIPAS_HYDRATE_ON_START !== '1') return;
  const stoCount = db.prepare('SELECT COUNT(*) AS c FROM stos').get().c;
  const isStale = refreshIfStale && Date.now() - lastHydratedAtMs >= maxAgeMs;
  if (hydrationDone && stoCount > 0 && !isStale) return;

  if (!hydrationPromise) {
    hydrationPromise = (async () => {
      try {
        await pullMasterFromGoogleSheet({ skipDetails });
        lastHydratedAtMs = Date.now();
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
  try {
    const res = await fetch(url);
    if (res.ok) {
      const text = await res.text();
      const parsed = parseCsv(text);
      if (parsed.length > 0) return parsed;
    }
  } catch {
    // Fallback to gsheets CLI when available
  }
  const { stdout } = await execFileAsync(
    'gsheets',
    ['readonly', 'read', spreadsheetId, `${sheetName}!A1:Z1000`, '--json'],
    { timeout: 20000 }
  );
  return JSON.parse(stdout || '[]');
}

/** Safely sync Telegram Bot credentials & reminder interval to Google Apps Script ScriptProperties (write-only). */
export async function syncTelegramConfigToAppsScript({
  botToken = '',
  omChatId = '',
  korlapChatId = '',
  findingReminderMinutes = 30,
  clearToken = false,
  webAppOrigin = '',
  autoOpenShifts = undefined,
} = {}) {
  const settings = getSettings();
  const webhookUrl = (settings.gsheet_webhook_url || '').trim();
  if (!webhookUrl) return { ok: false, skipped: true, reason: 'Webhook Google Apps Script belum diatur' };

  const spreadsheetId = extractSpreadsheetId(settings.gsheet_spreadsheet_id);
  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'follow',
      body: JSON.stringify({
        action: 'saveTelegramConfig',
        spreadsheetId,
        botToken,
        omChatId,
        korlapChatId,
        findingReminderMinutes,
        clearToken,
        webAppOrigin,
        ...(autoOpenShifts !== undefined ? { autoOpenShifts: Boolean(autoOpenShifts) } : {}),
      }),
    });
    const text = await res.text();
    const json = parseJsonOrExplainAppsScriptError(text);
    return json;
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function toIsoStringOrEmpty(raw) {
  if (!raw) return '';
  const s = String(raw).trim();
  if (!s) return '';
  const ms = new Date(s).getTime();
  return Number.isNaN(ms) ? s : new Date(ms).toISOString();
}

function parseBoolCell(raw) {
  const up = String(raw || '').trim().toUpperCase();
  return up === 'YA' || up === '1' || up === 'TRUE';
}

async function tryFetchSecondarySheetRows(spreadsheetId, sheetName) {
  try {
    return await fetchSheetCsvRows(spreadsheetId, sheetName);
  } catch {
    return [];
  }
}

async function fetchAppsScriptActionJson(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: 'GET', redirect: 'follow', signal: controller.signal });
    if (!res.ok) return null;
    const text = await res.text();
    const json = parseJsonOrExplainAppsScriptError(text);
    return json?.ok && Array.isArray(json.masterRows) ? json : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function pullMasterFromGoogleSheet({ skipDetails = false, timeoutMs = 8000 } = {}) {
  const settings = getSettings();
  const spreadsheetId = extractSpreadsheetId(settings.gsheet_spreadsheet_id);
  const webhookUrl = (settings.gsheet_webhook_url || '').trim();

  let stoRows = [];
  let ptRows = [];
  let slotRows = [];
  let detailRows = [];
  let findingRows = [];
  let telegramLogRows = [];
  let securityLogRows = [];
  let subscriberRows = [];
  let unitUserRows = [];
  let sourceMode = 'PUBLIC_CSV';

  if (webhookUrl) {
    const sep = webhookUrl.includes('?') ? '&' : '?';
    let pulledAll = false;
    const actionsToTry = skipDetails ? ['pullLite', 'pullAll'] : ['pullAll'];
    for (const act of actionsToTry) {
      const allJson = await fetchAppsScriptActionJson(
        `${webhookUrl}${sep}action=${act}&spreadsheetId=${encodeURIComponent(spreadsheetId)}`,
        timeoutMs
      );
      if (allJson) {
        stoRows = allJson.masterRows || [];
        ptRows = allJson.pointRows || [];
        slotRows = allJson.slotRows || [];
        detailRows = skipDetails ? [] : allJson.detailRows || [];
        findingRows = allJson.findingRows || [];
        telegramLogRows = allJson.telegramLogRows || [];
        securityLogRows = allJson.securityLogRows || [];
        subscriberRows = allJson.subscriberRows || [];
        unitUserRows =
          Array.isArray(allJson.unitUserRows)
            ? allJson.unitUserRows
            : await tryFetchSecondarySheetRows(spreadsheetId, 'Akun_Unit');
        sourceMode = act === 'pullLite' ? 'APPS_SCRIPT_LITE' : 'APPS_SCRIPT_FULL';
        pulledAll = true;
        break;
      }
    }

    if (!pulledAll) {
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

      const [sRows, dRows, fRows, tRows, secRows, subRows, userRows] = await Promise.all([
        tryFetchSecondarySheetRows(spreadsheetId, 'Patrol_Slots'),
        skipDetails ? Promise.resolve([]) : tryFetchSecondarySheetRows(spreadsheetId, 'Detail_Patroli'),
        tryFetchSecondarySheetRows(spreadsheetId, 'Temuan_OM'),
        tryFetchSecondarySheetRows(spreadsheetId, 'Log_Telegram'),
        tryFetchSecondarySheetRows(spreadsheetId, 'Log_Keamanan'),
        tryFetchSecondarySheetRows(spreadsheetId, 'Bot_Subscribers'),
        tryFetchSecondarySheetRows(spreadsheetId, 'Akun_Unit'),
      ]);
      slotRows = sRows;
      detailRows = dRows;
      findingRows = fRows;
      telegramLogRows = tRows;
      securityLogRows = secRows;
      subscriberRows = subRows;
      unitUserRows = userRows;
    }
  } else {
    stoRows = await fetchSheetCsvRows(spreadsheetId, 'Master_STO');
    const [pRows, sRows, dRows, fRows, tRows, secRows, subRows, userRows] = await Promise.all([
      tryFetchSecondarySheetRows(spreadsheetId, 'Titik_Referensi'),
      tryFetchSecondarySheetRows(spreadsheetId, 'Patrol_Slots'),
      skipDetails ? Promise.resolve([]) : tryFetchSecondarySheetRows(spreadsheetId, 'Detail_Patroli'),
      tryFetchSecondarySheetRows(spreadsheetId, 'Temuan_OM'),
      tryFetchSecondarySheetRows(spreadsheetId, 'Log_Telegram'),
      tryFetchSecondarySheetRows(spreadsheetId, 'Log_Keamanan'),
      tryFetchSecondarySheetRows(spreadsheetId, 'Bot_Subscribers'),
      tryFetchSecondarySheetRows(spreadsheetId, 'Akun_Unit'),
    ]);
    ptRows = pRows;
    slotRows = sRows;
    detailRows = dRows;
    findingRows = fRows;
    telegramLogRows = tRows;
    securityLogRows = secRows;
    subscriberRows = subRows;
    unitUserRows = userRows;
  }

  let importedUsers = 0;
  if (unitUserRows.length >= 2) {
    const uH = unitUserRows[0].map((h) => String(h).trim().toLowerCase());
    const uIdx = (n) => uH.indexOf(n);
    const validRoles = new Set(['Petugas Lapangan', 'Korlap', 'Tim OM', 'Admin STO']);
    const fallbackNow = new Date().toISOString();
    for (const row of unitUserRows.slice(1)) {
      const username = String(row[uIdx('username')] || '').trim().toLowerCase();
      const passwordHash = String(row[uIdx('password_hash')] || '').trim();
      const fullName = String(row[uIdx('full_name')] || '').trim();
      if (!username || !passwordHash || !fullName) continue;
      const unitName = String(row[uIdx('unit_name')] || 'Petugas Lapangan').trim();
      const rawRole = String(row[uIdx('role')] || 'Petugas Lapangan').trim();
      const role = validRoles.has(rawRole) ? rawRole : 'Petugas Lapangan';
      const stoCode = String(row[uIdx('sto_code')] || 'ALL').trim().toUpperCase() || 'ALL';
      const telegramId = String(row[uIdx('telegram_id')] || '').trim();
      const active = parseBoolCell(row[uIdx('active')]) ? 1 : 0;
      const createdAt = toIsoStringOrEmpty(row[uIdx('created_at')]) || fallbackNow;

      db.prepare(
        `INSERT INTO unit_users (username, password_hash, unit_name, role, sto_code, full_name, telegram_id, active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(username) DO UPDATE SET
           password_hash = excluded.password_hash,
           unit_name = excluded.unit_name,
           role = excluded.role,
           sto_code = excluded.sto_code,
           full_name = excluded.full_name,
           telegram_id = excluded.telegram_id,
           active = excluded.active`
      ).run(username, passwordHash, unitName, role, stoCode, fullName, telegramId, active, createdAt);
      importedUsers++;
    }
  }

  let importedSubscribers = 0;
  if (subscriberRows.length >= 2) {
    const subH = subscriberRows[0].map((h) => String(h).trim().toLowerCase());
    const subIdx = (n) => subH.indexOf(n);
    const fallbackNow = new Date().toISOString();
    for (const row of subscriberRows.slice(1)) {
      const chatId = String(row[subIdx('chat_id')] || '').trim();
      if (!chatId) continue;
      const chatType = String(row[subIdx('chat_type')] || 'private').trim() || 'private';
      const displayName = String(row[subIdx('display_name')] || '').trim();
      const username = String(row[subIdx('username')] || '').trim();
      const role = String(row[subIdx('role')] || 'ALL').trim().toUpperCase() || 'ALL';
      const active = parseBoolCell(row[subIdx('active')]) ? 1 : 0;
      const subscribedAt = toIsoStringOrEmpty(row[subIdx('subscribed_at')]) || fallbackNow;
      const lastSeenAt = toIsoStringOrEmpty(row[subIdx('last_seen_at')]) || fallbackNow;

      db.prepare(
        `INSERT INTO bot_subscribers (chat_id, chat_type, display_name, username, role, active, subscribed_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(chat_id) DO UPDATE SET
           chat_type = excluded.chat_type,
           display_name = COALESCE(NULLIF(excluded.display_name, ''), bot_subscribers.display_name),
           username = COALESCE(NULLIF(excluded.username, ''), bot_subscribers.username),
           role = excluded.role,
           last_seen_at = MAX(bot_subscribers.last_seen_at, excluded.last_seen_at)`
      ).run(chatId, chatType, displayName, username, role, active, subscribedAt, lastSeenAt);
      importedSubscribers++;
    }
  }

  if (stoRows.length < 2) {
    return {
      ok: true,
      mode: sourceMode,
      importedStos: 0,
      importedPoints: 0,
      importedSlots: 0,
      importedFindings: 0,
      importedTelegramLogs: 0,
      message: 'Sheet Master_STO masih kosong (hanya header).',
    };
  }

  const headers = stoRows[0].map((h) => String(h).trim().toLowerCase());
  const idx = (name) => headers.indexOf(name);

  let importedStos = 0;
  const stoIdMap = new Map();
  const stoByCode = new Map();
  const nowIso = new Date().toISOString();

  for (const row of stoRows.slice(1)) {
    const code = String(row[idx('code')] || '').trim().toUpperCase();
    const name = String(row[idx('name')] || '').trim();
    if (!code || !name) continue;

    const region = String(row[idx('region')] || 'Witel Regional').trim();
    const opMode = String(row[idx('operation_mode')] || '24/7').trim() === '12/5' ? '12/5' : '24/7';
    const hasMonthly = parseBoolCell(row[idx('has_monthly_tank')]) ? 1 : 0;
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
    stoByCode.set(code, stoId);
    const rawSheetStoId = idx('id') !== -1 ? String(row[idx('id')] || '').trim() : '';
    if (rawSheetStoId) stoIdMap.set(rawSheetStoId, stoId);
    importedStos++;
  }

  let importedPoints = 0;
  const pointIdMap = new Map();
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
      let ptId;
      if (exists) {
        ptId = exists.id;
      } else {
        const pInfo = db
          .prepare(
            `INSERT INTO sto_points (sto_id, type, name, location_room, is_default, created_by, created_at)
             VALUES (?, ?, ?, ?, 0, ?, ?)`
          )
          .run(sto.id, type, name || `${type.toUpperCase()} — ${room}`, room, 'Google Sheet Import', nowIso);
        ptId = Number(pInfo.lastInsertRowid);
        importedPoints++;
      }
      const rawPtId = pIdx('id') !== -1 ? String(row[pIdx('id')] || '').trim() : '';
      if (rawPtId) pointIdMap.set(rawPtId, ptId);
    }
  }

  let importedSlots = 0;
  const slotIdMap = new Map();
  if (slotRows.length >= 2) {
    const sH = slotRows[0].map((h) => String(h).trim().toLowerCase());
    const sIdx = (n) => sH.indexOf(n);
    const validSlotStatuses = new Set(['OPEN', 'HIJAU', 'TEMUAN', 'TERLEWAT']);
    for (const row of slotRows.slice(1)) {
      const stoCode = sIdx('sto_code') !== -1 ? String(row[sIdx('sto_code')] || '').trim().toUpperCase() : '';
      const rawStoId = sIdx('sto_id') !== -1 ? String(row[sIdx('sto_id')] || '').trim() : '';
      const stoId = (stoCode && stoByCode.get(stoCode)) || stoIdMap.get(rawStoId);
      if (!stoId) continue;

      const shiftDate = String(row[sIdx('shift_date')] || '').trim() || nowIso.slice(0, 10);
      const slotLabel = String(row[sIdx('slot_label')] || '').trim() || 'Slot Patroli';
      const slotNumber = Number(row[sIdx('slot_number')]) || 1;
      const openedAt = toIsoStringOrEmpty(row[sIdx('opened_at')]) || nowIso;
      const deadlineAt = toIsoStringOrEmpty(row[sIdx('deadline_at')]) || nowIso;
      const remCount = Number(row[sIdx('reminder_count')]) || 0;
      const lastRemAt = toIsoStringOrEmpty(row[sIdx('last_reminder_at')]) || null;
      const rawStatus = String(row[sIdx('status')] || '').trim().toUpperCase();
      const status = validSlotStatuses.has(rawStatus) ? rawStatus : 'OPEN';
      const submittedAt = toIsoStringOrEmpty(row[sIdx('submitted_at')]) || null;
      const officerName = String(row[sIdx('officer_name')] || '').trim();
      const korlapNotified = parseBoolCell(row[sIdx('korlap_notified')]) ? 1 : 0;
      const gpsLat = row[sIdx('gps_lat')] !== '' && row[sIdx('gps_lat')] != null ? Number(row[sIdx('gps_lat')]) : null;
      const gpsLng = row[sIdx('gps_lng')] !== '' && row[sIdx('gps_lng')] != null ? Number(row[sIdx('gps_lng')]) : null;
      const gpsAcc = row[sIdx('gps_accuracy')] !== '' && row[sIdx('gps_accuracy')] != null ? Number(row[sIdx('gps_accuracy')]) : null;
      const notes = String(row[sIdx('notes')] || '');

      const existingSlot = db
        .prepare(
          'SELECT id, status, reminder_count FROM patrol_slots WHERE sto_id = ? AND shift_date = ? AND slot_number = ? AND opened_at = ?'
        )
        .get(stoId, shiftDate, slotNumber, openedAt);

      let slotId;
      if (existingSlot) {
        slotId = existingSlot.id;
        if (existingSlot.status === 'OPEN') {
          const nextStatus = status !== 'OPEN' ? status : existingSlot.status;
          db.prepare(
            `UPDATE patrol_slots
             SET status = ?,
                 reminder_count = MAX(reminder_count, ?),
                 last_reminder_at = COALESCE(?, last_reminder_at),
                 submitted_at = COALESCE(?, submitted_at),
                 korlap_notified = MAX(korlap_notified, ?),
                 notes = COALESCE(NULLIF(?, ''), notes)
             WHERE id = ?`
          ).run(nextStatus, remCount, lastRemAt, submittedAt, korlapNotified, notes, slotId);
        }
      } else {
        const info = db
          .prepare(
            `INSERT INTO patrol_slots (sto_id, shift_date, slot_label, slot_number, opened_at, deadline_at, reminder_count, last_reminder_at, status, submitted_at, officer_name, korlap_notified, gps_lat, gps_lng, gps_accuracy, gps_verified, notes)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            stoId,
            shiftDate,
            slotLabel,
            slotNumber,
            openedAt,
            deadlineAt,
            remCount,
            lastRemAt,
            status,
            submittedAt,
            officerName,
            korlapNotified,
            gpsLat,
            gpsLng,
            gpsAcc,
            gpsLat != null ? 1 : 0,
            notes
          );
        slotId = Number(info.lastInsertRowid);
        importedSlots++;
      }

      const rawSheetSlotId = sIdx('id') !== -1 ? String(row[sIdx('id')] || '').trim() : '';
      if (rawSheetSlotId) slotIdMap.set(rawSheetSlotId, slotId);
    }
  }

  const slotAnomalyPhotos = new Map();
  if (detailRows.length >= 2) {
    const dH = detailRows[0].map((h) => String(h).trim().toLowerCase());
    const dIdx = (n) => dH.indexOf(n);
    const validItemStatus = new Set(['ada', 'tidak_ada']);
    const validCategories = new Set(['grounding', 'solar_harian', 'solar_bulanan']);

    for (const row of detailRows.slice(1)) {
      const rawSlotId = dIdx('slot_id') !== -1 ? String(row[dIdx('slot_id')] || '').trim() : '';
      const slotId = slotIdMap.get(rawSlotId);
      if (!slotId) continue;

      const rawCategory = String(row[dIdx('category')] || 'grounding').trim();
      const category = validCategories.has(rawCategory) ? rawCategory : 'grounding';
      const pointName = String(row[dIdx('point_name')] || '').trim() || 'Titik Patroli';
      const capturedAt = toIsoStringOrEmpty(row[dIdx('captured_at')]) || nowIso;
      const photoPath = String(row[dIdx('photo_path')] || '').trim();
      const isAnomaly = parseBoolCell(row[dIdx('is_anomaly')]) ? 1 : 0;

      if (isAnomaly && photoPath.startsWith('data:image/')) {
        const list = slotAnomalyPhotos.get(slotId) || [];
        list.push({ label: pointName, photo_path: photoPath, captured_at: capturedAt });
        slotAnomalyPhotos.set(slotId, list);
      }

      const existsItem = db
        .prepare(
          'SELECT id FROM patrol_items WHERE slot_id = ? AND category = ? AND point_name = ? AND captured_at = ?'
        )
        .get(slotId, category, pointName, capturedAt);
      if (existsItem) continue;

      const rawPtId = dIdx('point_id') !== -1 ? String(row[dIdx('point_id')] || '').trim() : '';
      const mappedPtId = rawPtId ? pointIdMap.get(rawPtId) || null : null;
      const rawItemStatus = String(row[dIdx('status')] || 'ada').trim();
      const itemStatus = validItemStatus.has(rawItemStatus) ? rawItemStatus : 'ada';

      db.prepare(
        `INSERT INTO patrol_items (slot_id, category, point_id, point_type, point_name, location_room, status, notes, photo_path, captured_at, gps_lat, gps_lng, gps_accuracy, is_anomaly)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        slotId,
        category,
        mappedPtId,
        String(row[dIdx('point_type')] || category),
        pointName,
        String(row[dIdx('location_room')] || ''),
        itemStatus,
        String(row[dIdx('notes')] || ''),
        photoPath,
        capturedAt,
        Number(row[dIdx('gps_lat')]) || -6.2,
        Number(row[dIdx('gps_lng')]) || 106.8166,
        Number(row[dIdx('gps_accuracy')]) || 10,
        isAnomaly
      );
    }
  }

  let importedFindings = 0;
  const findingIdMap = new Map();
  if (findingRows.length >= 2) {
    const fH = findingRows[0].map((h) => String(h).trim().toLowerCase());
    const fIdx = (n) => fH.indexOf(n);
    const statusOrder = { LAPORAN_OM: 1, VERIFIKASI: 2, ESKALASI: 3, DITUTUP: 4 };
    const validUrgency = new Set(['normal', 'tinggi', 'kritis']);

    for (const row of findingRows.slice(1)) {
      const code = String(row[fIdx('code')] || '').trim();
      if (!code) continue;

      const stoCode = fIdx('sto_code') !== -1 ? String(row[fIdx('sto_code')] || '').trim().toUpperCase() : '';
      const rawStoId = fIdx('sto_id') !== -1 ? String(row[fIdx('sto_id')] || '').trim() : '';
      const stoId = (stoCode && stoByCode.get(stoCode)) || stoIdMap.get(rawStoId);
      if (!stoId) continue;

      const rawSlotId = fIdx('slot_id') !== -1 ? String(row[fIdx('slot_id')] || '').trim() : '';
      const mappedSlotId = rawSlotId ? slotIdMap.get(rawSlotId) || null : null;
      const source = String(row[fIdx('source')] || '').trim() === 'lapor_darurat' ? 'lapor_darurat' : 'slot_anomali';
      const title = String(row[fIdx('title')] || '').trim() || `Temuan ${code}`;
      const description = String(row[fIdx('description')] || '').trim();
      const rawUrg = String(row[fIdx('urgency')] || 'normal').trim().toLowerCase();
      const urgency = validUrgency.has(rawUrg) ? rawUrg : 'normal';
      const reportedBy = String(row[fIdx('reported_by')] || 'Petugas').trim();
      const reportedAt = toIsoStringOrEmpty(row[fIdx('reported_at')]) || nowIso;
      const gpsLat = row[fIdx('gps_lat')] !== '' && row[fIdx('gps_lat')] != null ? Number(row[fIdx('gps_lat')]) : null;
      const gpsLng = row[fIdx('gps_lng')] !== '' && row[fIdx('gps_lng')] != null ? Number(row[fIdx('gps_lng')]) : null;
      const rawStatus = String(row[fIdx('status')] || 'LAPORAN_OM').trim().toUpperCase();
      const status = statusOrder[rawStatus] ? rawStatus : 'LAPORAN_OM';
      const verifiedBy = String(row[fIdx('verified_by')] || '') || null;
      const verifiedAt = toIsoStringOrEmpty(row[fIdx('verified_at')]) || null;
      const verificationNotes = String(row[fIdx('verification_notes')] || '') || null;
      const escalatedTo = String(row[fIdx('escalated_to')] || '') || null;
      const escalatedAt = toIsoStringOrEmpty(row[fIdx('escalated_at')]) || null;
      const escalationNotes = String(row[fIdx('escalation_notes')] || '') || null;
      const closedBy = String(row[fIdx('closed_by')] || '') || null;
      const closedAt = toIsoStringOrEmpty(row[fIdx('closed_at')]) || null;
      const resolutionNotes = String(row[fIdx('resolution_notes')] || '') || null;
      const remCount = fIdx('reminder_count') !== -1 ? Number(row[fIdx('reminder_count')]) || 0 : 0;
      const lastRemAt = fIdx('last_reminder_at') !== -1 ? toIsoStringOrEmpty(row[fIdx('last_reminder_at')]) || null : null;

      const existing = db.prepare('SELECT id, status, reminder_count, last_reminder_at FROM findings WHERE code = ?').get(code);
      let findingId;
      if (existing) {
        findingId = existing.id;
        const shouldAdvanceStatus = (statusOrder[status] || 1) > (statusOrder[existing.status] || 1);
        db.prepare(
          `UPDATE findings
           SET status = ?,
               verified_by = COALESCE(?, verified_by),
               verified_at = COALESCE(?, verified_at),
               verification_notes = COALESCE(?, verification_notes),
               escalated_to = COALESCE(?, escalated_to),
               escalated_at = COALESCE(?, escalated_at),
               escalation_notes = COALESCE(?, escalation_notes),
               closed_by = COALESCE(?, closed_by),
               closed_at = COALESCE(?, closed_at),
               resolution_notes = COALESCE(?, resolution_notes),
               reminder_count = MAX(reminder_count, ?),
               last_reminder_at = COALESCE(?, last_reminder_at)
           WHERE id = ?`
        ).run(
          shouldAdvanceStatus ? status : existing.status,
          verifiedBy,
          verifiedAt,
          verificationNotes,
          escalatedTo,
          escalatedAt,
          escalationNotes,
          closedBy,
          closedAt,
          resolutionNotes,
          remCount,
          lastRemAt,
          findingId
        );
      } else {
        const photos = mappedSlotId ? slotAnomalyPhotos.get(mappedSlotId) || [] : [];
        const fInfo = db
          .prepare(
            `INSERT INTO findings (code, source, sto_id, slot_id, title, description, urgency, reported_by, reported_at, gps_lat, gps_lng, gps_accuracy, photos_json, status, verified_by, verified_at, verification_notes, escalated_to, escalated_at, escalation_notes, closed_by, closed_at, resolution_notes, reminder_count, last_reminder_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 10, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            code,
            source,
            stoId,
            mappedSlotId,
            title,
            description,
            urgency,
            reportedBy,
            reportedAt,
            gpsLat,
            gpsLng,
            JSON.stringify(photos),
            status,
            verifiedBy,
            verifiedAt,
            verificationNotes,
            escalatedTo,
            escalatedAt,
            escalationNotes,
            closedBy,
            closedAt,
            resolutionNotes,
            remCount,
            lastRemAt
          );
        findingId = Number(fInfo.lastInsertRowid);
        importedFindings++;
      }

      const rawSheetFindingId = fIdx('id') !== -1 ? String(row[fIdx('id')] || '').trim() : '';
      if (rawSheetFindingId) findingIdMap.set(rawSheetFindingId, findingId);
    }
  }

  let importedTelegramLogs = 0;
  if (telegramLogRows.length >= 2) {
    const tH = telegramLogRows[0].map((h) => String(h).trim().toLowerCase());
    const tIdx = (n) => tH.indexOf(n);
    const validRoles = new Set(['TIM_OM', 'KORLAP']);
    const validEvents = new Set([
      'PATROLI_SELESAI',
      'ANOMALI_PATROLI',
      'LAPOR_DARURAT',
      'SLOT_TERLEWAT',
      'REMINDER_SLA',
      'REMINDER_TEMUAN',
      'UPDATE_OM',
    ]);

    for (const row of telegramLogRows.slice(1)) {
      const role = String(row[tIdx('recipient_role')] || '').trim().toUpperCase();
      const eventType = String(row[tIdx('event_type')] || '').trim().toUpperCase();
      const messageText = String(row[tIdx('message_text')] || '');
      if (!validRoles.has(role) || !validEvents.has(eventType) || !messageText) continue;

      const stoCode = tIdx('sto_code') !== -1 ? String(row[tIdx('sto_code')] || '').trim().toUpperCase() : '';
      const stoId = stoCode ? stoByCode.get(stoCode) || null : null;
      const rawSlotId = tIdx('slot_id') !== -1 ? String(row[tIdx('slot_id')] || '').trim() : '';
      const mappedSlotId = rawSlotId ? slotIdMap.get(rawSlotId) || null : null;
      const rawFindingId = tIdx('finding_id') !== -1 ? String(row[tIdx('finding_id')] || '').trim() : '';
      const mappedFindingId = rawFindingId ? findingIdMap.get(rawFindingId) || null : null;
      const createdAt = toIsoStringOrEmpty(row[tIdx('created_at')]) || nowIso;

      const existsLog = db
        .prepare(
          'SELECT id FROM telegram_logs WHERE recipient_role = ? AND event_type = ? AND created_at = ?'
        )
        .get(role, eventType, createdAt);
      if (existsLog) continue;

      db.prepare(
        `INSERT INTO telegram_logs (recipient_role, event_type, sto_id, slot_id, finding_id, message_text, photos_json, delivery_mode, delivery_status, telegram_response, created_at)
         VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?)`
      ).run(
        role,
        eventType,
        stoId,
        mappedSlotId,
        mappedFindingId,
        messageText,
        String(row[tIdx('delivery_mode')] || 'SIMULATED'),
        String(row[tIdx('delivery_status')] || 'SENT'),
        String(row[tIdx('telegram_response')] || ''),
        createdAt
      );
      importedTelegramLogs++;
    }
  }

  if (securityLogRows.length >= 2) {
    const kH = securityLogRows[0].map((h) => String(h).trim().toLowerCase());
    const kIdx = (n) => kH.indexOf(n);
    for (const row of securityLogRows.slice(1)) {
      const eventType = String(row[kIdx('event_type')] || '').trim();
      const officerName = String(row[kIdx('officer_name')] || '').trim();
      const createdAt = toIsoStringOrEmpty(row[kIdx('created_at')]) || nowIso;
      if (!eventType || !officerName) continue;

      const existsSec = db
        .prepare('SELECT id FROM security_logs WHERE event_type = ? AND officer_name = ? AND created_at = ?')
        .get(eventType, officerName, createdAt);
      if (existsSec) continue;

      const stoCode = kIdx('sto_code') !== -1 ? String(row[kIdx('sto_code')] || '').trim().toUpperCase() : '';
      const stoId = stoCode ? stoByCode.get(stoCode) || null : null;
      const rawSlotId = kIdx('slot_id') !== -1 ? String(row[kIdx('slot_id')] || '').trim() : '';
      const mappedSlotId = rawSlotId ? slotIdMap.get(rawSlotId) || null : null;

      db.prepare(
        `INSERT INTO security_logs (sto_id, slot_id, officer_name, event_type, reason, lat, lng, accuracy, distance_to_sto_m, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        stoId,
        mappedSlotId,
        officerName,
        eventType,
        String(row[kIdx('reason')] || ''),
        row[kIdx('lat')] !== '' && row[kIdx('lat')] != null ? Number(row[kIdx('lat')]) : null,
        row[kIdx('lng')] !== '' && row[kIdx('lng')] != null ? Number(row[kIdx('lng')]) : null,
        row[kIdx('accuracy')] !== '' && row[kIdx('accuracy')] != null ? Number(row[kIdx('accuracy')]) : null,
        row[kIdx('distance_to_sto_m')] !== '' && row[kIdx('distance_to_sto_m')] != null
          ? Number(row[kIdx('distance_to_sto_m')])
          : null,
        createdAt
      );
    }
  }

  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run('gsheet_last_sync_at', nowIso);

  return {
    ok: true,
    mode: sourceMode,
    importedStos,
    importedPoints,
    importedSlots,
    importedFindings,
    importedTelegramLogs,
    importedSubscribers,
    importedUsers,
    spreadsheetId,
  };
}
