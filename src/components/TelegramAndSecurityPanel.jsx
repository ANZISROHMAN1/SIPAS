import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Check,
  Radio,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { formatWib } from '../utils/format';

export default function TelegramAndSecurityPanel({
  telegramLogs,
  securityLogs,
  settings,
  telegramStatus,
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
  const [feedback, setFeedback] = useState(null); // { ok, text }
  const [diagnostics, setDiagnostics] = useState(null);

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

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Telegram Bot Chat Feed */}
      <div className="space-y-4 lg:col-span-7">
        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-2xs sm:p-6">
          <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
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

          <div className="mt-4 space-y-3.5">
            {telegramLogs.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-400">
                Belum ada riwayat notifikasi Telegram. Kirim pesan tes atau jalankan patroli/Lapor Darurat.
              </div>
            ) : (
              telegramLogs.map((log) => (
                <div
                  key={log.id}
                  className={`rounded-2xl border p-4 text-xs ${
                    log.recipient_role === 'KORLAP'
                      ? 'border-amber-200 bg-amber-50/40'
                      : 'border-sky-200 bg-sky-50/30'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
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
                    <span>{log.telegram_response}</span>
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
              <label className="block text-[11px] font-bold text-slate-600">Chat ID Tim OM</label>
              <input
                type="text"
                value={omChatId}
                onChange={(e) => setOmChatId(e.target.value)}
                placeholder="-100... atau ID pribadi"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600">Chat ID Korlap</label>
              <input
                type="text"
                value={korlapChatId}
                onChange={(e) => setKorlapChatId(e.target.value)}
                placeholder="-100... atau ID pribadi"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          </div>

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
