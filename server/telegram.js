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
  return {
    isVercel: IS_VERCEL,
    tokenConfigured: cfg.isConfigured,
    tokenSource: cfg.tokenSource,
    maskedToken: cfg.maskedToken,
    botUsername: cfg.botUsername,
    omChatId: cfg.omChatId,
    korlapChatId: cfg.korlapChatId,
    omChatIdConfigured: Boolean(cfg.omChatId),
    korlapChatIdConfigured: Boolean(cfg.korlapChatId),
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

/** Send a text message with safe plain-text retry if entity parsing fails. */
export async function sendTelegramText({ botToken, chatId, text, parseMode = 'Markdown' }) {
  const payload = {
    chat_id: chatId,
    text,
    ...(parseMode ? { parse_mode: parseMode } : {}),
  };
  let res = await callTelegramApi(botToken, 'sendMessage', payload);
  if (!res.ok && parseMode && /can't parse entities/i.test(res.description || '')) {
    res = await callTelegramApi(botToken, 'sendMessage', { chat_id: chatId, text });
  }
  return res;
}

export async function dispatchTelegramNotification({
  recipientRole,
  eventType,
  stoId = null,
  slotId = null,
  findingId = null,
  messageText,
  photos = [],
}) {
  const cfg = getTelegramConfig();
  const botToken = cfg.botToken;
  const chatId = recipientRole === 'KORLAP' ? cfg.korlapChatId : cfg.omChatId;

  let deliveryMode = 'SIMULATED';
  let deliveryStatus = 'SENT';
  let telegramResponse = 'Disimpan di Log Bot Telegram SIPAS (mode lokal/simulasi)';

  if (botToken && chatId) {
    deliveryMode = 'TELEGRAM_API';
    try {
      const msgRes = await sendTelegramText({
        botToken,
        chatId,
        text: messageText,
        parseMode: 'Markdown',
      });
      if (!msgRes.ok) {
        deliveryStatus = 'FAILED';
        telegramResponse = msgRes.description || JSON.stringify(msgRes);
      } else {
        telegramResponse = `Message ID ${msgRes.result?.message_id || 'OK'} terkirim`;
        for (const p of photos.slice(0, 4)) {
          if (!p?.photo_path) continue;
          let blob = null;
          let filename = 'patrol.jpg';
          if (p.photo_path.startsWith('data:image/')) {
            const match = p.photo_path.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/);
            if (match) {
              blob = new Blob([Buffer.from(match[2], 'base64')], { type: `image/${match[1]}` });
              filename = `patrol.${match[1] === 'jpeg' ? 'jpg' : match[1]}`;
            }
          } else {
            const rel = p.photo_path.replace(/^\/uploads\//, '');
            const absPath = path.join(DATA_DIR, 'uploads', rel);
            if (fs.existsSync(absPath)) {
              blob = new Blob([fs.readFileSync(absPath)], { type: 'image/jpeg' });
              filename = rel;
            }
          }
          if (blob) {
            const form = new FormData();
            form.append('chat_id', chatId);
            form.append('photo', blob, filename);
            form.append('caption', p.label || 'Bukti Foto Patroli SIPAS');
            await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
              method: 'POST',
              body: form,
            });
          }
        }
      }
    } catch (err) {
      deliveryStatus = 'FAILED';
      telegramResponse = err.message;
    }
  } else if (botToken && !chatId) {
    telegramResponse = `Disimpan lokal (Chat ID ${recipientRole} belum diisi)`;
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

  let lines = [
    '<b>Status Live SIPAS — Sistem Patroli STO</b>',
    `<i>Waktu: ${escapeHtml(formatWibTime())}</i>`,
    '',
    `• Master STO Terdaftar: <b>${stoCount}</b>`,
    `• Slot Aktif (SLA 1 Jam): <b>${counts.OPEN || 0}</b>`,
    `• Slot Hijau (Normal): <b>${counts.HIJAU || 0}</b>`,
    `• Slot Temuan Anomali: <b>${counts.TEMUAN || 0}</b>`,
    `• Slot Terlewat (Korlap): <b>${counts.TERLEWAT || 0}</b>`,
    `• Antrian Tim OM Terbuka: <b>${totalOpenFindings}</b>`,
  ];

  if (openFindings.length > 0) {
    lines.push('', '<b>Temuan OM Terbaru:</b>');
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

/** Build an HTML response string for an incoming Telegram command or message. */
export function buildTelegramReply(message) {
  const text = (message?.text || '').trim();
  const chat = message?.chat || {};
  const chatId = chat.id;
  const chatType = chat.type || 'private';
  const senderName =
    [message?.from?.first_name, message?.from?.last_name].filter(Boolean).join(' ') ||
    chat.title ||
    'Petugas';
  const chatLabel = chat.title || senderName || 'Obrolan Pribadi';

  if (!text) return null;

  const isSlashCommand = text.startsWith('/');
  if (!isSlashCommand && chatType !== 'private') {
    return null;
  }

  const normalizedCmd = isSlashCommand
    ? text.split(/\s+/)[0].split('@')[0].toLowerCase()
    : '';

  if (normalizedCmd === '/start' || normalizedCmd === '/help' || normalizedCmd === '/bantuan') {
    return [
      `Halo <b>${escapeHtml(senderName)}</b>! Bot <b>SIPAS (Sistem Patroli STO)</b> aktif dan siap digunakan.`,
      '',
      `<b>Chat ID ${chatType === 'private' ? 'Anda' : 'Grup Ini'}:</b> <code>${escapeHtml(chatId)}</code>`,
      `<b>Nama Obrolan:</b> ${escapeHtml(chatLabel)} (<i>${escapeHtml(chatType)}</i>)`,
      '',
      '<i>Tip: Tap angka Chat ID di atas untuk menyalin, lalu tempel ke menu Bot Telegram &amp; Audit di website SIPAS (kolom Chat ID Tim OM atau Chat ID Korlap).</i>',
      '',
      '<b>Perintah Tersedia:</b>',
      '/start — Sambutan &amp; cek Chat ID',
      '/id — Cek Chat ID obrolan / grup saat ini',
      '/status — Ringkasan live slot patroli &amp; antrian Tim OM',
      '/sto — Daftar STO terdaftar &amp; pola shift',
      '/bantuan — Tampilkan daftar perintah',
    ].join('\n');
  }

  if (normalizedCmd === '/id' || normalizedCmd === '/chatid') {
    return [
      '<b>Info Chat ID SIPAS</b>',
      `• Chat ID: <code>${escapeHtml(chatId)}</code>`,
      `• Nama: ${escapeHtml(chatLabel)}`,
      `• Tipe: <code>${escapeHtml(chatType)}</code>`,
      '',
      'Tempel Chat ID di atas ke menu <b>Bot Telegram &amp; Audit</b> di website SIPAS agar notifikasi otomatis terkirim ke sini.',
    ].join('\n');
  }

  if (normalizedCmd === '/status') {
    return buildLiveStatusMessage();
  }

  if (normalizedCmd === '/sto') {
    return buildStoListMessage();
  }

  if (chatType === 'private') {
    return [
      `Perintah <code>${escapeHtml(text)}</code> belum dikenali.`,
      'Gunakan salah satu perintah berikut:',
      '/start • /id • /status • /sto • /bantuan',
    ].join('\n');
  }

  return null;
}

/** Handle a Telegram Webhook / Polling update object and reply via Telegram Bot API when configured. */
export async function handleTelegramUpdate(update, { dryRun = false } = {}) {
  const message = update?.message || update?.edited_message;
  if (!message?.chat?.id) {
    return { handled: false, reason: 'Bukan pembaruan pesan chat' };
  }

  const replyText = buildTelegramReply(message);
  if (!replyText) {
    return { handled: false, reason: 'Bukan perintah bot yang relevan' };
  }

  const chatId = message.chat.id;
  if (dryRun) {
    return { handled: true, chatId, replyText, delivered: false };
  }

  const cfg = getTelegramConfig();
  if (!cfg.botToken) {
    return { handled: true, chatId, replyText, delivered: false, reason: 'Bot Token belum diisi' };
  }

  const sendRes = await sendTelegramText({
    botToken: cfg.botToken,
    chatId,
    text: replyText,
    parseMode: 'HTML',
  });

  return {
    handled: true,
    chatId,
    replyText,
    delivered: sendRes.ok,
    telegramResponse: sendRes.description,
  };
}

export const SIPAS_BOT_COMMANDS = [
  { command: 'start', description: 'Info koneksi SIPAS & cek Chat ID' },
  { command: 'id', description: 'Cek Chat ID obrolan / grup saat ini' },
  { command: 'status', description: 'Ringkasan live patroli & temuan OM' },
  { command: 'sto', description: 'Daftar STO & pola shift' },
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
      allowed_updates: ['message', 'edited_message'],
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

  const targets = [];
  if (target === 'TIM_OM' || target === 'BOTH') {
    targets.push({ role: 'TIM_OM', chatId: cfg.omChatId });
  }
  if (target === 'KORLAP' || target === 'BOTH') {
    targets.push({ role: 'KORLAP', chatId: cfg.korlapChatId });
  }

  const configuredTargets = targets.filter((t) => Boolean(t.chatId));
  if (configuredTargets.length === 0) {
    throw new Error(
      'Chat ID Tim OM / Chat ID Korlap masih kosong. Chat /id ke bot Telegram Anda untuk mendapatkan Chat ID.'
    );
  }

  const results = [];
  for (const item of configuredTargets) {
    const msgText =
      `✅ *TES KONEKSI BOT SIPAS*\n` +
      `Target: ${item.role}\n` +
      `Waktu: ${formatWibTime()}\n` +
      `Status: Bot siap mengirim notifikasi anomali patroli, lapor darurat, dan info SLA.`;
    const res = await dispatchTelegramNotification({
      recipientRole: item.role,
      eventType: 'UPDATE_OM',
      messageText: msgText,
    });
    results.push({
      role: item.role,
      chatId: item.chatId,
      status: res.deliveryStatus,
      detail: res.telegramResponse,
    });
  }

  return {
    ok: results.every((r) => r.status === 'SENT'),
    results,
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
    if (!res.ok) {
      // 409 means an HTTPS webhook (e.g., Vercel) is already active — do not override it automatically.
      return;
    }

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
