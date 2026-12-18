import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Bell,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  FastForward,
  Fuel,
  Play,
  PlusCircle,
  Search,
  ShieldAlert,
  Sparkles,
  Timer,
} from 'lucide-react';
import { formatShortTime, formatTelegramPreviewText, formatWib, getRemainingInfo } from '../utils/format';
import { SHIFT_OPTIONS } from '../utils/shifts';

export default function ShiftSlotDashboard({
  stos,
  slots,
  findings,
  telegramLogs = [],
  settings = {},
  onOpenSlot,
  onOpenOm,
  onOpenTelegram,
  onOpenMaster,
  onRefresh,
  role,
  currentUser = null,
}) {
  const [filter, setFilter] = useState('ALL');
  const [filterStoId, setFilterStoId] = useState('ALL');
  const [targetStoIds, setTargetStoIds] = useState(() => {
    if (currentUser?.sto_code && currentUser.sto_code !== 'ALL') {
      const match = stos.find((s) => s.code === currentUser.sto_code);
      if (match) return [match.id];
    }
    return stos.length === 1 ? [stos[0].id] : [];
  });

  useEffect(() => {
    if (targetStoIds.length === 0 && stos.length > 0) {
      if (currentUser?.sto_code && currentUser.sto_code !== 'ALL') {
        const match = stos.find((s) => s.code === currentUser.sto_code);
        if (match) {
          setTargetStoIds([match.id]);
          return;
        }
      }
      if (stos.length === 1) {
        setTargetStoIds([stos[0].id]);
      }
    }
  }, [stos, currentUser?.sto_code, targetStoIds.length]);
  const [stoDropdownOpen, setStoDropdownOpen] = useState(false);
  const [stoSearchQuery, setStoSearchQuery] = useState('');
  const stoDropdownRef = useRef(null);
  const [selectedShiftLabel, setSelectedShiftLabel] = useState('AUTO');
  const [startingShift, setStartingShift] = useState(false);
  const [togglingAuto, setTogglingAuto] = useState(false);
  const [shiftNotice, setShiftNotice] = useState('');
  const [optimisticShifts, setOptimisticShifts] = useState({});
  const shiftSeqRef = useRef({});
  const [simulatingId, setSimulatingId] = useState(null);
  const [nowMs, setNowMs] = useState(Date.now());
  const autoOpenEnabled = settings?.auto_open_shifts === '1' || settings?.auto_open_shifts === 'true';

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!stoDropdownOpen) return;
    const handleOutside = (e) => {
      if (stoDropdownRef.current && !stoDropdownRef.current.contains(e.target)) {
        setStoDropdownOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') setStoDropdownOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [stoDropdownOpen]);

  useEffect(() => {
    setTargetStoIds((prev) => {
      const validIds = new Set(stos.map((s) => s.id));
      const kept = prev.filter((id) => validIds.has(id));
      if (kept.length > 0) return kept;
      return stos.length === 1 ? [stos[0].id] : [];
    });
  }, [stos]);

  const selectedTargetStos = stos.filter((s) => targetStoIds.includes(s.id));
  const allTargetStosSelected = stos.length > 0 && selectedTargetStos.length === stos.length;
  const filteredTargetStos = stos.filter((s) => {
    const q = stoSearchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      String(s.code || '').toLowerCase().includes(q) ||
      String(s.name || '').toLowerCase().includes(q) ||
      String(s.region || '').toLowerCase().includes(q)
    );
  });
  const targetLabel =
    selectedTargetStos.length === 0
      ? 'Pilih STO'
      : selectedTargetStos.length === 1
        ? selectedTargetStos[0].code
        : allTargetStosSelected
          ? `Semua (${stos.length})`
          : `${selectedTargetStos.length} STO`;
  const dropdownSummaryText =
    stos.length === 0
      ? 'Belum ada STO'
      : selectedTargetStos.length === 0
        ? `Pilih STO Tujuan (${stos.length} tersedia)`
        : selectedTargetStos.length === 1
          ? `${selectedTargetStos[0].code} — ${selectedTargetStos[0].name}`
          : allTargetStosSelected
            ? `Semua STO Terpilih (${stos.length})`
            : `${selectedTargetStos.length} STO: ${selectedTargetStos
                .slice(0, 3)
                .map((s) => s.code)
                .join(', ')}${selectedTargetStos.length > 3 ? ` +${selectedTargetStos.length - 3}` : ''}`;

  const handleToggleTargetSto = (stoId) => {
    setShiftNotice('');
    setTargetStoIds((prev) =>
      prev.includes(stoId) ? prev.filter((id) => id !== stoId) : [...prev, stoId]
    );
  };

  const handleToggleAllTargetStos = () => {
    setShiftNotice('');
    setTargetStoIds((prev) => (prev.length === stos.length ? [] : stos.map((s) => s.id)));
  };

  const openSlotsCount = slots.filter((s) => s.status === 'OPEN').length;
  const hijauCount = slots.filter((s) => s.status === 'HIJAU').length;
  const temuanCount = slots.filter((s) => s.status === 'TEMUAN').length;
  const missedCount = slots.filter((s) => s.status === 'TERLEWAT').length;
  const activeFindingsCount = findings.filter((f) => f.status !== 'DITUTUP').length;
  const completedOnTime = hijauCount + temuanCount;
  const closedDenominator = completedOnTime + missedCount;
  const slaRate = closedDenominator > 0 ? Math.round((completedOnTime / closedDenominator) * 100) : 100;

  const handleToggleAutoShift = async () => {
    setTogglingAuto(true);
    setShiftNotice('');
    try {
      const nextVal = autoOpenEnabled ? '0' : '1';
      await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ auto_open_shifts: nextVal }),
      });
      setShiftNotice(
        nextVal === '1'
          ? 'Jadwal otomatis aktif: sistem membuka slot shift 07.00 / 15.00 / 23.00 WIB sesuai jamnya.'
          : 'Jadwal otomatis dimatikan (buka shift manual).'
      );
      await onRefresh();
    } finally {
      setTogglingAuto(false);
    }
  };

  const handleStartShift = async (mode) => {
    if (selectedTargetStos.length === 0) {
      setShiftNotice('Pilih minimal 1 STO terlebih dahulu pada Pilihan STO di atas.');
      return;
    }
    setStartingShift(true);
    setShiftNotice('');
    try {
      const res = await fetch('/api/slots/start-shift', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sto_ids: selectedTargetStos.map((s) => s.id),
          mode,
          ...(mode === 'single' && selectedShiftLabel !== 'AUTO' ? { slot_label: selectedShiftLabel } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setShiftNotice(data.error || 'Gagal membuka slot shift.');
        return;
      }
      const createdCount = Array.isArray(data.createdSlotIds) ? data.createdSlotIds.length : 0;
      const skippedCount = Array.isArray(data.skippedDuplicates) ? data.skippedDuplicates.length : 0;
      if (createdCount > 0 && skippedCount > 0) {
        setShiftNotice(
          `${createdCount} slot (${targetLabel}) dibuka/dijadwalkan, ${skippedCount} slot sudah aktif.`
        );
      } else if (createdCount > 0) {
        setShiftNotice(
          mode === 'full_day'
            ? `${createdCount} slot jadwal (${targetLabel}: 07.00 / 15.00 / 23.00) disiapkan.`
            : `${createdCount} slot patroli aktif dibuka untuk ${targetLabel} (SLA 1 jam).`
        );
      } else if (skippedCount > 0) {
        setShiftNotice(`Slot shift terpilih untuk ${targetLabel} sudah berstatus OPEN hari ini.`);
      }
      await onRefresh();
    } finally {
      setStartingShift(false);
    }
  };

  const handleChangeSlotShift = async (slotId, slotLabel) => {
    const currentSlot = slots.find((s) => s.id === slotId);
    if (!currentSlot || currentSlot.status !== 'OPEN') return;
    const displayed = optimisticShifts[slotId] ?? currentSlot.slot_label;
    if (displayed === slotLabel) return;

    const seq = (shiftSeqRef.current[slotId] || 0) + 1;
    shiftSeqRef.current[slotId] = seq;
    setOptimisticShifts((prev) => ({ ...prev, [slotId]: slotLabel }));

    try {
      const res = await fetch(`/api/slots/${slotId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slot_label: slotLabel }),
      });
      if (seq !== shiftSeqRef.current[slotId]) return;
      if (!res.ok) {
        setOptimisticShifts((prev) => {
          const next = { ...prev };
          delete next[slotId];
          return next;
        });
        return;
      }
      await onRefresh();
      if (seq === shiftSeqRef.current[slotId]) {
        setOptimisticShifts((prev) => {
          const next = { ...prev };
          delete next[slotId];
          return next;
        });
      }
    } catch {
      if (seq === shiftSeqRef.current[slotId]) {
        setOptimisticShifts((prev) => {
          const next = { ...prev };
          delete next[slotId];
          return next;
        });
      }
    }
  };

  const handleSimulateSla = async (slotId, targetStage) => {
    setSimulatingId(slotId);
    try {
      await fetch(`/api/slots/${slotId}/simulate-sla`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetStage }),
      });
      await onRefresh();
    } finally {
      setSimulatingId(null);
    }
  };

  const filteredSlots = slots.filter((s) => {
    if (filter !== 'ALL' && s.status !== filter) return false;
    if (filterStoId !== 'ALL' && Number(s.sto_id) !== Number(filterStoId)) return false;
    return true;
  });

  const statusMeta = (status) => {
    switch (status) {
      case 'OPEN':
        return {
          pill: 'bg-sky-50 text-sky-700 ring-sky-200',
          border: 'border-slate-200 hover:border-sky-300',
          label: 'SLOT AKTIF',
        };
      case 'HIJAU':
        return {
          pill: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
          border: 'border-emerald-200/80',
          label: 'SLOT HIJAU',
        };
      case 'TEMUAN':
        return {
          pill: 'bg-orange-50 text-orange-700 ring-orange-200',
          border: 'border-orange-200/80',
          label: 'ADA TEMUAN',
        };
      case 'TERLEWAT':
        return {
          pill: 'bg-red-50 text-red-700 ring-red-200',
          border: 'border-red-200/80',
          label: 'TERLEWAT',
        };
      default:
        return {
          pill: 'bg-slate-100 text-slate-700 ring-slate-200',
          border: 'border-slate-200',
          label: status,
        };
    }
  };

  return (
    <div className="space-y-6">
      {/* Operational Hero Banner — Electric SIPAS Blue */}
      <div className="relative rounded-3xl bg-gradient-to-br from-sky-700 via-sky-600 to-cyan-500 p-6 text-white shadow-lg shadow-sky-900/15">
        <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-3xl">
          <div className="absolute -right-12 -top-12 h-56 w-56 rounded-full bg-white/15 blur-3xl" />
          <div className="absolute -bottom-16 left-1/3 h-48 w-48 rounded-full bg-amber-300/20 blur-3xl" />
        </div>

        <div className="relative flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/15 px-3 py-1 text-[11px] font-bold text-white">
              <Sparkles className="h-3.5 w-3.5 text-amber-300" />
              Alur Shift Otomatis • 12/5 (1x/hari) &amp; 24/7 (3x/hari)
            </div>
            <h2 className="text-xl font-extrabold tracking-tight sm:text-2xl">
              Kepatuhan SLA Patroli STO: <span className="text-amber-200 tabular-nums">{slaRate}%</span>
            </h2>
            <p className="max-w-xl text-xs leading-relaxed text-sky-50">
              Setiap slot memiliki batas submit maksimal <strong>1 jam</strong> dengan <strong>2x reminder</strong>.
              Jika terlewat, sistem otomatis menginformasikan ke <strong>Korlap</strong>; jika ada temuan, foto
              real-time dikirim ke <strong>Bot Telegram Tim OM</strong>.
            </p>
          </div>

          <div className="flex flex-col gap-2.5 rounded-2xl border border-white/25 bg-white/15 p-4 backdrop-blur-xs sm:min-w-[360px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-white">Kontrol Buka Shift</span>
              <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-bold text-sky-50">
                {selectedTargetStos.length}/{stos.length} STO
              </span>
            </div>

            <div className="relative space-y-1" ref={stoDropdownRef}>
              <div className="flex items-center justify-between text-[10px] text-sky-100">
                <span className="font-bold">
                  Pilihan STO ({selectedTargetStos.length}/{stos.length}):
                </span>
                {selectedTargetStos.length === 0 && stos.length > 0 && (
                  <span className="font-semibold text-amber-200">Pilih STO tujuan dulu</span>
                )}
              </div>
              <button
                type="button"
                disabled={stos.length === 0}
                onClick={() => setStoDropdownOpen((v) => !v)}
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-white/30 bg-sky-900/65 px-3 py-2 text-left text-xs font-semibold text-white transition hover:bg-sky-900/80 disabled:cursor-not-allowed disabled:opacity-55"
              >
                <span className="truncate">{dropdownSummaryText}</span>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-sky-200 transition-transform ${
                    stoDropdownOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {stoDropdownOpen && stos.length > 0 && (
                <div className="absolute right-0 left-0 z-30 mt-1.5 overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl">
                  <div className="border-b border-slate-100 p-2">
                    <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                      <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <input
                        type="text"
                        value={stoSearchQuery}
                        onChange={(e) => setStoSearchQuery(e.target.value)}
                        placeholder="Cari kode / nama STO..."
                        className="w-full bg-transparent text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none"
                      />
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={handleToggleAllTargetStos}
                          className="cursor-pointer rounded-lg bg-sky-50 px-2 py-1 font-bold text-sky-700 hover:bg-sky-100"
                        >
                          {allTargetStosSelected ? 'Hapus Semua' : `Pilih Semua (${stos.length})`}
                        </button>
                        {selectedTargetStos.length > 0 && !allTargetStosSelected && (
                          <button
                            type="button"
                            onClick={() => setTargetStoIds([])}
                            className="cursor-pointer rounded-lg border border-slate-200 px-2 py-1 font-semibold text-slate-600 hover:bg-slate-50"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setStoDropdownOpen(false)}
                        className="cursor-pointer rounded-lg bg-slate-900 px-2.5 py-1 font-bold text-white hover:bg-slate-700"
                      >
                        Selesai
                      </button>
                    </div>
                  </div>

                  <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto p-1">
                    {filteredTargetStos.length === 0 ? (
                      <div className="px-3 py-4 text-center text-xs text-slate-400">
                        STO tidak ditemukan.
                      </div>
                    ) : (
                      filteredTargetStos.map((s) => {
                        const checked = targetStoIds.includes(s.id);
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => handleToggleTargetSto(s.id)}
                            className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                              checked ? 'bg-sky-50/90 text-sky-950' : 'hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span
                                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                                  checked
                                    ? 'border-sky-600 bg-sky-600 text-white'
                                    : 'border-slate-300 bg-white text-transparent'
                                }`}
                              >
                                <Check className="h-3 w-3" />
                              </span>
                              <span className="shrink-0 rounded bg-sky-700 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                                {s.code}
                              </span>
                              <span className="truncate font-semibold text-slate-800">{s.name}</span>
                            </div>
                            <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                              {s.operation_mode}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-bold text-sky-100 mr-0.5">Jam Shift:</span>
              <button
                type="button"
                onClick={() => setSelectedShiftLabel('AUTO')}
                className={`cursor-pointer rounded-lg px-2 py-1 text-[10px] font-bold transition active:scale-[0.97] ${
                  selectedShiftLabel === 'AUTO'
                    ? 'bg-white text-sky-800 shadow-2xs'
                    : 'border border-white/25 bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                Auto
              </button>
              {SHIFT_OPTIONS.map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => setSelectedShiftLabel(opt.label)}
                  className={`cursor-pointer rounded-lg px-2 py-1 text-[10px] font-bold transition active:scale-[0.97] ${
                    selectedShiftLabel === opt.label
                      ? 'bg-amber-300 text-slate-950 shadow-2xs'
                      : 'border border-white/25 bg-white/10 text-white hover:bg-white/20'
                  }`}
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={startingShift || stos.length === 0 || selectedTargetStos.length === 0}
                onClick={() => handleStartShift('single')}
                className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-white px-3 py-2 text-xs font-bold text-sky-800 shadow-xs transition hover:bg-sky-50 disabled:cursor-not-allowed disabled:opacity-55"
              >
                <Play className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {selectedTargetStos.length > 0 ? `Buka (${targetLabel})` : 'Buka 1 Slot'}
                </span>
              </button>
              <button
                type="button"
                disabled={startingShift || stos.length === 0 || selectedTargetStos.length === 0}
                onClick={() => handleStartShift('full_day')}
                className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-3 py-2 text-xs font-bold text-slate-950 shadow-xs transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-55"
                title="Jadwalkan seluruh shift hari ini (07.00, 15.00, 23.00 WIB sesuai waktunya)"
              >
                <PlusCircle className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {selectedTargetStos.length > 0 ? `3 Shift (${targetLabel})` : 'Jadwal 3 Shift'}
                </span>
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 pt-0.5 text-[10px] text-sky-50">
              <span>Auto-Shift Harian (07/15/23):</span>
              <button
                type="button"
                disabled={togglingAuto}
                onClick={handleToggleAutoShift}
                className={`cursor-pointer rounded-full px-2.5 py-0.5 font-extrabold transition ${
                  autoOpenEnabled
                    ? 'bg-emerald-400 text-slate-950 shadow-2xs'
                    : 'border border-white/30 bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                {autoOpenEnabled ? 'Otomatis Aktif' : 'Manual'}
              </button>
            </div>
            {shiftNotice && (
              <div className="rounded-xl border border-white/25 bg-sky-950/35 px-2.5 py-1.5 text-[10px] font-medium text-white">
                {shiftNotice}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* KPI Metric Cards (Click to filter) */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => setFilter('OPEN')}
          className={`group rounded-2xl border border-l-4 border-l-sky-500 bg-gradient-to-br from-sky-50/90 to-white p-4 text-left shadow-2xs transition hover:shadow-md ${filter === 'OPEN' ? 'border-sky-500 ring-2 ring-sky-500/25' : 'border-sky-200/80'
            }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-sky-900">Slot Aktif (SLA 1 Jam)</span>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-600 text-white shadow-xs">
              <Timer className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 text-2xl font-extrabold text-sky-700 tabular-nums">{openSlotsCount}</div>
          <div className="mt-1 text-[11px] font-medium text-sky-700/80">Menunggu patroli lapangan</div>
        </button>

        <button
          type="button"
          onClick={() => setFilter('HIJAU')}
          className={`group rounded-2xl border border-l-4 border-l-emerald-500 bg-gradient-to-br from-emerald-50/90 to-white p-4 text-left shadow-2xs transition hover:shadow-md ${filter === 'HIJAU' ? 'border-emerald-500 ring-2 ring-emerald-500/25' : 'border-emerald-200/80'
            }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-emerald-900">Simpan, Slot Hijau</span>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-xs">
              <CheckCircle2 className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 text-2xl font-extrabold text-emerald-700 tabular-nums">{hijauCount}</div>
          <div className="mt-1 text-[11px] font-medium text-emerald-700/80">Selesai normal tanpa temuan</div>
        </button>

        <button
          type="button"
          onClick={() => setFilter('TERLEWAT')}
          className={`group rounded-2xl border border-l-4 border-l-red-500 bg-gradient-to-br from-red-50/90 to-white p-4 text-left shadow-2xs transition hover:shadow-md ${filter === 'TERLEWAT' ? 'border-red-500 ring-2 ring-red-500/25' : 'border-red-200/80'
            }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-red-900">Terlewat → Info Korlap</span>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-red-600 text-white shadow-xs">
              <AlertCircle className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 text-2xl font-extrabold text-red-600 tabular-nums">{missedCount}</div>
          <div className="mt-1 text-[11px] font-medium text-red-700/80">Melewati SLA 1 jam</div>
        </button>

        <button
          type="button"
          onClick={onOpenOm}
          className="group rounded-2xl border border-orange-200/80 border-l-4 border-l-orange-500 bg-gradient-to-br from-orange-50/90 to-white p-4 text-left shadow-2xs transition hover:border-orange-300 hover:shadow-md"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-orange-950">Antrian Tim OM</span>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-500 text-white shadow-xs">
              <ShieldAlert className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 text-2xl font-extrabold text-orange-600 tabular-nums">{activeFindingsCount}</div>
          <div className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-orange-700">
            Buka meja tindak lanjut <ArrowRight className="h-3 w-3" />
          </div>
        </button>
      </div>

      {/* Main Split Grid: Slots + Live Activity Rail */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="space-y-4 xl:col-span-8">
          {/* Filter Tabs — Horizontal scroll on narrow phones */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="no-scrollbar flex max-w-full items-center gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1 text-xs font-semibold shadow-2xs">
              {[
                { key: 'ALL', label: `Semua (${slots.length})` },
                { key: 'OPEN', label: `Aktif (${openSlotsCount})` },
                { key: 'HIJAU', label: `Hijau (${hijauCount})` },
                { key: 'TEMUAN', label: `Temuan (${temuanCount})` },
                { key: 'TERLEWAT', label: `Terlewat (${missedCount})` },
              ].map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => setFilter(tab.key)}
                  className={`shrink-0 rounded-xl px-3 py-1.5 transition ${filter === tab.key
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={filterStoId}
                onChange={(e) => setFilterStoId(e.target.value)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs focus:outline-none"
                title="Filter daftar slot berdasarkan STO"
              >
                <option value="ALL">Filter: Semua STO</option>
                {stos.map((s) => (
                  <option key={s.id} value={s.id}>
                    Filter: {s.code} ({s.name})
                  </option>
                ))}
              </select>
              <span className="hidden text-xs text-slate-500 sm:inline">
                Unit / PIC:{' '}
                <strong className="text-slate-800">
                  {currentUser ? `${currentUser.full_name} (${currentUser.sto_code || 'ALL'})` : role}
                </strong>
              </span>
            </div>
          </div>

          {/* Slot Cards */}
          {filteredSlots.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center">
              <div className="text-sm font-extrabold text-slate-900">
                {stos.length === 0 ? 'Data Dimulai dari Nol (Belum Ada STO)' : 'Belum Ada Slot pada Filter Ini'}
              </div>
              <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-500">
                {stos.length === 0
                  ? 'Tambahkan data STO terlebih dahulu di menu Master STO & Titik, lalu buka shift/slot patroli.'
                  : 'Pilih STO di panel Kontrol Buka Shift atas, lalu klik tombol Buka Slot atau Jadwal 3 Shift.'}
              </p>
              {stos.length === 0 && onOpenMaster && (
                <button
                  type="button"
                  onClick={onOpenMaster}
                  className="mt-4 inline-flex items-center gap-2 rounded-xl bg-sky-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-sky-500"
                >
                  <PlusCircle className="h-4 w-4" /> Tambah STO Pertama
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
              {filteredSlots.map((slot) => {
                const rem = getRemainingInfo(slot.deadline_at, nowMs, slot.opened_at);
                const totalMs = 60 * 60000;
                const leftMs = Math.max(0, new Date(slot.deadline_at).getTime() - nowMs);
                const pct =
                  slot.status === 'OPEN'
                    ? rem.scheduled
                      ? 100
                      : Math.min(100, Math.max(4, Math.round((leftMs / totalMs) * 100)))
                    : 100;
                const meta =
                  slot.status === 'OPEN' && rem.scheduled
                    ? {
                        pill: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
                        border: 'border-indigo-200/80 hover:border-indigo-300',
                        label: 'TERJADWAL',
                      }
                    : statusMeta(slot.status);

                return (
                  <div
                    key={slot.id}
                    className={`flex flex-col justify-between rounded-2xl border bg-white p-5 shadow-2xs transition hover:shadow-md ${meta.border}`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-lg bg-sky-700 px-2.5 py-0.5 font-mono text-[11px] font-bold text-white">
                            {slot.sto_code}
                          </span>
                          <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                            {slot.operation_mode === '24/7' ? '24/7 • 3x' : '12/5 • 1x'}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium ${slot.has_monthly_tank ? 'bg-cyan-50 text-cyan-800' : 'bg-slate-50 text-slate-500'
                              }`}
                          >
                            <Fuel className="h-3 w-3" />
                            {slot.has_monthly_tank ? 'Tangki Bln' : 'Harian'}
                          </span>
                        </div>

                        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ring-1 ${meta.pill}`}>
                          {meta.label}
                        </span>
                      </div>

                      <h3 className="mt-3 text-base font-bold text-slate-900">
                        {slot.sto_name}
                      </h3>
                      <div className="text-xs font-medium text-slate-600">{optimisticShifts[slot.id] ?? slot.slot_label}</div>
                      {slot.status === 'OPEN' && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1">
                          <span className="text-[10px] font-semibold text-slate-400">Ubah Shift:</span>
                          {SHIFT_OPTIONS.map((opt) => {
                            const active = (optimisticShifts[slot.id] ?? slot.slot_label) === opt.label;
                            return (
                              <button
                                key={opt.label}
                                type="button"
                                onClick={() => handleChangeSlotShift(slot.id, opt.label)}
                                className={`cursor-pointer rounded-md px-2 py-1 text-[10px] font-bold transition active:scale-[0.97] ${
                                  active
                                    ? 'bg-sky-600 text-white'
                                    : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-sky-50 hover:text-sky-700'
                                }`}
                              >
                                {opt.shortLabel}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <div className="mt-1 text-[11px] text-slate-400">
                        Dibuka {formatShortTime(slot.opened_at)} • Batas {formatShortTime(slot.deadline_at)} •{' '}
                        <span className="text-slate-600 font-medium">{slot.officer_name || '-'}</span>
                      </div>

                      {slot.status === 'OPEN' && (
                        <div
                          className={`mt-4 rounded-xl border p-3 ${
                            rem.scheduled
                              ? 'border-indigo-100 bg-indigo-50/60'
                              : 'border-slate-100 bg-slate-50/80'
                          }`}
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                              <Clock className={`h-3.5 w-3.5 ${rem.scheduled ? 'text-indigo-600' : 'text-sky-600'}`} />
                              {rem.scheduled ? 'Jadwal:' : 'Sisa SLA:'}{' '}
                              <span className="font-mono font-bold text-slate-900 tabular-nums">
                                {rem.scheduled ? `${rem.text} (${rem.countdownText})` : rem.text}
                              </span>
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${slot.reminder_count >= 2
                                ? 'bg-red-100 text-red-700'
                                : slot.reminder_count === 1
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-slate-200/70 text-slate-600'
                                }`}
                            >
                              <Bell className="h-3 w-3" /> Rem {slot.reminder_count}/2
                            </span>
                          </div>
                          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                            <div
                              className={`h-full rounded-full transition-all ${
                                rem.scheduled
                                  ? 'bg-indigo-400'
                                  : rem.minutesLeft <= 15
                                    ? 'bg-red-500'
                                    : rem.minutesLeft <= 30
                                      ? 'bg-amber-500'
                                      : 'bg-gradient-to-r from-sky-500 to-cyan-400'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {slot.status === 'TERLEWAT' && (
                        <div className="mt-3 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                          <span>
                            Melewati batas 1 jam (Rem {slot.reminder_count}/2).{' '}
                            <strong>Info terkirim ke Korlap ({slot.korlap_name}).</strong>
                          </span>
                        </div>
                      )}

                      {slot.status === 'HIJAU' && (
                        <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs font-medium text-emerald-800">
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                          <span>Tepat waktu ({formatShortTime(slot.submitted_at)}) • Normal, slot hijau.</span>
                        </div>
                      )}

                      {slot.status === 'TEMUAN' && (
                        <div className="mt-3 rounded-xl border border-orange-200 bg-orange-50/80 p-3 text-xs text-orange-900">
                          Submit {formatShortTime(slot.submitted_at)} dengan temuan — diteruskan ke Bot Telegram Tim OM.
                        </div>
                      )}
                    </div>

                    {slot.status === 'OPEN' && (
                      <div className="mt-4 space-y-2.5 border-t border-slate-100 pt-3">
                        <button
                          type="button"
                          onClick={() => onOpenSlot(slot.id)}
                          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-sky-600 to-cyan-500 px-4 py-2.5 text-xs font-bold text-white shadow-xs transition active:scale-[0.99] hover:from-sky-500 hover:to-cyan-400"
                        >
                          Buka Form Slot Patroli <ArrowRight className="h-3.5 w-3.5" />
                        </button>

                        <div className="flex flex-wrap items-center justify-between gap-1 text-[10px]">
                          <span className="inline-flex items-center gap-1 font-medium text-slate-400">
                            <FastForward className="h-3 w-3" /> Simulasi SLA:
                          </span>
                          <div className="flex gap-1">
                            <button
                              type="button"
                              disabled={simulatingId === slot.id}
                              onClick={() => handleSimulateSla(slot.id, 'reminder_1')}
                              className="rounded-lg border border-amber-200 bg-amber-50 px-2 py-0.5 font-semibold text-amber-800 hover:bg-amber-100"
                            >
                              +31m
                            </button>
                            <button
                              type="button"
                              disabled={simulatingId === slot.id}
                              onClick={() => handleSimulateSla(slot.id, 'reminder_2')}
                              className="rounded-lg border border-orange-200 bg-orange-50 px-2 py-0.5 font-semibold text-orange-800 hover:bg-orange-100"
                            >
                              +51m
                            </button>
                            <button
                              type="button"
                              disabled={simulatingId === slot.id}
                              onClick={() => handleSimulateSla(slot.id, 'expired')}
                              className="rounded-lg border border-red-200 bg-red-50 px-2 py-0.5 font-semibold text-red-700 hover:bg-red-100"
                            >
                              &gt;1j (Korlap)
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Rail: Live Pulse Telegram & Korlap */}
        <aside className="space-y-4 xl:col-span-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
                  <Bot className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Pulse Bot Telegram &amp; Korlap</h3>
                  <p className="text-[11px] text-slate-500">Notifikasi real-time terbaru</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenTelegram}
                className="text-xs font-bold text-sky-600 hover:text-sky-700"
              >
                Lihat Semua
              </button>
            </div>

            <div className="mt-3 space-y-2.5">
              {telegramLogs.slice(0, 5).map((log) => (
                <div
                  key={log.id}
                  className={`rounded-xl border p-3 text-xs ${log.recipient_role === 'KORLAP'
                    ? 'border-amber-200/80 bg-amber-50/40'
                    : 'border-sky-200/70 bg-sky-50/30'
                    }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${log.recipient_role === 'KORLAP'
                        ? 'bg-amber-600 text-white'
                        : 'bg-sky-600 text-white'
                        }`}
                    >
                      {log.recipient_role} • {log.event_type.replace(/_/g, ' ')}
                    </span>
                    {log.sto_code && (
                      <span className="font-mono text-[10px] font-bold text-slate-600">{log.sto_code}</span>
                    )}
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-slate-700">
                    {formatTelegramPreviewText(log.message_text).replace(/\*/g, '')}
                  </p>
                  <div className="mt-1 text-[10px] text-slate-400">{formatWib(log.created_at)}</div>
                </div>
              ))}
              {telegramLogs.length === 0 && (
                <p className="py-6 text-center text-xs text-slate-400">Belum ada notifikasi Bot Telegram.</p>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
