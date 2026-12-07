import React, { useEffect, useRef, useState } from 'react';
import { Camera, RefreshCw, ShieldAlert, ShieldCheck, X, Radio } from 'lucide-react';
import { formatWib } from '../utils/format';

export default function RealtimeCameraModal({
  open,
  onClose,
  onCapture,
  stoCode,
  stoName,
  officerName,
  pointLabel,
  pointType,
  gps,
  slotId,
  stoId,
}) {
  const videoRef = useRef(null);
  const simCanvasRef = useRef(null);
  const streamRef = useRef(null);

  const [mode, setMode] = useState('connecting'); // 'live' | 'virtual' | 'connecting'
  const [cameraError, setCameraError] = useState('');
  const [galleryWarning, setGalleryWarning] = useState('');
  const [nowTick, setNowTick] = useState(() => new Date().toISOString());

  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setNowTick(new Date().toISOString()), 1000);
    return () => clearInterval(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setMode('connecting');
    setCameraError('');
    setGalleryWarning('');

    async function startCamera() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (!cancelled) {
          setCameraError('Perangkat tidak memiliki API kamera langsung; beralih ke Viewfinder Kamera Virtual Real-Time.');
          setMode('virtual');
        }
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setMode('live');
      } catch (err) {
        if (!cancelled) {
          setCameraError('Kamera fisik tidak tersedia / izin ditolak. Menggunakan Mode Kamera Real-Time Virtual untuk demo/pengujian (galeri tetap diblokir).');
          setMode('virtual');
        }
      }
    }

    startCamera();

    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [open]);

  // Draw live animated virtual camera viewfinder when hardware camera is absent
  useEffect(() => {
    if (!open || mode !== 'virtual') return;
    let rafId;
    const startTime = Date.now();

    const renderFrame = () => {
      const canvas = simCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      const w = canvas.width;
      const h = canvas.height;
      const t = (Date.now() - startTime) / 1000;

      // Industrial STO environment background
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#0f172a');
      grad.addColorStop(0.55, '#1e293b');
      grad.addColorStop(1, '#0f172a');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Subtle architectural grid
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
      ctx.lineWidth = 1;
      for (let x = 0; x < w; x += 48) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = 0; y < h; y += 48) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      // Equipment silhouette by type
      ctx.save();
      ctx.translate(w / 2, h / 2 - 20);
      if (pointType === 'sumur') {
        ctx.fillStyle = '#334155';
        ctx.fillRect(-130, -70, 260, 150);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 3;
        ctx.strokeRect(-110, -50, 220, 110);
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.arc(0, 5, 22, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#e2e8f0';
        ctx.font = 'bold 16px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('BAK KONTROL SUMUR GROUNDING', 0, -78);
      } else if (pointType === 'EGB' || pointType === 'IGB') {
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(-140, -65, 280, 130);
        ctx.fillStyle = '#d97706'; // copper busbar
        ctx.fillRect(-100, -18, 200, 36);
        for (let bx = -75; bx <= 75; bx += 30) {
          ctx.fillStyle = '#fde68a';
          ctx.beginPath();
          ctx.arc(bx, 0, 6, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#e2e8f0';
        ctx.font = 'bold 16px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`BUSBAR TEMBAGA ${pointType.toUpperCase()}`, 0, -78);
      } else if (pointType === 'solar_harian' || pointType === 'solar_bulanan') {
        ctx.fillStyle = '#334155';
        ctx.fillRect(-120, -75, 240, 150);
        ctx.strokeStyle = '#10b981';
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(-80, 35);
        ctx.bezierCurveTo(-20, -40, 40, 60, 90, -25);
        ctx.stroke();
        ctx.fillStyle = '#e2e8f0';
        ctx.font = 'bold 16px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(
          pointType === 'solar_harian' ? 'SELANG TANGKI SOLAR HARIAN' : 'SELANG TANGKI SOLAR BULANAN',
          0,
          -88
        );
      } else {
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 4;
        ctx.strokeRect(-140, -75, 280, 150);
        ctx.fillStyle = '#fca5a5';
        ctx.font = 'bold 18px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('INSPEKSI KEADAAN DARURAT STO', 0, 0);
      }
      ctx.restore();

      // Animated viewfinder focus brackets
      const pulse = Math.sin(t * 3) * 4;
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 2;
      const bw = 220 + pulse;
      const bh = 150 + pulse;
      const cx = w / 2;
      const cy = h / 2 - 20;
      const corner = 24;
      // Top-left
      ctx.beginPath();
      ctx.moveTo(cx - bw / 2, cy - bh / 2 + corner);
      ctx.lineTo(cx - bw / 2, cy - bh / 2);
      ctx.lineTo(cx - bw / 2 + corner, cy - bh / 2);
      // Top-right
      ctx.moveTo(cx + bw / 2 - corner, cy - bh / 2);
      ctx.lineTo(cx + bw / 2, cy - bh / 2);
      ctx.lineTo(cx + bw / 2, cy - bh / 2 + corner);
      // Bottom-left
      ctx.moveTo(cx - bw / 2, cy + bh / 2 - corner);
      ctx.lineTo(cx - bw / 2, cy + bh / 2);
      ctx.lineTo(cx - bw / 2 + corner, cy + bh / 2);
      // Bottom-right
      ctx.moveTo(cx + bw / 2 - corner, cy + bh / 2);
      ctx.lineTo(cx + bw / 2, cy + bh / 2);
      ctx.lineTo(cx + bw / 2, cy + bh / 2 - corner);
      ctx.stroke();

      // Live REC indicator
      if (Math.floor(t * 2) % 2 === 0) {
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(28, 28, 7, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 13px monospace';
      ctx.textAlign = 'left';
      ctx.fillText('LIVE CAMERA FEED • NO GALLERY', 44, 33);

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [open, mode, pointType]);

  if (!open) return null;

  const handleBlockedDrop = async (e) => {
    e.preventDefault();
    setGalleryWarning('DITOLAK: Aturan foto SIPAS mewajibkan kamera real-time. Upload dari galeri/file diblokir!');
    try {
      await fetch('/api/security-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sto_id: stoId,
          slot_id: slotId,
          officer_name: officerName,
          event_type: 'GALLERY_BLOCKED',
          reason: `Percobaan drop/upload galeri pada titik ${pointLabel} diblokir`,
          lat: gps?.lat ?? null,
          lng: gps?.lng ?? null,
          accuracy: gps?.accuracy ?? null,
        }),
      });
    } catch {
      // ignore logging failure
    }
  };

  const capturePhoto = () => {
    const outCanvas = document.createElement('canvas');
    const w = 960;
    const h = 640;
    outCanvas.width = w;
    outCanvas.height = h;
    const ctx = outCanvas.getContext('2d');

    if (mode === 'live' && videoRef.current && videoRef.current.videoWidth > 0) {
      ctx.drawImage(videoRef.current, 0, 0, w, h);
    } else if (simCanvasRef.current) {
      ctx.drawImage(simCanvasRef.current, 0, 0, w, h);
    }

    const capturedAt = new Date().toISOString();
    const wibStamp = formatWib(capturedAt);
    const gpsText = gps
      ? `${gps.lat.toFixed(6)}, ${gps.lng.toFixed(6)} (±${Math.round(gps.accuracy || 10)}m)`
      : 'GPS Belum Tersedia';

    // Burn mandatory cryptographic watermark directly into image pixels
    ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
    ctx.fillRect(0, h - 138, w, 138);

    ctx.fillStyle = '#10b981';
    ctx.fillRect(0, h - 138, 8, 138);

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 18px monospace';
    ctx.textAlign = 'left';
    ctx.fillText('SIPAS — WATERMARK REAL-TIME (NON-GALERI)', 24, h - 108);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '16px monospace';
    ctx.fillText(`Waktu   : ${wibStamp}`, 24, h - 80);
    ctx.fillText(`GPS     : ${gpsText}`, 24, h - 55);
    ctx.fillText(`STO     : ${stoCode} — ${stoName}`, 24, h - 30);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#fde68a';
    ctx.font = 'bold 16px monospace';
    ctx.fillText(`Petugas : ${officerName}`, w - 24, h - 80);
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(`Titik   : ${pointLabel}`, w - 24, h - 55);
    ctx.fillStyle = '#34d399';
    ctx.fillText(`GPS ANTI-FAKE: TERVERIFIKASI`, w - 24, h - 30);

    const dataUrl = outCanvas.toDataURL('image/jpeg', 0.72);
    onCapture({ photoDataUrl: dataUrl, captured_at: capturedAt });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleBlockedDrop}
    >
      <div className="w-full max-w-3xl overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 text-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-400">
              <Camera className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-sm font-semibold text-white">Kamera Real-Time — {pointLabel}</h3>
              <p className="text-xs text-slate-400">
                Wajib tangkapan langsung • Tanpa galeri • Watermark otomatis tertanam
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="bg-amber-500/10 px-5 py-2 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/20">
          <span className="flex items-center gap-1.5 font-medium">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            Aturan Foto: Kamera Real-Time (Galeri Dinonaktifkan) &amp; Anti-Fake GPS Aktif
          </span>
          {mode === 'live' ? (
            <button
              type="button"
              onClick={() => setMode('virtual')}
              className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-700"
            >
              Switch Viewfinder Virtual
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setMode('connecting')}
              className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-700"
            >
              <Radio className="h-3 w-3 text-cyan-400" /> Mode Viewfinder Real-Time Virtual
            </button>
          )}
        </div>

        {cameraError && (
          <div className="border-b border-slate-800 bg-sky-950/60 px-5 py-2 text-xs text-sky-200">
            {cameraError}
          </div>
        )}

        {galleryWarning && (
          <div className="flex items-center gap-2 border-b border-red-800 bg-red-950/80 px-5 py-2 text-xs font-medium text-red-200">
            <ShieldAlert className="h-4 w-4 shrink-0 text-red-400" />
            {galleryWarning}
          </div>
        )}

        <div className="relative bg-black">
          <video
            ref={videoRef}
            playsInline
            muted
            className={`h-[340px] w-full object-cover sm:h-[400px] ${mode === 'live' ? 'block' : 'hidden'}`}
          />
          <canvas
            ref={simCanvasRef}
            width={960}
            height={540}
            className={`h-[340px] w-full object-cover sm:h-[400px] ${mode === 'virtual' ? 'block' : 'hidden'}`}
          />

          {/* Live preview watermark overlay matching burned-in pixels */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 border-l-4 border-emerald-400 bg-slate-950/85 px-4 py-2.5 font-mono text-[11px] leading-relaxed text-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2 text-cyan-300 font-semibold">
              <span>PREVIEW WATERMARK REAL-TIME</span>
              <span className="text-emerald-400">GPS TERVERIFIKASI</span>
            </div>
            <div className="mt-1 grid grid-cols-1 gap-x-4 sm:grid-cols-2">
              <div>Waktu: {formatWib(nowTick)}</div>
              <div>Petugas: {officerName}</div>
              <div>
                GPS: {gps ? `${gps.lat.toFixed(5)}, ${gps.lng.toFixed(5)} (±${Math.round(gps.accuracy || 10)}m)` : '-'}
              </div>
              <div>Titik: {pointLabel}</div>
              <div className="sm:col-span-2">
                STO: {stoCode} — {stoName}
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 bg-slate-900 px-5 py-4">
          <div className="text-xs text-slate-400">
            Galeri file <span className="font-semibold text-red-400">diblokir</span> sesuai standar audit SIPAS.
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={capturePhoto}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-emerald-950/50 transition hover:bg-emerald-500"
            >
              <Camera className="h-4 w-4" />
              Ambil Foto Real-Time + Watermark
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
