import React, { useState } from 'react';
import { Bot, Check, Send, ShieldAlert, ShieldCheck } from 'lucide-react';
import { formatWib } from '../utils/format';

export default function TelegramAndSecurityPanel({ telegramLogs, securityLogs, settings, onRefresh }) {
  const [botToken, setBotToken] = useState(settings?.telegram_bot_token || '');
  const [omChatId, setOmChatId] = useState(settings?.telegram_om_chat_id || '');
  const [korlapChatId, setKorlapChatId] = useState(settings?.telegram_korlap_chat_id || '');
  const [savedMsg, setSavedMsg] = useState('');

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        telegram_bot_token: botToken,
        telegram_om_chat_id: omChatId,
        telegram_korlap_chat_id: korlapChatId,
      }),
    });
    setSavedMsg('Konfigurasi Bot Telegram tersimpan.');
    setTimeout(() => setSavedMsg(''), 3000);
    await onRefresh();
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Telegram Bot Chat Feed */}
      <div className="space-y-4 lg:col-span-7">
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-2xs">
          <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-sky-600 text-white">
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
            {telegramLogs.map((log) => (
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

                <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500">
                  <span>Mode: {log.delivery_mode}</span>
                  <span>{log.telegram_response}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Config + Security Audit */}
      <div className="space-y-4 lg:col-span-5">
        <form
          onSubmit={handleSaveSettings}
          className="space-y-3 rounded-3xl border border-slate-200 bg-white p-6 shadow-2xs"
        >
          <h3 className="text-sm font-extrabold text-slate-900">Konfigurasi Bot Telegram Real</h3>
          <p className="text-xs text-slate-500">
            Isi Bot Token &amp; Chat ID untuk push langsung ke Telegram API; kosongkan untuk mode simulator lokal.
          </p>
          <div>
            <label className="block text-[11px] font-bold text-slate-600">Bot Token</label>
            <input
              type="password"
              value={botToken}
              onChange={(e) => setBotToken(e.target.value)}
              placeholder="123456789:ABCdef..."
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-bold text-slate-600">Chat ID Tim OM</label>
              <input
                type="text"
                value={omChatId}
                onChange={(e) => setOmChatId(e.target.value)}
                placeholder="-100..."
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600">Chat ID Korlap</label>
              <input
                type="text"
                value={korlapChatId}
                onChange={(e) => setKorlapChatId(e.target.value)}
                placeholder="-100..."
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          </div>
          <div className="flex items-center justify-between pt-1">
            {savedMsg ? (
              <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                <Check className="h-4 w-4" /> {savedMsg}
              </span>
            ) : (
              <span />
            )}
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-500"
            >
              <Send className="h-3.5 w-3.5" /> Simpan Pengaturan
            </button>
          </div>
        </form>

        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-2xs">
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
