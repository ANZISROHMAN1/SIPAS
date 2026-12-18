import React, { useEffect, useState } from 'react';
import { AlertOctagon, Camera, MapPin, Navigation, Send, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import RealtimeCameraModal from './RealtimeCameraModal';
import { createSimulatedFakeGps, createSimulatedValidGps, haversineMeters, requestBrowserGps } from '../utils/gps';

export default function EmergencyModal({ open, onClose, stos, officerDefault, defaultStoCode = '', onCreated }) {
  const [stoId, setStoId] = useState(() => stos[0]?.id || '');
  const [reportedBy, setReportedBy] = useState(officerDefault || 'Petugas Lapangan');

  useEffect(() => {
    if (!open) return;
    if (officerDefault) {
      setReportedBy(officerDefault);
    }
    if (defaultStoCode && defaultStoCode !== 'ALL') {
      const match = stos.find((s) => s.code === defaultStoCode);
      if (match) {
        setStoId(match.id);
        return;
      }
    }
    if (!stoId && stos[0]?.id) {
      setStoId(stos[0].id);
    }
  }, [open, officerDefault, defaultStoCode, stos]);
  const [urgency, setUrgency] = useState('kritis');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [gps, setGps] = useState(null);
  const [gpsMsg, setGpsMsg] = useState('');
  const [gpsRejected, setGpsRejected] = useState(false);
  const [photoDataUrl, setPhotoDataUrl] = useState('');
  const [showCamera, setShowCamera] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const selectedSto = stos.find((s) => Number(s.id) === Number(stoId)) || stos[0];

  const validateGpsLocal = (reading) => {
    if (!selectedSto) return;
    if (reading.isMocked || reading.accuracy <= 0) {
      setGps(null);
      setGpsRejected(true);
      setGpsMsg('Fake GPS terdeteksi (mock location / akurasi 0m). Ditolak!');
      return;
    }
    const dist = haversineMeters(reading.lat, reading.lng, selectedSto.lat, selectedSto.lng);
    if (dist > selectedSto.geofence_radius_m) {
      setGps(null);
      setGpsRejected(true);
      setGpsMsg(`Lokasi di luar radius geofence ${selectedSto.code} (${dist}m > ${selectedSto.geofence_radius_m}m).`);
      return;
    }
    setGps(reading);
    setGpsRejected(false);
    setGpsMsg(`GPS Valid (${dist}m dari ${selectedSto.code})`);
  };

  const handleRealGps = async () => {
    try {
      const r = await requestBrowserGps();
      validateGpsLocal(r);
    } catch (e) {
      setGps(null);
      setGpsRejected(true);
      setGpsMsg(e.message);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!gps) {
      setError('GPS aktif & valid wajib diverifikasi sebelum mengirim Lapor Darurat.');
      return;
    }
    if (!photoDataUrl) {
      setError('Foto kamera real-time wajib diambil (tanpa galeri).');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/emergency', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sto_id: selectedSto.id,
          title,
          description,
          urgency,
          reported_by: reportedBy,
          gps,
          photoDataUrl,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Gagal mengirim Lapor Darurat');
        return;
      }
      setTitle('');
      setDescription('');
      setPhotoDataUrl('');
      setGps(null);
      setGpsMsg('');
      if (onCreated) onCreated(data);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-40 flex items-end justify-center bg-slate-950/70 p-0 backdrop-blur-xs sm:items-center sm:p-4">
        <div className="max-h-[94dvh] w-full overflow-y-auto rounded-t-3xl border border-red-200 bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-h-[92vh] sm:max-w-2xl sm:rounded-2xl sm:pb-0">
          <div className="flex items-center justify-between border-b border-red-100 bg-red-50 px-6 py-4">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-600 text-white">
                <AlertOctagon className="h-5 w-5" />
              </span>
              <div>
                <h3 className="text-base font-bold text-red-950">Lapor Darurat (Kapan Saja)</h3>
                <p className="text-xs text-red-700">
                  Flowchart: Lapor darurat → Laporan ke tim OM (bot Telegram + foto) → Verifikasi &amp; Eskalasi
                </p>
              </div>
            </div>
            <button onClick={onClose} className="rounded-lg p-1.5 text-red-700 hover:bg-red-100">
              <X className="h-5 w-5" />
            </button>
          </div>

          {!selectedSto ? (
            <div className="p-6 text-center text-sm text-slate-600">
              Belum ada data STO. Tambahkan minimal 1 STO di menu <strong>Master STO &amp; Titik</strong> terlebih dahulu sebelum membuat laporan darurat.
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4 p-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">Pilih STO</label>
                <select
                  value={selectedSto?.id || ''}
                  onChange={(e) => {
                    setStoId(Number(e.target.value));
                    setGps(null);
                    setGpsMsg('');
                  }}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                >
                  {stos.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Nama Pelapor</label>
                <input
                  type="text"
                  required
                  value={reportedBy}
                  onChange={(e) => setReportedBy(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700">Judul Kejadian Darurat</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Mis: Genset gagal auto-start / Kebocoran tangki solar"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Tingkat Urgensi</label>
                <select
                  value={urgency}
                  onChange={(e) => setUrgency(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="kritis">Kritis</option>
                  <option value="tinggi">Tinggi</option>
                  <option value="normal">Normal</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">Deskripsi Detail Kejadian</label>
              <textarea
                rows={3}
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Jelaskan kondisi lapangan, indikasi alarm, dan dampak layanan..."
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            {/* GPS Gate */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800">Validasi GPS &amp; Anti-Fake GPS</span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={handleRealGps}
                    className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1.5 text-[11px] font-semibold text-white"
                  >
                    <Navigation className="h-3 w-3" /> Cek GPS Real
                  </button>
                  <button
                    type="button"
                    onClick={() => selectedSto && validateGpsLocal(createSimulatedValidGps(selectedSto))}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800"
                  >
                    <MapPin className="h-3 w-3" /> Simulasi GPS Valid
                  </button>
                  <button
                    type="button"
                    onClick={() => selectedSto && validateGpsLocal(createSimulatedFakeGps(selectedSto))}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-300 bg-red-50 px-2.5 py-1.5 text-[11px] font-semibold text-red-700"
                  >
                    <ShieldAlert className="h-3 w-3" /> Uji Fake GPS
                  </button>
                </div>
              </div>
              {gpsMsg && (
                <div
                  className={`mt-2 flex items-center gap-1.5 text-xs font-medium ${
                    gpsRejected ? 'text-red-700' : 'text-emerald-700'
                  }`}
                >
                  {gpsRejected ? <ShieldAlert className="h-4 w-4" /> : <ShieldCheck className="h-4 w-4" />}
                  {gpsMsg}
                </div>
              )}
            </div>

            {/* Real-time photo */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold text-slate-800">Foto Kondisi Darurat (Kamera Real-Time)</div>
                  <div className="text-[11px] text-slate-500">Tanpa galeri, otomatis watermark waktu &amp; GPS</div>
                </div>
                <button
                  type="button"
                  disabled={!gps}
                  onClick={() => setShowCamera(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-40"
                >
                  <Camera className="h-3.5 w-3.5" /> {photoDataUrl ? 'Foto Ulang' : 'Ambil Foto Darurat'}
                </button>
              </div>
              {photoDataUrl && (
                <img
                  src={photoDataUrl}
                  alt="Foto Darurat"
                  className="mt-3 h-40 w-full rounded-xl border border-slate-200 object-cover"
                />
              )}
            </div>

            {error && <div className="rounded-xl bg-red-50 p-3 text-xs font-medium text-red-700">{error}</div>}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-red-500 disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                {submitting ? 'Mengirim ke Tim OM...' : 'Kirim Lapor Darurat ke Tim OM (Telegram)'}
              </button>
            </div>
            </form>
          )}
        </div>
      </div>

      {selectedSto && (
        <RealtimeCameraModal
          open={showCamera}
          onClose={() => setShowCamera(false)}
          stoCode={selectedSto.code}
          stoName={selectedSto.name}
          stoId={selectedSto.id}
          officerName={reportedBy}
          pointLabel={`DARURAT — ${title || 'Kejadian Lapangan'}`}
          pointType="emergency"
          gps={gps}
          onCapture={({ photoDataUrl: url }) => setPhotoDataUrl(url)}
        />
      )}
    </>
  );
}
