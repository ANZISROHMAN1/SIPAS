import fs from 'node:fs';
import path from 'node:path';
import { db } from './db.js';
import { DATA_DIR } from './utils.js';

function getSettingsMap() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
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
  const settings = getSettingsMap();
  const botToken = (settings.telegram_bot_token || '').trim();
  const chatId =
    recipientRole === 'KORLAP'
      ? (settings.telegram_korlap_chat_id || '').trim()
      : (settings.telegram_om_chat_id || '').trim();

  let deliveryMode = 'SIMULATED';
  let deliveryStatus = 'SENT';
  let telegramResponse = 'Disimpan di Log Bot Telegram SIPAS (mode lokal/simulasi)';

  if (botToken && chatId) {
    deliveryMode = 'TELEGRAM_API';
    try {
      const msgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: messageText,
          parse_mode: 'Markdown',
        }),
      });
      const msgJson = await msgRes.json();
      if (!msgRes.ok || !msgJson.ok) {
        deliveryStatus = 'FAILED';
        telegramResponse = JSON.stringify(msgJson);
      } else {
        telegramResponse = `Message ID ${msgJson.result?.message_id || 'OK'} terkirim`;
        // Attempt sending attached watermarked photos (local file or data URL on serverless)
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
