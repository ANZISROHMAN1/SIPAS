import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  Clock,
  Fuel,
  Info,
  MapPin,
  Navigation,
  Plus,
  Send,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import RealtimeCameraModal from './RealtimeCameraModal';
import { createSimulatedFakeGps, createSimulatedValidGps, requestBrowserGps } from '../utils/gps';
import { getRemainingInfo } from '../utils/format';
import { SHIFT_OPTIONS } from '../utils/shifts';

export default function PatrolFormWizard({
  slotId,
  initialSlot = null,
  initialPoints = [],
  officerDefault,
  onSlotUpdated,
  onBack,
  onSubmitted,
}) {
  const hasInitial = Boolean(initialSlot && Number(initialSlot.id) === Number(slotId));
  const [loading, setLoading] = useState(!hasInitial);
  const [slot, setSlot] = useState(hasInitial ? initialSlot : null);
  const [points, setPoints] = useState(hasInitial ? initialPoints : []);
  const [officerName, setOfficerName] = useState(
    officerDefault || (hasInitial ? initialSlot?.officer_name : '') || ''
  );

  useEffect(() => {
    if (officerDefault) {
      setOfficerName((prev) => (!prev || prev === 'Petugas Lapangan' ? officerDefault : prev));
    }
  }, [officerDefault]);
  const [currentStep, setCurrentStep] = useState(1);

  // Step 1: GPS state
  const [gps, setGps] = useState(null);
  const [gpsChecking, setGpsChecking] = useState(false);
  const [gpsStatus, setGpsStatus] = useState({ state: 'idle', message: '', distanceMeters: null });

  // Step 2: Grounding items keyed by point.id
  const [groundingState, setGroundingState] = useState(() => {
    const init = {};
    for (const pt of hasInitial ? initialPoints : []) {
      init[pt.id] = { status: 'ada', notes: '', photoDataUrl: '', captured_at: '' };
    }
    return init;
  });
  const shiftSeqRef = useRef(0);
  const pendingShiftLabelRef = useRef(null);
  const persistedShiftLabelRef = useRef(hasInitial ? initialSlot?.slot_label || '' : '');
  const [showAddPoint, setShowAddPoint] = useState(false);
  const [newPointType, setNewPointType] = useState('IGB');
  const [newPointRoom, setNewPointRoom] = useState('');
  const [newPointName, setNewPointName] = useState('');
  const [addingPoint, setAddingPoint] = useState(false);

  // Step 3: Solar harian & bulanan
  const [solarHarian, setSolarHarian] = useState({ status: 'ada', notes: '', photoDataUrl: '', captured_at: '' });
  const [solarBulanan, setSolarBulanan] = useState({ status: 'ada', notes: '', photoDataUrl: '', captured_at: '' });
  const [reportNotes, setReportNotes] = useState('');

  // Camera modal target
  const [cameraTarget, setCameraTarget] = useState(null);

  // Submission & outcome
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [outcome, setOutcome] = useState(null);
  const [nowMs, setNowMs] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const loadSlot = async () => {
    if (!hasInitial) setLoading(true);
    try {
      const res = await fetch(`/api/slots/${slotId}`);
      const data = await res.json();
      if (data.slot) {
        persistedShiftLabelRef.current = data.slot.slot_label;
        setSlot((prev) => {
          const pendingLabel = pendingShiftLabelRef.current;
          if (pendingLabel && prev && Number(prev.id) === Number(data.slot.id)) {
            return { ...data.slot, slot_label: pendingLabel };
          }
          return data.slot;
        });
      }
      setPoints(data.points || []);
      setOfficerName((prev) => prev || officerDefault || data.slot?.officer_name || 'Petugas Lapangan');
      setGroundingState((prev) => {
        const next = { ...prev };
        for (const pt of data.points || []) {
          if (!next[pt.id]) {
            next[pt.id] = { status: 'ada', notes: '', photoDataUrl: '', captured_at: '' };
          }
        }
        return next;
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    pendingShiftLabelRef.current = null;
    if (slotId) loadSlot();
  }, [slotId]);

  const handleSelectShift = async (newLabel) => {
    if (!slot || slot.status !== 'OPEN' || slot.slot_label === newLabel) return;
    const seq = ++shiftSeqRef.current;
    const fallbackLabel = persistedShiftLabelRef.current || slot.slot_label;
    pendingShiftLabelRef.current = newLabel;
    setSubmitError('');
    setSlot((prev) => (prev ? { ...prev, slot_label: newLabel } : prev));
    onSlotUpdated?.({ id: slot.id, slot_label: newLabel });

    try {
      const res = await fetch(`/api/slots/${slotId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slot_label: newLabel }),
      });
      const data = await res.json();
      if (seq !== shiftSeqRef.current) return;
      pendingShiftLabelRef.current = null;
      if (res.ok && data.slot) {
        persistedShiftLabelRef.current = data.slot.slot_label;
        setSlot(data.slot);
        onSlotUpdated?.(data.slot);
      } else {
        setSlot((prev) => (prev ? { ...prev, slot_label: fallbackLabel } : prev));
        onSlotUpdated?.({ id: slot.id, slot_label: fallbackLabel });
      }
    } catch {
      if (seq !== shiftSeqRef.current) return;
      pendingShiftLabelRef.current = null;
      setSlot((prev) => (prev ? { ...prev, slot_label: fallbackLabel } : prev));
      onSlotUpdated?.({ id: slot.id, slot_label: fallbackLabel });
    }
  };

  const remaining = useMemo(
    () => getRemainingInfo(slot?.deadline_at, nowMs, slot?.opened_at),
    [slot?.deadline_at, slot?.opened_at, nowMs]
  );

  const verifyGpsOnServer = async (reading) => {
    setGpsChecking(true);
    setSubmitError('');
    try {
      const res = await fetch(`/api/slots/${slotId}/validate-gps`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...reading, officer_name: officerName }),
      });
      const data = await res.json();
      if (!res.ok || !data.valid) {
        setGps(null);
        setGpsStatus({
          state: 'rejected',
          message: (data.reasons || [data.message || 'Fake GPS ditolak']).join(' • '),
          distanceMeters: data.distanceMeters ?? null,
        });
        return;
      }
      setGps(reading);
      setGpsStatus({
        state: 'verified',
        message: `GPS Aktif & Terverifikasi (${data.distanceMeters}m dari pusat ${data.stoCode}, batas ${data.geofenceRadiusM}m)`,
        distanceMeters: data.distanceMeters,
      });
    } catch (err) {
      setGps(null);
      setGpsStatus({ state: 'inactive', message: err.message, distanceMeters: null });
    } finally {
      setGpsChecking(false);
    }
  };

  const handleRealGpsCheck = async () => {
    setGpsChecking(true);
    try {
      const reading = await requestBrowserGps();
      await verifyGpsOnServer(reading);
    } catch (err) {
      setGps(null);
      setGpsChecking(false);
      setGpsStatus({ state: 'inactive', message: err.message, distanceMeters: null });
    }
  };

  const handleSimValidGps = async () => {
    if (!slot) return;
    const reading = createSimulatedValidGps({ lat: slot.sto_lat, lng: slot.sto_lng });
    await verifyGpsOnServer(reading);
  };

  const handleSimFakeGps = async () => {
    if (!slot) return;
    const reading = createSimulatedFakeGps({ lat: slot.sto_lat, lng: slot.sto_lng });
    await verifyGpsOnServer(reading);
  };

  const handleAddReferencePoint = async (e) => {
    e.preventDefault();
    if (!newPointRoom.trim()) return;
    setAddingPoint(true);
    try {
      const res = await fetch(`/api/stos/${slot.sto_id}/points`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: newPointType,
          name: newPointName.trim() || `${newPointType.toUpperCase()} — ${newPointRoom.trim()}`,
          location_room: newPointRoom.trim(),
          created_by: officerName || 'Petugas',
        }),
      });
      const data = await res.json();
      if (res.ok && data.point) {
        setPoints((prev) => [...prev, data.point]);
        setGroundingState((prev) => ({
          ...prev,
          [data.point.id]: { status: 'ada', notes: '', photoDataUrl: '', captured_at: '' },
        }));
        setNewPointRoom('');
        setNewPointName('');
        setShowAddPoint(false);
      }
    } finally {
      setAddingPoint(false);
    }
  };

  const groundingCapturedCount = points.filter((p) => Boolean(groundingState[p.id]?.photoDataUrl)).length;
  const allGroundingCaptured = points.length > 0 && groundingCapturedCount === points.length;
  const solarReady = Boolean(solarHarian.photoDataUrl) && (!slot?.has_monthly_tank || Boolean(solarBulanan.photoDataUrl));

  const detectedAnomalies = useMemo(() => {
    const list = [];
    for (const pt of points) {
      const st = groundingState[pt.id];
      if (st?.status === 'tidak_ada') {
        list.push(`${pt.name} (${pt.type.toUpperCase()}): ${st.notes || 'Status Tidak Ada'}`);
      }
    }
    if (solarHarian.status === 'tidak_ada') {
      list.push(`Solar Harian (Selang): ${solarHarian.notes || 'Anomali'}`);
    }
    if (slot?.has_monthly_tank && solarBulanan.status === 'tidak_ada') {
      list.push(`Solar Bulanan (Selang): ${solarBulanan.notes || 'Anomali'}`);
    }
    return list;
  }, [points, groundingState, solarHarian, solarBulanan, slot?.has_monthly_tank]);

  const anomalyGroundingPoints = useMemo(
    () => points.filter((pt) => groundingState[pt.id]?.status === 'tidak_ada'),
    [points, groundingState]
  );

  const missingNotePoints = useMemo(
    () => anomalyGroundingPoints.filter((pt) => !(groundingState[pt.id]?.notes || '').trim()),
    [anomalyGroundingPoints, groundingState]
  );

  const handleSubmit = async () => {
    setSubmitError('');
    if (!gps || gpsStatus.state !== 'verified') {
      setSubmitError('GPS harus aktif dan terverifikasi terlebih dahulu!');
      setCurrentStep(1);
      return;
    }
    if (!allGroundingCaptured) {
      setSubmitError('Semua titik grounding STO wajib memiliki foto kamera real-time.');
      setCurrentStep(2);
      return;
    }
    if (missingNotePoints.length > 0) {
      setSubmitError(
        `Catatan anomali wajib diisi untuk: ${missingNotePoints.map((p) => p.name).join(', ')}`
      );
      return;
    }
    if (!solarHarian.photoDataUrl || (slot.has_monthly_tank && !solarBulanan.photoDataUrl)) {
      setSubmitError('Foto selang solar wajib diambil lengkap.');
      setCurrentStep(3);
      return;
    }

    setSubmitting(true);
    try {
      const groundingItems = points.map((pt) => ({
        point_id: pt.id,
        point_type: pt.type,
        point_name: pt.name,
        location_room: pt.location_room,
        status: groundingState[pt.id]?.status || 'ada',
        notes: groundingState[pt.id]?.notes || '',
        photoDataUrl: groundingState[pt.id]?.photoDataUrl,
        captured_at: groundingState[pt.id]?.captured_at,
      }));

      const res = await fetch(`/api/slots/${slotId}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          officer_name: officerName,
          gps,
          groundingItems,
          solarHarian,
          solarBulanan: slot.has_monthly_tank ? solarBulanan : null,
          notes: reportNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSubmitError(data.error || 'Gagal mengirim laporan');
        return;
      }
      setOutcome(data);
      if (onSubmitted) onSubmitted(data);
    } catch (err) {
      setSubmitError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-3xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
        Memuat daftar titik STO dan konfigurasi slot...
      </div>
    );
  }

  if (!slot) {
    return (
      <div className="rounded-3xl border border-slate-200 bg-white p-8 text-center">
        <p className="text-sm text-slate-600">Slot patroli tidak ditemukan.</p>
        <button onClick={onBack} className="mt-4 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white">
          Kembali ke Dashboard
        </button>
      </div>
    );
  }

  if (outcome) {
    return (
      <div className="mx-auto max-w-2xl rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="flex flex-col items-center text-center">
          {outcome.hasAnomaly ? (
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-orange-100 text-orange-600">
              <Send className="h-8 w-8" />
            </div>
          ) : (
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-600">
              <CheckCircle2 className="h-8 w-8" />
            </div>
          )}

          <h2 className="mt-4 text-xl font-extrabold text-slate-900">
            {outcome.hasAnomaly
              ? 'Anomali Terdeteksi — Terkirim ke Bot Telegram & Tim OM'
              : 'Simpan, Slot Hijau — Patroli Selesai'}
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            {outcome.hasAnomaly
              ? `Laporan ${slot.sto_code} (${slot.slot_label}) berhasil disubmit dengan ${outcome.anomalies.length} temuan. Ringkasan + foto ber-watermark dikirim ke Bot Telegram Tim OM (${outcome.finding?.code}).`
              : `Laporan ${slot.sto_code} (${slot.slot_label}) disubmit tepat waktu tanpa anomali. Status slot berubah menjadi HIJAU.`}
          </p>

          {outcome.hasAnomaly && (
            <div className="mt-5 w-full rounded-2xl border border-orange-200 bg-orange-50 p-4 text-left text-xs text-orange-900">
              <div className="font-bold">Ringkasan Anomali Terkirim ke Tim OM:</div>
              <ul className="mt-1.5 list-disc space-y-1 pl-4">
                {outcome.anomalies.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            </div>
          )}

          <button
            onClick={onBack}
            className="mt-6 rounded-xl bg-sky-600 px-6 py-3 text-sm font-bold text-white hover:bg-sky-500"
          >
            Kembali ke Monitor Shift &amp; Slot
          </button>
        </div>
      </div>
    );
  }

  const isClosed = slot.status !== 'OPEN';

  const steps = [
    { id: 1, title: 'Verifikasi GPS', subtitle: 'Anti-Fake GPS & Geofence', done: gpsStatus.state === 'verified' },
    {
      id: 2,
      title: 'Grounding STO',
      subtitle: `${groundingCapturedCount}/${points.length} Titik Foto`,
      done: allGroundingCaptured,
    },
    {
      id: 3,
      title: 'Solar Harian & Bln',
      subtitle: slot.has_monthly_tank ? '2 Selang Wajib' : '1 Selang Wajib',
      done: solarReady,
    },
    {
      id: 4,
      title: 'Review & Submit',
      subtitle: detectedAnomalies.length > 0 ? 'Anomali → Telegram' : 'Simpan Slot Hijau',
      done: false,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
          >
            <ArrowLeft className="h-4 w-4" /> Kembali
          </button>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-lg bg-sky-700 px-2.5 py-0.5 font-mono text-xs font-bold text-white">
                {slot.sto_code}
              </span>
              <h2 className="text-base font-extrabold text-slate-900 sm:text-lg">
                {slot.sto_name} — {slot.slot_label}
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Shift: <strong className="text-slate-700">{slot.operation_mode}</strong> • Tangki Bulanan:{' '}
              <strong className="text-slate-700">{slot.has_monthly_tank ? 'Ya' : 'Tidak'}</strong> • Radius:{' '}
              {slot.geofence_radius_m}m
            </p>
            {slot.status === 'OPEN' && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold text-slate-500">Pilih Jam Shift:</span>
                {SHIFT_OPTIONS.map((opt) => {
                  const isActive = slot.slot_label === opt.label;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => handleSelectShift(opt.label)}
                      className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition active:scale-[0.97] ${
                        isActive
                          ? 'bg-sky-600 text-white shadow-2xs'
                          : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-sky-300 hover:bg-sky-50'
                      }`}
                    >
                      {opt.shortLabel} ({opt.tag})
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className={`flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-bold tabular-nums ${slot.status === 'TERLEWAT' || remaining.expired
                ? 'border-red-200 bg-red-50 text-red-700'
                : remaining.scheduled
                  ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                  : remaining.minutesLeft <= 15
                    ? 'border-amber-200 bg-amber-50 text-amber-800'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-700'
              }`}
          >
            <Clock className="h-4 w-4" />
            <span>
              {slot.status === 'OPEN'
                ? remaining.scheduled
                  ? `Terjadwal (${remaining.text} • ${remaining.countdownText})`
                  : `SLA 1 Jam: ${remaining.text}`
                : `Status: ${slot.status}`}
            </span>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-600">
            Reminder: <strong className="text-slate-900">{slot.reminder_count}/2</strong>
          </div>
        </div>
      </div>

      {/* 4-Step Interactive Wizard Bar */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {steps.map((st) => {
          const isCurrent = currentStep === st.id;
          return (
            <button
              key={st.id}
              type="button"
              onClick={() => setCurrentStep(st.id)}
              className={`flex items-center gap-3 rounded-2xl border p-3.5 text-left transition ${isCurrent
                  ? 'border-sky-600 bg-sky-600 text-white shadow-md'
                  : st.done
                    ? 'border-emerald-300 bg-emerald-50/70 text-emerald-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                }`}
            >
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-extrabold ${isCurrent
                    ? 'bg-white text-sky-700'
                    : st.done
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-100 text-slate-600'
                  }`}
              >
                {st.done && !isCurrent ? '✓' : st.id}
              </span>
              <div className="min-w-0">
                <div className="truncate text-xs font-bold">{st.title}</div>
                <div className={`truncate text-[10px] ${isCurrent ? 'text-cyan-200' : 'opacity-75'}`}>{st.subtitle}</div>
              </div>
            </button>
          );
        })}
      </div>

      {isClosed && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm font-medium text-amber-900">
          Slot ini sudah berstatus <strong>{slot.status}</strong> dan tidak dapat disubmit ulang.
        </div>
      )}

      {/* Main Step Workspace + Compact Rules Rail */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8">
          {/* STEP 1: GPS & ANTI-FAKE GPS */}
          {currentStep === 1 && (
            <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
                <div>
                  <span className="rounded-md bg-sky-50 px-2 py-0.5 text-[10px] font-bold uppercase text-sky-700">
                    Langkah 1 dari 4
                  </span>
                  <h3 className="mt-1 text-base font-extrabold text-slate-900">
                    Verifikasi GPS Aktif &amp; Anti-Fake GPS
                  </h3>
                  <p className="text-xs text-slate-500">
                    GPS harus aktif dan berada dalam radius {slot.geofence_radius_m}m dari {slot.sto_code}. Fake GPS otomatis ditolak.
                  </p>
                </div>
                {gpsStatus.state === 'verified' ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">
                    <ShieldCheck className="h-4 w-4" /> GPS Terverifikasi
                  </span>
                ) : gpsStatus.state === 'rejected' ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-red-100 px-3 py-1 text-xs font-bold text-red-700">
                    <ShieldAlert className="h-4 w-4" /> Fake GPS Ditolak
                  </span>
                ) : null}
              </div>

              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700">Nama Petugas Patroli</label>
                  <input
                    type="text"
                    value={officerName}
                    onChange={(e) => setOfficerName(e.target.value)}
                    disabled={isClosed}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-medium focus:border-sky-500 focus:outline-none"
                    placeholder="Nama lengkap petugas"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700">Titik Pusat STO ({slot.sto_code})</label>
                  <div className="mt-1.5 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 font-mono text-xs text-slate-600">
                    <MapPin className="h-4 w-4 text-sky-600" />
                    {slot.sto_lat.toFixed(5)}, {slot.sto_lng.toFixed(5)} (±{slot.geofence_radius_m}m)
                  </div>
                </div>
              </div>

              <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
                <button
                  type="button"
                  disabled={gpsChecking || isClosed}
                  onClick={handleRealGpsCheck}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-sky-500 disabled:opacity-50 sm:w-auto"
                >
                  <Navigation className="h-4 w-4" />
                  {gpsChecking ? 'Mengecek GPS...' : 'Cek GPS Perangkat (Real)'}
                </button>
                <button
                  type="button"
                  disabled={gpsChecking || isClosed}
                  onClick={handleSimValidGps}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 sm:w-auto"
                >
                  <MapPin className="h-4 w-4" />
                  Simulasi GPS Valid (Area {slot.sto_code})
                </button>
                <button
                  type="button"
                  disabled={gpsChecking || isClosed}
                  onClick={handleSimFakeGps}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-2.5 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-50 sm:w-auto"
                >
                  <ShieldAlert className="h-4 w-4" />
                  Uji Tolak Fake GPS
                </button>
              </div>

              {gpsStatus.message && (
                <div
                  className={`mt-4 rounded-2xl border p-4 text-xs font-semibold ${gpsStatus.state === 'verified'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : gpsStatus.state === 'rejected'
                        ? 'border-red-300 bg-red-50 text-red-800'
                        : 'border-amber-300 bg-amber-50 text-amber-900'
                    }`}
                >
                  {gpsStatus.message}
                </div>
              )}

              <div className="mt-6 flex justify-end border-t border-slate-100 pt-4">
                <button
                  type="button"
                  disabled={gpsStatus.state !== 'verified'}
                  onClick={() => setCurrentStep(2)}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-5 py-2.5 text-xs font-bold text-white transition hover:bg-sky-500 disabled:opacity-40 sm:w-auto"
                >
                  Lanjut ke Grounding STO <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </section>
          )}

          {/* STEP 2: GROUNDING STO */}
          {currentStep === 2 && (
            <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <span className="rounded-md bg-sky-50 px-2 py-0.5 text-[10px] font-bold uppercase text-sky-700">
                    Langkah 2 dari 4
                  </span>
                  <h3 className="mt-1 text-base font-extrabold text-slate-900">
                    Input Grounding STO (Sumur, EGB, IGB + Titik Tersimpan)
                  </h3>
                  <p className="text-xs text-slate-500">
                    {points.length} titik dimuat. Ambil foto kamera real-time &amp; pilih status Ada / Tidak ada.
                  </p>
                </div>

                <button
                  type="button"
                  disabled={isClosed || gpsStatus.state !== 'verified'}
                  onClick={() => setShowAddPoint((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-sky-300 bg-sky-50 px-3.5 py-2 text-xs font-bold text-sky-800 hover:bg-sky-100 disabled:opacity-40"
                >
                  <Plus className="h-4 w-4" /> Ada Titik Baru / Terlewat?
                </button>
              </div>

              {gpsStatus.state !== 'verified' && (
                <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-900">
                  Verifikasi GPS di Langkah 1 terlebih dahulu sebelum membuka kamera real-time.
                </div>
              )}

              {showAddPoint && (
                <form
                  onSubmit={handleAddReferencePoint}
                  className="mt-4 rounded-2xl border border-sky-200 bg-sky-50/70 p-4"
                >
                  <div className="text-xs font-bold text-sky-900">
                    Tambah Titik Baru (Otomatis disimpan jadi referensi {slot.sto_code})
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700">Tipe Grounding</label>
                      <select
                        value={newPointType}
                        onChange={(e) => setNewPointType(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                      >
                        <option value="sumur">Sumur</option>
                        <option value="EGB">EGB</option>
                        <option value="IGB">IGB</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700">Ruang / Posisi *</label>
                      <input
                        type="text"
                        required
                        value={newPointRoom}
                        onChange={(e) => setNewPointRoom(e.target.value)}
                        placeholder="Mis: Ruang Baterai Lt. 2"
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700">Label (Opsional)</label>
                      <input
                        type="text"
                        value={newPointName}
                        onChange={(e) => setNewPointName(e.target.value)}
                        placeholder="Otomatis jika kosong"
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                  <div className="mt-3 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddPoint(false)}
                      className="rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-600"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={addingPoint}
                      className="rounded-xl bg-sky-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-sky-500"
                    >
                      {addingPoint ? 'Menyimpan...' : 'Simpan Jadi Referensi'}
                    </button>
                  </div>
                </form>
              )}

              <div className="mt-4 space-y-3.5">
                {points.map((pt) => {
                  const state = groundingState[pt.id] || { status: 'ada', notes: '', photoDataUrl: '' };
                  const typeTone =
                    pt.type === 'sumur'
                      ? 'bg-amber-100 text-amber-800'
                      : pt.type === 'EGB'
                        ? 'bg-indigo-100 text-indigo-800'
                        : 'bg-cyan-100 text-cyan-800';

                  return (
                    <div
                      key={pt.id}
                      className={`rounded-2xl border p-4 transition ${state.status === 'tidak_ada'
                          ? 'border-orange-300 bg-orange-50/40'
                          : state.photoDataUrl
                            ? 'border-emerald-200 bg-emerald-50/20'
                            : 'border-slate-200 bg-slate-50/40'
                        }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase ${typeTone}`}>
                              {pt.type}
                            </span>
                            <span className="text-sm font-bold text-slate-900">{pt.name}</span>
                            {!pt.is_default && (
                              <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800">
                                Referensi Tambahan
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500">Ruang/Posisi: {pt.location_room}</div>
                        </div>

                        <button
                          type="button"
                          disabled={isClosed || gpsStatus.state !== 'verified'}
                          onClick={() =>
                            setCameraTarget({
                              kind: 'grounding',
                              pointId: pt.id,
                              pointLabel: `${pt.name} (${pt.location_room})`,
                              pointType: pt.type,
                            })
                          }
                          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition disabled:opacity-40 ${state.photoDataUrl
                              ? 'border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                              : 'bg-sky-600 text-white hover:bg-sky-500'
                            }`}
                        >
                          <Camera className="h-3.5 w-3.5" />
                          {state.photoDataUrl ? 'Ambil Ulang Foto' : 'Buka Kamera Real-Time'}
                        </button>
                      </div>

                      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-12">
                        <div className="sm:col-span-5">
                          {state.photoDataUrl ? (
                            <img
                              src={state.photoDataUrl}
                              alt={pt.name}
                              className="aspect-video w-full rounded-xl border border-slate-200 object-cover"
                            />
                          ) : (
                            <div className="flex aspect-video items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-3 text-center text-[11px] text-slate-400">
                              Belum ada foto real-time ber-watermark
                            </div>
                          )}
                        </div>
                        <div className="flex flex-col justify-between space-y-2 sm:col-span-7">
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              disabled={isClosed}
                              onClick={() =>
                                setGroundingState((p) => ({ ...p, [pt.id]: { ...p[pt.id], status: 'ada' } }))
                              }
                              className={`rounded-xl border py-2 text-xs font-bold transition ${state.status === 'ada'
                                  ? 'border-emerald-600 bg-emerald-600 text-white'
                                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                }`}
                            >
                              Ada (Normal)
                            </button>
                            <button
                              type="button"
                              disabled={isClosed}
                              onClick={() =>
                                setGroundingState((p) => ({ ...p, [pt.id]: { ...p[pt.id], status: 'tidak_ada' } }))
                              }
                              className={`rounded-xl border py-2 text-xs font-bold transition ${state.status === 'tidak_ada'
                                  ? 'border-red-600 bg-red-600 text-white'
                                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                }`}
                            >
                              Tidak Ada / Anomali
                            </button>
                          </div>
                          <input
                            type="text"
                            disabled={isClosed}
                            value={state.notes}
                            onChange={(e) =>
                              setGroundingState((p) => ({ ...p, [pt.id]: { ...p[pt.id], notes: e.target.value } }))
                            }
                            placeholder={
                              state.status === 'tidak_ada'
                                ? 'Wajib jelaskan kondisi anomali untuk Tim OM...'
                                : 'Catatan pemeriksaan (opsional)...'
                            }
                            className={`w-full rounded-xl border px-3 py-2 text-xs focus:outline-none ${
                              state.status === 'tidak_ada' && !state.notes.trim()
                                ? 'border-red-400 bg-red-50/40 ring-1 ring-red-200 focus:border-red-500'
                                : 'border-slate-300 bg-white focus:border-sky-500'
                            }`}
                          />
                          {state.status === 'tidak_ada' && !state.notes.trim() && (
                            <p className="text-[11px] font-semibold text-red-600">
                              * Catatan anomali wajib diisi sebelum submit.
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mt-6 flex items-center justify-between border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setCurrentStep(1)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-4 py-2.5 text-xs font-bold text-slate-700"
                >
                  <ArrowLeft className="h-4 w-4" /> Kembali
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentStep(3)}
                  className="inline-flex items-center gap-2 rounded-xl bg-sky-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-sky-500"
                >
                  Lanjut ke Solar <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </section>
          )}

          {/* STEP 3: SOLAR HARIAN & BULANAN */}
          {currentStep === 3 && (
            <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-2xs space-y-5">
              <div className="border-b border-slate-100 pb-4">
                <span className="rounded-md bg-sky-50 px-2 py-0.5 text-[10px] font-bold uppercase text-sky-700">
                  Langkah 3 dari 4
                </span>
                <h3 className="mt-1 text-base font-extrabold text-slate-900">
                  Input Solar Harian &amp; Tangki Bulanan
                </h3>
                <p className="text-xs text-slate-500">
                  Foto selang solar harian wajib. Cabang solar bulanan aktif otomatis jika STO memiliki tangki bulanan.
                </p>
              </div>

              {/* Solar Harian */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                      <Fuel className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="text-sm font-bold text-slate-900">Input Solar Harian — Foto Selang (Wajib)</div>
                      <div className="text-[11px] text-slate-500">Kamera real-time tanpa galeri</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isClosed || gpsStatus.state !== 'verified'}
                    onClick={() =>
                      setCameraTarget({
                        kind: 'solar_harian',
                        pointLabel: 'Solar Harian — Selang Tangki',
                        pointType: 'solar_harian',
                      })
                    }
                    className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-40 ${solarHarian.photoDataUrl
                        ? 'border border-emerald-300 bg-emerald-50 text-emerald-800'
                        : 'bg-sky-600 text-white'
                      }`}
                  >
                    <Camera className="h-3.5 w-3.5" />
                    {solarHarian.photoDataUrl ? 'Ambil Ulang Foto' : 'Foto Selang Harian'}
                  </button>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-5">
                    {solarHarian.photoDataUrl ? (
                      <img
                        src={solarHarian.photoDataUrl}
                        alt="Solar Harian"
                        className="aspect-video w-full rounded-xl border border-slate-200 object-cover"
                      />
                    ) : (
                      <div className="flex aspect-video items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white text-[11px] text-slate-400">
                        Foto selang tangki harian wajib diambil
                      </div>
                    )}
                  </div>
                  <div className="space-y-2.5 sm:col-span-7">
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={isClosed}
                        onClick={() => setSolarHarian((p) => ({ ...p, status: 'ada' }))}
                        className={`rounded-xl border py-2 text-xs font-bold ${solarHarian.status === 'ada'
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : 'border-slate-300 bg-white text-slate-700'
                          }`}
                      >
                        Ada / Normal
                      </button>
                      <button
                        type="button"
                        disabled={isClosed}
                        onClick={() => setSolarHarian((p) => ({ ...p, status: 'tidak_ada' }))}
                        className={`rounded-xl border py-2 text-xs font-bold ${solarHarian.status === 'tidak_ada'
                            ? 'border-red-600 bg-red-600 text-white'
                            : 'border-slate-300 bg-white text-slate-700'
                          }`}
                      >
                        Tidak Ada / Anomali
                      </button>
                    </div>
                    <input
                      type="text"
                      disabled={isClosed}
                      value={solarHarian.notes}
                      onChange={(e) => setSolarHarian((p) => ({ ...p, notes: e.target.value }))}
                      placeholder="Catatan kondisi selang & solar harian..."
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                </div>
              </div>

              {/* Decision Branch: STO punya tangki bulanan? */}
              {slot.has_monthly_tank ? (
                <div className="rounded-2xl border border-cyan-200 bg-cyan-50/40 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="inline-block rounded-md bg-cyan-100 px-2 py-0.5 text-[10px] font-extrabold text-cyan-800">
                        FLOWCHART: STO PUNYA TANGKI BULANAN = YA
                      </span>
                      <div className="mt-1 text-sm font-bold text-slate-900">
                        Input Solar Bulanan — Foto Selang (Wajib)
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isClosed || gpsStatus.state !== 'verified'}
                      onClick={() =>
                        setCameraTarget({
                          kind: 'solar_bulanan',
                          pointLabel: 'Solar Bulanan — Selang Tangki',
                          pointType: 'solar_bulanan',
                        })
                      }
                      className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-40 ${solarBulanan.photoDataUrl
                          ? 'border border-emerald-300 bg-emerald-50 text-emerald-800'
                          : 'bg-sky-600 text-white'
                        }`}
                    >
                      <Camera className="h-3.5 w-3.5" />
                      {solarBulanan.photoDataUrl ? 'Ambil Ulang Foto' : 'Foto Selang Bulanan'}
                    </button>
                  </div>

                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-12">
                    <div className="sm:col-span-5">
                      {solarBulanan.photoDataUrl ? (
                        <img
                          src={solarBulanan.photoDataUrl}
                          alt="Solar Bulanan"
                          className="aspect-video w-full rounded-xl border border-slate-200 object-cover"
                        />
                      ) : (
                        <div className="flex aspect-video items-center justify-center rounded-xl border border-dashed border-cyan-300 bg-white text-[11px] text-slate-400">
                          Foto selang tangki bulanan wajib
                        </div>
                      )}
                    </div>
                    <div className="space-y-2.5 sm:col-span-7">
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={isClosed}
                          onClick={() => setSolarBulanan((p) => ({ ...p, status: 'ada' }))}
                          className={`rounded-xl border py-2 text-xs font-bold ${solarBulanan.status === 'ada'
                              ? 'border-emerald-600 bg-emerald-600 text-white'
                              : 'border-slate-300 bg-white text-slate-700'
                            }`}
                        >
                          Ada / Normal
                        </button>
                        <button
                          type="button"
                          disabled={isClosed}
                          onClick={() => setSolarBulanan((p) => ({ ...p, status: 'tidak_ada' }))}
                          className={`rounded-xl border py-2 text-xs font-bold ${solarBulanan.status === 'tidak_ada'
                              ? 'border-red-600 bg-red-600 text-white'
                              : 'border-slate-300 bg-white text-slate-700'
                            }`}
                        >
                          Tidak Ada / Anomali
                        </button>
                      </div>
                      <input
                        type="text"
                        disabled={isClosed}
                        value={solarBulanan.notes}
                        onChange={(e) => setSolarBulanan((p) => ({ ...p, notes: e.target.value }))}
                        placeholder="Catatan kondisi selang & tangki solar bulanan..."
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                  <strong>Cabang Flowchart:</strong> {slot.sto_code} tidak memiliki tangki bulanan → Lanjut ke Review &amp; Submit Laporan.
                </div>
              )}

              <div className="flex items-center justify-between border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setCurrentStep(2)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-4 py-2.5 text-xs font-bold text-slate-700"
                >
                  <ArrowLeft className="h-4 w-4" /> Kembali
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentStep(4)}
                  className="inline-flex items-center gap-2 rounded-xl bg-sky-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-sky-500"
                >
                  Review &amp; Submit <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </section>
          )}

          {/* STEP 4: REVIEW & SUBMIT */}
          {currentStep === 4 && (
            <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-2xs space-y-5">
              <div className="border-b border-slate-100 pb-4">
                <span className="rounded-md bg-sky-50 px-2 py-0.5 text-[10px] font-bold uppercase text-sky-700">
                  Langkah 4 dari 4
                </span>
                <h3 className="mt-1 text-base font-extrabold text-slate-900">
                  Submit Laporan — Cap Waktu + GPS di Foto &amp; Deteksi Anomali
                </h3>
                <p className="text-xs text-slate-500">
                  Periksa kelengkapan sebelum mengirim laporan ke server SIPAS.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs">
                  <div className="text-slate-500">Status GPS</div>
                  <div className={`mt-1 text-sm font-bold ${gpsStatus.state === 'verified' ? 'text-emerald-700' : 'text-red-600'}`}>
                    {gpsStatus.state === 'verified' ? 'Valid & Terverifikasi' : 'Belum Valid'}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs">
                  <div className="text-slate-500">Foto Titik Grounding</div>
                  <div className="mt-1 text-sm font-bold text-slate-900">
                    {groundingCapturedCount} / {points.length} titik
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs">
                  <div className="text-slate-500">Foto Selang Solar</div>
                  <div className="mt-1 text-sm font-bold text-slate-900">
                    {(solarHarian.photoDataUrl ? 1 : 0) + (slot.has_monthly_tank && solarBulanan.photoDataUrl ? 1 : 0)} /{' '}
                    {slot.has_monthly_tank ? 2 : 1} selang
                  </div>
                </div>
              </div>

              {detectedAnomalies.length > 0 ? (
                <div className="rounded-2xl border border-orange-200 bg-orange-50 p-4 text-xs text-orange-950">
                  <div className="font-bold">Cabang Flowchart: Ada Anomali = YA ({detectedAnomalies.length} temuan)</div>
                  <p className="mt-1 text-orange-800">
                    Laporan akan otomatis mengirim ringkasan + foto ke Bot Telegram dan membuat tiket Tim OM.
                  </p>
                  <ul className="mt-2 list-disc space-y-1 pl-4">
                    {detectedAnomalies.map((a, i) => (
                      <li key={i}>{a}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-900">
                  <div className="font-bold">Cabang Flowchart: Ada Anomali = TIDAK</div>
                  <p className="mt-1">Semua pemeriksaan normal. Slot akan disimpan sebagai <strong>Slot Hijau</strong>.</p>
                </div>
              )}

              {anomalyGroundingPoints.length > 0 && !isClosed && (
                <div
                  className={`space-y-2.5 rounded-2xl border p-4 text-xs ${
                    missingNotePoints.length > 0
                      ? 'border-red-300 bg-red-50/70'
                      : 'border-emerald-200 bg-emerald-50/40'
                  }`}
                >
                  <div
                    className={`font-bold ${
                      missingNotePoints.length > 0 ? 'text-red-900' : 'text-emerald-900'
                    }`}
                  >
                    {missingNotePoints.length > 0
                      ? `Lengkapi Keterangan Anomali Wajib (${missingNotePoints.length} titik belum diisi):`
                      : 'Keterangan Anomali Grounding Lengkap ✓'}
                  </div>
                  <p className="text-[11px] text-slate-700">
                    Setiap titik yang dipilih <strong>Tidak Ada / Anomali</strong> wajib memiliki keterangan kondisi
                    sebelum dikirim ke Tim OM.
                  </p>
                  <div className="space-y-2">
                    {anomalyGroundingPoints.map((pt) => {
                      const noteVal = groundingState[pt.id]?.notes || '';
                      const isEmpty = !noteVal.trim();
                      return (
                        <div key={pt.id}>
                          <label className="block text-[11px] font-bold text-slate-800">
                            {pt.name} ({pt.type.toUpperCase()}) <span className="text-red-600">*</span>
                          </label>
                          <input
                            type="text"
                            value={noteVal}
                            onChange={(e) => {
                              setSubmitError('');
                              setGroundingState((p) => ({
                                ...p,
                                [pt.id]: { ...p[pt.id], notes: e.target.value },
                              }));
                            }}
                            placeholder={`Jelaskan kondisi anomali pada ${pt.name}...`}
                            className={`mt-1 w-full rounded-xl border bg-white px-3 py-2 text-xs focus:outline-none ${
                              isEmpty
                                ? 'border-red-400 ring-1 ring-red-200 focus:border-red-500'
                                : 'border-emerald-300 focus:border-sky-500'
                            }`}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700">Catatan Umum Patroli (Opsional)</label>
                <textarea
                  rows={2}
                  disabled={isClosed}
                  value={reportNotes}
                  onChange={(e) => setReportNotes(e.target.value)}
                  placeholder="Catatan tambahan kondisi lingkungan STO..."
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-xs"
                />
              </div>

              {submitError && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700">
                  {submitError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setCurrentStep(3)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-4 py-2.5 text-xs font-bold text-slate-700"
                >
                  <ArrowLeft className="h-4 w-4" /> Kembali
                </button>
                <button
                  type="button"
                  disabled={isClosed || submitting}
                  onClick={handleSubmit}
                  className={`inline-flex items-center gap-2 rounded-xl px-6 py-3 text-sm font-extrabold text-white shadow-sm transition disabled:opacity-40 ${detectedAnomalies.length > 0
                      ? 'bg-orange-600 hover:bg-orange-500'
                      : 'bg-emerald-600 hover:bg-emerald-500'
                    }`}
                >
                  <Send className="h-4 w-4" />
                  {submitting
                    ? 'Mengirim Laporan...'
                    : detectedAnomalies.length > 0
                      ? 'Submit Laporan & Kirim Bot Telegram'
                      : 'Submit Laporan (Simpan Slot Hijau)'}
                </button>
              </div>
            </section>
          )}
        </div>

        {/* Right Rules Sidebar */}
        <aside className="space-y-4 lg:col-span-4">
          <div className="rounded-3xl border border-amber-200 bg-amber-50/90 p-5 text-xs text-amber-950 shadow-2xs">
            <div className="flex items-center gap-2 font-extrabold uppercase tracking-wider text-amber-900">
              <Info className="h-4 w-4" /> Aturan Foto &amp; Grounding
            </div>
            <ul className="mt-3 list-disc space-y-1.5 pl-4 text-amber-900">
              <li>Kamera real-time langsung, galeri dinonaktifkan</li>
              <li>Watermark waktu, GPS, STO, petugas &amp; titik tertanam di foto</li>
              <li>Fake GPS otomatis ditolak server</li>
              <li>Tipe grounding: sumur, EGB, IGB (min. 1 per tipe, bisa ditambah)</li>
            </ul>
          </div>

          <div className="rounded-3xl border border-slate-200 bg-white p-5 text-xs shadow-2xs">
            <div className="font-bold text-slate-900">Status Kelengkapan Slot</div>
            <div className="mt-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">1. GPS Terverifikasi</span>
                <span className={`font-bold ${gpsStatus.state === 'verified' ? 'text-emerald-600' : 'text-amber-600'}`}>
                  {gpsStatus.state === 'verified' ? 'Selesai ✓' : 'Menunggu'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">2. Grounding STO</span>
                <span className={`font-bold ${allGroundingCaptured ? 'text-emerald-600' : 'text-slate-800'}`}>
                  {groundingCapturedCount}/{points.length} Foto
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">3. Solar Selang</span>
                <span className={`font-bold ${solarReady ? 'text-emerald-600' : 'text-slate-800'}`}>
                  {solarReady ? 'Lengkap ✓' : 'Belum'}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-slate-100 pt-2">
                <span className="text-slate-500">Prediksi Hasil</span>
                <span className={`font-extrabold ${detectedAnomalies.length > 0 ? 'text-orange-600' : 'text-emerald-600'}`}>
                  {detectedAnomalies.length > 0 ? 'Kirim Tim OM' : 'Slot Hijau'}
                </span>
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* Real-time Camera Modal */}
      <RealtimeCameraModal
        open={Boolean(cameraTarget)}
        onClose={() => setCameraTarget(null)}
        stoCode={slot.sto_code}
        stoName={slot.sto_name}
        stoId={slot.sto_id}
        slotId={slot.id}
        officerName={officerName}
        pointLabel={cameraTarget?.pointLabel || ''}
        pointType={cameraTarget?.pointType || 'sumur'}
        gps={gps}
        onCapture={({ photoDataUrl, captured_at }) => {
          if (cameraTarget.kind === 'grounding') {
            setGroundingState((prev) => ({
              ...prev,
              [cameraTarget.pointId]: {
                ...prev[cameraTarget.pointId],
                photoDataUrl,
                captured_at,
              },
            }));
          } else if (cameraTarget.kind === 'solar_harian') {
            setSolarHarian((prev) => ({ ...prev, photoDataUrl, captured_at }));
          } else if (cameraTarget.kind === 'solar_bulanan') {
            setSolarBulanan((prev) => ({ ...prev, photoDataUrl, captured_at }));
          }
        }}
      />
    </div>
  );
}
