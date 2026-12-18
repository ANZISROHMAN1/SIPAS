import React, { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  BellRing,
  CheckCircle2,
  ClipboardCheck,
  MapPin,
} from 'lucide-react';
import { formatWib } from '../utils/format';

const STAGES = [
  { key: 'LAPORAN_OM', label: '1. Laporan OM' },
  { key: 'VERIFIKASI', label: '2. Verifikasi' },
  { key: 'ESKALASI', label: '3. Eskalasi' },
  { key: 'DITUTUP', label: '4. Ditutup' },
];

export default function OmFindingsBoard({ findings, onRefresh, role, currentUser = null }) {
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [selectedId, setSelectedId] = useState(findings[0]?.id || null);
  const [actor, setActor] = useState(() =>
    currentUser?.full_name ? `${currentUser.unit_name || role} — ${currentUser.full_name}` : 'Tim OM — Rahmat'
  );

  useEffect(() => {
    if (currentUser?.full_name) {
      setActor(`${currentUser.unit_name || role} — ${currentUser.full_name}`);
    }
  }, [currentUser?.full_name, currentUser?.unit_name, role]);
  const [notes, setNotes] = useState('');
  const [escalatedTo, setEscalatedTo] = useState('Tim Power & Genset Regional');
  const [submitting, setSubmitting] = useState(false);
  const [reminding, setReminding] = useState(false);
  const [remindFeedback, setRemindFeedback] = useState('');
  const [error, setError] = useState('');
  const [zoomPhoto, setZoomPhoto] = useState(null);

  const filtered = findings.filter((f) => statusFilter === 'ALL' || f.status === statusFilter);
  const selected = filtered.find((f) => f.id === selectedId) || filtered[0] || null;

  const handleManualRemind = async () => {
    if (!selected) return;
    setError('');
    setRemindFeedback('');
    setReminding(true);
    try {
      const res = await fetch(`/api/findings/${selected.id}/remind`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Gagal mengirim reminder Telegram');
        return;
      }
      setRemindFeedback(`Reminder #${data.reminderCount} terkirim ke Bot Telegram Tim OM & Korlap.`);
      setTimeout(() => setRemindFeedback(''), 5000);
      await onRefresh();
    } finally {
      setReminding(false);
    }
  };

  const runAction = async (action) => {
    if (!selected) return;
    setError('');
    setSubmitting(true);
    try {
      const res = await fetch(`/api/findings/${selected.id}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          actor,
          notes,
          escalated_to: escalatedTo,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Gagal memperbarui status temuan');
        return;
      }
      setNotes('');
      await onRefresh();
    } finally {
      setSubmitting(false);
    }
  };

  const statusPill = (status) => {
    switch (status) {
      case 'LAPORAN_OM':
        return 'bg-orange-100 text-orange-800 border-orange-200';
      case 'VERIFIKASI':
        return 'bg-sky-100 text-sky-800 border-sky-200';
      case 'ESKALASI':
        return 'bg-purple-100 text-purple-800 border-purple-200';
      case 'DITUTUP':
        return 'bg-emerald-100 text-emerald-800 border-emerald-200';
      default:
        return 'bg-slate-100 text-slate-700 border-slate-200';
    }
  };

  return (
    <div className="space-y-4">
      {/* Filter Pills */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap rounded-2xl border border-slate-200 bg-white p-1 text-xs font-semibold shadow-2xs">
          {[
            { key: 'ALL', label: `Semua (${findings.length})` },
            { key: 'LAPORAN_OM', label: `Masuk (${findings.filter((f) => f.status === 'LAPORAN_OM').length})` },
            { key: 'VERIFIKASI', label: `Verifikasi (${findings.filter((f) => f.status === 'VERIFIKASI').length})` },
            { key: 'ESKALASI', label: `Eskalasi (${findings.filter((f) => f.status === 'ESKALASI').length})` },
            { key: 'DITUTUP', label: `Ditutup (${findings.filter((f) => f.status === 'DITUTUP').length})` },
          ].map((tab) => (
            <button
              key={tab.key}
              onClick={() => setStatusFilter(tab.key)}
              className={`rounded-xl px-3 py-1.5 transition ${
                statusFilter === tab.key ? 'bg-sky-600 text-white' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <span className="text-xs text-slate-500">
          PIC Unit:{' '}
          <strong className="text-slate-800">
            {currentUser ? `${currentUser.unit_name} • ${currentUser.full_name}` : role}
          </strong>
        </span>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Findings List */}
        <div className="space-y-3 lg:col-span-5">
          {filtered.length === 0 ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
              Tidak ada temuan pada filter ini.
            </div>
          ) : (
            filtered.map((f) => (
              <button
                key={f.id}
                onClick={() => {
                  setSelectedId(f.id);
                  setError('');
                  setRemindFeedback('');
                }}
                className={`w-full rounded-2xl border p-4 text-left transition ${
                  selected?.id === f.id
                    ? 'border-sky-600 bg-white ring-2 ring-sky-500/20 shadow-md'
                    : 'border-slate-200 bg-white hover:border-slate-300 shadow-2xs'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-xs font-extrabold text-slate-900">{f.code}</span>
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                        f.source === 'lapor_darurat' ? 'bg-red-600 text-white' : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {f.source === 'lapor_darurat' ? 'Darurat' : 'Temuan Slot'}
                    </span>
                  </div>
                  <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${statusPill(f.status)}`}>
                    {f.status.replace('_', ' ')}
                  </span>
                </div>

                <div className="mt-2 text-sm font-bold text-slate-900">{f.title}</div>
                <div className="mt-1 line-clamp-2 text-xs text-slate-600">{f.description}</div>
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span className="font-medium text-slate-600">
                    {f.sto_code} • {f.reported_by}
                  </span>
                  <div className="flex items-center gap-2">
                    {f.status !== 'DITUTUP' && (
                      <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 border border-amber-200">
                        Rem: {f.reminder_count || 0}x
                      </span>
                    )}
                    <span>{formatWib(f.reported_at)}</span>
                  </div>
                </div>
              </button>
            ))
          )}
        </div>

        {/* Selected Workbench */}
        <div className="lg:col-span-7">
          {selected ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-2xs">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-lg bg-sky-700 px-2.5 py-0.5 font-mono text-xs font-bold text-white">
                      {selected.code}
                    </span>
                    <span className="rounded-lg bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                      {selected.sto_code} — {selected.sto_name}
                    </span>
                    <span className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${statusPill(selected.status)}`}>
                      {selected.status === 'DITUTUP' ? 'TEMUAN DITUTUP' : selected.status.replace('_', ' ')}
                    </span>
                    {selected.status !== 'DITUTUP' && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                        <BellRing className="h-3 w-3" /> Reminder: {selected.reminder_count || 0}x
                      </span>
                    )}
                  </div>
                  <h3 className="mt-2.5 text-lg font-extrabold text-slate-900">{selected.title}</h3>
                  <p className="mt-1 text-xs text-slate-500">
                    Pelapor: <strong>{selected.reported_by}</strong> • {formatWib(selected.reported_at)} • Urgensi:{' '}
                    <strong className="uppercase">{selected.urgency}</strong>
                  </p>
                </div>
                {selected.status !== 'DITUTUP' && (
                  <button
                    type="button"
                    disabled={reminding || submitting}
                    onClick={handleManualRemind}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 transition hover:bg-amber-100 disabled:opacity-50"
                  >
                    <BellRing className="h-3.5 w-3.5" />
                    {reminding ? 'Mengirim...' : 'Kirim Reminder Telegram'}
                  </button>
                )}
              </div>
              {remindFeedback && (
                <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
                  {remindFeedback}
                </div>
              )}

              {/* 4-Stage Pipeline */}
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {STAGES.map((st, idx) => {
                  const currentIdx = STAGES.findIndex((x) => x.key === selected.status);
                  const passed = idx <= currentIdx;
                  const isClosedDone = selected.status === 'DITUTUP' && st.key === 'DITUTUP';
                  return (
                    <div
                      key={st.key}
                      className={`rounded-xl border px-3 py-2.5 text-center text-[11px] font-bold ${
                        isClosedDone
                          ? 'border-emerald-500 bg-emerald-600 text-white'
                          : passed
                          ? 'border-sky-300 bg-sky-50 text-sky-900'
                          : 'border-slate-200 bg-slate-50 text-slate-400'
                      }`}
                    >
                      {st.label}
                    </div>
                  );
                })}
              </div>

              <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-700">
                <div className="font-bold text-slate-900">Detail Temuan / Kejadian:</div>
                <p className="mt-1">{selected.description}</p>
                {selected.gps_lat && (
                  <div className="mt-2 flex items-center gap-1.5 font-mono text-[11px] text-slate-500">
                    <MapPin className="h-3.5 w-3.5 text-emerald-600" />
                    GPS: {selected.gps_lat.toFixed(5)}, {selected.gps_lng.toFixed(5)} (±
                    {Math.round(selected.gps_accuracy || 10)}m)
                  </div>
                )}
              </div>

              {selected.photos && selected.photos.length > 0 && (
                <div className="mt-4">
                  <div className="text-xs font-bold text-slate-900">Foto Real-Time Ber-Watermark:</div>
                  <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {selected.photos.map((p, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setZoomPhoto(p)}
                        className="group overflow-hidden rounded-2xl border border-slate-200 text-left transition hover:border-sky-400"
                      >
                        <img
                          src={p.photo_path}
                          alt={p.label}
                          className="aspect-video w-full object-cover transition group-hover:scale-[1.02]"
                        />
                        <div className="bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-700">{p.label}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Audit Trail */}
              <div className="mt-4 space-y-2 text-xs">
                {selected.verified_at && (
                  <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-sky-900">
                    <div className="font-bold">Verifikasi OM ({selected.verified_by})</div>
                    <div className="mt-0.5">{selected.verification_notes}</div>
                  </div>
                )}
                {selected.escalated_at && (
                  <div className="rounded-xl border border-purple-200 bg-purple-50 p-3 text-purple-900">
                    <div className="font-bold">Eskalasi ke: {selected.escalated_to}</div>
                    <div className="mt-0.5">{selected.escalation_notes}</div>
                  </div>
                )}
                {selected.closed_at && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">
                    <div className="font-bold">Temuan Ditutup oleh {selected.closed_by}</div>
                    <div className="mt-0.5">{selected.resolution_notes}</div>
                  </div>
                )}
              </div>

              {selected.status !== 'DITUTUP' && (
                <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                    Aksi Tindak Lanjut Tim OM
                  </h4>
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600">PIC Tim OM</label>
                      <input
                        type="text"
                        value={actor}
                        onChange={(e) => setActor(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600">Tujuan Eskalasi</label>
                      <input
                        type="text"
                        value={escalatedTo}
                        onChange={(e) => setEscalatedTo(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                  <div className="mt-3">
                    <label className="block text-[11px] font-bold text-slate-600">
                      Catatan Verifikasi / Eskalasi / Penutupan
                    </label>
                    <textarea
                      rows={2}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Tuliskan hasil verifikasi, instruksi eskalasi, atau catatan penyelesaian..."
                      className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                  {error && <div className="mt-2 text-xs font-semibold text-red-600">{error}</div>}
                  <div className="mt-3 flex flex-wrap gap-2">
                    {selected.status === 'LAPORAN_OM' && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => runAction('VERIFIKASI')}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-500"
                      >
                        <ClipboardCheck className="h-3.5 w-3.5" /> Verifikasi OM
                      </button>
                    )}
                    {(selected.status === 'LAPORAN_OM' || selected.status === 'VERIFIKASI') && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => runAction('ESKALASI')}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 px-4 py-2 text-xs font-bold text-white hover:bg-purple-500"
                      >
                        <ArrowUpRight className="h-3.5 w-3.5" /> Eskalasi Lapangan
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => runAction('TUTUP')}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Tutup Temuan (Selesai)
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-3xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
              Pilih salah satu temuan di sebelah kiri.
            </div>
          )}
        </div>
      </div>

      {zoomPhoto && (
        <div
          onClick={() => setZoomPhoto(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4"
        >
          <div className="max-w-3xl overflow-hidden rounded-3xl bg-white shadow-2xl">
            <img src={zoomPhoto.photo_path} alt={zoomPhoto.label} className="max-h-[80vh] w-full object-contain" />
            <div className="px-5 py-3 text-xs font-bold text-slate-800">{zoomPhoto.label}</div>
          </div>
        </div>
      )}
    </div>
  );
}
