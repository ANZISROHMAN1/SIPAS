import fs from 'node:fs';
import path from 'node:path';
import { db } from './db.js';
import { DATA_DIR, IS_VERCEL, formatWibTime } from './utils.js';

function getSettingsMap() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

function upsertSetting(key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value ?? ''));
}

function maskSecret(token) {
  if (!token) return '';
  if (token.length <= 12) return '***';
  return `${token.slice(0, 6)}...${token.slice(-4)}`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function markdownToSafeTelegramHtml(raw) {
  const links = [];
  let safe = String(raw ?? '').replace(
    /\[([^\]\n]+)\]\((tg:\/\/user\?id=\d+)\)/g,
    (_m, label, url) => {
      const token = `SIPASTGLINKTOKEN${links.length}END`;
      links.push(`<a href="${url}">${escapeHtml(label)}</a>`);
      return token;
    }
  );
  safe = escapeHtml(safe);
  safe = safe.replace(/\*([^*\n]+)\*/g, '<b>$1</b>');
  links.forEach((htmlLink, idx) => {
    safe = safe.replace(`SIPASTGLINKTOKEN${idx}END`, htmlLink);
  });
  return safe;
}

export function parseChatIdList(raw) {
  const seen = new Set();
  const list = [];
  for (const part of String(raw || '').split(/[\s,;]+/)) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    list.push(trimmed);
  }
  return list;
}

export function listBotSubscribers() {
  return db
    .prepare('SELECT * FROM bot_subscribers ORDER BY active DESC, last_seen_at DESC, id DESC')
    .all();
}

export function upsertBotSubscriber({
  chatId,
  chatType = 'private',
  displayName = '',
  username = '',
  role = 'ALL',
  active = 1,
}) {
  const cid = String(chatId || '').trim();
  if (!cid) return null;
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO bot_subscribers (chat_id, chat_type, display_name, username, role, active, subscribed_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(chat_id) DO UPDATE SET
       chat_type = excluded.chat_type,
       display_name = COALESCE(NULLIF(excluded.display_name, ''), bot_subscribers.display_name),
       username = COALESCE(NULLIF(excluded.username, ''), bot_subscribers.username),
       role = excluded.role,
       active = excluded.active,
       last_seen_at = excluded.last_seen_at`
  ).run(cid, chatType, displayName, username, role, active ? 1 : 0, nowIso, nowIso);
  return db.prepare('SELECT * FROM bot_subscribers WHERE chat_id = ?').get(cid);
}

export function getTelegramConfig() {
  const settings = getSettingsMap();
  const dbToken = (settings.telegram_bot_token || '').trim();
  const envToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const botToken = dbToken || envToken;

  const dbOmChat = (settings.telegram_om_chat_id || '').trim();
  const envOmChat = (process.env.TELEGRAM_OM_CHAT_ID || '').trim();
  const omChatId = dbOmChat || envOmChat;

  const dbKorlapChat = (settings.telegram_korlap_chat_id || '').trim();
  const envKorlapChat = (process.env.TELEGRAM_KORLAP_CHAT_ID || '').trim();
  const korlapChatId = dbKorlapChat || envKorlapChat;

  const tokenSource = dbToken ? 'DATABASE' : envToken ? 'VERCEL_ENV' : 'NONE';

  return {
    botToken,
    omChatId,
    korlapChatId,
    botUsername: (settings.telegram_bot_username || '').trim(),
    tokenSource,
    maskedToken: maskSecret(botToken),
    isConfigured: Boolean(botToken),
  };
}

export function getPublicTelegramStatus() {
  const cfg = getTelegramConfig();
  const activeSubscriberCount = db
    .prepare('SELECT COUNT(*) AS c FROM bot_subscribers WHERE active = 1')
    .get().c;
  return {
    isVercel: IS_VERCEL,
    tokenConfigured: cfg.isConfigured,
    tokenSource: cfg.tokenSource,
    maskedToken: cfg.maskedToken,
    botUsername: cfg.botUsername,
    omChatId: cfg.omChatId,
    korlapChatId: cfg.korlapChatId,
    omChatIdConfigured: Boolean(cfg.omChatId) || activeSubscriberCount > 0,
    korlapChatIdConfigured: Boolean(cfg.korlapChatId) || activeSubscriberCount > 0,
    activeSubscriberCount,
    hasEnvToken: Boolean((process.env.TELEGRAM_BOT_TOKEN || '').trim()),
  };
}

export async function callTelegramApi(botToken, method, payload = null) {
  if (!botToken) {
    return { ok: false, errorCode: 400, description: 'Bot Token Telegram belum diatur' };
  }
  const url = `https://api.telegram.org/bot${botToken}/${method}`;
  const res = await fetch(url, {
    method: payload ? 'POST' : 'GET',
    headers: payload ? { 'Content-Type': 'application/json' } : undefined,
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const json = await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }));
  return {
    ok: Boolean(res.ok && json.ok),
    result: json.result,
    errorCode: json.error_code || res.status,
    description: json.description || (json.ok ? 'OK' : `HTTP ${res.status}`),
  };
}

/** Send a text message with optional inline keyboard and automatic plain-text fallback. */
export async function sendTelegramText({
  botToken,
  chatId,
  text,
  parseMode = 'Markdown',
  replyMarkup = null,
}) {
  const effectiveMode = parseMode === 'Markdown' ? 'HTML' : parseMode;
  const effectiveText = parseMode === 'Markdown' ? markdownToSafeTelegramHtml(text) : text;
  const payload = {
    chat_id: chatId,
    text: effectiveText,
    ...(effectiveMode ? { parse_mode: effectiveMode } : {}),
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  };
  let res = await callTelegramApi(botToken, 'sendMessage', payload);
  if (!res.ok && effectiveMode && /can't parse entities/i.test(res.description || '')) {
    res = await callTelegramApi(botToken, 'sendMessage', {
      chat_id: chatId,
      text: String(text || '').replace(/\[([^\]\n]+)\]\(tg:\/\/user\?id=\d+\)/g, '@$1'),
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
  }
  return res;
}

export function formatTelegramIdentityTag(displayName = '', telegramId = '') {
  const name = String(displayName || '').trim() || 'PIC Unit';
  const rawTg = String(telegramId || '').trim();
  if (!rawTg) {
    return name;
  }
  if (/@[A-Za-z0-9_]{3,}/.test(name)) {
    return name;
  }
  if (/^\d+$/.test(rawTg)) {
    const sub = db
      .prepare('SELECT username FROM bot_subscribers WHERE chat_id = ?')
      .get(rawTg);
    const subUser = String(sub?.username || '').replace(/^@/, '').trim();
    if (subUser) {
      return `${name} (@${subUser})`;
    }
    return `[${name}](tg://user?id=${rawTg})`;
  }
  const cleanHandle = rawTg.replace(/^@/, '').trim();
  if (/^[A-Za-z0-9_]{3,}$/.test(cleanHandle)) {
    return `${name} (@${cleanHandle})`;
  }
  return name;
}

export function resolveUnitPicMention({
  displayName = '',
  telegramId = '',
  stoCode = '',
  role = '',
} = {}) {
  const name = String(displayName || '').trim();
  const explicitTg = String(telegramId || '').trim();
  if (explicitTg) {
    return formatTelegramIdentityTag(name || 'PIC Unit', explicitTg);
  }
  const unitUsers = db
    .prepare('SELECT full_name, unit_name, role, sto_code, telegram_id FROM unit_users WHERE active = 1')
    .all();

  const lowerName = name.toLowerCase();
  const stoUpper = String(stoCode || '').trim().toUpperCase();
  if (lowerName) {
    const byName = unitUsers.find(
      (u) =>
        u.telegram_id &&
        u.full_name &&
        (u.full_name.toLowerCase() === lowerName ||
          u.full_name.toLowerCase().includes(lowerName) ||
          lowerName.includes(u.full_name.toLowerCase()))
    );
    if (byName) {
      return formatTelegramIdentityTag(name || byName.full_name, byName.telegram_id);
    }
  }
  if (stoUpper || role) {
    const byStoAndRole =
      unitUsers.find(
        (u) => u.telegram_id && (!role || u.role === role) && stoUpper && u.sto_code === stoUpper
      ) ||
      unitUsers.find(
        (u) => u.telegram_id && (!role || u.role === role) && u.sto_code === 'ALL'
      );
    if (byStoAndRole) {
      return formatTelegramIdentityTag(name || byStoAndRole.full_name, byStoAndRole.telegram_id);
    }
  }
  return name || 'Petugas Lapangan';
}

export function formatKorlapMention(korlapName = '', role = 'KORLAP', stoCode = '') {
  const rawName = String(korlapName || '').trim();
  const baseLabel = rawName || 'Korlap Area';

  if (/@[A-Za-z0-9_]{3,}/.test(baseLabel)) {
    return baseLabel;
  }

  const fromUnitUsers = resolveUnitPicMention({
    displayName: rawName,
    stoCode,
    role: 'Korlap',
  });
  if (/@|tg:\/\/user\?id=/.test(fromUnitUsers)) {
    return fromUnitUsers;
  }

  const subs = db
    .prepare(
      'SELECT chat_id, chat_type, display_name, username FROM bot_subscribers WHERE active = 1 ORDER BY last_seen_at DESC'
    )
    .all();

  const lowerName = baseLabel.toLowerCase();
  const matchedByName = rawName
    ? subs.find((s) => s.display_name && s.display_name.toLowerCase().includes(lowerName))
    : null;
  if (matchedByName) {
    const cleanUser = String(matchedByName.username || '').replace(/^@/, '').trim();
    if (cleanUser) {
      return `${baseLabel} (@${cleanUser})`;
    }
    if (/^\d+$/.test(String(matchedByName.chat_id))) {
      return `[${baseLabel}](tg://user?id=${matchedByName.chat_id})`;
    }
  }

  const korlapIds = getTargetChatIdsForRole(role);
  const tags = [];
  for (const cid of korlapIds) {
    const sub = subs.find((s) => String(s.chat_id) === String(cid));
    const cleanUser = String(sub?.username || '').replace(/^@/, '').trim();
    if (cleanUser) {
      tags.push(`@${cleanUser}`);
    } else if (/^\d+$/.test(String(cid))) {
      tags.push(`[${sub?.display_name || baseLabel}](tg://user?id=${cid})`);
    }
  }

  if (tags.length > 0) {
    const uniqueTags = [...new Set(tags)];
    if (uniqueTags[0].startsWith('[')) return uniqueTags.join(', ');
    return `${baseLabel} (${uniqueTags.join(', ')})`;
  }

  return baseLabel;
}

export function getTargetChatIdsForRole(recipientRole, excludeChatIds = []) {
  const cfg = getTelegramConfig();
  const explicitRaw = recipientRole === 'KORLAP' ? cfg.korlapChatId : cfg.omChatId;
  const explicitIds = parseChatIdList(explicitRaw);

  const subscriberRows = db
    .prepare(`SELECT chat_id FROM bot_subscribers WHERE active = 1 AND role IN ('ALL', ?)`)
    .all(recipientRole === 'KORLAP' ? 'KORLAP' : 'TIM_OM');

  const excluded = new Set((excludeChatIds || []).map((x) => String(x).trim()));
  const seen = new Set();
  const merged = [];

  for (const id of [...explicitIds, ...subscriberRows.map((r) => String(r.chat_id).trim())]) {
    if (!id || seen.has(id) || excluded.has(id)) continue;
    seen.add(id);
    merged.push(id);
  }
  return merged;
}

function buildPhotoPayloads(photos = []) {
  const prepared = [];
  for (const p of photos.slice(0, 4)) {
    if (!p?.photo_path) continue;
    let buffer = null;
    let mimeType = 'image/jpeg';
    let filename = 'patrol.jpg';
    if (p.photo_path.startsWith('data:image/')) {
      const match = p.photo_path.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/);
      if (match) {
        mimeType = `image/${match[1]}`;
        buffer = Buffer.from(match[2], 'base64');
        filename = `patrol.${match[1] === 'jpeg' ? 'jpg' : match[1]}`;
      }
    } else if (p.photo_path.startsWith('/uploads/')) {
      const rel = p.photo_path.replace(/^\/uploads\//, '');
      const absPath = path.join(DATA_DIR, 'uploads', rel);
      if (fs.existsSync(absPath)) {
        buffer = fs.readFileSync(absPath);
        filename = rel;
      }
    }
    if (buffer) {
      prepared.push({
        buffer,
        mimeType,
        filename,
        caption: p.label || 'Bukti Foto Patroli SIPAS',
      });
    }
  }
  return prepared;
}

async function postTelegramPhoto(
  botToken,
  chatId,
  photoPayload,
  { caption = '', parseMode = '' } = {}
) {
  const form = new FormData();
  form.append('chat_id', chatId);
  form.append(
    'photo',
    new Blob([photoPayload.buffer], { type: photoPayload.mimeType }),
    photoPayload.filename
  );
  if (caption) {
    form.append('caption', caption);
  }
  if (parseMode) {
    form.append('parse_mode', parseMode);
  }
  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
    method: 'POST',
    body: form,
  });
  const json = await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }));
  return {
    ok: Boolean(res.ok && json.ok),
    description: json.description || (json.ok ? 'OK' : `HTTP ${res.status}`),
  };
}

async function postTelegramMediaGroup(botToken, chatId, photoPayloads) {
  const form = new FormData();
  form.append('chat_id', chatId);
  const media = photoPayloads.map((p, idx) => {
    const field = `photo${idx}`;
    form.append(field, new Blob([p.buffer], { type: p.mimeType }), p.filename);
    return {
      type: 'photo',
      media: `attach://${field}`,
      ...(p.caption ? { caption: p.caption.slice(0, 1024) } : {}),
    };
  });
  form.append('media', JSON.stringify(media));
  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMediaGroup`, {
    method: 'POST',
    body: form,
  });
  const json = await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }));
  return {
    ok: Boolean(res.ok && json.ok),
    description: json.description || (json.ok ? 'OK' : `HTTP ${res.status}`),
  };
}

/** Send evidence photo(s) first, followed by formatted message text underneath (or combined caption for single short message). */
async function sendNotificationWithMediaFirst({ botToken, chatId, messageText, photoPayloads }) {
  if (!photoPayloads || photoPayloads.length === 0) {
    return sendTelegramText({ botToken, chatId, text: messageText, parseMode: 'Markdown' });
  }

  const plainLen = String(messageText || '')
    .replace(/\[([^\]\n]+)\]\(tg:\/\/user\?id=\d+\)/g, '$1')
    .length;

  if (photoPayloads.length === 1 && plainLen <= 950) {
    const captionHtml = markdownToSafeTelegramHtml(messageText);
    const singleRes = await postTelegramPhoto(botToken, chatId, photoPayloads[0], {
      caption: captionHtml,
      parseMode: 'HTML',
    });
    if (singleRes.ok) {
      return singleRes;
    }
    await postTelegramPhoto(botToken, chatId, photoPayloads[0], {
      caption: photoPayloads[0].caption,
    }).catch(() => {});
    return sendTelegramText({ botToken, chatId, text: messageText, parseMode: 'Markdown' });
  }

  if (photoPayloads.length >= 2) {
    const groupRes = await postTelegramMediaGroup(botToken, chatId, photoPayloads);
    if (!groupRes.ok) {
      for (const p of photoPayloads) {
        await postTelegramPhoto(botToken, chatId, p, { caption: p.caption }).catch(() => {});
      }
    }
  } else {
    await postTelegramPhoto(botToken, chatId, photoPayloads[0], {
      caption: photoPayloads[0].caption,
    }).catch(() => {});
  }

  return sendTelegramText({ botToken, chatId, text: messageText, parseMode: 'Markdown' });
}

export async function dispatchTelegramNotification({
  recipientRole,
  eventType,
  stoId = null,
  slotId = null,
  findingId = null,
  messageText,
  photos = [],
  excludeChatIds = [],
}) {
  const cfg = getTelegramConfig();
  const botToken = cfg.botToken;
  const targetChatIds = getTargetChatIdsForRole(recipientRole, excludeChatIds);

  let deliveryMode = 'SIMULATED';
  let deliveryStatus = 'SENT';
  let telegramResponse = 'Disimpan di Log Bot Telegram SIPAS (mode lokal/simulasi)';
  const deliveredChatIds = [];

  if (botToken && targetChatIds.length > 0) {
    deliveryMode = 'TELEGRAM_API';
    const photoPayloads = buildPhotoPayloads(photos);
    const errors = [];

    for (const chatId of targetChatIds) {
      try {
        const msgRes = await sendNotificationWithMediaFirst({
          botToken,
          chatId,
          messageText,
          photoPayloads,
        });
        if (!msgRes.ok) {
          errors.push(`${chatId}: ${msgRes.description || 'Gagal'}`);
          continue;
        }
        deliveredChatIds.push(chatId);
      } catch (err) {
        errors.push(`${chatId}: ${err.message}`);
      }
    }

    if (deliveredChatIds.length === 0) {
      deliveryStatus = 'FAILED';
      telegramResponse = errors.join('; ') || 'Gagal mengirim ke Telegram API';
    } else if (errors.length > 0) {
      deliveryStatus = 'PARTIAL';
      telegramResponse = `${deliveredChatIds.length}/${targetChatIds.length} target terkirim (Gagal: ${errors.join('; ')})`;
    } else {
      telegramResponse = `${deliveredChatIds.length}/${targetChatIds.length} target Telegram terkirim`;
    }
  } else if (botToken && targetChatIds.length === 0) {
    telegramResponse = `Disimpan lokal (belum ada Chat ID ${recipientRole} / subscriber bot aktif)`;
  }

  const now = new Date().toISOString();
  const res = db
    .prepare(
      `INSERT INTO telegram_logs (recipient_role, event_type, sto_id, slot_id, finding_id, message_text, photos_json, delivery_mode, delivery_status, telegram_response, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      recipientRole,
      eventType,
      stoId,
      slotId,
      findingId,
      messageText,
      JSON.stringify(photos),
      deliveryMode,
      deliveryStatus,
      telegramResponse,
      now
    );

  return {
    id: Number(res.lastInsertRowid),
    deliveryMode,
    deliveryStatus,
    telegramResponse,
    deliveredChatIds,
    targetCount: targetChatIds.length,
  };
}

function buildMainInlineKeyboard({ isSubscribed = true } = {}) {
  return {
    inline_keyboard: [
      [
        { text: '📊 Status Patroli', callback_data: 'cmd:status' },
        { text: '🏢 Daftar STO', callback_data: 'cmd:sto' },
      ],
      [
        { text: '🚨 Temuan OM', callback_data: 'cmd:temuan' },
        { text: '📜 Riwayat Log', callback_data: 'cmd:riwayat' },
      ],
      [
        { text: '🆔 Cek Chat ID', callback_data: 'cmd:id' },
        isSubscribed
          ? { text: '🔕 Stop Notifikasi', callback_data: 'cmd:stop' }
          : { text: '🔔 Aktifkan Notifikasi', callback_data: 'cmd:daftar' },
      ],
    ],
  };
}

function buildLiveStatusMessage() {
  const stoCount = db.prepare('SELECT COUNT(*) AS c FROM stos').get().c;
  const slotStats = db
    .prepare('SELECT status, COUNT(*) AS c FROM patrol_slots GROUP BY status')
    .all();
  const counts = Object.fromEntries(slotStats.map((r) => [r.status, r.c]));
  const openFindings = db
    .prepare(
      `SELECT f.code, f.title, f.urgency, f.status, s.code AS sto_code
       FROM findings f JOIN stos s ON s.id = f.sto_id
       WHERE f.status != 'DITUTUP'
       ORDER BY f.reported_at DESC LIMIT 5`
    )
    .all();

  const totalOpenFindings = db
    .prepare(`SELECT COUNT(*) AS c FROM findings WHERE status != 'DITUTUP'`)
    .get().c;
  const activeSubs = db.prepare('SELECT COUNT(*) AS c FROM bot_subscribers WHERE active = 1').get().c;

  const lines = [
    '<b>Status Live SIPAS — Sistem Patroli STO</b>',
    `<i>Waktu: ${escapeHtml(formatWibTime())}</i>`,
    '',
    `• Master STO Terdaftar: <b>${stoCount}</b>`,
    `• Slot Aktif (SLA 1 Jam): <b>${counts.OPEN || 0}</b>`,
    `• Slot Hijau (Normal): <b>${counts.HIJAU || 0}</b>`,
    `• Slot Temuan Anomali: <b>${counts.TEMUAN || 0}</b>`,
    `• Slot Terlewat (Korlap): <b>${counts.TERLEWAT || 0}</b>`,
    `• Antrian Tim OM Terbuka: <b>${totalOpenFindings}</b>`,
    `• Penerima Notif Terdaftar: <b>${activeSubs}</b>`,
  ];

  if (openFindings.length > 0) {
    lines.push('', '<b>Temuan OM Terbuka:</b>');
    for (const f of openFindings) {
      lines.push(
        `• <code>${escapeHtml(f.code)}</code> [${escapeHtml(f.sto_code)}] — ${escapeHtml(f.title)} (<i>${escapeHtml(
          f.status
        )}</i>)`
      );
    }
  } else {
    lines.push('', 'Semua temuan OM saat ini bersih / sudah ditutup.');
  }

  return lines.join('\n');
}

function buildStoListMessage() {
  const stos = db
    .prepare('SELECT code, name, operation_mode, has_monthly_tank, korlap_name FROM stos ORDER BY code ASC LIMIT 25')
    .all();
  if (stos.length === 0) {
    return (
      '<b>Daftar Master STO SIPAS</b>\n' +
      'Belum ada STO terdaftar (0 STO).\n' +
      'Tambahkan STO melalui menu <b>Master STO &amp; Titik</b> di website SIPAS.'
    );
  }
  const lines = [`<b>Daftar STO Terdaftar (${stos.length}):</b>`];
  for (const s of stos) {
    lines.push(
      `• <b>${escapeHtml(s.code)}</b> — ${escapeHtml(s.name)} | Shift: <code>${escapeHtml(
        s.operation_mode
      )}</code> | Tangki Bln: ${s.has_monthly_tank ? 'Ya' : 'Tidak'} | Korlap: ${escapeHtml(s.korlap_name)}`
    );
  }
  return lines.join('\n');
}

function buildFindingsListMessage() {
  const rows = db
    .prepare(
      `SELECT f.code, f.source, f.title, f.description, f.urgency, f.status, f.reported_by, f.reported_at, f.reminder_count, s.code AS sto_code
       FROM findings f JOIN stos s ON s.id = f.sto_id
       ORDER BY CASE WHEN f.status != 'DITUTUP' THEN 0 ELSE 1 END, f.reported_at DESC
       LIMIT 8`
    )
    .all();

  if (rows.length === 0) {
    return '<b>Daftar Temuan OM</b>\nBelum ada temuan anomali maupun Lapor Darurat.';
  }

  const lines = [`<b>Daftar Temuan &amp; Lapor Darurat (${rows.length} Terbaru):</b>`];
  for (const f of rows) {
    const tag = f.status === 'DITUTUP' ? '✅ DITUTUP' : `🚨 ${f.status.replace(/_/g, ' ')}`;
    lines.push(
      '',
      `${tag} — <code>${escapeHtml(f.code)}</code> [<b>${escapeHtml(f.sto_code)}</b>]`,
      `${escapeHtml(f.title)}`,
      `<i>Detail:</i> ${escapeHtml(f.description)}`,
      `<i>Pelapor:</i> ${escapeHtml(f.reported_by)} • <i>Waktu:</i> ${escapeHtml(formatWibTime(f.reported_at))}`
    );
  }
  return lines.join('\n');
}

function buildRecentLogsMessage() {
  const logs = db
    .prepare(
      `SELECT tl.recipient_role, tl.event_type, tl.message_text, tl.created_at, s.code AS sto_code
       FROM telegram_logs tl LEFT JOIN stos s ON s.id = tl.sto_id
       ORDER BY tl.created_at DESC, tl.id DESC
       LIMIT 6`
    )
    .all();

  if (logs.length === 0) {
    return '<b>Riwayat Bot Telegram SIPAS</b>\nBelum ada log notifikasi yang tercatat.';
  }

  const lines = [`<b>Riwayat Notifikasi SIPAS Terbaru (${logs.length}):</b>`];
  for (const l of logs) {
    const cleanSnippet = l.message_text.replace(/\*/g, '').split('\n').slice(0, 3).join(' | ');
    lines.push(
      '',
      `• <b>[${escapeHtml(l.recipient_role)} • ${escapeHtml(l.event_type.replace(/_/g, ' '))}]</b> ${
        l.sto_code ? `<code>${escapeHtml(l.sto_code)}</code>` : ''
      }`,
      `${escapeHtml(cleanSnippet)}`,
      `<i>${escapeHtml(formatWibTime(l.created_at))}</i>`
    );
  }
  return lines.join('\n');
}

const FAST_COMMANDS = new Set(['/start', '/id', '/chatid', '/help', '/bantuan']);

function extractIncomingCommand(update) {
  if (update?.callback_query?.data) {
    const data = String(update.callback_query.data).trim();
    if (data.startsWith('cmd:')) return `/${data.slice(4).toLowerCase()}`;
  }
  const msg = update?.message || update?.edited_message;
  const text = (msg?.text || '').trim();
  if (!text.startsWith('/')) return '';
  return text.split(/\s+/)[0].split('@')[0].toLowerCase();
}

export function webhookUpdateNeedsDbHydration(update) {
  const cmd = extractIncomingCommand(update);
  if (!cmd) return false;
  return !FAST_COMMANDS.has(cmd);
}

/** Build an HTML response string + inline keyboard for an incoming command or callback. */
export function buildTelegramReply(message, { forceCmd = '' } = {}) {
  const text = forceCmd || (message?.text || '').trim();
  const chat = message?.chat || {};
  const chatId = chat.id;
  const chatType = chat.type || 'private';
  const senderName =
    [message?.from?.first_name, message?.from?.last_name].filter(Boolean).join(' ') ||
    chat.title ||
    'Petugas';
  const username = message?.from?.username || chat.username || '';
  const chatLabel = chat.title || senderName || 'Obrolan Pribadi';

  if (!text) return null;

  const isSlashCommand = text.startsWith('/');
  if (!isSlashCommand && chatType !== 'private') {
    return null;
  }

  const normalizedCmd = isSlashCommand
    ? text.split(/\s+/)[0].split('@')[0].toLowerCase()
    : '';

  const currentSub = db.prepare('SELECT active FROM bot_subscribers WHERE chat_id = ?').get(String(chatId));
  let isSubscribed = Boolean(currentSub?.active);
  let subscriberChanged = false;

  if (normalizedCmd === '/start' || normalizedCmd === '/daftar') {
    upsertBotSubscriber({
      chatId,
      chatType,
      displayName: chatLabel,
      username,
      role: 'ALL',
      active: 1,
    });
    isSubscribed = true;
    subscriberChanged = true;

    return {
      text: [
        `Halo <b>${escapeHtml(senderName)}</b>! Bot <b>SIPAS (Sistem Patroli STO)</b> aktif dan siap digunakan.`,
        '',
        `• <b>Status Notifikasi:</b> <code>AKTIF ✅</code> (Otomatis menerima semua info patroli, reminder SLA, temuan OM &amp; darurat)`,
        `• <b>Chat ID ${chatType === 'private' ? 'Anda' : 'Grup Ini'}:</b> <code>${escapeHtml(chatId)}</code>`,
        `• <b>Nama Obrolan:</b> ${escapeHtml(chatLabel)} (<i>${escapeHtml(chatType)}</i>)`,
        '',
        'Pilih tombol di bawah untuk memantau data SIPAS secara langsung:',
      ].join('\n'),
      replyMarkup: buildMainInlineKeyboard({ isSubscribed: true }),
      subscriberChanged,
    };
  }

  if (normalizedCmd === '/stop') {
    upsertBotSubscriber({
      chatId,
      chatType,
      displayName: chatLabel,
      username,
      role: 'ALL',
      active: 0,
    });
    isSubscribed = false;
    subscriberChanged = true;
    return {
      text: [
        `🔕 Notifikasi otomatis SIPAS untuk <b>${escapeHtml(chatLabel)}</b> (<code>${escapeHtml(
          chatId
        )}</code>) telah dinonaktifkan.`,
        'Anda tetap bisa menggunakan /status, /sto, /temuan, dan /riwayat kapan saja, atau aktifkan kembali lewat tombol di bawah.',
      ].join('\n'),
      replyMarkup: buildMainInlineKeyboard({ isSubscribed: false }),
      subscriberChanged,
    };
  }

  if (normalizedCmd === '/help' || normalizedCmd === '/bantuan') {
    return {
      text: [
        '<b>Panduan Perintah Bot SIPAS</b>',
        '/start — Aktifkan notifikasi otomatis &amp; buka menu tombol',
        '/status — Ringkasan live slot patroli &amp; antrian Tim OM',
        '/sto — Daftar STO terdaftar &amp; pola shift',
        '/temuan — Daftar temuan OM &amp; Lapor Darurat terbaru',
        '/riwayat — Log aktivitas notifikasi Bot Telegram terbaru',
        '/id — Cek Chat ID obrolan / grup saat ini',
        '/daftar — Aktifkan ulang penerimaan notifikasi',
        '/stop — Hentikan sementara notifikasi otomatis',
      ].join('\n'),
      replyMarkup: buildMainInlineKeyboard({ isSubscribed }),
      subscriberChanged: false,
    };
  }

  if (normalizedCmd === '/id' || normalizedCmd === '/chatid') {
    return {
      text: [
        '<b>Info Chat ID SIPAS</b>',
        `• Chat ID: <code>${escapeHtml(chatId)}</code>`,
        `• Nama: ${escapeHtml(chatLabel)}`,
        `• Tipe: <code>${escapeHtml(chatType)}</code>`,
        '',
        'Tap angka Chat ID di atas untuk menyalin.',
      ].join('\n'),
      replyMarkup: buildMainInlineKeyboard({ isSubscribed }),
      subscriberChanged: false,
    };
  }

  if (normalizedCmd === '/status') {
    return {
      text: buildLiveStatusMessage(),
      replyMarkup: buildMainInlineKeyboard({ isSubscribed }),
      subscriberChanged: false,
    };
  }

  if (normalizedCmd === '/sto') {
    return {
      text: buildStoListMessage(),
      replyMarkup: buildMainInlineKeyboard({ isSubscribed }),
      subscriberChanged: false,
    };
  }

  if (normalizedCmd === '/temuan') {
    return {
      text: buildFindingsListMessage(),
      replyMarkup: buildMainInlineKeyboard({ isSubscribed }),
      subscriberChanged: false,
    };
  }

  if (normalizedCmd === '/riwayat') {
    return {
      text: buildRecentLogsMessage(),
      replyMarkup: buildMainInlineKeyboard({ isSubscribed }),
      subscriberChanged: false,
    };
  }

  if (chatType === 'private') {
    return {
      text: [
        `Perintah <code>${escapeHtml(text)}</code> belum dikenali.`,
        'Silakan pilih tombol menu di bawah atau ketik /bantuan.',
      ].join('\n'),
      replyMarkup: buildMainInlineKeyboard({ isSubscribed }),
      subscriberChanged: false,
    };
  }

  return null;
}

export async function answerTelegramCallback(botToken, callbackQueryId, text = '') {
  if (!botToken || !callbackQueryId) return { ok: false };
  return callTelegramApi(botToken, 'answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    ...(text ? { text } : {}),
  });
}

/** Handle incoming Telegram Webhook / Polling updates (messages + inline callback buttons). */
export async function handleTelegramUpdate(
  update,
  { dryRun = false, skipAnswerCallback = false } = {}
) {
  const cfg = getTelegramConfig();

  if (update?.callback_query) {
    const cq = update.callback_query;
    const chat = cq.message?.chat;
    const data = String(cq.data || '').trim();
    if (!chat?.id || !data.startsWith('cmd:')) {
      return { handled: false, reason: 'Callback query tidak dikenal' };
    }
    const fakeMsg = {
      chat,
      from: cq.from,
      text: `/${data.slice(4)}`,
    };
    const reply = buildTelegramReply(fakeMsg);
    if (!reply) return { handled: false, reason: 'Perintah callback kosong' };
    if (dryRun) {
      return {
        handled: true,
        chatId: chat.id,
        replyText: reply.text,
        replyMarkup: reply.replyMarkup,
        subscriberChanged: reply.subscriberChanged,
        delivered: false,
      };
    }
    if (!cfg.botToken) {
      return {
        handled: true,
        chatId: chat.id,
        replyText: reply.text,
        subscriberChanged: reply.subscriberChanged,
        delivered: false,
        reason: 'Bot Token belum diisi',
      };
    }
    const tasks = [
      sendTelegramText({
        botToken: cfg.botToken,
        chatId: chat.id,
        text: reply.text,
        parseMode: 'HTML',
        replyMarkup: reply.replyMarkup,
      }),
    ];
    if (!skipAnswerCallback) {
      tasks.unshift(answerTelegramCallback(cfg.botToken, cq.id));
    }
    const results = await Promise.all(tasks);
    const sendRes = results[results.length - 1];
    return {
      handled: true,
      chatId: chat.id,
      replyText: reply.text,
      subscriberChanged: reply.subscriberChanged,
      delivered: sendRes.ok,
      telegramResponse: sendRes.description,
    };
  }

  const message = update?.message || update?.edited_message;
  if (!message?.chat?.id) {
    return { handled: false, reason: 'Bukan pembaruan pesan chat' };
  }

  const reply = buildTelegramReply(message);
  if (!reply) {
    return { handled: false, reason: 'Bukan perintah bot yang relevan' };
  }

  const chatId = message.chat.id;
  if (dryRun) {
    return {
      handled: true,
      chatId,
      replyText: reply.text,
      replyMarkup: reply.replyMarkup,
      subscriberChanged: reply.subscriberChanged,
      delivered: false,
    };
  }

  if (!cfg.botToken) {
    return {
      handled: true,
      chatId,
      replyText: reply.text,
      subscriberChanged: reply.subscriberChanged,
      delivered: false,
      reason: 'Bot Token belum diisi',
    };
  }

  const sendRes = await sendTelegramText({
    botToken: cfg.botToken,
    chatId,
    text: reply.text,
    parseMode: 'HTML',
    replyMarkup: reply.replyMarkup,
  });

  return {
    handled: true,
    chatId,
    replyText: reply.text,
    subscriberChanged: reply.subscriberChanged,
    delivered: sendRes.ok,
    telegramResponse: sendRes.description,
  };
}

export const SIPAS_BOT_COMMANDS = [
  { command: 'start', description: 'Aktifkan notifikasi & buka menu tombol' },
  { command: 'status', description: 'Ringkasan live patroli & temuan OM' },
  { command: 'sto', description: 'Daftar STO & pola shift' },
  { command: 'temuan', description: 'Cek temuan OM & Lapor Darurat terbaru' },
  { command: 'riwayat', description: 'Riwayat notifikasi Bot Telegram terbaru' },
  { command: 'id', description: 'Cek Chat ID obrolan / grup saat ini' },
  { command: 'daftar', description: 'Aktifkan penerimaan notifikasi' },
  { command: 'stop', description: 'Matikan sementara notifikasi otomatis' },
  { command: 'bantuan', description: 'Panduan perintah bot SIPAS' },
];

/** Register bot commands and configure Telegram Webhook (on HTTPS) or clear webhook (on local HTTP). */
export async function setupTelegramBot({ origin = '' } = {}) {
  const cfg = getTelegramConfig();
  if (!cfg.botToken) {
    throw new Error('Bot Token Telegram belum diisi.');
  }

  const me = await callTelegramApi(cfg.botToken, 'getMe');
  if (!me.ok) {
    throw new Error(`Bot Token tidak valid: ${me.description}`);
  }

  const username = me.result?.username ? `@${me.result.username}` : me.result?.first_name || '';
  upsertSetting('telegram_bot_username', username);

  await callTelegramApi(cfg.botToken, 'setMyCommands', { commands: SIPAS_BOT_COMMANDS });

  const normalizedOrigin = String(origin || '').replace(/\/$/, '');
  const isPublicHttps =
    normalizedOrigin.startsWith('https://') &&
    !/localhost|127\.0\.0\.1/i.test(normalizedOrigin);

  let mode = 'LOCAL_POLLING';
  let webhookUrl = '';
  let webhookResult = null;

  if (isPublicHttps) {
    webhookUrl = `${normalizedOrigin}/api/telegram/webhook`;
    const secret = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
    webhookResult = await callTelegramApi(cfg.botToken, 'setWebhook', {
      url: webhookUrl,
      max_connections: 40,
      allowed_updates: ['message', 'edited_message', 'callback_query'],
      ...(secret ? { secret_token: secret } : {}),
    });
    if (!webhookResult.ok) {
      throw new Error(`Gagal mendaftarkan webhook Telegram: ${webhookResult.description}`);
    }
    mode = 'WEBHOOK_HTTPS';
  } else {
    webhookResult = await callTelegramApi(cfg.botToken, 'deleteWebhook', {
      drop_pending_updates: false,
    });
  }

  return {
    ok: true,
    mode,
    bot: me.result,
    botUsername: username,
    webhookUrl,
    webhookResult: webhookResult?.description || 'OK',
  };
}

export async function getTelegramDiagnostics() {
  const status = getPublicTelegramStatus();
  if (!status.tokenConfigured) {
    return { ...status, connected: false, bot: null, webhookInfo: null };
  }
  const cfg = getTelegramConfig();
  const [me, webhook] = await Promise.all([
    callTelegramApi(cfg.botToken, 'getMe'),
    callTelegramApi(cfg.botToken, 'getWebhookInfo'),
  ]);
  if (me.ok && me.result?.username) {
    upsertSetting('telegram_bot_username', `@${me.result.username}`);
  }
  return {
    ...getPublicTelegramStatus(),
    connected: me.ok,
    error: me.ok ? '' : me.description,
    bot: me.result || null,
    webhookInfo: webhook.result || null,
  };
}

export async function sendTelegramTestMessage({ target = 'BOTH' } = {}) {
  const cfg = getTelegramConfig();
  if (!cfg.botToken) {
    throw new Error('Bot Token Telegram belum diisi.');
  }

  const omTargets = getTargetChatIdsForRole('TIM_OM');
  const korlapTargets = getTargetChatIdsForRole('KORLAP');
  if (omTargets.length === 0 && korlapTargets.length === 0) {
    throw new Error(
      'Belum ada Chat ID maupun subscriber aktif. Chat /start atau /id ke @' +
        (cfg.botUsername?.replace(/^@/, '') || 'bot') +
        ' terlebih dahulu.'
    );
  }

  const results = [];
  let sentSoFar = [];
  if ((target === 'TIM_OM' || target === 'BOTH') && omTargets.length > 0) {
    const res = await dispatchTelegramNotification({
      recipientRole: 'TIM_OM',
      eventType: 'UPDATE_OM',
      messageText:
        `✅ *TES KONEKSI BOT SIPAS (TIM OM)*\n` +
        `Waktu: ${formatWibTime()}\n` +
        `Status: Bot siap mengirim notifikasi anomali patroli, lapor darurat, dan reminder temuan.`,
    });
    sentSoFar = res.deliveredChatIds || [];
    results.push({
      role: 'TIM_OM',
      status: res.deliveryStatus,
      detail: res.telegramResponse,
    });
  }

  if (target === 'KORLAP' || target === 'BOTH') {
    const remainingKorlap = getTargetChatIdsForRole('KORLAP', sentSoFar);
    if (remainingKorlap.length > 0) {
      const res = await dispatchTelegramNotification({
        recipientRole: 'KORLAP',
        eventType: 'UPDATE_OM',
        excludeChatIds: sentSoFar,
        messageText:
          `✅ *TES KONEKSI BOT SIPAS (KORLAP)*\n` +
          `Waktu: ${formatWibTime()}\n` +
          `Status: Bot siap mengirim reminder SLA, slot terlewat, dan temuan eskalasi.`,
      });
      results.push({
        role: 'KORLAP',
        status: res.deliveryStatus,
        detail: res.telegramResponse,
      });
    }
  }

  return {
    ok: results.length > 0 && results.every((r) => r.status === 'SENT'),
    results,
  };
}

export async function broadcastLiveSummaryToTelegram() {
  const cfg = getTelegramConfig();
  if (!cfg.botToken) {
    throw new Error('Bot Token Telegram belum diisi.');
  }
  const stoCount = db.prepare('SELECT COUNT(*) AS c FROM stos').get().c;
  const openSlots = db.prepare("SELECT COUNT(*) AS c FROM patrol_slots WHERE status = 'OPEN'").get().c;
  const greenSlots = db.prepare("SELECT COUNT(*) AS c FROM patrol_slots WHERE status = 'HIJAU'").get().c;
  const missedSlots = db.prepare("SELECT COUNT(*) AS c FROM patrol_slots WHERE status = 'TERLEWAT'").get().c;
  const openFindings = db
    .prepare(
      `SELECT f.code, f.title, f.status, s.code AS sto_code
       FROM findings f JOIN stos s ON s.id = f.sto_id
       WHERE f.status != 'DITUTUP'
       ORDER BY f.reported_at DESC LIMIT 5`
    )
    .all();

  const summaryMsg =
    `📊 *RINGKASAN LIVE OPERASIONAL SIPAS*\n` +
    `Waktu: ${formatWibTime()}\n` +
    `• Total STO: ${stoCount}\n` +
    `• Slot Aktif (SLA 1j): ${openSlots} | Hijau: ${greenSlots} | Terlewat: ${missedSlots}\n` +
    `• Antrian Temuan OM Terbuka: ${openFindings.length}` +
    (openFindings.length > 0
      ? `\n\n*Temuan Terbuka:*\n` +
        openFindings.map((f) => `- ${f.code} [${f.sto_code}] (${f.status}): ${f.title}`).join('\n')
      : `\n\nSemua temuan OM bersih.`);

  const omRes = await dispatchTelegramNotification({
    recipientRole: 'TIM_OM',
    eventType: 'UPDATE_OM',
    messageText: summaryMsg,
  });
  const remainingKorlap = getTargetChatIdsForRole('KORLAP', omRes.deliveredChatIds || []);
  let korlapRes = null;
  if (remainingKorlap.length > 0) {
    korlapRes = await dispatchTelegramNotification({
      recipientRole: 'KORLAP',
      eventType: 'UPDATE_OM',
      excludeChatIds: omRes.deliveredChatIds || [],
      messageText: summaryMsg,
    });
  }

  return {
    ok: omRes.deliveryStatus === 'SENT' || korlapRes?.deliveryStatus === 'SENT',
    results: [omRes, korlapRes].filter(Boolean),
  };
}

let pollingActive = false;
let lastPolledToken = '';
let pollOffset = 0;

/** Lightweight local getUpdates loop for localhost development (backs off cleanly if a Vercel webhook is set). */
export async function pollTelegramUpdatesOnce() {
  if (IS_VERCEL || pollingActive) return;
  const cfg = getTelegramConfig();
  if (!cfg.botToken) return;

  pollingActive = true;
  try {
    if (cfg.botToken !== lastPolledToken) {
      lastPolledToken = cfg.botToken;
      pollOffset = 0;
    }

    const res = await callTelegramApi(
      cfg.botToken,
      `getUpdates?offset=${pollOffset}&timeout=0&limit=20`
    );
    if (!res.ok) return;

    const updates = Array.isArray(res.result) ? res.result : [];
    for (const upd of updates) {
      if (typeof upd.update_id === 'number' && upd.update_id >= pollOffset) {
        pollOffset = upd.update_id + 1;
      }
      await handleTelegramUpdate(upd);
    }
  } catch {
    // Silent background guard so offline local dev never crashes
  } finally {
    pollingActive = false;
  }
}
