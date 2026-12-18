/**
 * SIPAS — Sistem Patroli STO (Google Apps Script Standalone Web App + 24/7 Reminder Bridge v3)
 *
 * Cara pasang / update agar sistematis & berizin penuh (1x setup):
 * 1. Buka Google Spreadsheet SIPAS Anda -> menu Extensions -> Apps Script
 * 2. Hapus seluruh isi Code.gs bawaan, tempel kode ini, lalu simpan (Ctrl+S / Cmd+S)
 * 3. WAJIB (1x saja setelah tempel kode baru):
 *    Di toolbar atas editor Apps Script, pilih fungsi `otorisasiDanAktifkan247` lalu klik Run.
 *    Klik "Review permissions" -> pilih akun Google Anda -> klik Allow (Izinkan akses Spreadsheet,
 *    External Request / UrlFetchApp ke Telegram, dan Trigger 5 menit).
 * 4. Untuk mengaktifkan Web App: Deploy -> New deployment (atau Manage deployments -> Edit -> New version -> Deploy)
 *    - Type           : Web app
 *    - Execute as     : Me
 *    - Who has access : Anyone
 */

const SPREADSHEET_ID = '1XZ6-ZmWA70TGZa0vfUxoJVRGDE7zq1dhDkDz_C016z4';
const BRIDGE_VERSION = 'v3';

function otorisasiDanAktifkan247() {
  const ss = getTargetSpreadsheet();
  const props = PropertiesService.getScriptProperties();

  // Uji izin UrlFetchApp (script.external_request) agar popup otorisasi Google muncul saat Run 1x
  UrlFetchApp.fetch('https://api.telegram.org', { muteHttpExceptions: true });
  props.setProperty('SIPAS_URLFETCH_AUTHORIZED', 'true');
  props.deleteProperty('SIPAS_LAST_BRIDGE_ERROR');

  const existing = ScriptApp.getProjectTriggers();
  for (let i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === 'jalankanReminderOtomatis') {
      ScriptApp.deleteTrigger(existing[i]);
    }
  }
  ScriptApp.newTrigger('jalankanReminderOtomatis').timeBased().everyMinutes(5).create();

  return {
    ok: true,
    bridgeVersion: BRIDGE_VERSION,
    spreadsheetName: ss.getName(),
    triggerActive: true,
    urlFetchAuthorized: true,
    intervalMinutes: 5,
    authorizedAt: new Date().toISOString(),
  };
}

function pasangTriggerOtomatis5Menit() {
  return otorisasiDanAktifkan247();
}

function getTargetSpreadsheet(requestedId) {
  try {
    const active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) return active;
  } catch (err) {
    // ignore and fallback to openById
  }
  return SpreadsheetApp.openById(requestedId || SPREADSHEET_ID);
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function readSheetValues_(ss, name) {
  const sheet = ss.getSheetByName(name);
  return sheet ? sheet.getDataRange().getValues() : [];
}

function formatWibAppsScript_(dateObj) {
  return Utilities.formatDate(dateObj || new Date(), 'Asia/Jakarta', 'dd MMM yyyy, HH:mm:ss') + ' WIB';
}

function getWibDateString_(dateObj) {
  return Utilities.formatDate(dateObj || new Date(), 'Asia/Jakarta', 'yyyy-MM-dd');
}

function getWibHourNumber_(dateObj) {
  return Number(Utilities.formatDate(dateObj || new Date(), 'Asia/Jakarta', 'H')) || 0;
}

function buildWibIso_(wibDateStr, hour, minute) {
  const parts = String(wibDateStr || '').split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  return new Date(Date.UTC(y, m - 1, d, hour - 7, minute || 0, 0)).toISOString();
}

function isAuthPermissionError_(detail) {
  const msg = String(detail || '');
  return /script\.external_request|UrlFetchApp|tidak memiliki izin|do not have permission/i.test(msg);
}

function probeBridgeCapabilities_() {
  const props = PropertiesService.getScriptProperties();
  let triggerActive = false;
  let triggerError = '';
  try {
    triggerActive = ScriptApp.getProjectTriggers().some(function (t) {
      return t.getHandlerFunction() === 'jalankanReminderOtomatis';
    });
  } catch (err) {
    triggerError = String(err && err.message ? err.message : err);
  }

  let urlFetchAuthorized = false;
  let authError = '';
  try {
    UrlFetchApp.fetch('https://api.telegram.org', { muteHttpExceptions: true });
    urlFetchAuthorized = true;
    props.setProperty('SIPAS_URLFETCH_AUTHORIZED', 'true');
    props.deleteProperty('SIPAS_LAST_BRIDGE_ERROR');
  } catch (err) {
    urlFetchAuthorized = false;
    authError = String(err && err.message ? err.message : err);
    props.setProperty('SIPAS_URLFETCH_AUTHORIZED', 'false');
    props.setProperty('SIPAS_LAST_BRIDGE_ERROR', authError);
  }

  return {
    bridgeVersion: BRIDGE_VERSION,
    triggerActive: triggerActive,
    triggerError: triggerError,
    urlFetchAuthorized: urlFetchAuthorized,
    authError: authError,
    hasBotToken: Boolean((props.getProperty('SIPAS_TELEGRAM_BOT_TOKEN') || '').trim()),
    hasOmChatId: Boolean((props.getProperty('SIPAS_TELEGRAM_OM_CHAT_ID') || '').trim()),
    hasKorlapChatId: Boolean((props.getProperty('SIPAS_TELEGRAM_KORLAP_CHAT_ID') || '').trim()),
    autoOpenShifts: props.getProperty('SIPAS_AUTO_OPEN_SHIFTS') === '1',
    lastSweepAt: props.getProperty('SIPAS_LAST_SWEEP_AT') || '',
    lastBridgeError: props.getProperty('SIPAS_LAST_BRIDGE_ERROR') || '',
  };
}

function parseChatIdList_(raw) {
  const parts = String(raw || '').split(/[\s,;]+/);
  const seen = {};
  const list = [];
  for (let i = 0; i < parts.length; i++) {
    const t = parts[i].trim();
    if (!t || seen[t]) continue;
    seen[t] = true;
    list.push(t);
  }
  return list;
}

function getTargetChatIds_(ss, explicitRaw, role) {
  const seen = {};
  const result = [];
  const explicitList = parseChatIdList_(explicitRaw);
  for (let i = 0; i < explicitList.length; i++) {
    if (!seen[explicitList[i]]) {
      seen[explicitList[i]] = true;
      result.push(explicitList[i]);
    }
  }

  const subSheet = ss.getSheetByName('Bot_Subscribers');
  if (subSheet && subSheet.getLastRow() >= 2) {
    const rows = subSheet.getDataRange().getValues();
    const h = rows[0].map(function (c) { return String(c).trim().toLowerCase(); });
    const cId = h.indexOf('chat_id');
    const cRole = h.indexOf('role');
    const cActive = h.indexOf('active');
    if (cId !== -1 && cActive !== -1) {
      for (let r = 1; r < rows.length; r++) {
        const cid = String(rows[r][cId] || '').trim();
        const act = String(rows[r][cActive] || '').trim().toUpperCase();
        const rRole = cRole !== -1 ? String(rows[r][cRole] || 'ALL').trim().toUpperCase() : 'ALL';
        const isActive = act === 'YA' || act === '1' || act === 'TRUE';
        if (!cid || !isActive) continue;
        if (rRole !== 'ALL' && rRole !== role) continue;
        if (!seen[cid]) {
          seen[cid] = true;
          result.push(cid);
        }
      }
    }
  }
  return result;
}

function escapeTelegramHtml_(raw) {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function markdownToTelegramHtml_(raw) {
  const links = [];
  let safe = String(raw || '').replace(
    /\[([^\]\n]+)\]\((tg:\/\/user\?id=\d+)\)/g,
    function (_m, label, url) {
      const token = 'SIPASTGLINKTOKEN' + links.length + 'END';
      links.push('<a href="' + url + '">' + escapeTelegramHtml_(label) + '</a>');
      return token;
    }
  );
  safe = escapeTelegramHtml_(safe);
  safe = safe.replace(/\*([^*\n]+)\*/g, '<b>$1</b>');
  for (let i = 0; i < links.length; i++) {
    safe = safe.replace('SIPASTGLINKTOKEN' + i + 'END', links[i]);
  }
  return safe;
}

function sendTelegramApi_(botToken, chatId, text) {
  if (!botToken || !chatId) {
    return {
      mode: 'SIMULATED',
      status: 'SENT',
      authError: false,
      detail: 'Disimpan di Log_Telegram Sheet (Token/Chat ID Apps Script belum diatur)',
    };
  }
  try {
    const url = 'https://api.telegram.org/bot' + botToken + '/sendMessage';
    const res = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      muteHttpExceptions: true,
      payload: JSON.stringify({
        chat_id: String(chatId).trim(),
        text: markdownToTelegramHtml_(text),
        parse_mode: 'HTML',
      }),
    });
    const code = res.getResponseCode();
    const json = JSON.parse(res.getContentText() || '{}');
    if (code >= 200 && code < 300 && json.ok) {
      const props = PropertiesService.getScriptProperties();
      props.setProperty('SIPAS_URLFETCH_AUTHORIZED', 'true');
      props.deleteProperty('SIPAS_LAST_BRIDGE_ERROR');
      return {
        mode: 'TELEGRAM_API',
        status: 'SENT',
        authError: false,
        detail: 'Message ID ' + (json.result && json.result.message_id ? json.result.message_id : 'OK') + ' terkirim (Apps Script 24/7)',
      };
    }
    return {
      mode: 'TELEGRAM_API',
      status: 'FAILED',
      authError: false,
      detail: json.description || ('HTTP ' + code),
    };
  } catch (err) {
    const detail = String(err && err.message ? err.message : err);
    return {
      mode: 'TELEGRAM_API',
      status: 'FAILED',
      authError: isAuthPermissionError_(detail),
      detail: detail,
    };
  }
}

function broadcastTelegramApi_(ss, botToken, explicitRaw, role, text, excludeMap) {
  const targets = getTargetChatIds_(ss, explicitRaw, role);
  const filtered = [];
  for (let i = 0; i < targets.length; i++) {
    if (!excludeMap || !excludeMap[targets[i]]) {
      filtered.push(targets[i]);
    }
  }
  if (!botToken || filtered.length === 0) {
    return {
      mode: 'SIMULATED',
      status: 'SENT',
      authError: false,
      detail: botToken ? 'Disimpan lokal (belum ada target Chat ID/Subscriber)' : 'Disimpan di Log_Telegram Sheet (Token belum diatur)',
      sentIds: [],
    };
  }
  let okCount = 0;
  let authError = false;
  const errors = [];
  const sentIds = [];
  for (let i = 0; i < filtered.length; i++) {
    const res = sendTelegramApi_(botToken, filtered[i], text);
    if (res.status === 'SENT') {
      okCount++;
      sentIds.push(filtered[i]);
      if (excludeMap) excludeMap[filtered[i]] = true;
    } else {
      errors.push(filtered[i] + ': ' + res.detail);
      if (res.authError) {
        authError = true;
        break;
      }
    }
  }
  return {
    mode: 'TELEGRAM_API',
    status: okCount > 0 ? (errors.length > 0 ? 'PARTIAL' : 'SENT') : 'FAILED',
    authError: authError,
    detail: okCount + '/' + filtered.length + ' target terkirim (Apps Script 24/7)' + (errors.length ? ' [' + errors.join('; ') + ']' : ''),
    sentIds: sentIds,
  };
}

function appendLogTelegramRow_(ss, entry) {
  let logSheet = ss.getSheetByName('Log_Telegram');
  const headers = [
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
  ];
  if (!logSheet) {
    logSheet = ss.insertSheet('Log_Telegram');
    logSheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  const nextId = Math.max(1, logSheet.getLastRow());
  logSheet.appendRow([
    nextId,
    entry.recipientRole || 'TIM_OM',
    entry.eventType || 'REMINDER_TEMUAN',
    entry.stoCode || '',
    entry.slotId || '',
    entry.findingId || '',
    entry.messageText || '',
    entry.deliveryMode || 'SIMULATED',
    entry.deliveryStatus || 'SENT',
    entry.telegramResponse || '',
    entry.createdAt || new Date().toISOString(),
  ]);
}

function recordAuthFailureThrottled_(ss, props, contextEntry, detail) {
  props.setProperty('SIPAS_URLFETCH_AUTHORIZED', 'false');
  props.setProperty('SIPAS_LAST_BRIDGE_ERROR', detail);
  const nowMs = Date.now();
  const lastAlertMs = Number(props.getProperty('SIPAS_LAST_AUTH_ALERT_MS') || '0');
  if (nowMs - lastAlertMs < 6 * 3600000) {
    return;
  }
  props.setProperty('SIPAS_LAST_AUTH_ALERT_MS', String(nowMs));
  appendLogTelegramRow_(ss, {
    recipientRole: contextEntry.recipientRole || 'KORLAP',
    eventType: contextEntry.eventType || 'REMINDER_SLA',
    stoCode: contextEntry.stoCode || '',
    slotId: contextEntry.slotId || '',
    findingId: contextEntry.findingId || '',
    messageText:
      '⚠️ *APPS SCRIPT 24/7 PERLU OTORISASI 1x*\n' +
      'Google Apps Script belum memiliki izin UrlFetchApp.fetch (script.external_request).\n' +
      'Solusi: Buka Extensions -> Apps Script -> pilih fungsi otorisasiDanAktifkan247 -> klik Run -> Review permissions -> Allow.',
    deliveryMode: 'TELEGRAM_API',
    deliveryStatus: 'FAILED',
    telegramResponse: detail,
    createdAt: new Date(nowMs).toISOString(),
  });
}

function ensureColumnIndex_(sheet, headers, colName) {
  let idx = headers.indexOf(colName);
  if (idx !== -1) return idx;
  idx = headers.length;
  headers.push(colName);
  sheet.getRange(1, idx + 1).setValue(colName);
  return idx;
}

function autoOpenActiveScheduledShifts_(ss, now) {
  const stoSheet = ss.getSheetByName('Master_STO');
  const slotSheet = ss.getSheetByName('Patrol_Slots');
  if (!stoSheet || stoSheet.getLastRow() < 2 || !slotSheet) return 0;

  const stoData = stoSheet.getDataRange().getValues();
  const sh = stoData[0].map(function (c) { return String(c).trim().toLowerCase(); });
  const cStoId = sh.indexOf('id');
  const cCode = sh.indexOf('code');
  const cName = sh.indexOf('name');
  const cMode = sh.indexOf('operation_mode');
  const cOfficer = sh.indexOf('assigned_officer');
  if (cStoId === -1 || cCode === -1) return 0;

  const slotData = slotSheet.getLastRow() >= 1 ? slotSheet.getDataRange().getValues() : [];
  if (slotData.length === 0) return 0;
  const lh = slotData[0].map(function (c) { return String(c).trim().toLowerCase(); });
  const lStoCode = lh.indexOf('sto_code');
  const lDate = lh.indexOf('shift_date');
  const lLabel = lh.indexOf('slot_label');
  const lNum = lh.indexOf('slot_number');

  const todayWib = getWibDateString_(now);
  const wibHour = getWibHourNumber_(now);
  const existingMap = {};
  const countPerStoToday = {};

  for (let r = 1; r < slotData.length; r++) {
    const code = lStoCode !== -1 ? String(slotData[r][lStoCode] || '').trim().toUpperCase() : '';
    const dStr = lDate !== -1 ? String(slotData[r][lDate] || '').trim().slice(0, 10) : '';
    const lbl = lLabel !== -1 ? String(slotData[r][lLabel] || '').trim() : '';
    if (!code || !dStr) continue;
    existingMap[code + '|' + dStr + '|' + lbl] = true;
    if (dStr === todayWib) {
      countPerStoToday[code] = (countPerStoToday[code] || 0) + 1;
    }
  }

  let openedCount = 0;
  let nextSlotId = Math.max(1, slotSheet.getLastRow());
  for (let r = 1; r < stoData.length; r++) {
    const stoId = stoData[r][cStoId];
    const stoCode = String(stoData[r][cCode] || '').trim().toUpperCase();
    const stoName = cName !== -1 ? String(stoData[r][cName] || stoCode) : stoCode;
    const opMode = cMode !== -1 && String(stoData[r][cMode] || '').trim() === '12/5' ? '12/5' : '24/7';
    const officer = cOfficer !== -1 ? String(stoData[r][cOfficer] || 'Petugas Lapangan') : 'Petugas Lapangan';
    if (!stoCode) continue;

    let targetLabel = '';
    let startHour = 7;
    if (opMode === '12/5') {
      if (wibHour < 7) continue;
      targetLabel = 'Shift Harian 12/5 (07:00)';
      startHour = 7;
    } else if (wibHour >= 7 && wibHour < 15) {
      targetLabel = 'Shift Pagi (07:00)';
      startHour = 7;
    } else if (wibHour >= 15 && wibHour < 23) {
      targetLabel = 'Shift Sore (15:00)';
      startHour = 15;
    } else {
      // 23:00..23:59 atau 00:00..06:59 mengikuti shift malam tanggal shift bersangkutan
      if (wibHour < 7) continue;
      targetLabel = 'Shift Malam (23:00)';
      startHour = 23;
    }

    const key = stoCode + '|' + todayWib + '|' + targetLabel;
    if (existingMap[key]) continue;

    const schedStartIso = buildWibIso_(todayWib, startHour, 0);
    const schedDeadlineIso = new Date(new Date(schedStartIso).getTime() + 60 * 60000).toISOString();
    const slotNum = (countPerStoToday[stoCode] || 0) + 1;
    countPerStoToday[stoCode] = slotNum;
    existingMap[key] = true;

    slotSheet.appendRow([
      nextSlotId++,
      stoId,
      stoCode,
      stoName,
      todayWib,
      targetLabel,
      slotNum,
      schedStartIso,
      schedDeadlineIso,
      0,
      '',
      'OPEN',
      '',
      officer,
      'TIDAK',
      '',
      '',
      '',
      'Dibuka otomatis sesuai jadwal WIB',
    ]);
    openedCount++;
  }

  return openedCount;
}

function processRemindersInsideLock_(ss) {
  const props = PropertiesService.getScriptProperties();
  const botToken = (props.getProperty('SIPAS_TELEGRAM_BOT_TOKEN') || '').trim();
  const omChatId = (props.getProperty('SIPAS_TELEGRAM_OM_CHAT_ID') || '').trim();
  const korlapChatId = (props.getProperty('SIPAS_TELEGRAM_KORLAP_CHAT_ID') || '').trim();
  const findingIntervalMins = Math.max(1, Number(props.getProperty('SIPAS_FINDING_REMINDER_MINUTES') || '30') || 30);
  const autoOpenShifts = props.getProperty('SIPAS_AUTO_OPEN_SHIFTS') === '1';

  const now = new Date();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  props.setProperty('SIPAS_LAST_SWEEP_AT', nowIso);

  let autoOpened = 0;
  if (autoOpenShifts) {
    autoOpened = autoOpenActiveScheduledShifts_(ss, now);
  }

  let sentFindings = 0;
  let sentSlots = 0;
  let abortedForAuth = false;

  // 1. Cek Temuan_OM yang masih terbuka (LAPORAN_OM, VERIFIKASI, ESKALASI)
  const temuanSheet = ss.getSheetByName('Temuan_OM');
  if (temuanSheet && temuanSheet.getLastRow() >= 2) {
    const data = temuanSheet.getDataRange().getValues();
    const headers = data[0].map(function (h) { return String(h).trim().toLowerCase(); });
    const colStatus = headers.indexOf('status');
    const colReportedAt = headers.indexOf('reported_at');
    if (colStatus !== -1 && colReportedAt !== -1) {
      const colRemCount = ensureColumnIndex_(temuanSheet, headers, 'reminder_count');
      const colLastRem = ensureColumnIndex_(temuanSheet, headers, 'last_reminder_at');
      const colId = headers.indexOf('id');
      const colCode = headers.indexOf('code');
      const colStoCode = headers.indexOf('sto_code');
      const colSlotId = headers.indexOf('slot_id');
      const colTitle = headers.indexOf('title');
      const colDesc = headers.indexOf('description');
      const colUrgency = headers.indexOf('urgency');
      const colReporter = headers.indexOf('reported_by');

      for (let r = 1; r < data.length; r++) {
        const row = data[r];
        const status = String(row[colStatus] || '').trim().toUpperCase();
        if (['LAPORAN_OM', 'VERIFIKASI', 'ESKALASI'].indexOf(status) === -1) continue;

        const currentRemCount = Number(row[colRemCount]) || 0;
        if (currentRemCount >= 24) continue;

        const anchorRaw = row[colLastRem] || row[colReportedAt];
        if (!anchorRaw) continue;
        const anchorMs = new Date(anchorRaw).getTime();
        if (isNaN(anchorMs)) continue;

        const elapsedMins = (nowMs - anchorMs) / 60000;
        if (elapsedMins < findingIntervalMins) continue;

        const nextCount = currentRemCount + 1;
        const reportedMs = new Date(row[colReportedAt]).getTime();
        const openMins = !isNaN(reportedMs) ? Math.max(1, Math.round((nowMs - reportedMs) / 60000)) : Math.round(elapsedMins);
        const stoCode = colStoCode !== -1 ? String(row[colStoCode] || '') : '';
        const code = colCode !== -1 ? String(row[colCode] || '') : '';
        const findingId = colId !== -1 ? row[colId] : '';
        const slotId = colSlotId !== -1 ? row[colSlotId] : '';
        const title = colTitle !== -1 ? String(row[colTitle] || '') : '';
        const desc = colDesc !== -1 ? String(row[colDesc] || '') : '';
        const urgency = colUrgency !== -1 ? String(row[colUrgency] || 'normal').toUpperCase() : 'NORMAL';
        const reporter = colReporter !== -1 ? String(row[colReporter] || 'Petugas') : 'Petugas';

        const messageText =
          '⏰ *REMINDER TEMUAN BELUM DITUTUP (GOOGLE SHEET 24/7 #' + nextCount + ')*\n' +
          'Kode: ' + code + '\n' +
          'STO: ' + stoCode + '\n' +
          'Status Saat Ini: ' + status.replace(/_/g, ' ') + ' • Urgensi: ' + urgency + '\n' +
          'Pelapor: ' + reporter + '\n' +
          'Durasi Terbuka: ±' + openMins + ' menit\n' +
          'Judul: ' + title + '\n' +
          'Detail: ' + desc + '\n' +
          'Mohon segera tindak lanjut & tutup temuan di SIPAS.';

        const sentMap = {};
        const omSend = broadcastTelegramApi_(ss, botToken, omChatId, 'TIM_OM', messageText, sentMap);

        if (omSend.authError) {
          recordAuthFailureThrottled_(
            ss,
            props,
            { recipientRole: 'TIM_OM', eventType: 'REMINDER_TEMUAN', stoCode: stoCode, slotId: slotId, findingId: findingId },
            omSend.detail
          );
          abortedForAuth = true;
          break;
        }

        appendLogTelegramRow_(ss, {
          recipientRole: 'TIM_OM',
          eventType: 'REMINDER_TEMUAN',
          stoCode: stoCode,
          slotId: slotId,
          findingId: findingId,
          messageText: messageText,
          deliveryMode: omSend.mode,
          deliveryStatus: omSend.status,
          telegramResponse: omSend.detail,
          createdAt: nowIso,
        });

        let anySuccess = omSend.status !== 'FAILED';
        const korlapTargets = getTargetChatIds_(ss, korlapChatId, 'KORLAP').filter(function (id) { return !sentMap[id]; });
        if (korlapTargets.length > 0 || !botToken) {
          const korlapSend = broadcastTelegramApi_(ss, botToken, korlapChatId, 'KORLAP', messageText, sentMap);
          if (korlapSend.authError) {
            recordAuthFailureThrottled_(
              ss,
              props,
              { recipientRole: 'KORLAP', eventType: 'REMINDER_TEMUAN', stoCode: stoCode, slotId: slotId, findingId: findingId },
              korlapSend.detail
            );
            abortedForAuth = true;
            break;
          }
          if (korlapSend.status !== 'FAILED') anySuccess = true;
          appendLogTelegramRow_(ss, {
            recipientRole: 'KORLAP',
            eventType: 'REMINDER_TEMUAN',
            stoCode: stoCode,
            slotId: slotId,
            findingId: findingId,
            messageText: messageText,
            deliveryMode: korlapSend.mode,
            deliveryStatus: korlapSend.status,
            telegramResponse: korlapSend.detail,
            createdAt: nowIso,
          });
        }

        if (anySuccess) {
          temuanSheet.getRange(r + 1, colRemCount + 1).setValue(nextCount);
          temuanSheet.getRange(r + 1, colLastRem + 1).setValue(nowIso);
          sentFindings++;
        }
      }
    }
  }

  // 2. Cek Patrol_Slots yang masih OPEN (hanya yang jam bukanya sudah tiba: nowMs >= openedMs)
  const slotSheet = ss.getSheetByName('Patrol_Slots');
  if (!abortedForAuth && slotSheet && slotSheet.getLastRow() >= 2) {
    const sData = slotSheet.getDataRange().getValues();
    const sHeaders = sData[0].map(function (h) { return String(h).trim().toLowerCase(); });
    const cId = sHeaders.indexOf('id');
    const cStoCode = sHeaders.indexOf('sto_code');
    const cStoName = sHeaders.indexOf('sto_name');
    const cLabel = sHeaders.indexOf('slot_label');
    const cOpened = sHeaders.indexOf('opened_at');
    const cDeadline = sHeaders.indexOf('deadline_at');
    const cRem = sHeaders.indexOf('reminder_count');
    const cLastRem = sHeaders.indexOf('last_reminder_at');
    const cStatus = sHeaders.indexOf('status');
    const cOfficer = sHeaders.indexOf('officer_name');
    const cKorlapNotified = sHeaders.indexOf('korlap_notified');
    const cNotes = sHeaders.indexOf('notes');

    if (cStatus !== -1 && cOpened !== -1 && cDeadline !== -1 && cRem !== -1) {
      for (let r = 1; r < sData.length; r++) {
        const row = sData[r];
        if (String(row[cStatus] || '').trim().toUpperCase() !== 'OPEN') continue;

        const openedMs = new Date(row[cOpened]).getTime();
        const deadlineMs = new Date(row[cDeadline]).getTime();
        if (isNaN(openedMs) || isNaN(deadlineMs)) continue;

        // Slot terjadwal di masa depan (mis. 15:00 / 23:00 belum tiba): jangan sentuh SLA
        if (nowMs < openedMs) continue;

        const remCount = Number(row[cRem]) || 0;
        const elapsedMins = (nowMs - openedMs) / 60000;
        const slotId = cId !== -1 ? row[cId] : '';
        const stoCode = cStoCode !== -1 ? String(row[cStoCode] || '') : '';
        const stoName = cStoName !== -1 ? String(row[cStoName] || stoCode) : stoCode;
        const slotLabel = cLabel !== -1 ? String(row[cLabel] || '') : '';
        const officer = cOfficer !== -1 ? String(row[cOfficer] || 'Petugas') : 'Petugas';

        if (nowMs > deadlineMs) {
          slotSheet.getRange(r + 1, cStatus + 1).setValue('TERLEWAT');
          if (cKorlapNotified !== -1) slotSheet.getRange(r + 1, cKorlapNotified + 1).setValue('YA');
          if (cNotes !== -1) slotSheet.getRange(r + 1, cNotes + 1).setValue('Melewati batas SLA 1 jam (Apps Script 24/7)');

          const msg =
            '⚠️ *SLOT PATROLI TERLEWAT — INFO KORLAP*\n' +
            'STO: ' + stoCode + ' (' + stoName + ')\n' +
            'Slot: #' + slotId + ' • ' + slotLabel + '\n' +
            'Petugas: ' + officer + '\n' +
            'Batas SLA: ' + formatWibAppsScript_(new Date(deadlineMs)) + '\n' +
            'Status: Tidak submit dalam 1 jam (Reminder terkirim: ' + remCount + '/2).';

          const sendRes = broadcastTelegramApi_(ss, botToken, korlapChatId || omChatId, 'KORLAP', msg, null);
          if (sendRes.authError) {
            recordAuthFailureThrottled_(
              ss,
              props,
              { recipientRole: 'KORLAP', eventType: 'SLOT_TERLEWAT', stoCode: stoCode, slotId: slotId },
              sendRes.detail
            );
            abortedForAuth = true;
            break;
          }
          appendLogTelegramRow_(ss, {
            recipientRole: 'KORLAP',
            eventType: 'SLOT_TERLEWAT',
            stoCode: stoCode,
            slotId: slotId,
            messageText: msg,
            deliveryMode: sendRes.mode,
            deliveryStatus: sendRes.status,
            telegramResponse: sendRes.detail,
            createdAt: nowIso,
          });
          sentSlots++;
        } else if (elapsedMins >= 50 && remCount < 2) {
          const remaining = Math.max(1, Math.round((deadlineMs - nowMs) / 60000));
          const msg =
            '⏰ *REMINDER 2/2 (TERAKHIR) PATROLI STO*\n' +
            'STO: ' + stoCode + ' (' + stoName + ')\n' +
            'Slot: #' + slotId + ' • ' + slotLabel + '\n' +
            'Petugas: ' + officer + '\n' +
            'Batas SLA: ' + formatWibAppsScript_(new Date(deadlineMs)) + '\n' +
            'Sisa waktu SLA: ±' + remaining + ' menit sebelum slot ditandai TERLEWAT.';
          const sendRes = broadcastTelegramApi_(ss, botToken, korlapChatId || omChatId, 'KORLAP', msg, null);
          if (sendRes.authError) {
            recordAuthFailureThrottled_(
              ss,
              props,
              { recipientRole: 'KORLAP', eventType: 'REMINDER_SLA', stoCode: stoCode, slotId: slotId },
              sendRes.detail
            );
            abortedForAuth = true;
            break;
          }
          appendLogTelegramRow_(ss, {
            recipientRole: 'KORLAP',
            eventType: 'REMINDER_SLA',
            stoCode: stoCode,
            slotId: slotId,
            messageText: msg,
            deliveryMode: sendRes.mode,
            deliveryStatus: sendRes.status,
            telegramResponse: sendRes.detail,
            createdAt: nowIso,
          });
          if (sendRes.status !== 'FAILED') {
            slotSheet.getRange(r + 1, cRem + 1).setValue(2);
            if (cLastRem !== -1) slotSheet.getRange(r + 1, cLastRem + 1).setValue(nowIso);
            sentSlots++;
          }
        } else if (elapsedMins >= 30 && remCount < 1) {
          const remaining = Math.max(1, Math.round((deadlineMs - nowMs) / 60000));
          const msg =
            '🔔 *REMINDER 1/2 PATROLI STO*\n' +
            'STO: ' + stoCode + ' (' + stoName + ')\n' +
            'Slot: #' + slotId + ' • ' + slotLabel + '\n' +
            'Petugas: ' + officer + '\n' +
            'Batas SLA: ' + formatWibAppsScript_(new Date(deadlineMs)) + '\n' +
            'Sisa waktu SLA: ±' + remaining + ' menit.';
          const sendRes = broadcastTelegramApi_(ss, botToken, korlapChatId || omChatId, 'KORLAP', msg, null);
          if (sendRes.authError) {
            recordAuthFailureThrottled_(
              ss,
              props,
              { recipientRole: 'KORLAP', eventType: 'REMINDER_SLA', stoCode: stoCode, slotId: slotId },
              sendRes.detail
            );
            abortedForAuth = true;
            break;
          }
          appendLogTelegramRow_(ss, {
            recipientRole: 'KORLAP',
            eventType: 'REMINDER_SLA',
            stoCode: stoCode,
            slotId: slotId,
            messageText: msg,
            deliveryMode: sendRes.mode,
            deliveryStatus: sendRes.status,
            telegramResponse: sendRes.detail,
            createdAt: nowIso,
          });
          if (sendRes.status !== 'FAILED') {
            slotSheet.getRange(r + 1, cRem + 1).setValue(1);
            if (cLastRem !== -1) slotSheet.getRange(r + 1, cLastRem + 1).setValue(nowIso);
            sentSlots++;
          }
        }
      }
    }
  }

  return {
    autoOpened: autoOpened,
    sentFindings: sentFindings,
    sentSlots: sentSlots,
    abortedForAuth: abortedForAuth,
    checkedAt: nowIso,
  };
}

function jalankanReminderOtomatis() {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const ss = getTargetSpreadsheet();
    return processRemindersInsideLock_(ss);
  } finally {
    lock.releaseLock();
  }
}

function doGet(e) {
  const params = (e && e.parameter) || {};
  const action = params.action || 'ping';
  const ss = getTargetSpreadsheet(params.spreadsheetId);

  if (action === 'ping') {
    const sheets = ss.getSheets().map(function (s) {
      return { name: s.getName(), rows: s.getLastRow() };
    });
    const bridge = probeBridgeCapabilities_();
    return jsonResponse({
      ok: true,
      service: 'SIPAS Google Apps Script Bridge v3 (24/7 Reminder & Scheduler)',
      spreadsheetName: ss.getName(),
      spreadsheetId: ss.getId(),
      sheets: sheets,
      bridge: bridge,
      timestamp: new Date().toISOString(),
    });
  }

  if (action === 'pullMaster') {
    return jsonResponse({
      ok: true,
      masterRows: readSheetValues_(ss, 'Master_STO'),
      pointRows: readSheetValues_(ss, 'Titik_Referensi'),
      timestamp: new Date().toISOString(),
    });
  }

  if (action === 'pullLite') {
    return jsonResponse({
      ok: true,
      masterRows: readSheetValues_(ss, 'Master_STO'),
      pointRows: readSheetValues_(ss, 'Titik_Referensi'),
      slotRows: readSheetValues_(ss, 'Patrol_Slots'),
      findingRows: readSheetValues_(ss, 'Temuan_OM'),
      telegramLogRows: readSheetValues_(ss, 'Log_Telegram'),
      securityLogRows: readSheetValues_(ss, 'Log_Keamanan'),
      subscriberRows: readSheetValues_(ss, 'Bot_Subscribers'),
      unitUserRows: readSheetValues_(ss, 'Akun_Unit'),
      timestamp: new Date().toISOString(),
    });
  }

  if (action === 'pullAll') {
    return jsonResponse({
      ok: true,
      masterRows: readSheetValues_(ss, 'Master_STO'),
      pointRows: readSheetValues_(ss, 'Titik_Referensi'),
      slotRows: readSheetValues_(ss, 'Patrol_Slots'),
      detailRows: readSheetValues_(ss, 'Detail_Patroli'),
      findingRows: readSheetValues_(ss, 'Temuan_OM'),
      telegramLogRows: readSheetValues_(ss, 'Log_Telegram'),
      securityLogRows: readSheetValues_(ss, 'Log_Keamanan'),
      subscriberRows: readSheetValues_(ss, 'Bot_Subscribers'),
      unitUserRows: readSheetValues_(ss, 'Akun_Unit'),
      timestamp: new Date().toISOString(),
    });
  }

  return jsonResponse({ ok: false, error: 'Action GET tidak dikenal: ' + action });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const raw = (e && e.postData && e.postData.contents) || '{}';
    const payload = JSON.parse(raw);
    const ss = getTargetSpreadsheet(payload.spreadsheetId);

    if (payload.action === 'saveTelegramConfig') {
      const props = PropertiesService.getScriptProperties();
      if (payload.botToken) {
        props.setProperty('SIPAS_TELEGRAM_BOT_TOKEN', String(payload.botToken).trim());
      } else if (payload.clearToken === true) {
        props.deleteProperty('SIPAS_TELEGRAM_BOT_TOKEN');
      }
      if (payload.omChatId !== undefined) {
        props.setProperty('SIPAS_TELEGRAM_OM_CHAT_ID', String(payload.omChatId || '').trim());
      }
      if (payload.korlapChatId !== undefined) {
        props.setProperty('SIPAS_TELEGRAM_KORLAP_CHAT_ID', String(payload.korlapChatId || '').trim());
      }
      if (payload.findingReminderMinutes !== undefined) {
        props.setProperty(
          'SIPAS_FINDING_REMINDER_MINUTES',
          String(Math.max(1, Number(payload.findingReminderMinutes) || 30))
        );
      }
      if (payload.webAppOrigin) {
        props.setProperty('SIPAS_WEB_URL', String(payload.webAppOrigin).trim());
      }
      if (payload.autoOpenShifts !== undefined) {
        props.setProperty('SIPAS_AUTO_OPEN_SHIFTS', payload.autoOpenShifts ? '1' : '0');
      }

      let triggerActive = false;
      let triggerNote = '';
      try {
        const hasTrigger = ScriptApp.getProjectTriggers().some(function (t) {
          return t.getHandlerFunction() === 'jalankanReminderOtomatis';
        });
        if (!hasTrigger) {
          ScriptApp.newTrigger('jalankanReminderOtomatis').timeBased().everyMinutes(5).create();
        }
        triggerActive = true;
      } catch (trigErr) {
        triggerNote = String(trigErr && trigErr.message ? trigErr.message : trigErr);
      }

      const bridge = probeBridgeCapabilities_();
      return jsonResponse({
        ok: true,
        bridgeVersion: BRIDGE_VERSION,
        triggerActive: bridge.triggerActive || triggerActive,
        triggerNote: bridge.triggerError || triggerNote,
        urlFetchAuthorized: bridge.urlFetchAuthorized,
        authError: bridge.authError,
        updatedAt: new Date().toISOString(),
      });
    }

    if (payload.action === 'runReminders') {
      const summary = processRemindersInsideLock_(ss);
      return jsonResponse({ ok: true, summary: summary });
    }

    if (payload.action === 'syncAll' && payload.tables) {
      const synced = [];
      Object.keys(payload.tables).forEach(function (sheetName) {
        const rows = payload.tables[sheetName];
        if (!rows || !rows.length) return;

        let sheet = ss.getSheetByName(sheetName);
        let isNew = false;
        if (!sheet) {
          sheet = ss.insertSheet(sheetName);
          isNew = true;
        }

        const maxRows = Math.max(sheet.getLastRow(), 1);
        const maxCols = Math.max(sheet.getLastColumn(), rows[0].length);
        if (maxRows > 1) {
          sheet.getRange(2, 1, maxRows - 1, maxCols).clearContent();
        }

        sheet.getRange(1, 1, rows.length, rows[0].length).setValues(rows);

        if (isNew || sheet.getFrozenRows() === 0) {
          const headerRange = sheet.getRange(1, 1, 1, rows[0].length);
          headerRange
            .setBackground('#0B2241')
            .setFontColor('#FFFFFF')
            .setFontWeight('bold')
            .setHorizontalAlignment('center');
          sheet.setFrozenRows(1);
        }

        synced.push({ sheet: sheetName, rows: Math.max(0, rows.length - 1) });
      });

      return jsonResponse({
        ok: true,
        spreadsheetId: ss.getId(),
        synced: synced,
        updatedAt: new Date().toISOString(),
      });
    }

    return jsonResponse({ ok: false, error: 'Action POST tidak valid' });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}
