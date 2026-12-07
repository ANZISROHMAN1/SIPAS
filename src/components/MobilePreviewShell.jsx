import React, { useState } from 'react';
import { Battery, RefreshCw, Smartphone, Wifi, X } from 'lucide-react';

const DEVICES = [
  { id: 'android', label: 'Android (360×760)', width: 360, height: 760 },
  { id: 'iphone', label: 'iPhone 15 (390×844)', width: 390, height: 844 },
  { id: 'pro', label: 'HP Besar (430×880)', width: 430, height: 880 },
];

export default function MobilePreviewShell({ open, onClose }) {
  const [deviceId, setDeviceId] = useState('iphone');
  const [reloadKey, setReloadKey] = useState(0);

  if (!open) return null;

  const device = DEVICES.find((d) => d.id === deviceId) || DEVICES[1];
  const iframeSrc = `${window.location.origin}/?mobileFrame=1`;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-950/92 text-white backdrop-blur-md">
      {/* Top Simulator Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/95 px-5 py-3">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/20 text-sky-400">
            <Smartphone className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-sm font-extrabold text-white">Mobile Developer Preview — SIPAS</h2>
            <p className="text-[11px] text-slate-400">
              Simulasi viewport HP asli (navigasi bawah, kamera full-screen, &amp; sentuhan mobile)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl border border-slate-700 bg-slate-800 p-1 text-xs font-semibold">
            {DEVICES.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setDeviceId(d.id)}
                className={`rounded-lg px-3 py-1.5 transition ${
                  device.id === d.id ? 'bg-sky-500 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'
                }`}
              >
                {d.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Muat Ulang
          </button>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-slate-200"
          >
            <X className="h-4 w-4" /> Tutup Preview
          </button>
        </div>
      </div>

      {/* Phone Bezel Stage */}
      <div className="flex flex-1 items-center justify-center overflow-auto p-4">
        <div
          className="relative flex flex-col overflow-hidden rounded-[44px] border-[10px] border-slate-800 bg-white shadow-[0_25px_70px_rgba(0,0,0,0.65)] ring-1 ring-slate-600/60"
          style={{
            width: `${device.width + 20}px`,
            height: `min(${device.height + 44}px, calc(100vh - 115px))`,
          }}
        >
          {/* Phone Status Bar & Notch */}
          <div className="flex h-8 shrink-0 items-center justify-between bg-white px-6 text-[11px] font-bold text-slate-900 select-none">
            <span>{device.width}px</span>
            <div className="h-4 w-24 rounded-full bg-slate-900" />
            <div className="flex items-center gap-1.5 text-slate-700">
              <Wifi className="h-3.5 w-3.5" />
              <Battery className="h-4 w-4" />
            </div>
          </div>

          {/* Real Mobile Viewport Iframe */}
          <iframe
            key={`${device.id}-${reloadKey}`}
            src={iframeSrc}
            title="SIPAS Mobile Device Preview"
            className="w-full flex-1 border-0 bg-white"
            allow="camera; geolocation"
          />

          {/* Bottom Home Indicator */}
          <div className="flex h-5 shrink-0 items-center justify-center bg-white">
            <div className="h-1 w-28 rounded-full bg-slate-900/80" />
          </div>
        </div>
      </div>
    </div>
  );
}
