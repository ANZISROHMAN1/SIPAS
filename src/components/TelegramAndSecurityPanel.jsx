import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Check,
  Copy,
  Megaphone,
  Radio,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { formatWib } from '../utils/format';

export default function TelegramAndSecurityPanel({
  telegramLogs,
  securityLogs,
  settings,
  telegramStatus,
  subscribers = [],
  onRefresh,
}) {
  const [botToken, setBotToken] = useState('');
  const [omChatId, setOmChatId] = useState(settings?.telegram_om_chat_id || '');
  const [korlapChatId, setKorlapChatId] = useState(settings?.telegram_korlap_chat_id || '');
  const [findingReminderMins, setFindingReminderMins] = useState(
    settings?.finding_reminder_minutes || '30'
  );
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [broadcasting, setBroadcasting] = useState(false);
  const [runningSweep, setRunningSweep] = useState(false);
  const [cleaningLogs, setCleaningLogs] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);
  const [logFilter, setLogFilter] = useState('ALL');
  const [feedback, setFeedback] = useState(null); // { ok, text }
  const [diagnostics, setDiagnostics] = useState(null);

  useEffect(() => {
    let active = true;
    fetch('/api/telegram/status')
      .then((r) => r.json())
      .then((data) => {
        if (active && data && !data.error) setDiagnostics(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setOmChatId(settings?.telegram_om_chat_id || telegramStatus?.omChatId || '');
    setKorlapChatId(settings?.telegram_korlap_chat_id || telegramStatus?.korlapChatId || '');
    setFindingReminderMins(settings?.finding_reminder_minutes || '30');
  }, [
    settings?.telegram_om_chat_id,
    settings?.telegram_korlap_chat_id,
    settings?.finding_reminder_minutes,
    telegramStatus?.omChatId,
    telegramStatus?.korlapChatId,
  ]);

  const tokenConfigured = Boolean(telegramStatus?.tokenConfigured);

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const hasAnyToken = Boolean(botToken.trim() || tokenConfigured);
      if (hasAnyToken) {
        const res = await fetch('/api/telegram/setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            telegram_bot_token: botToken.trim(),
            telegram_om_chat_id: omChatId.trim(),
            telegram_korlap_chat_id: korlapChatId.trim(),
            finding_reminder_minutes: String(Math.max(1, Number(findingReminderMins) || 30)),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setFeedback({ ok: false, text: data.error || 'Gagal mengaktifkan Bot Telegram.' });
        } else {
          setBotToken('');
          setDiagnostics(data.diagnostics || null);
          const modeLabel =
            data.setup?.mode === 'WEBHOOK_HTTPS'
              ? `Webhook aktif (${data.setup.webhookUrl})`
              : 'Mode Polling Lokal aktif (perintah /start & /id siap)';
          const sheetLabel = data.sheetSync?.ok
            ? data.sheetSync.triggerActive
              ? ' • Google Sheet Reminder 24/7 aktif.'
              : ' • Config tersinkron ke Google Sheet.'
            : data.sheetSync?.skipped
              ? ''
              : ' • (Catatan: perbarui kode Apps Script terbaru dari Master STO jika ingin reminder otomatis langsung dari Google Sheet).';
          setFeedback({
            ok: true,
            text: `Bot ${data.setup?.botUsername || 'SIPAS'} tersimpan & aktif. ${modeLabel}.${sheetLabel}`,
          });
        }
      } else {
        await fetch('/api/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            telegram_om_chat_id: omChatId.trim(),
            telegram_korlap_chat_id: korlapChatId.trim(),
            finding_reminder_minutes: String(Math.max(1, Number(findingReminderMins) || 30)),
          }),
        });
        setFeedback({ ok: true, text: 'Pengaturan tersimpan (mode simulator lokal).' });
      }
      await onRefresh();
    } catch (err) {
      setFeedback({ ok: false, text: err.message });
    } finally {
      setSaving(false);
    }
  };

  const handleClearToken = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clear_telegram_token: true }),
      });
      setBotToken('');
      setDiagnostics(null);
      setFeedback({ ok: true, text: 'Bot Token dihapus dari database (kembali ke mode simulator).' });
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const handleCheckStatus = async () => {
    setChecking(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/telegram/status');
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ ok: false, text: data.error || 'Gagal mengecek status bot.' });
        return;
      }
      setDiagnostics(data);
      if (!data.tokenConfigured) {
        setFeedback({ ok: false, text: 'Bot Token belum diisi. Masukkan token dari @BotFather terlebih dahulu.' });
      } else if (!data.connected) {
        setFeedback({ ok: false, text: `Koneksi bot gagal: ${data.error || 'Token ditolak Telegram API'}` });
      } else {
        const whUrl = data.webhookInfo?.url;
        setFeedback({
          ok: true,
          text: whUrl
            ? `Terhubung ke @${data.bot?.username || 'SIPAS'} • Webhook: ${whUrl}`
            : `Terhubung ke @${data.bot?.username || 'SIPAS'} • Mode: Polling Lokal`,
        });
      }
    } catch (err) {
      setFeedback({ ok: false, text: err.message });
    } finally {
      setChecking(false);
    }
  };

  const handleSendTest = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/telegram/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target: 'BOTH',
          telegram_bot_token: botToken.trim() || undefined,
          telegram_om_chat_id: omChatId.trim(),
          telegram_korlap_chat_id: korlapChatId.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ ok: false, text: data.error || 'Gagal mengirim pesan tes.' });
        return;
      }
      const summary = (data.results || [])
        .map((r) => `${r.role}: ${r.status === 'SENT' ? r.detail : `GAGAL (${r.detail})`}`)
        .join(' • ');
      setFeedback({ ok: Boolean(data.ok), text: summary || 'Tes terkirim.' });
      await onRefresh();
    } catch (err) {
      setFeedback({ ok: false, text: err.message });
    } finally {
      setTesting(false);
    }
  };

  const handleBroadcastSummary = async () => {
    setBroadcasting(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/telegram/broadcast-summary', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ ok: false, text: data.error || 'Gagal mengirim ringkasan live ke Telegram.' });
        return;
      }
      setFeedback({
        ok: true,
        text: 'Ringkasan live patroli & temuan OM berhasil dikirim ke semua penerima Telegram.',
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ ok: false, text: err.message });
    } finally {
      setBroadcasting(false);
    }
  };

  const handleRunSweepNow = async () => {
    setRunningSweep(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/cron/run-reminders', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memeriksa SLA & reminder.');
      const changedCount = Array.isArray(data.changedTables) ? data.changedTables.length : 0;
      setFeedback({
        ok: true,
        text:
          changedCount > 0
            ? 'Pengecekan SLA & reminder selesai dijalankan dan disinkronkan ke Google Sheet.'
            : 'Semua slot & temuan saat ini belum jatuh tempo reminder.',
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ ok: false, text: err.message });
    } finally {
      setRunningSweep(false);
    }
  };

  const handleCleanupLogs = async () => {
    setCleaningLogs(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/telegram/logs?mode=non_live', { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal membersihkan log.');
      setFeedback({
        ok: true,
        text: `${data.deleted || 0} log lama (SIMULATED / FAILED) dibersihkan dari riwayat & Google Sheet.`,
      });
      await onRefresh();
    } catch (err) {
      setFeedback({ ok: false, text: err.message });
    } finally {
      setCleaningLogs(false);
    }
  };

  const handleCopyLatestAppsScript = async () => {
    try {
      const res = await fetch('/api/gsheets/apps-script');
      const data = await res.json();
      if (!data?.code) return;
      await navigator.clipboard.writeText(data.code);
      setCopiedScript(true);
      setTimeout(() => setCopiedScript(false), 2500);
    } catch (err) {
      setFeedback({ ok: false, text: err.message });
    }
  };

  const filteredLogs = telegramLogs.filter((log) => {
    if (logFilter === 'ALL') return true;
    if (logFilter === 'SENT') return log.delivery_mode === 'TELEGRAM_API' && log.delivery_status === 'SENT';
    if (logFilter === 'FAILED') return log.delivery_status === 'FAILED';
    if (logFilter === 'SIMULATED') return log.delivery_mode === 'SIMULATED';
    return true;
  });

  const bridge = diagnostics?.appsScriptBridge;
  const bridgeNeedsAttention = Boolean(
    bridge?.configured &&
      (!bridge.reachable ||
        bridge.bridgeVersion !== 'v3' ||
        bridge.urlFetchAuthorized === false ||
        !bridge.triggerActive)
  );

  const handleToggleSubscriber = async (sub) => {
    await fetch(`/api/telegram/subscribers/${sub.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: !sub.active }),
    });
    await onRefresh();
  };

  const handleDeleteSubscriber = async (subId) => {
    await fetch(`/api/telegram/subscribers/${subId}`, { method: 'DELETE' });
    await onRefresh();
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Telegram Bot Chat Feed */}
      <div className="space-y-4 lg:col-span-7">
        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-2xs sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-sky-600 text-white">
                <Bot className="h-5 w-5" />
              </span>
              <div>
                <h2 className="text-base font-extrabold text-slate-900">
                  Riwayat Bot Telegram (Tim OM &amp; Info Korlap)
                </h2>
                <p className="text-xs text-slate-500">
                  Ringkasan + foto untuk anomali patroli, lapor darurat, reminder SLA, dan slot terlewat.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleRunSweepNow}
                disabled={runningSweep}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Activity className="h-3.5 w-3.5 text-sky-600" />
                {runningSweep ? 'Mengecek...' : 'Cek Reminder'}
              </button>
              <button
                type="button"
                onClick={handleBroadcastSummary}
                disabled={broadcasting}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-sky-500 disabled:opacity-50"
              >
                <Megaphone className="h-3.5 w-3.5" />
                {broadcasting ? 'Mengirim...' : 'Kirim Ringkasan Live'}
              </button>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1 text-[11px] font-bold">
              {[
                { key: 'ALL', label: `Semua (${telegramLogs.length})` },
                {
                  key: 'SENT',
                  label: `Terkirim (${
                    telegramLogs.filter((l) => l.delivery_mode === 'TELEGRAM_API' && l.delivery_status === 'SENT').length
                  })`,
                },
                { key: 'FAILED', label: `Gagal (${telegramLogs.filter((l) => l.delivery_status === 'FAILED').length})` },
                {
                  key: 'SIMULATED',
                  label: `Simulasi (${telegramLogs.filter((l) => l.delivery_mode === 'SIMULATED').length})`,
                },
              ].map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setLogFilter(t.key)}
                  className={`rounded-lg px-2.5 py-1 transition ${
                    logFilter === t.key ? 'bg-sky-600 text-white shadow-2xs' : 'text-slate-600 hover:bg-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {telegramLogs.some((l) => l.delivery_mode === 'SIMULATED' || l.delivery_status === 'FAILED') && (
              <button
                type="button"
                onClick={handleCleanupLogs}
                disabled={cleaningLogs}
                className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] font-bold text-red-700 hover:bg-red-100 disabled:opacity-50"
              >
                <Trash2 className="h-3 w-3" />
                {cleaningLogs ? 'Membersihkan...' : 'Bersihkan Log Simulasi/Gagal'}
              </button>
            )}
          </div>

          <div className="mt-4 space-y-3.5">
            {filteredLogs.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-400">
                Belum ada riwayat notifikasi pada filter ini.
              </div>
            ) : (
              filteredLogs.map((log) => (
                <div
                  key={log.id}
                  className={`rounded-2xl border p-4 text-xs ${
                    log.delivery_status === 'FAILED'
                      ? 'border-red-300 bg-red-50/45'
                      : log.recipient_role === 'KORLAP'
                        ? 'border-amber-200 bg-amber-50/40'
                        : 'border-sky-200 bg-sky-50/30'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-lg px-2.5 py-0.5 text-[10px] font-extrabold ${
                          log.recipient_role === 'KORLAP'
                            ? 'bg-amber-600 text-white'
                            : 'bg-sky-600 text-white'
                        }`}
                      >
                        BOT → {log.recipient_role}
                      </span>
                      <span className="font-bold text-slate-800">{log.event_type.replace(/_/g, ' ')}</span>
                      {log.sto_code && (
                        <span className="rounded-md bg-slate-200 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-700">
                          {log.sto_code}
                        </span>
                      )}
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                          log.delivery_status === 'FAILED'
                            ? 'bg-red-100 text-red-700'
                            : log.delivery_mode === 'SIMULATED'
                              ? 'bg-slate-200 text-slate-700'
                              : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {log.delivery_status === 'FAILED'
                          ? 'GAGAL'
                          : log.delivery_mode === 'SIMULATED'
                            ? 'SIMULASI'
                            : 'TERKIRIM'}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-500">{formatWib(log.created_at)}</span>
                  </div>

                  <pre className="mt-2.5 whitespace-pre-wrap rounded-2xl border border-slate-200 bg-white p-3.5 font-sans text-xs leading-relaxed text-slate-800 shadow-2xs">
                    {log.message_text}
                  </pre>

                  {log.photos && log.photos.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {log.photos.map((p, idx) => (
                        <div key={idx} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                          <img src={p.photo_path} alt={p.label} className="h-24 w-36 object-cover" />
                          <div className="px-2.5 py-1 text-[10px] font-semibold text-slate-600">{p.label}</div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span>Mode: {log.delivery_mode} ({log.delivery_status})</span>
                    <span className={log.delivery_status === 'FAILED' ? 'font-medium text-red-700' : ''}>
                      {log.telegram_response}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Config + Security Audit */}
      <div className="space-y-4 lg:col-span-5">
        <form
          onSubmit={handleSaveSettings}
          className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-2xs sm:p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">Konfigurasi Bot Telegram Real</h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Aktifkan webhook &amp; perintah <code>/start</code>, <code>/id</code>, <code>/status</code>,{' '}
                <code>/sto</code> langsung ke bot Telegram Anda.
              </p>
            </div>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-extrabold ${
                tokenConfigured
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              <Radio className="h-3 w-3" />
              {tokenConfigured
                ? `Aktif ${telegramStatus?.botUsername || ''} (${telegramStatus?.maskedToken})`
                : 'Simulator Lokal'}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div
              className={`rounded-xl border px-3 py-2 text-[11px] ${
                tokenConfigured
                  ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                  : 'border-amber-200 bg-amber-50 text-amber-900'
              }`}
            >
              <div className="font-extrabold">1. Webhook Vercel → Telegram</div>
              <div className="mt-0.5 text-[10px]">
                {tokenConfigured
                  ? diagnostics?.webhookInfo?.url
                    ? 'Aktif (perintah /start & submit real-time)'
                    : 'Token aktif — siap simpan/set webhook'
                  : 'Mode simulator lokal'}
              </div>
            </div>

            <div
              className={`rounded-xl border px-3 py-2 text-[11px] ${
                !bridge?.configured
                  ? 'border-slate-200 bg-slate-50 text-slate-700'
                  : bridgeNeedsAttention
                    ? 'border-red-200 bg-red-50 text-red-900'
                    : 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
              }`}
            >
              <div className="font-extrabold">2. Apps Script 24/7 (Google Sheet)</div>
              <div className="mt-0.5 text-[10px]">
                {!bridge
                  ? 'Memeriksa status bridge...'
                  : !bridge.configured
                    ? 'Webhook Google Sheet belum dipasang'
                    : !bridge.reachable
                      ? `Gagal terhubung (${bridge.lastBridgeError || 'offline'})`
                      : bridge.urlFetchAuthorized === false
                        ? 'Perlu 1x Run otorisasi UrlFetchApp'
                        : bridge.bridgeVersion !== 'v3'
                          ? 'Perlu update ke Code.gs v3 + Run 1x'
                          : !bridge.triggerActive
                            ? 'Trigger 5 menit belum aktif'
                            : 'Aktif & berizin penuh ✓'}
              </div>
            </div>
          </div>

          {bridgeNeedsAttention && (
            <div className="space-y-2 rounded-2xl border border-red-200 bg-red-50/90 p-3 text-[11px] text-red-950">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 font-bold text-red-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>Perlu 1x Otorisasi di Google Apps Script agar Reminder 24/7 Tidak Error</span>
                </div>
                <button
                  type="button"
                  onClick={handleCopyLatestAppsScript}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-red-700 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-red-800"
                >
                  {copiedScript ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copiedScript ? 'Tersalin v3!' : 'Salin Code.gs v3'}
                </button>
              </div>
              <ol className="list-decimal space-y-0.5 pl-4 text-[10px] leading-relaxed text-red-900">
                <li>
                  Klik <strong>Salin Code.gs v3</strong> → buka Google Spreadsheet SIPAS →{' '}
                  <strong>Extensions → Apps Script</strong> → tempel &amp; simpan.
                </li>
                <li>
                  Di toolbar atas editor, pilih fungsi <code>otorisasiDanAktifkan247</code> lalu klik{' '}
                  <strong>Run → Review permissions → Allow</strong> (wajib 1x agar izin <code>UrlFetchApp</code> aktif).
                </li>
                <li>
                  Klik <strong>Deploy → Manage deployments → ikon Edit → New version → Deploy</strong>.
                </li>
              </ol>
            </div>
          )}

          {telegramStatus?.isVercel && !telegramStatus?.hasEnvToken && (
            <div className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <div>
                <strong>Penting untuk Vercel:</strong> Agar bot tetap membalas <code>/start</code> dan mengirim
                notifikasi 24 jam setelah server sleep/restart, pasang juga{' '}
                <code>TELEGRAM_BOT_TOKEN</code>, <code>TELEGRAM_OM_CHAT_ID</code>, dan{' '}
                <code>TELEGRAM_KORLAP_CHAT_ID</code> di <strong>Vercel Settings → Environment Variables</strong>.
              </div>
            </div>
          )}

          <div className="rounded-2xl border border-sky-100 bg-sky-50/70 p-3 text-[11px] leading-relaxed text-sky-950">
            <strong>Cara menghubungkan Bot &amp; dapat Chat ID:</strong>
            <ol className="mt-1 list-decimal space-y-0.5 pl-4">
              <li>
                Tempel <strong>Bot Token</strong> dari <code>@BotFather</code> → klik{' '}
                <strong>Simpan Pengaturan</strong> (otomatis mengaktifkan webhook &amp; daftar perintah).
              </li>
              <li>
                Kirim <code>/start</code> atau <code>/id</code> ke bot (atau masukkan bot ke grup Tim OM / Korlap lalu
                ketik <code>/id</code>) — bot langsung membalas angka <strong>Chat ID</strong>.
              </li>
              <li>Salin Chat ID ke kolom di bawah → klik <strong>Simpan Pengaturan</strong> &amp; <strong>Tes Kirim</strong>.</li>
            </ol>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="block text-[11px] font-bold text-slate-600">Bot Token</label>
              {telegramStatus?.tokenSource === 'DATABASE' && (
                <button
                  type="button"
                  onClick={handleClearToken}
                  disabled={saving}
                  className="inline-flex items-center gap-1 text-[10px] font-bold text-red-600 hover:text-red-700"
                >
                  <Trash2 className="h-3 w-3" /> Hapus Token
                </button>
              )}
            </div>
            <input
              type="password"
              value={botToken}
              onChange={(e) => setBotToken(e.target.value)}
              placeholder={
                tokenConfigured
                  ? `Token aktif (${telegramStatus?.maskedToken}) — isi jika ingin mengganti`
                  : '123456789:ABCdef...'
              }
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-bold text-slate-600">Chat ID Tim OM (Grup / Banyak ID)</label>
              <input
                type="text"
                value={omChatId}
                onChange={(e) => setOmChatId(e.target.value)}
                placeholder="-100... atau pisah koma (id1, id2)"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600">Chat ID Korlap (Grup / Banyak ID)</label>
              <input
                type="text"
                value={korlapChatId}
                onChange={(e) => setKorlapChatId(e.target.value)}
                placeholder="-100... atau pisah koma (id1, id2)"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          </div>
          <p className="text-[10px] text-slate-500">
            Untuk tim berjumlah banyak, masukkan <strong>Chat ID Grup Telegram</strong> (<code>-100...</code>), pisahkan banyak ID dengan tanda koma, atau biarkan petugas klik <code>/start</code> di bot agar otomatis terdaftar di bawah.
          </p>

          <div>
            <label className="block text-[11px] font-bold text-slate-600">
              Interval Reminder Temuan Belum Ditutup (menit)
            </label>
            <input
              type="number"
              min={1}
              max={1440}
              value={findingReminderMins}
              onChange={(e) => setFindingReminderMins(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
            <p className="mt-1 text-[10px] text-slate-500">
              Otomatis mengirim pengingat ulang ke Tim OM &amp; Korlap selama tiket anomali/darurat belum ditutup.
            </p>
          </div>

          {diagnostics?.webhookInfo?.last_error_message && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-700">
              <strong>Info Webhook Telegram:</strong> {diagnostics.webhookInfo.last_error_message}
            </div>
          )}

          {feedback && (
            <div
              className={`flex items-start gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold ${
                feedback.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-700'
              }`}
            >
              {feedback.ok ? <Check className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />}
              <span>{feedback.text}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={handleCheckStatus}
              disabled={checking || saving}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Activity className="h-3.5 w-3.5" /> {checking ? 'Mengecek...' : 'Cek Status Bot'}
            </button>
            <button
              type="button"
              onClick={handleSendTest}
              disabled={testing || saving}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" /> {testing ? 'Mengirim...' : 'Tes Kirim Bot'}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-500 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" /> {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
            </button>
          </div>
        </form>

        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-2xs sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-sky-600" />
              <h3 className="text-sm font-extrabold text-slate-900">
                Penerima Bot Telegram ({subscribers.filter((s) => s.active).length} Aktif)
              </h3>
            </div>
            <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-700">
              Auto via /start
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Setiap petugas atau grup yang mengirim <code>/start</code> / <code>/daftar</code> ke bot otomatis
            terdaftar di sini dan ikut tersinkron ke tab <code>Bot_Subscribers</code> Google Sheet.
          </p>
          <div className="mt-3 max-h-56 space-y-2 overflow-y-auto">
            {subscribers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-[11px] text-slate-400">
                Belum ada user/grup yang mengetik /start ke bot.
              </div>
            ) : (
              subscribers.map((sub) => (
                <div
                  key={sub.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-bold text-slate-900">
                      {sub.display_name || 'Tanpa Nama'}{' '}
                      {sub.username ? <span className="font-normal text-slate-500">@{sub.username}</span> : null}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500">
                      ID: {sub.chat_id} • {sub.chat_type}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleToggleSubscriber(sub)}
                      className={`rounded-lg px-2.5 py-1 text-[10px] font-bold ${
                        sub.active
                          ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                          : 'bg-slate-200 text-slate-600 hover:bg-slate-300'
                      }`}
                    >
                      {sub.active ? 'Aktif' : 'Nonaktif'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSubscriber(sub.id)}
                      title="Hapus penerima"
                      className="rounded-lg border border-red-200 bg-white p-1 text-red-600 hover:bg-red-50"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-2xs sm:p-6">
          <h3 className="text-sm font-extrabold text-slate-900">Audit Keamanan GPS &amp; Anti-Galeri</h3>
          <p className="text-xs text-slate-500">
            Catatan verifikasi GPS, penolakan Fake GPS, dan pemblokiran galeri.
          </p>
          <div className="mt-3 max-h-96 space-y-2.5 overflow-y-auto">
            {securityLogs.length === 0 ? (
              <div className="text-xs text-slate-400">Belum ada catatan keamanan.</div>
            ) : (
              securityLogs.map((s) => (
                <div
                  key={s.id}
                  className={`rounded-2xl border p-3 text-xs ${
                    s.event_type === 'GPS_VERIFIED'
                      ? 'border-emerald-200 bg-emerald-50/40'
                      : 'border-red-200 bg-red-50/50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-extrabold">
                      {s.event_type === 'GPS_VERIFIED' ? (
                        <ShieldCheck className="h-4 w-4 text-emerald-600" />
                      ) : (
                        <ShieldAlert className="h-4 w-4 text-red-600" />
                      )}
                      {s.event_type}
                    </span>
                    <span className="text-[10px] text-slate-500">{formatWib(s.created_at)}</span>
                  </div>
                  <div className="mt-1 text-slate-700">{s.reason}</div>
                  <div className="mt-0.5 text-[10px] text-slate-500">
                    Petugas: {s.officer_name} {s.sto_code ? `• ${s.sto_code}` : ''}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
