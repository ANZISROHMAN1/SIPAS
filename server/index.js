import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import { db, initSchema, seedInitialData, ensureDefaultPointsForSto } from './db.js';
import {
  IS_VERCEL,
  UPLOADS_DIR,
  ensureDirectories,
  validateGpsReading,
  saveBase64Photo,
  formatWibTime,
  runInVercelBackground,
} from './utils.js';
import {
  answerTelegramCallback,
  broadcastLiveSummaryToTelegram,
  dispatchTelegramNotification,
  formatKorlapMention,
  getPublicTelegramStatus,
  getTargetChatIdsForRole,
  getTelegramConfig,
  getTelegramDiagnostics,
  handleTelegramUpdate,
  listBotSubscribers,
  pollTelegramUpdatesOnce,
  resolveUnitPicMention,
  sendTelegramTestMessage,
  setupTelegramBot,
  webhookUpdateNeedsDbHydration,
} from './telegram.js';
import {
  VALID_UNIT_ROLES,
  extractBearerToken,
  hashPassword,
  normalizeUsername,
  sanitizeUnitUser,
  seedDefaultUnitUsers,
  signAuthToken,
  verifyAuthToken,
  verifyPassword,
} from './auth.js';
import {
  syncAllToGoogleSheet,
  pullMasterFromGoogleSheet,
  flushOrQueueSheetSync,
  ensureHydratedFromGoogleSheet,
  isSheetHydrationReady,
  scheduleBackgroundSheetRefresh,
  extractSpreadsheetId,
  testAppsScriptWebhook,
  checkAppsScriptBridgeStatus,
  getAppsScriptSource,
  syncTelegramConfigToAppsScript,
} from './gsheetsSync.js';

ensureDirectories();
initSchema();
seedInitialData();
seedDefaultUnitUsers();

const app = express();
app.use(cors());
app.use(express.json({ limit: '25mb' }));
app.use('/uploads', express.static(UPLOADS_DIR));

app.use('/api', async (req, _res, next) => {
  req.sipasUser = verifyAuthToken(extractBearerToken(req));
  if (req.path === '/health' || req.path === '/telegram/webhook') return next();
  await ensureHydratedFromGoogleSheet();
  next();
});

function getSettingNumber(key, fallback) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  const parsed = Number(row?.value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function getSettingFlag(key, fallback = false) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return fallback;
  return row.value === '1' || String(row.value).toLowerCase() === 'true';
}

const SHIFT_SCHEDULE_247 = [
  { label: 'Shift Pagi (07:00)', hour: 7, minute: 0 },
  { label: 'Shift Sore (15:00)', hour: 15, minute: 0 },
  { label: 'Shift Malam (23:00)', hour: 23, minute: 0 },
];
const SHIFT_SCHEDULE_125 = [{ label: 'Shift Harian 12/5 (07:00)', hour: 7, minute: 0 }];
const SHIFT_PRESETS_247 = SHIFT_SCHEDULE_247.map((s) => s.label);

function getWibParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return {
    dateStr: `${map.year}-${map.month}-${map.day}`,
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour) % 24,
    minute: Number(map.minute) || 0,
  };
}

function wibDateTimeToIso(dateStr, hour, minute = 0) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, hour - 7, minute, 0)).toISOString();
}

function getShiftScheduleForMode(operationMode) {
  return operationMode === '12/5' ? SHIFT_SCHEDULE_125 : SHIFT_SCHEDULE_247;
}

function getCurrentShiftEntryForMode(operationMode, wibHour) {
  if (operationMode === '12/5') {
    return wibHour >= 7 ? SHIFT_SCHEDULE_125[0] : null;
  }
  if (wibHour >= 7 && wibHour < 15) return SHIFT_SCHEDULE_247[0];
  if (wibHour >= 15 && wibHour < 23) return SHIFT_SCHEDULE_247[1];
  if (wibHour >= 23) return SHIFT_SCHEDULE_247[2];
  return null;
}

function ensureActiveScheduledShiftsForToday(now = new Date()) {
  if (!getSettingFlag('auto_open_shifts', false)) return false;
  const wib = getWibParts(now);
  if (wib.hour < 7) return false;

  const slaMins = getSettingNumber('sla_minutes', 60);
  const stos = db.prepare('SELECT * FROM stos').all();
  let openedAny = false;

  const insertSlot = db.prepare(`
    INSERT INTO patrol_slots (sto_id, shift_date, slot_label, slot_number, opened_at, deadline_at, reminder_count, status, officer_name, notes)
    VALUES (?, ?, ?, ?, ?, ?, 0, 'OPEN', ?, 'Dibuka otomatis sesuai jadwal WIB')
  `);

  for (const sto of stos) {
    const entry = getCurrentShiftEntryForMode(sto.operation_mode, wib.hour);
    if (!entry) continue;
    const exists = db
      .prepare('SELECT id FROM patrol_slots WHERE sto_id = ? AND shift_date = ? AND slot_label = ?')
      .get(sto.id, wib.dateStr, entry.label);
    if (exists) continue;

    ensureDefaultPointsForSto(sto.id);
    const existingCount = db
      .prepare('SELECT COUNT(*) AS c FROM patrol_slots WHERE sto_id = ? AND shift_date = ?')
      .get(sto.id, wib.dateStr).c;
    const schedStartIso = wibDateTimeToIso(wib.dateStr, entry.hour, entry.minute);
    const deadlineIso = new Date(new Date(schedStartIso).getTime() + slaMins * 60000).toISOString();
    insertSlot.run(
      sto.id,
      wib.dateStr,
      entry.label,
      existingCount + 1,
      schedStartIso,
      deadlineIso,
      sto.assigned_officer
    );
    openedAny = true;
  }

  return openedAny;
}

let activeSweepPromise = null;

export function sweepSlaAndReminders() {
  if (activeSweepPromise) return activeSweepPromise;
  activeSweepPromise = runSweepSlaAndReminders().finally(() => {
    activeSweepPromise = null;
  });
  return activeSweepPromise;
}

async function runSweepSlaAndReminders() {
  const now = new Date();
  const nowIso = now.toISOString();
  const rem1Mins = getSettingNumber('reminder_1_minutes', 30);
  const rem2Mins = getSettingNumber('reminder_2_minutes', 50);
  const changedTables = new Set();

  if (ensureActiveScheduledShiftsForToday(now)) {
    changedTables.add('Patrol_Slots');
  }

  const openSlots = db
    .prepare(
      `SELECT ps.*, s.code AS sto_code, s.name AS sto_name, s.korlap_name, s.assigned_officer
       FROM patrol_slots ps
       JOIN stos s ON s.id = ps.sto_id
       WHERE ps.status = 'OPEN'`
    )
    .all();

  for (const slot of openSlots) {
    const openedMs = new Date(slot.opened_at).getTime();
    const deadlineMs = new Date(slot.deadline_at).getTime();
    // Slot terjadwal masa depan (mis. 15:00 / 23:00 belum tiba): jangan sentuh SLA
    if (now.getTime() < openedMs) continue;

    const elapsedMins = (now.getTime() - openedMs) / 60000;

    if (now.getTime() > deadlineMs) {
      db.prepare(
        `UPDATE patrol_slots SET status = 'TERLEWAT', korlap_notified = 1, notes = 'Melewati batas SLA 1 jam' WHERE id = ?`
      ).run(slot.id);
      changedTables.add('Patrol_Slots');
      changedTables.add('Log_Telegram');
      const picTag = resolveUnitPicMention({
        displayName: slot.officer_name || slot.assigned_officer,
        stoCode: slot.sto_code,
        role: 'Petugas Lapangan',
      });
      const korlapTag = formatKorlapMention(slot.korlap_name, 'KORLAP', slot.sto_code);

      await dispatchTelegramNotification({
        recipientRole: 'KORLAP',
        eventType: 'SLOT_TERLEWAT',
        stoId: slot.sto_id,
        slotId: slot.id,
        messageText:
          `⚠️ *SLOT PATROLI TERLEWAT — INFO KORLAP*\n` +
          `STO: ${slot.sto_code} (${slot.sto_name})\n` +
          `Slot: #${slot.id} • ${slot.slot_label}\n` +
          `Tag PIC: ${picTag}\n` +
          `Tag Korlap: ${korlapTag}\n` +
          `Batas SLA: ${formatWibTime(slot.deadline_at)}\n` +
          `Status: Tidak submit dalam 1 jam (Reminder terkirim: ${slot.reminder_count}/2).`,
      });
      continue;
    }

    if (elapsedMins >= rem2Mins && slot.reminder_count < 2) {
      const remaining = Math.max(1, Math.round((deadlineMs - now.getTime()) / 60000));
      const picTag = resolveUnitPicMention({
        displayName: slot.officer_name || slot.assigned_officer,
        stoCode: slot.sto_code,
        role: 'Petugas Lapangan',
      });
      const korlapTag = formatKorlapMention(slot.korlap_name, 'KORLAP', slot.sto_code);
      db.prepare(`UPDATE patrol_slots SET reminder_count = 2, last_reminder_at = ? WHERE id = ?`).run(
        nowIso,
        slot.id
      );
      changedTables.add('Patrol_Slots');
      changedTables.add('Log_Telegram');
      await dispatchTelegramNotification({
        recipientRole: 'KORLAP',
        eventType: 'REMINDER_SLA',
        stoId: slot.sto_id,
        slotId: slot.id,
        messageText:
          `⏰ *REMINDER 2/2 (TERAKHIR) PATROLI STO*\n` +
          `STO: ${slot.sto_code} (${slot.sto_name})\n` +
          `Slot: #${slot.id} • ${slot.slot_label}\n` +
          `Tag PIC: ${picTag}\n` +
          `Tag Korlap: ${korlapTag}\n` +
          `Batas SLA: ${formatWibTime(slot.deadline_at)}\n` +
          `Sisa waktu SLA: ±${remaining} menit sebelum slot ditandai TERLEWAT.`,
      });
    } else if (elapsedMins >= rem1Mins && slot.reminder_count < 1) {
      const remaining = Math.max(1, Math.round((deadlineMs - now.getTime()) / 60000));
      const picTag = resolveUnitPicMention({
        displayName: slot.officer_name || slot.assigned_officer,
        stoCode: slot.sto_code,
        role: 'Petugas Lapangan',
      });
      const korlapTag = formatKorlapMention(slot.korlap_name, 'KORLAP', slot.sto_code);
      db.prepare(`UPDATE patrol_slots SET reminder_count = 1, last_reminder_at = ? WHERE id = ?`).run(
        nowIso,
        slot.id
      );
      changedTables.add('Patrol_Slots');
      changedTables.add('Log_Telegram');
      await dispatchTelegramNotification({
        recipientRole: 'KORLAP',
        eventType: 'REMINDER_SLA',
        stoId: slot.sto_id,
        slotId: slot.id,
        messageText:
          `🔔 *REMINDER 1/2 PATROLI STO*\n` +
          `STO: ${slot.sto_code} (${slot.sto_name})\n` +
          `Slot: #${slot.id} • ${slot.slot_label}\n` +
          `Tag PIC: ${picTag}\n` +
          `Tag Korlap: ${korlapTag}\n` +
          `Batas SLA: ${formatWibTime(slot.deadline_at)}\n` +
          `Sisa waktu SLA: ±${remaining} menit.`,
      });
    }
  }

  const findingsChanged = await sweepOpenFindingReminders();
  if (findingsChanged) {
    changedTables.add('Temuan_OM');
    changedTables.add('Log_Telegram');
  }

  if (changedTables.size > 0) {
    await flushOrQueueSheetSync([...changedTables], { forceAwait: true });
  }
  return { changedTables: [...changedTables] };
}

/** Dispatch a periodic or manual Telegram reminder for an unclosed OM finding. */
async function sendFindingReminderNotification(finding, { reason = 'AUTO_SLA' } = {}) {
  const nowIso = new Date().toISOString();
  const nextCount = (finding.reminder_count || 0) + 1;
  db.prepare(`UPDATE findings SET reminder_count = ?, last_reminder_at = ? WHERE id = ?`).run(
    nextCount,
    nowIso,
    finding.id
  );

  const openMinutes = Math.max(1, Math.round((Date.now() - new Date(finding.reported_at).getTime()) / 60000));
  const photos = JSON.parse(finding.photos_json || '[]');
  const picTag = resolveUnitPicMention({
    displayName: finding.reported_by,
    stoCode: finding.sto_code,
  });
  const korlapTag = formatKorlapMention(finding.korlap_name, 'KORLAP', finding.sto_code);
  const triggerLabel = reason === 'MANUAL' ? 'MANUAL TIM / KORLAP' : `OTOMATIS #${nextCount}`;
  const messageText =
    `⏰ *REMINDER TEMUAN BELUM DITUTUP (${triggerLabel})*\n` +
    `Kode: ${finding.code}\n` +
    `STO: ${finding.sto_code} (${finding.sto_name})\n` +
    `Status Saat Ini: ${finding.status.replace(/_/g, ' ')} • Urgensi: ${(finding.urgency || 'normal').toUpperCase()}\n` +
    `Tag PIC / Pelapor: ${picTag}\n` +
    `Tag Korlap: ${korlapTag}\n` +
    `Durasi Terbuka: ±${openMinutes} menit (sejak ${formatWibTime(finding.reported_at)})\n` +
    `Judul: ${finding.title}\n` +
    `Detail: ${finding.description}\n` +
    `Mohon segera tindak lanjut & tutup temuan di menu Tindak Lanjut OM.`;

  const omRes = await dispatchTelegramNotification({
    recipientRole: 'TIM_OM',
    eventType: 'REMINDER_TEMUAN',
    stoId: finding.sto_id,
    slotId: finding.slot_id || null,
    findingId: finding.id,
    photos: nextCount === 1 ? photos : [],
    messageText,
  });

  const cfg = getTelegramConfig();
  let korlapRes = null;
  const remainingKorlap = getTargetChatIdsForRole('KORLAP', omRes.deliveredChatIds || []);
  const shouldLogKorlapSim = !cfg.botToken && (!cfg.korlapChatId || cfg.korlapChatId !== cfg.omChatId);
  if (remainingKorlap.length > 0 || shouldLogKorlapSim) {
    korlapRes = await dispatchTelegramNotification({
      recipientRole: 'KORLAP',
      eventType: 'REMINDER_TEMUAN',
      stoId: finding.sto_id,
      slotId: finding.slot_id || null,
      findingId: finding.id,
      messageText,
      excludeChatIds: omRes.deliveredChatIds || [],
    });
  }

  return {
    reminderCount: nextCount,
    lastReminderAt: nowIso,
    telegramResults: [omRes, korlapRes].filter(Boolean),
  };
}

async function sweepOpenFindingReminders() {
  const intervalMins = getSettingNumber('finding_reminder_minutes', 30);
  const nowMs = Date.now();
  const openFindings = db
    .prepare(
      `SELECT f.*, s.code AS sto_code, s.name AS sto_name, s.korlap_name
       FROM findings f
       JOIN stos s ON s.id = f.sto_id
       WHERE f.status IN ('LAPORAN_OM', 'VERIFIKASI', 'ESKALASI')`
    )
    .all();

  let sentAny = false;
  for (const f of openFindings) {
    if ((f.reminder_count || 0) >= 24) continue;
    const anchorIso = f.last_reminder_at || f.reported_at;
    const elapsedMins = (nowMs - new Date(anchorIso).getTime()) / 60000;
    if (elapsedMins >= intervalMins) {
      await sendFindingReminderNotification(f, { reason: 'AUTO_SLA' });
      sentAny = true;
    }
  }
  return sentAny;
}

function getRequestOrigin(req) {
  const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  return hostHeader ? `${protoHeader}://${hostHeader}` : '';
}

function buildSanitizedSettingsResponse() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const telegramStatus = getPublicTelegramStatus();
  delete map.telegram_bot_token;
  if (!map.telegram_om_chat_id && telegramStatus.omChatId) {
    map.telegram_om_chat_id = telegramStatus.omChatId;
  }
  if (!map.telegram_korlap_chat_id && telegramStatus.korlapChatId) {
    map.telegram_korlap_chat_id = telegramStatus.korlapChatId;
  }
  return { settings: map, telegramStatus };
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'SIPAS — Sistem Patroli STO', time: new Date().toISOString() });
});

function buildDashboardPayload() {
  const stos = db.prepare('SELECT * FROM stos ORDER BY code ASC').all();
  const points = db.prepare('SELECT * FROM sto_points ORDER BY sto_id, type, id').all();
  const slots = db
    .prepare(
      `SELECT ps.*, s.code AS sto_code, s.name AS sto_name, s.operation_mode, s.has_monthly_tank, s.korlap_name, s.lat AS sto_lat, s.lng AS sto_lng, s.geofence_radius_m
       FROM patrol_slots ps
       JOIN stos s ON s.id = ps.sto_id
       ORDER BY ps.opened_at DESC, ps.id DESC`
    )
    .all();

  const findings = db
    .prepare(
      `SELECT f.*, s.code AS sto_code, s.name AS sto_name, s.region
       FROM findings f
       JOIN stos s ON s.id = f.sto_id
       ORDER BY f.reported_at DESC, f.id DESC`
    )
    .all()
    .map((f) => ({
      ...f,
      photos: JSON.parse(f.photos_json || '[]'),
    }));

  const telegramLogs = db
    .prepare(
      `SELECT tl.*, s.code AS sto_code, s.name AS sto_name
       FROM telegram_logs tl
       LEFT JOIN stos s ON s.id = tl.sto_id
       ORDER BY tl.created_at DESC, tl.id DESC
       LIMIT 60`
    )
    .all()
    .map((t) => ({
      ...t,
      photos: JSON.parse(t.photos_json || '[]'),
    }));

  const securityLogs = db
    .prepare(
      `SELECT sl.*, s.code AS sto_code, s.name AS sto_name
       FROM security_logs sl
       LEFT JOIN stos s ON s.id = sl.sto_id
       ORDER BY sl.created_at DESC, sl.id DESC
       LIMIT 40`
    )
    .all();

  const { settings, telegramStatus } = buildSanitizedSettingsResponse();
  const subscribers = listBotSubscribers();
  const unitUsers = db
    .prepare('SELECT * FROM unit_users ORDER BY sto_code ASC, role ASC, full_name ASC')
    .all()
    .map(sanitizeUnitUser);

  return {
    serverTime: new Date().toISOString(),
    stos,
    points,
    slots,
    findings,
    telegramLogs,
    securityLogs,
    settings,
    telegramStatus,
    subscribers,
    unitUsers,
  };
}

// --- Unit Auth & Account Management ---
app.get('/api/auth/public-stos', (_req, res) => {
  const stos = db.prepare('SELECT id, code, name, region, operation_mode FROM stos ORDER BY code ASC').all();
  const customCount = db
    .prepare("SELECT COUNT(*) AS c FROM unit_users WHERE username != 'admin'")
    .get().c;
  res.json({ stos, hasCustomUsers: customCount > 0 });
});

app.post('/api/auth/login', (req, res) => {
  const username = normalizeUsername(req.body?.username);
  const password = String(req.body?.password || '');
  const remember = req.body?.remember !== false;
  if (!username || !password) {
    return res.status(400).json({ error: 'Username dan password / PIN wajib diisi.' });
  }
  const user = db.prepare('SELECT * FROM unit_users WHERE username = ?').get(username);
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Username atau password/PIN salah.' });
  }
  if (!user.active) {
    return res.status(403).json({ error: 'Akun unit ini sedang dinonaktifkan oleh Admin.' });
  }
  const token = signAuthToken(user, { remember });
  res.json({ ok: true, token, user: sanitizeUnitUser(user) });
});

app.post('/api/auth/register', async (req, res) => {
  const username = normalizeUsername(req.body?.username);
  const password = String(req.body?.password || '');
  const unitName = String(req.body?.unit_name || '').trim();
  const requestedRole = String(req.body?.role || 'Petugas Lapangan').trim();
  const role = ['Petugas Lapangan', 'Korlap', 'Tim OM'].includes(requestedRole)
    ? requestedRole
    : 'Petugas Lapangan';
  const stoCode = String(req.body?.sto_code || 'ALL').trim().toUpperCase() || 'ALL';
  const fullName = String(req.body?.full_name || '').trim();
  const telegramId = String(req.body?.telegram_id || '').trim();
  const remember = req.body?.remember !== false;

  if (!username || !/^[a-z0-9._-]{3,32}$/.test(username)) {
    return res.status(400).json({
      error: 'Username minimal 3 karakter (hanya huruf, angka, titik, _ atau -).',
    });
  }
  if (password.length < 4) {
    return res.status(400).json({ error: 'Password / PIN minimal 4 karakter.' });
  }
  if (!unitName || !fullName) {
    return res.status(400).json({ error: 'Nama Unit dan Nama Lengkap PIC wajib diisi.' });
  }

  const existing = db.prepare('SELECT id FROM unit_users WHERE username = ?').get(username);
  if (existing) {
    return res.status(409).json({ error: `Username "${username}" sudah terdaftar.` });
  }

  const nowIso = new Date().toISOString();
  const info = db
    .prepare(
      `INSERT INTO unit_users (username, password_hash, unit_name, role, sto_code, full_name, telegram_id, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`
    )
    .run(username, hashPassword(password), unitName, role, stoCode, fullName, telegramId, nowIso);

  const created = db.prepare('SELECT * FROM unit_users WHERE id = ?').get(Number(info.lastInsertRowid));
  await flushOrQueueSheetSync(['Akun_Unit']);
  const token = signAuthToken(created, { remember });
  res.status(201).json({ ok: true, token, user: sanitizeUnitUser(created) });
});

app.get('/api/auth/me', (req, res) => {
  if (!req.sipasUser) {
    return res.status(401).json({ error: 'Sesi login belum aktif atau sudah berakhir.' });
  }
  res.json({ ok: true, user: req.sipasUser });
});

app.patch('/api/auth/profile', async (req, res) => {
  if (!req.sipasUser?.username) {
    return res.status(401).json({ error: 'Silakan login terlebih dahulu.' });
  }
  const existing = db.prepare('SELECT * FROM unit_users WHERE username = ?').get(req.sipasUser.username);
  if (!existing) {
    return res.status(404).json({ error: 'Akun unit tidak ditemukan.' });
  }
  const nextUnit = String(req.body?.unit_name ?? existing.unit_name).trim() || existing.unit_name;
  const nextSto = String(req.body?.sto_code ?? existing.sto_code).trim().toUpperCase() || existing.sto_code;
  const nextName = String(req.body?.full_name ?? existing.full_name).trim() || existing.full_name;
  const nextTg = String(req.body?.telegram_id ?? existing.telegram_id).trim();
  const newPass = String(req.body?.password || '').trim();
  const nextHash = newPass ? hashPassword(newPass) : existing.password_hash;
  if (newPass && newPass.length < 4) {
    return res.status(400).json({ error: 'Password baru minimal 4 karakter.' });
  }

  db.prepare(
    `UPDATE unit_users SET unit_name = ?, sto_code = ?, full_name = ?, telegram_id = ?, password_hash = ? WHERE id = ?`
  ).run(nextUnit, nextSto, nextName, nextTg, nextHash, existing.id);

  const updated = db.prepare('SELECT * FROM unit_users WHERE id = ?').get(existing.id);
  await flushOrQueueSheetSync(['Akun_Unit']);
  const token = signAuthToken(updated, { remember: true });
  res.json({ ok: true, token, user: sanitizeUnitUser(updated) });
});

app.get('/api/users', (_req, res) => {
  const users = db
    .prepare('SELECT * FROM unit_users ORDER BY sto_code ASC, role ASC, full_name ASC')
    .all()
    .map(sanitizeUnitUser);
  res.json({ users });
});

app.post('/api/users', async (req, res) => {
  if (req.sipasUser && req.sipasUser.role !== 'Admin STO') {
    return res.status(403).json({ error: 'Hanya Admin STO yang dapat menambah akun unit.' });
  }
  const username = normalizeUsername(req.body?.username);
  const password = String(req.body?.password || '');
  const unitName = String(req.body?.unit_name || '').trim();
  const role = VALID_UNIT_ROLES.includes(req.body?.role) ? req.body.role : 'Petugas Lapangan';
  const stoCode = String(req.body?.sto_code || 'ALL').trim().toUpperCase() || 'ALL';
  const fullName = String(req.body?.full_name || '').trim();
  const telegramId = String(req.body?.telegram_id || '').trim();

  if (!username || !/^[a-z0-9._-]{3,32}$/.test(username)) {
    return res.status(400).json({ error: 'Username minimal 3 karakter (huruf/angka/._-).' });
  }
  if (password.length < 4) {
    return res.status(400).json({ error: 'Password / PIN minimal 4 karakter.' });
  }
  if (!unitName || !fullName) {
    return res.status(400).json({ error: 'Nama Unit dan Nama Lengkap PIC wajib diisi.' });
  }
  if (db.prepare('SELECT id FROM unit_users WHERE username = ?').get(username)) {
    return res.status(409).json({ error: `Username "${username}" sudah digunakan.` });
  }

  const info = db
    .prepare(
      `INSERT INTO unit_users (username, password_hash, unit_name, role, sto_code, full_name, telegram_id, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`
    )
    .run(username, hashPassword(password), unitName, role, stoCode, fullName, telegramId, new Date().toISOString());

  const user = sanitizeUnitUser(
    db.prepare('SELECT * FROM unit_users WHERE id = ?').get(Number(info.lastInsertRowid))
  );
  await flushOrQueueSheetSync(['Akun_Unit']);
  res.status(201).json({ user });
});

app.patch('/api/users/:id', async (req, res) => {
  if (req.sipasUser && req.sipasUser.role !== 'Admin STO') {
    return res.status(403).json({ error: 'Hanya Admin STO yang dapat mengubah akun unit.' });
  }
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM unit_users WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Akun unit tidak ditemukan.' });

  const unitName = String(req.body?.unit_name ?? existing.unit_name).trim() || existing.unit_name;
  const role = req.body?.role && VALID_UNIT_ROLES.includes(req.body.role) ? req.body.role : existing.role;
  const stoCode = String(req.body?.sto_code ?? existing.sto_code).trim().toUpperCase() || existing.sto_code;
  const fullName = String(req.body?.full_name ?? existing.full_name).trim() || existing.full_name;
  const telegramId = String(req.body?.telegram_id ?? existing.telegram_id).trim();
  const active = req.body?.active !== undefined ? (req.body.active ? 1 : 0) : existing.active;
  const newPassword = String(req.body?.password || '').trim();
  if (newPassword && newPassword.length < 4) {
    return res.status(400).json({ error: 'Password baru minimal 4 karakter.' });
  }
  const passwordHash = newPassword ? hashPassword(newPassword) : existing.password_hash;

  db.prepare(
    `UPDATE unit_users SET unit_name = ?, role = ?, sto_code = ?, full_name = ?, telegram_id = ?, active = ?, password_hash = ? WHERE id = ?`
  ).run(unitName, role, stoCode, fullName, telegramId, active, passwordHash, id);

  const updated = sanitizeUnitUser(db.prepare('SELECT * FROM unit_users WHERE id = ?').get(id));
  await flushOrQueueSheetSync(['Akun_Unit']);
  res.json({ user: updated });
});

app.delete('/api/users/:id', async (req, res) => {
  if (req.sipasUser && req.sipasUser.role !== 'Admin STO') {
    return res.status(403).json({ error: 'Hanya Admin STO yang dapat menghapus akun unit.' });
  }
  const id = Number(req.params.id);
  const target = db.prepare('SELECT * FROM unit_users WHERE id = ?').get(id);
  if (!target) return res.status(404).json({ error: 'Akun unit tidak ditemukan.' });
  if (target.role === 'Admin STO') {
    const adminCount = db
      .prepare("SELECT COUNT(*) AS c FROM unit_users WHERE role = 'Admin STO' AND active = 1")
      .get().c;
    if (adminCount <= 1 && target.active) {
      return res.status(400).json({ error: 'Minimal harus tersisa 1 Admin STO aktif.' });
    }
  }
  db.prepare('DELETE FROM unit_users WHERE id = ?').run(id);
  await flushOrQueueSheetSync(['Akun_Unit']);
  res.json({ ok: true });
});

app.get('/api/dashboard', async (_req, res) => {
  if (IS_VERCEL) {
    scheduleBackgroundSheetRefresh({ maxAgeMs: 60000, skipDetails: true });
  }
  await sweepSlaAndReminders();
  res.json(buildDashboardPayload());
});

app.post('/api/sync', async (_req, res) => {
  let pullResult = null;
  if (process.env.SIPAS_DISABLE_GSHEET_SYNC !== '1') {
    try {
      pullResult = await pullMasterFromGoogleSheet();
    } catch (err) {
      pullResult = { ok: false, error: err.message };
    }
  }
  const sweepResult = await sweepSlaAndReminders();
  res.json({
    ...buildDashboardPayload(),
    syncMeta: { pullResult, sweepResult },
  });
});

app.post('/api/cron/run-reminders', async (_req, res) => {
  const sweepResult = await sweepSlaAndReminders();
  res.json({ ok: true, ...sweepResult, checkedAt: new Date().toISOString() });
});

// --- STO & Reference Points ---
app.get('/api/stos', (_req, res) => {
  const stos = db.prepare('SELECT * FROM stos ORDER BY code ASC').all();
  const points = db.prepare('SELECT * FROM sto_points ORDER BY type, id').all();
  res.json({ stos, points });
});

app.post('/api/stos', async (req, res) => {
  const {
    code,
    name,
    region = 'Witel Regional',
    operation_mode = '24/7',
    has_monthly_tank = false,
    lat = -6.2,
    lng = 106.8166,
    geofence_radius_m = 350,
    assigned_officer = 'Petugas Lapangan',
    korlap_name = 'Korlap Area',
  } = req.body || {};

  if (!code || !name) {
    return res.status(400).json({ error: 'Kode dan Nama STO wajib diisi' });
  }

  try {
    const now = new Date().toISOString();
    const info = db
      .prepare(
        `INSERT INTO stos (code, name, region, operation_mode, has_monthly_tank, lat, lng, geofence_radius_m, assigned_officer, korlap_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        code.trim().toUpperCase(),
        name.trim(),
        region.trim(),
        operation_mode === '12/5' ? '12/5' : '24/7',
        has_monthly_tank ? 1 : 0,
        Number(lat),
        Number(lng),
        Number(geofence_radius_m) || 350,
        assigned_officer.trim(),
        korlap_name.trim(),
        now
      );
    const stoId = Number(info.lastInsertRowid);
    ensureDefaultPointsForSto(stoId);
    const sto = db.prepare('SELECT * FROM stos WHERE id = ?').get(stoId);
    const points = db.prepare('SELECT * FROM sto_points WHERE sto_id = ?').all(stoId);
    await flushOrQueueSheetSync(['Master_STO', 'Titik_Referensi']);
    res.status(201).json({ sto, points });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/stos/:id', async (req, res) => {
  const stoId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM stos WHERE id = ?').get(stoId);
  if (!existing) return res.status(404).json({ error: 'STO tidak ditemukan' });

  const {
    name = existing.name,
    region = existing.region,
    operation_mode = existing.operation_mode,
    has_monthly_tank = Boolean(existing.has_monthly_tank),
    geofence_radius_m = existing.geofence_radius_m,
    assigned_officer = existing.assigned_officer,
    korlap_name = existing.korlap_name,
    lat = existing.lat,
    lng = existing.lng,
  } = req.body || {};

  db.prepare(
    `UPDATE stos SET name = ?, region = ?, operation_mode = ?, has_monthly_tank = ?, geofence_radius_m = ?, assigned_officer = ?, korlap_name = ?, lat = ?, lng = ? WHERE id = ?`
  ).run(
    name,
    region,
    operation_mode === '12/5' ? '12/5' : '24/7',
    has_monthly_tank ? 1 : 0,
    Number(geofence_radius_m),
    assigned_officer,
    korlap_name,
    Number(lat),
    Number(lng),
    stoId
  );

  const updated = db.prepare('SELECT * FROM stos WHERE id = ?').get(stoId);
  await flushOrQueueSheetSync(['Master_STO']);
  res.json({ sto: updated });
});

app.get('/api/stos/:id/points', (req, res) => {
  const stoId = Number(req.params.id);
  const sto = db.prepare('SELECT * FROM stos WHERE id = ?').get(stoId);
  if (!sto) return res.status(404).json({ error: 'STO tidak ditemukan' });
  ensureDefaultPointsForSto(stoId);
  const points = db.prepare('SELECT * FROM sto_points WHERE sto_id = ? ORDER BY type, is_default DESC, id ASC').all(stoId);
  res.json({ sto, points });
});

app.post('/api/stos/:id/points', async (req, res) => {
  const stoId = Number(req.params.id);
  const sto = db.prepare('SELECT * FROM stos WHERE id = ?').get(stoId);
  if (!sto) return res.status(404).json({ error: 'STO tidak ditemukan' });

  const { type, name, location_room, created_by = 'Petugas Lapangan' } = req.body || {};
  if (!['sumur', 'EGB', 'IGB'].includes(type)) {
    return res.status(400).json({ error: 'Tipe grounding harus sumur, EGB, atau IGB' });
  }
  if (!location_room || !location_room.trim()) {
    return res.status(400).json({ error: 'Ruang / posisi titik wajib diisi' });
  }

  const label = (name && name.trim()) || `${type.toUpperCase()} — ${location_room.trim()}`;
  const now = new Date().toISOString();
  const info = db
    .prepare(
      'INSERT INTO sto_points (sto_id, type, name, location_room, is_default, created_by, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)'
    )
    .run(stoId, type, label, location_room.trim(), created_by, now);

  const point = db.prepare('SELECT * FROM sto_points WHERE id = ?').get(Number(info.lastInsertRowid));
  await flushOrQueueSheetSync(['Titik_Referensi']);
  res.status(201).json({ point });
});

app.delete('/api/points/:id', async (req, res) => {
  const id = Number(req.params.id);
  const point = db.prepare('SELECT * FROM sto_points WHERE id = ?').get(id);
  if (!point) return res.status(404).json({ error: 'Titik tidak ditemukan' });
  if (point.is_default) {
    return res.status(400).json({ error: 'Titik default 1 per tipe tidak dapat dihapus' });
  }
  db.prepare('DELETE FROM sto_points WHERE id = ?').run(id);
  await flushOrQueueSheetSync(['Titik_Referensi']);
  res.json({ ok: true });
});

// --- Shift & Patrol Slots ---
function getDefaultWibShiftLabel(operationMode) {
  const { hour } = getWibParts(new Date());
  if (operationMode === '12/5') {
    return 'Shift Harian 12/5 (07:00)';
  }
  if (hour >= 7 && hour < 15) return SHIFT_PRESETS_247[0];
  if (hour >= 15 && hour < 23) return SHIFT_PRESETS_247[1];
  return SHIFT_PRESETS_247[2];
}

app.post('/api/slots/start-shift', async (req, res) => {
  const { sto_id, sto_ids, mode = 'single', slot_label, allowDuplicate = false } = req.body || {};
  let stos = [];
  if (Array.isArray(sto_ids)) {
    const cleanIds = [...new Set(sto_ids.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))];
    if (cleanIds.length === 0) {
      return res.status(400).json({ error: 'Pilih minimal 1 STO terlebih dahulu.' });
    }
    const placeholders = cleanIds.map(() => '?').join(',');
    stos = db
      .prepare(`SELECT * FROM stos WHERE id IN (${placeholders}) ORDER BY code ASC`)
      .all(...cleanIds);
  } else if (sto_id) {
    stos = db.prepare('SELECT * FROM stos WHERE id = ?').all(Number(sto_id));
  } else {
    stos = db.prepare('SELECT * FROM stos ORDER BY code ASC').all();
  }

  if (stos.length === 0) return res.status(404).json({ error: 'STO tidak ditemukan' });

  const slaMins = getSettingNumber('sla_minutes', 60);
  const now = new Date();
  const todayStr = getWibParts(now).dateStr;
  const created = [];
  const skippedDuplicates = [];

  const insertSlot = db.prepare(`
    INSERT INTO patrol_slots (sto_id, shift_date, slot_label, slot_number, opened_at, deadline_at, reminder_count, status, officer_name)
    VALUES (?, ?, ?, ?, ?, ?, 0, 'OPEN', ?)
  `);

  const findOpenDuplicate = db.prepare(
    `SELECT id FROM patrol_slots WHERE sto_id = ? AND shift_date = ? AND slot_label = ? AND status = 'OPEN'`
  );

  for (const sto of stos) {
    ensureDefaultPointsForSto(sto.id);
    if (mode === 'full_day') {
      const schedule = getShiftScheduleForMode(sto.operation_mode);
      let existingCount = db
        .prepare('SELECT COUNT(*) AS c FROM patrol_slots WHERE sto_id = ? AND shift_date = ?')
        .get(sto.id, todayStr).c;

      schedule.forEach((entry, idx) => {
        if (!allowDuplicate && findOpenDuplicate.get(sto.id, todayStr, entry.label)) {
          skippedDuplicates.push({ stoCode: sto.code, slotLabel: entry.label });
          return;
        }
        existingCount += 1;
        const schedIso = wibDateTimeToIso(todayStr, entry.hour, entry.minute);
        const schedMs = new Date(schedIso).getTime();
        const isUpcomingToday = schedMs > now.getTime() + 60000;
        const openedAt = isUpcomingToday ? schedIso : new Date(now.getTime() + idx * 1000).toISOString();
        const deadlineAt = isUpcomingToday
          ? new Date(schedMs + slaMins * 60000).toISOString()
          : new Date(now.getTime() + slaMins * 60000).toISOString();
        const info = insertSlot.run(
          sto.id,
          todayStr,
          entry.label,
          existingCount,
          openedAt,
          deadlineAt,
          sto.assigned_officer
        );
        created.push(Number(info.lastInsertRowid));
      });
    } else {
      const existingCount = db
        .prepare('SELECT COUNT(*) AS c FROM patrol_slots WHERE sto_id = ? AND shift_date = ?')
        .get(sto.id, todayStr).c;
      const customLabel = typeof slot_label === 'string' ? slot_label.trim() : '';
      const label = customLabel || getDefaultWibShiftLabel(sto.operation_mode);
      if (!allowDuplicate && findOpenDuplicate.get(sto.id, todayStr, label)) {
        skippedDuplicates.push({ stoCode: sto.code, slotLabel: label });
        continue;
      }
      const openedAt = now.toISOString();
      const deadlineAt = new Date(now.getTime() + slaMins * 60000).toISOString();
      const info = insertSlot.run(
        sto.id,
        todayStr,
        label,
        existingCount + 1,
        openedAt,
        deadlineAt,
        sto.assigned_officer
      );
      created.push(Number(info.lastInsertRowid));
    }
  }

  if (created.length > 0) {
    await flushOrQueueSheetSync(['Patrol_Slots']);
  }
  res.status(201).json({ createdSlotIds: created, skippedDuplicates });
});

app.patch('/api/slots/:id', async (req, res) => {
  const slotId = Number(req.params.id);
  const slot = db.prepare('SELECT * FROM patrol_slots WHERE id = ?').get(slotId);
  if (!slot) return res.status(404).json({ error: 'Slot patroli tidak ditemukan' });
  if (slot.status !== 'OPEN') {
    return res.status(400).json({ error: 'Jam shift hanya bisa diubah saat slot masih berstatus OPEN.' });
  }
  const newLabel = String(req.body?.slot_label || '').trim();
  if (!newLabel) {
    return res.status(400).json({ error: 'Pilihan shift wajib diisi.' });
  }
  db.prepare('UPDATE patrol_slots SET slot_label = ? WHERE id = ?').run(newLabel, slotId);
  const updated = db
    .prepare(
      `SELECT ps.*, s.code AS sto_code, s.name AS sto_name, s.region, s.operation_mode, s.has_monthly_tank, s.lat AS sto_lat, s.lng AS sto_lng, s.geofence_radius_m, s.korlap_name
       FROM patrol_slots ps
       JOIN stos s ON s.id = ps.sto_id
       WHERE ps.id = ?`
    )
    .get(slotId);
  await flushOrQueueSheetSync(['Patrol_Slots']);
  res.json({ ok: true, slot: updated });
});

app.get('/api/slots/:id', async (req, res) => {
  await sweepSlaAndReminders();
  const id = Number(req.params.id);
  const slot = db
    .prepare(
      `SELECT ps.*, s.code AS sto_code, s.name AS sto_name, s.region, s.operation_mode, s.has_monthly_tank, s.lat AS sto_lat, s.lng AS sto_lng, s.geofence_radius_m, s.korlap_name
       FROM patrol_slots ps
       JOIN stos s ON s.id = ps.sto_id
       WHERE ps.id = ?`
    )
    .get(id);
  if (!slot) return res.status(404).json({ error: 'Slot patroli tidak ditemukan' });

  ensureDefaultPointsForSto(slot.sto_id);
  const points = db
    .prepare('SELECT * FROM sto_points WHERE sto_id = ? ORDER BY type, is_default DESC, id ASC')
    .all(slot.sto_id);
  const items = db.prepare('SELECT * FROM patrol_items WHERE slot_id = ? ORDER BY id ASC').all(id);

  res.json({ slot, points, items });
});

app.post('/api/slots/:id/validate-gps', async (req, res) => {
  const slotId = Number(req.params.id);
  const slot = db.prepare('SELECT * FROM patrol_slots WHERE id = ?').get(slotId);
  if (!slot) return res.status(404).json({ error: 'Slot tidak ditemukan' });

  const sto = db.prepare('SELECT * FROM stos WHERE id = ?').get(slot.sto_id);
  const { lat, lng, accuracy, isMocked = false, timestampDriftMs = 0, officer_name = 'Petugas' } = req.body || {};

  const check = validateGpsReading({ lat, lng, accuracy, isMocked, timestampDriftMs, sto });

  db.prepare(
    `INSERT INTO security_logs (sto_id, slot_id, officer_name, event_type, reason, lat, lng, accuracy, distance_to_sto_m, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    sto.id,
    slotId,
    officer_name,
    check.valid ? 'GPS_VERIFIED' : 'FAKE_GPS_REJECTED',
    check.valid ? `GPS valid dalam radius ${check.distanceMeters}m dari ${sto.code}` : check.reasons.join('; '),
    lat ?? null,
    lng ?? null,
    accuracy ?? null,
    check.distanceMeters,
    new Date().toISOString()
  );

  if (!check.valid) {
    await flushOrQueueSheetSync(['Log_Keamanan']);
    return res.status(422).json({
      valid: false,
      distanceMeters: check.distanceMeters,
      reasons: check.reasons,
      message: 'Fake GPS / Lokasi Tidak Valid Ditolak Sistem',
    });
  }

  await flushOrQueueSheetSync(['Log_Keamanan']);
  res.json({
    valid: true,
    distanceMeters: check.distanceMeters,
    stoCode: sto.code,
    geofenceRadiusM: sto.geofence_radius_m,
  });
});

app.post('/api/slots/:id/simulate-sla', async (req, res) => {
  const slotId = Number(req.params.id);
  const slot = db.prepare('SELECT * FROM patrol_slots WHERE id = ?').get(slotId);
  if (!slot) return res.status(404).json({ error: 'Slot tidak ditemukan' });
  if (slot.status !== 'OPEN') {
    return res.status(400).json({ error: 'Hanya slot berstatus OPEN yang dapat disimulasikan SLA-nya' });
  }

  const { targetStage } = req.body || {};
  const now = Date.now();
  let newOpenedMs = now;
  if (targetStage === 'reminder_1') newOpenedMs = now - 31 * 60000;
  else if (targetStage === 'reminder_2') newOpenedMs = now - 51 * 60000;
  else if (targetStage === 'expired') newOpenedMs = now - 62 * 60000;
  else return res.status(400).json({ error: 'targetStage harus reminder_1, reminder_2, atau expired' });

  const newOpenedIso = new Date(newOpenedMs).toISOString();
  const newDeadlineIso = new Date(newOpenedMs + 60 * 60000).toISOString();

  db.prepare(`UPDATE patrol_slots SET opened_at = ?, deadline_at = ? WHERE id = ?`).run(
    newOpenedIso,
    newDeadlineIso,
    slotId
  );

  await sweepSlaAndReminders();
  const updated = db.prepare('SELECT * FROM patrol_slots WHERE id = ?').get(slotId);
  await flushOrQueueSheetSync(['Patrol_Slots', 'Log_Telegram']);
  res.json({ slot: updated });
});

app.post('/api/slots/:id/submit', async (req, res) => {
  await sweepSlaAndReminders();
  const slotId = Number(req.params.id);
  const slot = db.prepare('SELECT * FROM patrol_slots WHERE id = ?').get(slotId);
  if (!slot) return res.status(404).json({ error: 'Slot tidak ditemukan' });

  if (slot.status === 'TERLEWAT') {
    return res.status(400).json({
      error: 'Slot ini telah melewati batas SLA 1 jam dan berstatus TERLEWAT (Info sudah dikirim ke Korlap).',
    });
  }
  if (slot.status === 'HIJAU' || slot.status === 'TEMUAN') {
    return res.status(400).json({ error: 'Slot ini sudah disubmit sebelumnya.' });
  }

  const sto = db.prepare('SELECT * FROM stos WHERE id = ?').get(slot.sto_id);
  const { officer_name, gps, groundingItems = [], solarHarian, solarBulanan, notes = '' } = req.body || {};

  if (!officer_name || !officer_name.trim()) {
    return res.status(400).json({ error: 'Nama petugas wajib diisi' });
  }

  // Verify GPS & reject Fake GPS
  const gpsCheck = validateGpsReading({
    lat: gps?.lat,
    lng: gps?.lng,
    accuracy: gps?.accuracy,
    isMocked: gps?.isMocked,
    timestampDriftMs: gps?.timestampDriftMs,
    sto,
  });

  if (!gpsCheck.valid) {
    db.prepare(
      `INSERT INTO security_logs (sto_id, slot_id, officer_name, event_type, reason, lat, lng, accuracy, distance_to_sto_m, created_at)
       VALUES (?, ?, ?, 'FAKE_GPS_REJECTED', ?, ?, ?, ?, ?, ?)`
    ).run(
      sto.id,
      slotId,
      officer_name,
      gpsCheck.reasons.join('; '),
      gps?.lat ?? null,
      gps?.lng ?? null,
      gps?.accuracy ?? null,
      gpsCheck.distanceMeters,
      new Date().toISOString()
    );
    return res.status(422).json({
      error: `Fake GPS Ditolak: ${gpsCheck.reasons.join('; ')}`,
    });
  }

  // Validate required grounding points & photos
  ensureDefaultPointsForSto(sto.id);
  const expectedPoints = db.prepare('SELECT * FROM sto_points WHERE sto_id = ?').all(sto.id);
  if (!Array.isArray(groundingItems) || groundingItems.length < expectedPoints.length) {
    return res.status(400).json({
      error: `Semua titik STO (${expectedPoints.length} titik) wajib diisi beserta foto kamera real-time.`,
    });
  }

  for (const item of groundingItems) {
    if (!item.photoDataUrl) {
      return res.status(400).json({ error: `Foto kamera wajib untuk titik ${item.point_name}` });
    }
    if (!['ada', 'tidak_ada'].includes(item.status)) {
      return res.status(400).json({ error: `Status Ada / Tidak ada wajib dipilih untuk ${item.point_name}` });
    }
    if (item.status === 'tidak_ada' && (!item.notes || !item.notes.trim())) {
      return res.status(400).json({ error: `Catatan wajib diisi jika status Tidak ada pada ${item.point_name}` });
    }
  }

  if (!solarHarian?.photoDataUrl) {
    return res.status(400).json({ error: 'Input solar harian: Foto selang (wajib) harus diambil dari kamera!' });
  }
  if (sto.has_monthly_tank && !solarBulanan?.photoDataUrl) {
    return res.status(400).json({
      error: 'STO ini memiliki tangki bulanan: Foto selang solar bulanan wajib diisi!',
    });
  }

  const nowIso = new Date().toISOString();
  const savedPhotosForFinding = [];
  const anomalies = [];

  const insertItem = db.prepare(`
    INSERT INTO patrol_items (slot_id, category, point_id, point_type, point_name, location_room, status, notes, photo_path, captured_at, gps_lat, gps_lng, gps_accuracy, is_anomaly)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // Save grounding items
  for (const item of groundingItems) {
    const photoPath = saveBase64Photo(item.photoDataUrl, `slot${slotId}-${item.point_type}`);
    const isAnomaly = item.status === 'tidak_ada' || Boolean(item.hasAnomaly);
    insertItem.run(
      slotId,
      'grounding',
      item.point_id || null,
      item.point_type,
      item.point_name,
      item.location_room || '',
      item.status,
      item.notes || '',
      photoPath,
      item.captured_at || nowIso,
      gps.lat,
      gps.lng,
      gps.accuracy ?? 10,
      isAnomaly ? 1 : 0
    );
    if (isAnomaly) {
      anomalies.push(`${item.point_name} (${item.point_type.toUpperCase()}): ${item.notes || 'Status Tidak Ada'}`);
      savedPhotosForFinding.push({ label: item.point_name, photo_path: photoPath, captured_at: item.captured_at || nowIso });
    }
  }

  // Save solar harian
  const solarHarianPhoto = saveBase64Photo(solarHarian.photoDataUrl, `slot${slotId}-solar-harian`);
  const solarHarianAnomaly = solarHarian.status === 'tidak_ada' || Boolean(solarHarian.hasAnomaly);
  insertItem.run(
    slotId,
    'solar_harian',
    null,
    'solar_harian',
    'Solar Harian — Selang & Tangki',
    'Area Genset / Tangki Harian',
    solarHarian.status || 'ada',
    solarHarian.notes || '',
    solarHarianPhoto,
    solarHarian.captured_at || nowIso,
    gps.lat,
    gps.lng,
    gps.accuracy ?? 10,
    solarHarianAnomaly ? 1 : 0
  );
  if (solarHarianAnomaly) {
    anomalies.push(`Solar Harian (Selang): ${solarHarian.notes || 'Anomali / Tidak Ada'}`);
    savedPhotosForFinding.push({ label: 'Solar Harian — Selang', photo_path: solarHarianPhoto, captured_at: nowIso });
  }

  // Save solar bulanan if STO has monthly tank
  if (sto.has_monthly_tank && solarBulanan?.photoDataUrl) {
    const solarBulananPhoto = saveBase64Photo(solarBulanan.photoDataUrl, `slot${slotId}-solar-bulanan`);
    const solarBulananAnomaly = solarBulanan.status === 'tidak_ada' || Boolean(solarBulanan.hasAnomaly);
    insertItem.run(
      slotId,
      'solar_bulanan',
      null,
      'solar_bulanan',
      'Solar Bulanan — Selang & Tangki',
      'Area Tangki Bulanan',
      solarBulanan.status || 'ada',
      solarBulanan.notes || '',
      solarBulananPhoto,
      solarBulanan.captured_at || nowIso,
      gps.lat,
      gps.lng,
      gps.accuracy ?? 10,
      solarBulananAnomaly ? 1 : 0
    );
    if (solarBulananAnomaly) {
      anomalies.push(`Solar Bulanan (Selang): ${solarBulanan.notes || 'Anomali / Tidak Ada'}`);
      savedPhotosForFinding.push({ label: 'Solar Bulanan — Selang', photo_path: solarBulananPhoto, captured_at: nowIso });
    }
  }

  const hasAnomaly = anomalies.length > 0;
  const finalStatus = hasAnomaly ? 'TEMUAN' : 'HIJAU';

  db.prepare(
    `UPDATE patrol_slots
     SET status = ?, submitted_at = ?, officer_name = ?, gps_lat = ?, gps_lng = ?, gps_accuracy = ?, gps_verified = 1, notes = ?
     WHERE id = ?`
  ).run(finalStatus, nowIso, officer_name.trim(), gps.lat, gps.lng, gps.accuracy ?? 10, notes, slotId);

  let createdFinding = null;
  let telegramResult = null;
  const effectiveUnitName = String(req.body?.unit_name || req.sipasUser?.unit_name || '').trim();
  const effectivePicTelegram = String(req.body?.pic_telegram || req.sipasUser?.telegram_id || '').trim();
  const picTag = resolveUnitPicMention({
    displayName: officer_name.trim(),
    telegramId: effectivePicTelegram,
    stoCode: sto.code,
    role: 'Petugas Lapangan',
  });
  const korlapTag = formatKorlapMention(sto.korlap_name, 'KORLAP', sto.code);

  if (hasAnomaly) {
    const datePart = nowIso.slice(0, 10).replace(/-/g, '');
    const seq = db.prepare('SELECT COUNT(*) AS c FROM findings').get().c + 1;
    const code = `TMN-${datePart}-${String(seq).padStart(3, '0')}`;
    const fInfo = db
      .prepare(
        `INSERT INTO findings (code, source, sto_id, slot_id, title, description, urgency, reported_by, reported_at, gps_lat, gps_lng, gps_accuracy, photos_json, status)
         VALUES (?, 'slot_anomali', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'LAPORAN_OM')`
      )
      .run(
        code,
        sto.id,
        slotId,
        `Anomali Patroli ${sto.code} — ${slot.slot_label}`,
        anomalies.join(' | '),
        anomalies.length > 1 ? 'tinggi' : 'normal',
        officer_name.trim(),
        nowIso,
        gps.lat,
        gps.lng,
        gps.accuracy ?? 10,
        JSON.stringify(savedPhotosForFinding)
      );
    const findingId = Number(fInfo.lastInsertRowid);
    createdFinding = db.prepare('SELECT * FROM findings WHERE id = ?').get(findingId);

    const anomalyMsg =
      `🚨 *ANOMALI PATROLI STO — BOT TELEGRAM TIM OM*\n` +
      `Kode Temuan: ${code}\n` +
      `STO: ${sto.code} (${sto.name})\n` +
      `Slot: #${slotId} • ${slot.slot_label}\n` +
      (effectiveUnitName ? `Unit: ${effectiveUnitName}\n` : '') +
      `Tag PIC / Petugas: ${picTag}\n` +
      `Tag Korlap: ${korlapTag}\n` +
      `Waktu Submit: ${formatWibTime(nowIso)}\n` +
      `GPS: ${gps.lat.toFixed(5)}, ${gps.lng.toFixed(5)} (±${Math.round(gps.accuracy || 10)}m)\n` +
      `Ringkasan Temuan:\n- ${anomalies.join('\n- ')}`;

    telegramResult = await dispatchTelegramNotification({
      recipientRole: 'TIM_OM',
      eventType: 'ANOMALI_PATROLI',
      stoId: sto.id,
      slotId,
      findingId,
      photos: savedPhotosForFinding,
      messageText: anomalyMsg,
    });

    const remainingKorlap = getTargetChatIdsForRole('KORLAP', telegramResult.deliveredChatIds || []);
    if (remainingKorlap.length > 0) {
      await dispatchTelegramNotification({
        recipientRole: 'KORLAP',
        eventType: 'ANOMALI_PATROLI',
        stoId: sto.id,
        slotId,
        findingId,
        photos: savedPhotosForFinding,
        messageText: anomalyMsg,
        excludeChatIds: telegramResult.deliveredChatIds || [],
      });
    }
  } else {
    const solarCount = sto.has_monthly_tank ? 2 : 1;
    const normalSubmitMsg =
      `✅ *UPDATE SUBMIT PATROLI STO (HIJAU / NORMAL)*\n` +
      `STO: ${sto.code} (${sto.name})\n` +
      `Slot: #${slotId} • ${slot.slot_label}\n` +
      (effectiveUnitName ? `Unit: ${effectiveUnitName}\n` : '') +
      `Tag PIC / Petugas: ${picTag}\n` +
      `Tag Korlap: ${korlapTag}\n` +
      `Waktu Submit: ${formatWibTime(nowIso)}\n` +
      `GPS: ${gps.lat.toFixed(5)}, ${gps.lng.toFixed(5)} (±${Math.round(gps.accuracy || 10)}m) • Valid\n` +
      `Hasil: ${groundingItems.length} titik grounding & ${solarCount} pengecekan solar berstatus NORMAL (Slot Hijau).` +
      (notes && notes.trim() ? `\nCatatan: ${notes.trim()}` : '');

    telegramResult = await dispatchTelegramNotification({
      recipientRole: 'KORLAP',
      eventType: 'PATROLI_SELESAI',
      stoId: sto.id,
      slotId,
      messageText: normalSubmitMsg,
    });
  }

  await flushOrQueueSheetSync(['Patrol_Slots', 'Detail_Patroli', 'Temuan_OM', 'Log_Telegram']);
  res.json({
    ok: true,
    slotStatus: finalStatus,
    hasAnomaly,
    anomalies,
    finding: createdFinding,
    telegramResult,
  });
});

// --- Emergency Report (Lapor Darurat kapan saja) & OM Follow-up ---
app.post('/api/emergency', async (req, res) => {
  const { sto_id, title, description, urgency = 'kritis', reported_by, gps, photoDataUrl } = req.body || {};

  const sto = db.prepare('SELECT * FROM stos WHERE id = ?').get(Number(sto_id));
  if (!sto) return res.status(404).json({ error: 'STO tidak ditemukan' });
  if (!title || !description || !reported_by) {
    return res.status(400).json({ error: 'Judul kejadian, deskripsi, dan nama pelapor wajib diisi' });
  }
  if (!photoDataUrl) {
    return res.status(400).json({ error: 'Foto kamera real-time wajib dilampirkan pada Lapor Darurat' });
  }

  const gpsCheck = validateGpsReading({
    lat: gps?.lat,
    lng: gps?.lng,
    accuracy: gps?.accuracy,
    isMocked: gps?.isMocked,
    timestampDriftMs: gps?.timestampDriftMs,
    sto,
  });
  if (!gpsCheck.valid) {
    db.prepare(
      `INSERT INTO security_logs (sto_id, slot_id, officer_name, event_type, reason, lat, lng, accuracy, distance_to_sto_m, created_at)
       VALUES (?, NULL, ?, 'FAKE_GPS_REJECTED', ?, ?, ?, ?, ?, ?)`
    ).run(
      sto.id,
      reported_by,
      gpsCheck.reasons.join('; '),
      gps?.lat ?? null,
      gps?.lng ?? null,
      gps?.accuracy ?? null,
      gpsCheck.distanceMeters,
      new Date().toISOString()
    );
    return res.status(422).json({ error: `Fake GPS Ditolak: ${gpsCheck.reasons.join('; ')}` });
  }

  const nowIso = new Date().toISOString();
  const photoPath = saveBase64Photo(photoDataUrl, `darurat-${sto.code}`);
  const photos = [{ label: `Lapor Darurat — ${title}`, photo_path: photoPath, captured_at: nowIso }];

  const datePart = nowIso.slice(0, 10).replace(/-/g, '');
  const seq = db.prepare('SELECT COUNT(*) AS c FROM findings').get().c + 1;
  const code = `DRT-${datePart}-${String(seq).padStart(3, '0')}`;

  const info = db
    .prepare(
      `INSERT INTO findings (code, source, sto_id, slot_id, title, description, urgency, reported_by, reported_at, gps_lat, gps_lng, gps_accuracy, photos_json, status)
       VALUES (?, 'lapor_darurat', ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'LAPORAN_OM')`
    )
    .run(
      code,
      sto.id,
      title.trim(),
      description.trim(),
      ['normal', 'tinggi', 'kritis'].includes(urgency) ? urgency : 'kritis',
      reported_by.trim(),
      nowIso,
      gps.lat,
      gps.lng,
      gps.accuracy ?? 10,
      JSON.stringify(photos)
    );

  const findingId = Number(info.lastInsertRowid);
  const emergencyUnit = String(req.body?.unit_name || req.sipasUser?.unit_name || '').trim();
  const emergencyPicTag = resolveUnitPicMention({
    displayName: reported_by.trim(),
    telegramId: req.body?.pic_telegram || req.sipasUser?.telegram_id || '',
    stoCode: sto.code,
  });
  const korlapTag = formatKorlapMention(sto.korlap_name, 'KORLAP', sto.code);
  const emergencyMsg =
    `🆘 *LAPOR DARURAT STO (KAPAN SAJA) — TIM OM*\n` +
    `Kode: ${code}\n` +
    `STO: ${sto.code} (${sto.name})\n` +
    `Urgensi: ${urgency.toUpperCase()}\n` +
    (emergencyUnit ? `Unit: ${emergencyUnit}\n` : '') +
    `Tag Pelapor / PIC: ${emergencyPicTag}\n` +
    `Tag Korlap: ${korlapTag}\n` +
    `Waktu: ${formatWibTime(nowIso)}\n` +
    `GPS: ${gps.lat.toFixed(5)}, ${gps.lng.toFixed(5)} (±${Math.round(gps.accuracy || 10)}m)\n` +
    `Judul: ${title.trim()}\n` +
    `Detail: ${description.trim()}`;

  const telegramResult = await dispatchTelegramNotification({
    recipientRole: 'TIM_OM',
    eventType: 'LAPOR_DARURAT',
    stoId: sto.id,
    findingId,
    photos,
    messageText: emergencyMsg,
  });

  const remainingKorlap = getTargetChatIdsForRole('KORLAP', telegramResult.deliveredChatIds || []);
  if (remainingKorlap.length > 0) {
    await dispatchTelegramNotification({
      recipientRole: 'KORLAP',
      eventType: 'LAPOR_DARURAT',
      stoId: sto.id,
      findingId,
      photos,
      messageText: emergencyMsg,
      excludeChatIds: telegramResult.deliveredChatIds || [],
    });
  }

  const finding = db.prepare('SELECT * FROM findings WHERE id = ?').get(findingId);
  await flushOrQueueSheetSync(['Temuan_OM', 'Log_Telegram']);
  res.status(201).json({ finding: { ...finding, photos }, telegramResult });
});

app.post('/api/findings/:id/remind', async (req, res) => {
  const id = Number(req.params.id);
  const finding = db
    .prepare('SELECT f.*, s.code AS sto_code, s.name AS sto_name, s.korlap_name FROM findings f JOIN stos s ON s.id = f.sto_id WHERE f.id = ?')
    .get(id);
  if (!finding) return res.status(404).json({ error: 'Temuan tidak ditemukan' });
  if (finding.status === 'DITUTUP') {
    return res.status(400).json({ error: 'Temuan sudah ditutup, tidak memerlukan reminder.' });
  }

  const reason = req.body?.simulate ? 'AUTO_SLA' : 'MANUAL';
  const result = await sendFindingReminderNotification(finding, { reason });
  const updated = db.prepare('SELECT * FROM findings WHERE id = ?').get(id);
  await flushOrQueueSheetSync(['Temuan_OM', 'Log_Telegram']);
  res.json({
    ok: true,
    finding: { ...updated, photos: JSON.parse(updated.photos_json || '[]') },
    ...result,
  });
});

app.post('/api/findings/:id/action', async (req, res) => {
  const id = Number(req.params.id);
  const finding = db
    .prepare(
      'SELECT f.*, s.code AS sto_code, s.name AS sto_name, s.korlap_name FROM findings f JOIN stos s ON s.id = f.sto_id WHERE f.id = ?'
    )
    .get(id);
  if (!finding) return res.status(404).json({ error: 'Temuan tidak ditemukan' });

  const { action, notes = '', escalated_to = '' } = req.body || {};
  const actor = String(req.body?.actor || req.sipasUser?.full_name || 'Tim OM').trim();
  const nowIso = new Date().toISOString();

  if (action === 'VERIFIKASI') {
    db.prepare(
      `UPDATE findings SET status = 'VERIFIKASI', verified_by = ?, verified_at = ?, verification_notes = ? WHERE id = ?`
    ).run(actor, nowIso, notes || 'Temuan diverifikasi oleh Tim OM', id);
  } else if (action === 'ESKALASI') {
    if (!escalated_to.trim()) {
      return res.status(400).json({ error: 'Tujuan eskalasi wajib diisi (mis. Tim Power / Vendor Genset / PLN)' });
    }
    db.prepare(
      `UPDATE findings SET status = 'ESKALASI', escalated_to = ?, escalated_at = ?, escalation_notes = ? WHERE id = ?`
    ).run(escalated_to.trim(), nowIso, notes || 'Dieskalasi untuk penanganan lapangan', id);
  } else if (action === 'TUTUP') {
    if (!notes.trim()) {
      return res.status(400).json({ error: 'Catatan penyelesaian wajib diisi sebelum menutup temuan' });
    }
    db.prepare(
      `UPDATE findings SET status = 'DITUTUP', closed_by = ?, closed_at = ?, resolution_notes = ? WHERE id = ?`
    ).run(actor, nowIso, notes.trim(), id);
  } else {
    return res.status(400).json({ error: 'Aksi OM tidak dikenal (VERIFIKASI, ESKALASI, TUTUP)' });
  }

  const effectiveActor = String(req.body?.actor || req.sipasUser?.full_name || 'Tim OM').trim();
  const effectiveUnit = String(req.body?.unit_name || req.sipasUser?.unit_name || '').trim();
  const actorTag = resolveUnitPicMention({
    displayName: effectiveActor,
    telegramId: req.body?.pic_telegram || req.sipasUser?.telegram_id || '',
    stoCode: finding.sto_code,
    role: 'Tim OM',
  });
  const korlapTag = formatKorlapMention(finding.korlap_name, 'KORLAP', finding.sto_code);
  const updateOmMsg =
    `📋 *UPDATE TINDAK LANJUT OM — ${action}*\n` +
    `Kode: ${finding.code} (${finding.sto_code})\n` +
    (effectiveUnit ? `Unit: ${effectiveUnit}\n` : '') +
    `Tag PIC OM: ${actorTag}\n` +
    `Tag Korlap: ${korlapTag}\n` +
    (escalated_to ? `Eskalasi ke: ${escalated_to}\n` : '') +
    `Catatan: ${notes || '-'}`;

  const omUpdateRes = await dispatchTelegramNotification({
    recipientRole: 'TIM_OM',
    eventType: 'UPDATE_OM',
    stoId: finding.sto_id,
    findingId: id,
    messageText: updateOmMsg,
  });

  const remainingKorlap = getTargetChatIdsForRole('KORLAP', omUpdateRes.deliveredChatIds || []);
  if (remainingKorlap.length > 0) {
    await dispatchTelegramNotification({
      recipientRole: 'KORLAP',
      eventType: 'UPDATE_OM',
      stoId: finding.sto_id,
      findingId: id,
      messageText: updateOmMsg,
      excludeChatIds: omUpdateRes.deliveredChatIds || [],
    });
  }

  const updated = db.prepare('SELECT * FROM findings WHERE id = ?').get(id);
  await flushOrQueueSheetSync(['Temuan_OM', 'Log_Telegram']);
  res.json({ finding: { ...updated, photos: JSON.parse(updated.photos_json || '[]') } });
});

app.post('/api/security-logs', (req, res) => {
  const { sto_id = null, slot_id = null, officer_name = 'Petugas', event_type, reason, lat = null, lng = null, accuracy = null } =
    req.body || {};
  db.prepare(
    `INSERT INTO security_logs (sto_id, slot_id, officer_name, event_type, reason, lat, lng, accuracy, distance_to_sto_m, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
  ).run(sto_id, slot_id, officer_name, event_type || 'SECURITY_EVENT', reason || '', lat, lng, accuracy, new Date().toISOString());
  res.status(201).json({ ok: true });
});

// --- Google Sheets Database Sync ---
app.post('/api/gsheets/push', async (_req, res) => {
  try {
    const result = await syncAllToGoogleSheet();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/gsheets/pull', async (_req, res) => {
  try {
    const result = await pullMasterFromGoogleSheet();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/gsheets/apps-script', (_req, res) => {
  res.json({ code: getAppsScriptSource() });
});

app.post('/api/gsheets/test-webhook', async (req, res) => {
  const { webhookUrl, spreadsheetId, save = true } = req.body || {};
  try {
    const ping = await testAppsScriptWebhook(webhookUrl, spreadsheetId);
    if (save) {
      const upsert = db.prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      );
      upsert.run('gsheet_webhook_url', String(webhookUrl).trim());
      if (spreadsheetId) {
        upsert.run('gsheet_spreadsheet_id', extractSpreadsheetId(spreadsheetId));
      }
    }
    res.json({ ok: true, ping });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// --- Telegram Webhook, Setup & Test Endpoints ---
app.get('/api/telegram/webhook', (_req, res) => {
  res.json({ ok: true, service: 'SIPAS Telegram Bot Webhook' });
});

app.post('/api/telegram/webhook', async (req, res) => {
  const expectedSecret = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (expectedSecret && req.headers['x-telegram-bot-api-secret-token'] !== expectedSecret) {
    return res.status(401).json({ ok: false, error: 'Secret token webhook tidak cocok' });
  }
  try {
    const dryRun = Boolean(req.body?.dryRun);
    const callbackId = req.body?.callback_query?.id;
    const cfg = !dryRun && callbackId ? getTelegramConfig() : null;
    const ackPromise =
      cfg?.botToken && callbackId
        ? answerTelegramCallback(cfg.botToken, callbackId).catch(() => {})
        : null;

    const needsData = webhookUpdateNeedsDbHydration(req.body);
    if (needsData && !dryRun && !isSheetHydrationReady()) {
      await ensureHydratedFromGoogleSheet({ skipDetails: true });
    }

    const result = await handleTelegramUpdate(req.body, {
      dryRun,
      skipAnswerCallback: Boolean(ackPromise),
    });

    if (!dryRun) {
      if (result.subscriberChanged) {
        const syncSubscribers = async () => {
          await ensureHydratedFromGoogleSheet({ skipDetails: true }).catch(() => {});
          await flushOrQueueSheetSync(['Bot_Subscribers'], { forceAwait: true }).catch(() => {});
        };
        if (!runInVercelBackground(syncSubscribers)) {
          await flushOrQueueSheetSync(['Bot_Subscribers']).catch(() => {});
        }
      } else if (needsData) {
        scheduleBackgroundSheetRefresh({ maxAgeMs: 30000, skipDetails: true });
      }
    }

    if (ackPromise) await ackPromise;
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(200).json({ ok: false, error: err.message });
  }
});

app.get('/api/telegram/subscribers', (_req, res) => {
  res.json({ subscribers: listBotSubscribers() });
});

app.patch('/api/telegram/subscribers/:id', async (req, res) => {
  const id = Number(req.params.id);
  const sub = db.prepare('SELECT * FROM bot_subscribers WHERE id = ?').get(id);
  if (!sub) return res.status(404).json({ error: 'Penerima bot tidak ditemukan' });
  const nextActive = req.body?.active !== undefined ? (req.body.active ? 1 : 0) : sub.active ? 0 : 1;
  db.prepare('UPDATE bot_subscribers SET active = ?, last_seen_at = ? WHERE id = ?').run(
    nextActive,
    new Date().toISOString(),
    id
  );
  await flushOrQueueSheetSync(['Bot_Subscribers']);
  res.json({ subscriber: db.prepare('SELECT * FROM bot_subscribers WHERE id = ?').get(id) });
});

app.delete('/api/telegram/subscribers/:id', async (req, res) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM bot_subscribers WHERE id = ?').run(id);
  await flushOrQueueSheetSync(['Bot_Subscribers']);
  res.json({ ok: true });
});

app.post('/api/telegram/broadcast-summary', async (_req, res) => {
  try {
    await sweepSlaAndReminders().catch(() => {});
    const result = await broadcastLiveSummaryToTelegram();
    await flushOrQueueSheetSync(['Log_Telegram']);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/telegram/logs', async (req, res) => {
  const mode = String(req.query?.mode || 'non_live');
  let info;
  if (mode === 'all') {
    info = db.prepare('DELETE FROM telegram_logs').run();
  } else {
    info = db
      .prepare("DELETE FROM telegram_logs WHERE delivery_mode = 'SIMULATED' OR delivery_status = 'FAILED'")
      .run();
  }
  await flushOrQueueSheetSync(['Log_Telegram']);
  res.json({ ok: true, mode, deleted: Number(info.changes || 0) });
});

app.get('/api/telegram/status', async (_req, res) => {
  try {
    const [diagnostics, appsScriptBridge] = await Promise.all([
      getTelegramDiagnostics(),
      process.env.SIPAS_DISABLE_GSHEET_SYNC === '1'
        ? Promise.resolve({ configured: false, skippedInTest: true })
        : checkAppsScriptBridgeStatus(),
    ]);
    res.json({ ...diagnostics, appsScriptBridge });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function saveSettingsEntries(body = {}) {
  const upsert = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  if (body.clear_telegram_token === true) {
    upsert.run('telegram_bot_token', '');
    upsert.run('telegram_bot_username', '');
  }
  for (const [k, v] of Object.entries(body)) {
    if (k === 'clear_telegram_token') continue;
    if (k === 'telegram_bot_token') {
      const trimmed = String(v ?? '').trim();
      if (trimmed) {
        upsert.run(k, trimmed);
      }
      continue;
    }
    if (k === 'gsheet_spreadsheet_id') {
      upsert.run(k, extractSpreadsheetId(v));
    } else {
      upsert.run(k, String(v ?? ''));
    }
  }
}

app.post('/api/telegram/setup', async (req, res) => {
  try {
    saveSettingsEntries(req.body || {});
    const origin = getRequestOrigin(req);
    const setup = await setupTelegramBot({ origin });
    const cfg = getTelegramConfig();
    const sheetSync =
      process.env.SIPAS_DISABLE_GSHEET_SYNC === '1'
        ? { ok: false, skipped: true }
        : await syncTelegramConfigToAppsScript({
            botToken: cfg.botToken,
            omChatId: cfg.omChatId,
            korlapChatId: cfg.korlapChatId,
            findingReminderMinutes: getSettingNumber('finding_reminder_minutes', 30),
            webAppOrigin: origin,
            autoOpenShifts: getSettingFlag('auto_open_shifts', false),
          });
    const [diagnostics, appsScriptBridge] = await Promise.all([
      getTelegramDiagnostics(),
      process.env.SIPAS_DISABLE_GSHEET_SYNC === '1'
        ? Promise.resolve({ configured: false, skippedInTest: true })
        : checkAppsScriptBridgeStatus(),
    ]);
    res.json({
      ok: true,
      setup,
      sheetSync,
      diagnostics: { ...diagnostics, appsScriptBridge },
      ...buildSanitizedSettingsResponse(),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/telegram/test', async (req, res) => {
  try {
    if (req.body?.telegram_om_chat_id !== undefined || req.body?.telegram_korlap_chat_id !== undefined || req.body?.telegram_bot_token) {
      saveSettingsEntries(req.body);
    }
    const result = await sendTelegramTestMessage({ target: req.body?.target || 'BOTH' });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/settings', async (req, res) => {
  saveSettingsEntries(req.body || {});
  if (process.env.SIPAS_DISABLE_GSHEET_SYNC !== '1') {
    const syncPayload = {};
    if (req.body?.clear_telegram_token === true) syncPayload.clearToken = true;
    if (req.body?.finding_reminder_minutes !== undefined) {
      syncPayload.findingReminderMinutes = getSettingNumber('finding_reminder_minutes', 30);
    }
    if (req.body?.auto_open_shifts !== undefined) {
      syncPayload.autoOpenShifts = getSettingFlag('auto_open_shifts', false);
    }
    if (req.body?.telegram_om_chat_id !== undefined) syncPayload.omChatId = req.body.telegram_om_chat_id;
    if (req.body?.telegram_korlap_chat_id !== undefined) syncPayload.korlapChatId = req.body.telegram_korlap_chat_id;
    if (Object.keys(syncPayload).length > 0) {
      await syncTelegramConfigToAppsScript(syncPayload).catch(() => {});
    }
  }
  res.json(buildSanitizedSettingsResponse());
});

if (!IS_VERCEL && process.env.SIPAS_NO_LISTEN !== '1') {
  // Serve built frontend in production
  const distDir = path.resolve(import.meta.dirname, '..', 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/')) return next();
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT || 3001);
  const server = app.listen(PORT, () => {
    console.log(`SIPAS server listening on http://localhost:${PORT}`);
  });

  const interval = setInterval(() => {
    sweepSlaAndReminders().catch((err) => console.error('SLA sweep error:', err));
  }, 15000);

  const telegramPollInterval =
    process.env.SIPAS_DISABLE_TELEGRAM_POLL === '1'
      ? null
      : setInterval(() => {
          pollTelegramUpdatesOnce().catch(() => {});
        }, 3000);

  process.on('SIGTERM', () => {
    clearInterval(interval);
    if (telegramPollInterval) clearInterval(telegramPollInterval);
    server.close();
  });
}

export default app;
