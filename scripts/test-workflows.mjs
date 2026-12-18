import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sipas-e2e-'));
const port = 3199;
const baseUrl = `http://127.0.0.1:${port}`;

// Tiny valid 1x1 PNG data URL
const SAMPLE_PHOTO =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const serverProc = spawn('node', ['server/index.js'], {
  env: {
    ...process.env,
    PORT: String(port),
    SIPAS_DATA_DIR: tmpDataDir,
    SIPAS_DISABLE_GSHEET_SYNC: '1',
    SIPAS_DISABLE_TELEGRAM_POLL: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
serverProc.stdout.on('data', (d) => process.stdout.write(`[srv] ${d}`));
serverProc.stderr.on('data', (d) => process.stderr.write(`[srv-err] ${d}`));

async function waitReady() {
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // wait
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Server failed to start on port ' + port);
}

async function api(urlPath, options = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const data = await res.json();
  return { status: res.status, ok: res.ok, data };
}

try {
  await waitReady();
  console.log('1. Health, Static UI & Logo check...');
  const htmlRes = await fetch(`${baseUrl}/`);
  assert.equal(htmlRes.status, 200);
  const htmlText = await htmlRes.text();
  assert.ok(htmlText.includes('SIPAS — Sistem Patroli STO'));
  const logoRes = await fetch(`${baseUrl}/logo-sipas.jpg`);
  assert.equal(logoRes.status, 200);
  const scriptRes = await api('/api/gsheets/apps-script');
  assert.equal(scriptRes.status, 200);
  assert.ok(scriptRes.data.code.includes('function doPost(e)'));
  assert.ok(scriptRes.data.code.includes('function doGet(e)'));
  assert.ok(scriptRes.data.code.includes('pullAll'));
  assert.ok(scriptRes.data.code.includes('jalankanReminderOtomatis'));
  assert.ok(scriptRes.data.code.includes('otorisasiDanAktifkan247'));
  assert.ok(scriptRes.data.code.includes('probeBridgeCapabilities_'));
  assert.ok(scriptRes.data.code.includes('saveTelegramConfig'));

  console.log('2. Clean Slate Check (0 data) + Create STO & Open Initial Slots...');
  const emptyDash = await api('/api/dashboard');
  assert.equal(emptyDash.status, 200);
  assert.equal(emptyDash.data.stos.length, 0);
  assert.equal(emptyDash.data.slots.length, 0);
  assert.equal(emptyDash.data.findings.length, 0);
  assert.equal(emptyDash.data.telegramLogs.length, 0);

  const createKby = await api('/api/stos', {
    method: 'POST',
    body: JSON.stringify({
      code: 'STO-KBY',
      name: 'STO Kebayoran',
      region: 'Witel Jakarta Selatan',
      operation_mode: '24/7',
      has_monthly_tank: true,
      lat: -6.2442,
      lng: 106.7981,
      geofence_radius_m: 350,
      assigned_officer: 'Rizky Pratama',
      korlap_name: 'Hendra Wijaya',
    }),
  });
  assert.equal(createKby.status, 201);
  const stoKby = createKby.data.sto;

  const createDpk = await api('/api/stos', {
    method: 'POST',
    body: JSON.stringify({
      code: 'STO-DPK',
      name: 'STO Depok',
      region: 'Witel Bogor & Depok',
      operation_mode: '12/5',
      has_monthly_tank: true,
      lat: -6.4025,
      lng: 106.7942,
      geofence_radius_m: 350,
      assigned_officer: 'Fajar Nugroho',
      korlap_name: 'Dewi Anggraini',
    }),
  });
  assert.equal(createDpk.status, 201);
  const stoDpk = createDpk.data.sto;

  const startInitial = await api('/api/slots/start-shift', {
    method: 'POST',
    body: JSON.stringify({ mode: 'single' }),
  });
  assert.equal(startInitial.status, 201);

  const dash = await api('/api/dashboard');
  const openKbySlot = dash.data.slots.find((s) => s.sto_id === stoKby.id && s.status === 'OPEN');
  const openDpkSlot = dash.data.slots.find((s) => s.sto_id === stoDpk.id && s.status === 'OPEN');
  assert.ok(openKbySlot && openDpkSlot);

  const patchShift = await api(`/api/slots/${openKbySlot.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ slot_label: 'Shift Sore (15:00)' }),
  });
  assert.equal(patchShift.status, 200);
  assert.equal(patchShift.data.slot.slot_label, 'Shift Sore (15:00)');

  console.log('3. Flowchart 1: GPS Validation & Fake GPS Rejection...');
  const fakeCheck = await api(`/api/slots/${openKbySlot.id}/validate-gps`, {
    method: 'POST',
    body: JSON.stringify({
      lat: stoKby.lat + 0.15,
      lng: stoKby.lng + 0.15,
      accuracy: 0,
      isMocked: true,
      officer_name: 'Rizky Pratama',
    }),
  });
  assert.equal(fakeCheck.status, 422);
  assert.equal(fakeCheck.data.valid, false);

  const validCheck = await api(`/api/slots/${openKbySlot.id}/validate-gps`, {
    method: 'POST',
    body: JSON.stringify({
      lat: stoKby.lat,
      lng: stoKby.lng,
      accuracy: 10,
      isMocked: false,
      officer_name: 'Rizky Pratama',
    }),
  });
  assert.equal(validCheck.status, 200);
  assert.equal(validCheck.data.valid, true);

  console.log('4. Flowchart 1: Add Reference Point (Tipe + ruang/posisi)...');
  const addPt = await api(`/api/stos/${stoKby.id}/points`, {
    method: 'POST',
    body: JSON.stringify({
      type: 'EGB',
      location_room: 'Ruang Genset Barat',
      created_by: 'Rizky Pratama',
    }),
  });
  assert.equal(addPt.status, 201);
  assert.equal(addPt.data.point.type, 'EGB');

  const slotDetail = await api(`/api/slots/${openKbySlot.id}`);
  const pts = slotDetail.data.points;
  assert.ok(pts.some((p) => p.type === 'sumur'));
  assert.ok(pts.some((p) => p.type === 'EGB' && p.location_room === 'Ruang Genset Barat'));
  assert.ok(pts.some((p) => p.type === 'IGB'));

  console.log('5. Flowchart 1 & 2: Submit Normal -> Slot Hijau...');
  const submitNormal = await api(`/api/slots/${openKbySlot.id}/submit`, {
    method: 'POST',
    body: JSON.stringify({
      officer_name: 'Rizky Pratama',
      gps: { lat: stoKby.lat, lng: stoKby.lng, accuracy: 10, isMocked: false },
      groundingItems: pts.map((p) => ({
        point_id: p.id,
        point_type: p.type,
        point_name: p.name,
        location_room: p.location_room,
        status: 'ada',
        notes: 'Baik',
        photoDataUrl: SAMPLE_PHOTO,
      })),
      solarHarian: { status: 'ada', notes: 'Selang aman', photoDataUrl: SAMPLE_PHOTO },
      solarBulanan: { status: 'ada', notes: 'Tangki bulanan aman', photoDataUrl: SAMPLE_PHOTO },
    }),
  });
  assert.equal(submitNormal.status, 200);
  assert.equal(submitNormal.data.slotStatus, 'HIJAU');
  assert.equal(submitNormal.data.hasAnomaly, false);
  assert.ok(submitNormal.data.telegramResult?.id);

  const dashAfterNormal = await api('/api/dashboard');
  const normalSubmitLog = dashAfterNormal.data.telegramLogs.find(
    (l) => l.event_type === 'PATROLI_SELESAI' && l.slot_id === openKbySlot.id
  );
  assert.ok(normalSubmitLog);
  assert.equal(normalSubmitLog.recipient_role, 'KORLAP');
  assert.ok(normalSubmitLog.message_text.includes('Tag Korlap:'));
  assert.ok(normalSubmitLog.message_text.includes('Hendra Wijaya'));

  const patchClosed = await api(`/api/slots/${openKbySlot.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ slot_label: 'Shift Malam (23:00)' }),
  });
  assert.equal(patchClosed.status, 400);

  console.log('6. Flowchart 2: Start Shift (24/7 = 3x [07:00, 15:00, 23:00], 12/5 = 1x) & Submit with Anomaly -> Bot Telegram + OM...');
  const startNew = await api('/api/slots/start-shift', {
    method: 'POST',
    body: JSON.stringify({ sto_id: stoKby.id, mode: 'full_day' }),
  });
  assert.equal(startNew.status, 201);
  assert.equal(startNew.data.createdSlotIds.length, 3); // 24/7 = 3 slots

  const fullDaySlots = await Promise.all(startNew.data.createdSlotIds.map((sid) => api(`/api/slots/${sid}`)));
  assert.deepEqual(
    fullDaySlots.map((r) => r.data.slot.slot_label),
    ['Shift Pagi (07:00)', 'Shift Sore (15:00)', 'Shift Malam (23:00)']
  );

  const startCustomShift = await api('/api/slots/start-shift', {
    method: 'POST',
    body: JSON.stringify({ sto_id: stoDpk.id, mode: 'single', slot_label: 'Shift Malam (23:00)' }),
  });
  assert.equal(startCustomShift.status, 201);
  const customDetail = await api(`/api/slots/${startCustomShift.data.createdSlotIds[0]}`);
  assert.equal(customDetail.data.slot.slot_label, 'Shift Malam (23:00)');

  const newSlotId = startNew.data.createdSlotIds[0];
  const newSlotDetail = await api(`/api/slots/${newSlotId}`);
  const submitAnomaly = await api(`/api/slots/${newSlotId}/submit`, {
    method: 'POST',
    body: JSON.stringify({
      officer_name: 'Rizky Pratama',
      gps: { lat: stoKby.lat, lng: stoKby.lng, accuracy: 9, isMocked: false },
      groundingItems: newSlotDetail.data.points.map((p, idx) => ({
        point_id: p.id,
        point_type: p.type,
        point_name: p.name,
        location_room: p.location_room,
        status: idx === 0 ? 'tidak_ada' : 'ada',
        notes: idx === 0 ? 'Kabel sumur terlepas' : 'Normal',
        photoDataUrl: SAMPLE_PHOTO,
      })),
      solarHarian: { status: 'ada', notes: 'Aman', photoDataUrl: SAMPLE_PHOTO },
      solarBulanan: { status: 'ada', notes: 'Aman', photoDataUrl: SAMPLE_PHOTO },
    }),
  });
  assert.equal(submitAnomaly.status, 200);
  assert.equal(submitAnomaly.data.slotStatus, 'TEMUAN');
  assert.equal(submitAnomaly.data.hasAnomaly, true);
  assert.ok(submitAnomaly.data.finding?.code.startsWith('TMN-'));

  console.log('7. Flowchart 2: SLA Reminders (1, 2) & Missed Slot (>1 jam -> Info ke Korlap)...');
  const rem1 = await api(`/api/slots/${openDpkSlot.id}/simulate-sla`, {
    method: 'POST',
    body: JSON.stringify({ targetStage: 'reminder_1' }),
  });
  assert.equal(rem1.data.slot.reminder_count, 1);

  const rem2 = await api(`/api/slots/${openDpkSlot.id}/simulate-sla`, {
    method: 'POST',
    body: JSON.stringify({ targetStage: 'reminder_2' }),
  });
  assert.equal(rem2.data.slot.reminder_count, 2);

  const exp = await api(`/api/slots/${openDpkSlot.id}/simulate-sla`, {
    method: 'POST',
    body: JSON.stringify({ targetStage: 'expired' }),
  });
  assert.equal(exp.data.slot.status, 'TERLEWAT');
  assert.equal(exp.data.slot.korlap_notified, 1);

  console.log('8. Flowchart 2: Lapor Darurat (Kapan Saja) & Tindak Lanjut OM -> Temuan Ditutup...');
  const emergency = await api('/api/emergency', {
    method: 'POST',
    body: JSON.stringify({
      sto_id: stoDpk.id,
      title: 'Kebocoran Selang Genset',
      description: 'Terlihat tetesan solar di lantai ruang genset',
      urgency: 'kritis',
      reported_by: 'Fajar Nugroho',
      gps: { lat: stoDpk.lat, lng: stoDpk.lng, accuracy: 8, isMocked: false },
      photoDataUrl: SAMPLE_PHOTO,
    }),
  });
  assert.equal(emergency.status, 201);
  const fId = emergency.data.finding.id;
  assert.equal(emergency.data.finding.status, 'LAPORAN_OM');

  const verif = await api(`/api/findings/${fId}/action`, {
    method: 'POST',
    body: JSON.stringify({ action: 'VERIFIKASI', actor: 'Tim OM Budi', notes: 'Foto jelas, segera ditangani' }),
  });
  assert.equal(verif.data.finding.status, 'VERIFIKASI');

  const esk = await api(`/api/findings/${fId}/action`, {
    method: 'POST',
    body: JSON.stringify({
      action: 'ESKALASI',
      actor: 'Tim OM Budi',
      escalated_to: 'Teknisi Power Lapangan',
      notes: 'Ganti selang segera',
    }),
  });
  assert.equal(esk.data.finding.status, 'ESKALASI');

  const closed = await api(`/api/findings/${fId}/action`, {
    method: 'POST',
    body: JSON.stringify({ action: 'TUTUP', actor: 'Tim OM Budi', notes: 'Selang diganti dan diuji bebas bocor' }),
  });
  assert.equal(closed.data.finding.status, 'DITUTUP');

  console.log('9. Open Finding Telegram Reminder (TIM_OM & KORLAP) + Closed Finding Guard...');
  const remindOpen = await api(`/api/findings/${submitAnomaly.data.finding.id}/remind`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  assert.equal(remindOpen.status, 200);
  assert.equal(remindOpen.data.ok, true);
  assert.equal(remindOpen.data.reminderCount, 1);
  assert.equal(remindOpen.data.finding.reminder_count, 1);

  const remindClosed = await api(`/api/findings/${fId}/remind`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  assert.equal(remindClosed.status, 400);

  const dashAfterRemind = await api('/api/dashboard');
  const remLogs = dashAfterRemind.data.telegramLogs.filter(
    (l) => l.event_type === 'REMINDER_TEMUAN' && l.finding_id === submitAnomaly.data.finding.id
  );
  assert.ok(remLogs.some((l) => l.recipient_role === 'TIM_OM'));
  assert.ok(remLogs.some((l) => l.recipient_role === 'KORLAP'));

  console.log('10. Telegram Bot Multi-User (/start, callback buttons, /temuan, /riwayat, subscribers) & Secret Redaction...');
  const webhookHealth = await api('/api/telegram/webhook');
  assert.equal(webhookHealth.status, 200);
  assert.equal(webhookHealth.data.ok, true);

  const startCmd = await api('/api/telegram/webhook', {
    method: 'POST',
    body: JSON.stringify({
      dryRun: true,
      message: {
        chat: { id: 987654321, type: 'private' },
        from: { first_name: 'Anzis', username: 'anzis_19' },
        text: '/start',
      },
    }),
  });
  assert.equal(startCmd.status, 200);
  assert.equal(startCmd.data.handled, true);
  assert.equal(startCmd.data.subscriberChanged, true);
  assert.ok(startCmd.data.replyText.includes('987654321'));
  assert.ok(startCmd.data.replyText.includes('AKTIF'));
  assert.ok(Array.isArray(startCmd.data.replyMarkup?.inline_keyboard));

  const subList1 = await api('/api/telegram/subscribers');
  assert.equal(subList1.status, 200);
  assert.ok(subList1.data.subscribers.some((s) => s.chat_id === '987654321' && s.active === 1));

  const helpCmd = await api('/api/telegram/webhook', {
    method: 'POST',
    body: JSON.stringify({
      dryRun: true,
      message: {
        chat: { id: 987654321, type: 'private' },
        text: '/bantuan',
      },
    }),
  });
  assert.equal(helpCmd.status, 200);
  assert.ok(helpCmd.data.replyText.includes('/status'));
  assert.ok(helpCmd.data.replyText.includes('/temuan'));
  assert.ok(helpCmd.data.replyText.includes('/riwayat'));

  const cbTemuan = await api('/api/telegram/webhook', {
    method: 'POST',
    body: JSON.stringify({
      dryRun: true,
      callback_query: {
        id: 'cb-1',
        from: { first_name: 'Anzis' },
        message: { chat: { id: 987654321, type: 'private' } },
        data: 'cmd:temuan',
      },
    }),
  });
  assert.equal(cbTemuan.status, 200);
  assert.equal(cbTemuan.data.handled, true);
  assert.ok(cbTemuan.data.replyText.includes('TMN-'));

  const cbRiwayat = await api('/api/telegram/webhook', {
    method: 'POST',
    body: JSON.stringify({
      dryRun: true,
      callback_query: {
        id: 'cb-2',
        from: { first_name: 'Anzis' },
        message: { chat: { id: 987654321, type: 'private' } },
        data: 'cmd:riwayat',
      },
    }),
  });
  assert.equal(cbRiwayat.status, 200);
  assert.ok(cbRiwayat.data.replyText.includes('REMINDER TEMUAN') || cbRiwayat.data.replyText.includes('UPDATE OM'));

  const statusCmd = await api('/api/telegram/webhook', {
    method: 'POST',
    body: JSON.stringify({
      dryRun: true,
      message: {
        chat: { id: -10011223344, type: 'supergroup', title: 'Tim OM SIPAS' },
        from: { first_name: 'Budi' },
        text: '/status@sipas_bot',
      },
    }),
  });
  assert.equal(statusCmd.status, 200);
  assert.equal(statusCmd.data.handled, true);
  assert.ok(statusCmd.data.replyText.includes('Master STO Terdaftar: <b>2</b>'));

  const stoCmd = await api('/api/telegram/webhook', {
    method: 'POST',
    body: JSON.stringify({
      dryRun: true,
      message: {
        chat: { id: -10011223344, type: 'supergroup', title: 'Tim OM SIPAS' },
        text: '/sto',
      },
    }),
  });
  assert.equal(stoCmd.status, 200);
  assert.ok(stoCmd.data.replyText.includes('STO-KBY'));
  assert.ok(stoCmd.data.replyText.includes('STO-DPK'));

  const groupChatter = await api('/api/telegram/webhook', {
    method: 'POST',
    body: JSON.stringify({
      dryRun: true,
      message: {
        chat: { id: -10011223344, type: 'supergroup', title: 'Tim OM SIPAS' },
        text: 'Halo tim sudah selesai cek',
      },
    }),
  });
  assert.equal(groupChatter.status, 200);
  assert.equal(groupChatter.data.handled, false);

  const stopCmd = await api('/api/telegram/webhook', {
    method: 'POST',
    body: JSON.stringify({
      dryRun: true,
      message: {
        chat: { id: 987654321, type: 'private' },
        text: '/stop',
      },
    }),
  });
  assert.equal(stopCmd.status, 200);
  assert.equal(stopCmd.data.subscriberChanged, true);
  const subList2 = await api('/api/telegram/subscribers');
  assert.ok(subList2.data.subscribers.some((s) => s.chat_id === '987654321' && s.active === 0));

  const subId = subList2.data.subscribers.find((s) => s.chat_id === '987654321').id;
  const reactivate = await api(`/api/telegram/subscribers/${subId}`, {
    method: 'PATCH',
    body: JSON.stringify({ active: true }),
  });
  assert.equal(reactivate.status, 200);
  assert.equal(reactivate.data.subscriber.active, 1);

  const savedSettings = await api('/api/settings', {
    method: 'PUT',
    body: JSON.stringify({
      telegram_bot_token: '123456789:SECRET_TOKEN_SAMPLE_VALUE',
      telegram_om_chat_id: '-10011223344, 6874834483',
      finding_reminder_minutes: '15',
      auto_open_shifts: '1',
    }),
  });
  assert.equal(savedSettings.status, 200);
  assert.equal(savedSettings.data.settings.telegram_bot_token, undefined);
  assert.equal(savedSettings.data.settings.finding_reminder_minutes, '15');
  assert.equal(savedSettings.data.settings.auto_open_shifts, '1');
  assert.equal(savedSettings.data.telegramStatus.tokenConfigured, true);
  assert.ok(savedSettings.data.telegramStatus.maskedToken.includes('123456'));

  console.log('11. Systematic Checks: No-Duplicate Shifts, Sync API, Cron Sweep & Log Cleanup...');
  const emptyStoIds = await api('/api/slots/start-shift', {
    method: 'POST',
    body: JSON.stringify({ sto_ids: [], mode: 'single' }),
  });
  assert.equal(emptyStoIds.status, 400);

  const selectedSingleSto = await api('/api/slots/start-shift', {
    method: 'POST',
    body: JSON.stringify({ sto_ids: [stoDpk.id], mode: 'single', slot_label: 'Shift Sore (15:00)' }),
  });
  assert.equal(selectedSingleSto.status, 201);
  assert.equal(selectedSingleSto.data.createdSlotIds.length, 1);

  const dupSingle = await api('/api/slots/start-shift', {
    method: 'POST',
    body: JSON.stringify({ sto_id: stoDpk.id, mode: 'single', slot_label: 'Shift Malam (23:00)' }),
  });
  assert.equal(dupSingle.status, 201);
  assert.equal(dupSingle.data.createdSlotIds.length, 0);
  assert.equal(dupSingle.data.skippedDuplicates.length, 1);

  const dupFullDay1 = await api('/api/slots/start-shift', {
    method: 'POST',
    body: JSON.stringify({ sto_id: stoKby.id, mode: 'full_day' }),
  });
  assert.equal(dupFullDay1.status, 201);
  assert.ok(dupFullDay1.data.skippedDuplicates.length >= 2);

  const dupFullDay2 = await api('/api/slots/start-shift', {
    method: 'POST',
    body: JSON.stringify({ sto_id: stoKby.id, mode: 'full_day' }),
  });
  assert.equal(dupFullDay2.status, 201);
  assert.equal(dupFullDay2.data.createdSlotIds.length, 0);
  assert.equal(dupFullDay2.data.skippedDuplicates.length, 3);

  const cronRes = await api('/api/cron/run-reminders', { method: 'POST' });
  assert.equal(cronRes.status, 200);
  assert.equal(cronRes.data.ok, true);

  const syncRes = await api('/api/sync', { method: 'POST' });
  assert.equal(syncRes.status, 200);
  assert.ok(Array.isArray(syncRes.data.slots));

  const statusWithBridge = await api('/api/telegram/status');
  assert.equal(statusWithBridge.status, 200);
  assert.ok(statusWithBridge.data.appsScriptBridge);

  const cleanLogs = await api('/api/telegram/logs?mode=non_live', { method: 'DELETE' });
  assert.equal(cleanLogs.status, 200);
  assert.equal(cleanLogs.data.ok, true);
  assert.ok(cleanLogs.data.deleted >= 1);

  console.log('12. Per-Unit Login, PIC Profile, Akun_Unit & Auto-Tag PIC + Korlap Telegram...');
  const pubStos = await api('/api/auth/public-stos');
  assert.equal(pubStos.status, 200);
  assert.ok(pubStos.data.stos.some((s) => s.code === stoDpk.code));

  const adminLogin = await api('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'admin', password: '123456', remember: true }),
  });
  assert.equal(adminLogin.status, 200);
  assert.ok(adminLogin.data.token);
  assert.equal(adminLogin.data.user.role, 'Admin STO');

  const createKorlapUser = await api('/api/users', {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminLogin.data.token}` },
    body: JSON.stringify({
      username: 'korlap_dpk',
      password: 'secret99',
      unit_name: 'Unit Korlap Depok',
      role: 'Korlap',
      sto_code: stoDpk.code,
      full_name: 'Korlap Depok Baru',
      telegram_id: '@korlap_dpk_tg',
    }),
  });
  assert.equal(createKorlapUser.status, 201);
  assert.equal(createKorlapUser.data.user.telegram_id, '@korlap_dpk_tg');

  const regUnit = await api('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      username: 'unit_dpk_01',
      password: 'patrol123',
      unit_name: 'Unit Patroli Depok',
      role: 'Petugas Lapangan',
      sto_code: stoDpk.code,
      full_name: 'Andi Patroli',
      telegram_id: '@andi_patroli',
    }),
  });
  assert.equal(regUnit.status, 201);
  assert.ok(regUnit.data.token);

  const meRes = await api('/api/auth/me', {
    headers: { Authorization: `Bearer ${regUnit.data.token}` },
  });
  assert.equal(meRes.status, 200);
  assert.equal(meRes.data.user.full_name, 'Andi Patroli');
  assert.equal(meRes.data.user.sto_code, stoDpk.code);

  const profRes = await api('/api/auth/profile', {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${regUnit.data.token}` },
    body: JSON.stringify({ telegram_id: '@andi_patroli_v2' }),
  });
  assert.equal(profRes.status, 200);
  assert.equal(profRes.data.user.telegram_id, '@andi_patroli_v2');
  const unitToken = profRes.data.token;

  const authSlotId = selectedSingleSto.data.createdSlotIds[0];
  const authSlotDetail = await api(`/api/slots/${authSlotId}`);
  assert.equal(authSlotDetail.status, 200);
  const dpkPoints = authSlotDetail.data.points;
  assert.ok(dpkPoints.length > 0);

  const authSubmit = await api(`/api/slots/${authSlotId}/submit`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${unitToken}` },
    body: JSON.stringify({
      officer_name: 'Andi Patroli',
      gps: { lat: stoDpk.lat, lng: stoDpk.lng, accuracy: 9, isMocked: false },
      notes: 'Patroli shift sore per unit',
      groundingItems: dpkPoints.map((p) => ({
        point_id: p.id,
        point_type: p.type,
        point_name: p.name,
        location_room: p.location_room,
        status: 'ada',
        notes: 'Normal',
        photoDataUrl: SAMPLE_PHOTO,
      })),
      solarHarian: { status: 'ada', notes: 'Normal', photoDataUrl: SAMPLE_PHOTO },
      solarBulanan: { status: 'ada', notes: 'Normal', photoDataUrl: SAMPLE_PHOTO },
    }),
  });
  assert.equal(authSubmit.status, 200);
  assert.equal(authSubmit.data.slotStatus, 'HIJAU');

  const dashAfterAuth = await api('/api/dashboard');
  const latestUnitLog = dashAfterAuth.data.telegramLogs.find(
    (l) => l.slot_id === authSlotId && l.event_type === 'PATROLI_SELESAI'
  );
  assert.ok(latestUnitLog);
  assert.ok(latestUnitLog.message_text.includes('Unit: Unit Patroli Depok'));
  assert.ok(latestUnitLog.message_text.includes('Tag PIC / Petugas: Andi Patroli (@andi_patroli_v2)'));
  assert.ok(latestUnitLog.message_text.includes('@korlap_dpk_tg'));
  assert.ok(dashAfterAuth.data.unitUsers.some((u) => u.username === 'unit_dpk_01'));

  console.log('ALL 12 END-TO-END SYSTEMATIC FLOWCHART, UNIT LOGIN & TELEGRAM CHECKS PASSED!');
} finally {
  serverProc.kill('SIGTERM');
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
}
