import React from 'react';
import { ArrowDown } from 'lucide-react';

export default function FlowchartExplorer({ slots, findings, securityLogs, onNavigate }) {
  const openCount = slots.filter((s) => s.status === 'OPEN').length;
  const hijauCount = slots.filter((s) => s.status === 'HIJAU').length;
  const missedCount = slots.filter((s) => s.status === 'TERLEWAT').length;
  const omLaporanCount = findings.filter((f) => f.status === 'LAPORAN_OM').length;
  const omTindakCount = findings.filter((f) => f.status === 'VERIFIKASI' || f.status === 'ESKALASI').length;
  const omClosedCount = findings.filter((f) => f.status === 'DITUTUP').length;
  const fakeBlockedCount = securityLogs.filter((l) => l.event_type === 'FAKE_GPS_REJECTED').length;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      {/* Flowchart 1 */}
      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-base font-extrabold text-slate-900">Flowchart 1: Eksekusi Form Slot Patroli</h2>
            <p className="text-xs text-slate-500">GPS gate, grounding STO (Sumur/EGB/IGB), solar &amp; bot Telegram</p>
          </div>
          <button
            onClick={() => onNavigate('dashboard')}
            className="rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-sky-500"
          >
            Buka Slot ({openCount} Aktif)
          </button>
        </div>

        <div className="mt-5 flex flex-col items-center space-y-2 text-xs">
          <div className="rounded-full border-2 border-sky-600 bg-sky-50 px-6 py-2 font-extrabold text-sky-900">
            Buka form slot
          </div>
          <ArrowDown className="h-4 w-4 text-slate-400" />

          <div className="grid w-full grid-cols-12 items-center gap-2">
            <div className="col-span-7 rounded-2xl border-2 border-slate-700 bg-slate-50 p-3 text-center font-bold">
              GPS aktif? ({fakeBlockedCount} Fake GPS ditolak)
            </div>
            <div className="col-span-5 flex items-center gap-1.5">
              <span className="text-[10px] font-bold text-red-600">Tidak →</span>
              <div className="flex-1 rounded-xl border border-red-300 bg-red-50 p-2 text-[11px] font-semibold text-red-800">
                Minta aktifkan GPS lalu cek ulang
              </div>
            </div>
          </div>

          <div className="text-[10px] font-extrabold text-emerald-700">↓ Ya</div>

          <div className="w-full rounded-2xl border border-slate-300 bg-white p-3 text-center">
            <div className="font-bold text-slate-900">Muat daftar titik STO</div>
            <div className="text-[11px] text-slate-500">(default 1 per tipe + titik tersimpan)</div>
          </div>

          <div className="w-full rounded-2xl border border-amber-300 bg-amber-50 p-3 text-[11px] text-amber-950">
            <strong>Aturan foto &amp; grounding:</strong> Kamera real-time tanpa galeri • Watermark waktu, GPS, STO,
            petugas, titik • Fake GPS ditolak • Tipe: sumur, EGB, IGB (default 1 isian, bisa ditambah)
          </div>

          <ArrowDown className="h-4 w-4 text-slate-400" />

          <div className="w-full rounded-2xl border border-sky-200 bg-sky-50/60 p-3 text-center font-bold text-slate-900">
            Input grounding — Foto kamera + status tiap titik
          </div>

          <ArrowDown className="h-4 w-4 text-slate-400" />

          <div className="grid w-full grid-cols-12 items-center gap-2">
            <div className="col-span-7 rounded-2xl border-2 border-slate-700 bg-slate-50 p-3 text-center font-bold">
              Ada titik baru / terlewat?
            </div>
            <div className="col-span-5 flex items-center gap-1.5">
              <span className="text-[10px] font-bold text-sky-700">Ya →</span>
              <div className="flex-1 rounded-xl border border-sky-300 bg-sky-50 p-2 text-[11px] font-semibold text-sky-900">
                Tambah titik (Tipe + ruang/posisi, disimpan jadi referensi)
              </div>
            </div>
          </div>

          <div className="text-[10px] font-extrabold text-emerald-700">↓ Tidak</div>

          <div className="w-full rounded-2xl border border-slate-300 bg-white p-3 text-center font-bold">
            Input solar harian — Foto selang (wajib)
          </div>

          <ArrowDown className="h-4 w-4 text-slate-400" />

          <div className="grid w-full grid-cols-12 items-center gap-2">
            <div className="col-span-7 rounded-2xl border-2 border-slate-700 bg-slate-50 p-3 text-center font-bold">
              STO punya tangki bulanan?
            </div>
            <div className="col-span-5 flex items-center gap-1.5">
              <span className="text-[10px] font-bold text-cyan-700">Ya →</span>
              <div className="flex-1 rounded-xl border border-cyan-300 bg-cyan-50 p-2 text-[11px] font-semibold text-cyan-900">
                Input solar bulanan (Foto selang)
              </div>
            </div>
          </div>

          <div className="text-[10px] font-extrabold text-emerald-700">↓ Tidak / Lanjut</div>

          <div className="w-full rounded-2xl bg-sky-600 p-3 text-center font-bold text-white">
            Submit laporan — Cap waktu + GPS di foto
          </div>

          <ArrowDown className="h-4 w-4 text-slate-400" />

          <div className="grid w-full grid-cols-12 items-center gap-2">
            <div className="col-span-7 rounded-2xl border-2 border-slate-700 bg-slate-50 p-3 text-center font-bold">
              Ada anomali?
            </div>
            <div className="col-span-5 flex items-center gap-1.5">
              <span className="text-[10px] font-bold text-orange-700">Ya →</span>
              <div className="flex-1 rounded-xl border border-orange-300 bg-orange-50 p-2 text-[11px] font-bold text-orange-900">
                Kirim bot Telegram (Ringkasan + foto)
              </div>
            </div>
          </div>

          <div className="text-[10px] font-extrabold text-emerald-700">↓ Tidak / Selesai</div>
          <div className="rounded-full border-2 border-sky-600 bg-sky-50 px-8 py-2 font-extrabold text-sky-900">
            Selesai
          </div>
        </div>
      </div>

      {/* Flowchart 2 */}
      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-base font-extrabold text-slate-900">Flowchart 2: Siklus Shift, SLA &amp; Tindak Lanjut OM</h2>
            <p className="text-xs text-slate-500">Slot 12/5 &amp; 24/7, batas 1 jam + 2 reminder, darurat &amp; OM</p>
          </div>
          <button
            onClick={() => onNavigate('om')}
            className="rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-500"
          >
            Buka Panel OM
          </button>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 text-xs md:grid-cols-12">
          <div className="flex flex-col items-center space-y-2 md:col-span-8">
            <div className="rounded-full border-2 border-sky-600 bg-sky-50 px-6 py-2 font-extrabold text-sky-900">Shift dimulai</div>
            <ArrowDown className="h-4 w-4 text-slate-400" />
            <div className="w-full rounded-2xl border border-slate-300 bg-white p-3 text-center">
              <div className="font-bold">Sistem buka slot cek</div>
              <div className="text-[11px] text-slate-500">(12/5: 1x, 24/7: 3x sehari)</div>
            </div>
            <ArrowDown className="h-4 w-4 text-slate-400" />
            <div className="w-full rounded-2xl border border-slate-300 bg-slate-50 p-3 text-center">
              <div className="font-bold">Input foto: Sumur, IGB, EGB, 2 selang</div>
              <div className="mt-1 border-t border-slate-200 pt-1 text-[11px]">Input status: Ada / tidak ada + catatan</div>
            </div>
            <ArrowDown className="h-4 w-4 text-slate-400" />

            <div className="w-full rounded-2xl border-2 border-slate-700 bg-white p-3 text-center font-bold">
              Submit tepat waktu? (maks 1 jam, 2 reminder)
            </div>

            <div className="grid w-full grid-cols-2 gap-2">
              <div className="rounded-2xl border border-red-300 bg-red-50 p-2.5 text-center text-[11px] text-red-900">
                <div className="font-extrabold">Tidak → Slot terlewat</div>
                <div>Info ke korlap ({missedCount})</div>
              </div>
              <div className="flex flex-col items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-50 p-2.5 text-center text-[11px] text-emerald-900">
                <div className="font-extrabold">Ya → Ada temuan?</div>
                <div>Lanjut evaluasi</div>
              </div>
            </div>

            <ArrowDown className="h-4 w-4 text-slate-400" />

            <div className="w-full rounded-2xl border-2 border-emerald-400 bg-emerald-50 p-3 text-center font-extrabold text-emerald-900">
              Tidak ada temuan → Simpan, slot hijau ({hijauCount}) → Selesai
            </div>
          </div>

          <div className="flex flex-col items-center justify-end space-y-2.5 border-t border-dashed border-slate-200 pt-4 md:col-span-4 md:border-l md:border-t-0 md:pl-3 md:pt-0">
            <div className="w-full rounded-full border-2 border-orange-500 bg-orange-50 px-2 py-2.5 text-center text-[11px] font-extrabold text-orange-900">
              Lapor darurat (kapan saja)
            </div>
            <ArrowDown className="h-4 w-4 text-orange-500" />
            <div className="w-full rounded-2xl border-2 border-orange-400 bg-orange-50 p-2.5 text-center text-[11px] text-orange-950">
              <div className="font-extrabold">Laporan ke tim OM</div>
              <div>(bot Telegram + foto)</div>
              <div className="mt-1 font-mono text-[10px] font-bold text-orange-700">Antrian: {omLaporanCount}</div>
            </div>
            <ArrowDown className="h-4 w-4 text-emerald-600" />
            <div className="w-full rounded-2xl border-2 border-teal-500 bg-teal-50 p-2.5 text-center text-[11px] text-teal-950">
              <div className="font-extrabold">Tindak lanjut OM</div>
              <div>Verifikasi, eskalasi</div>
              <div className="mt-1 font-mono text-[10px] font-bold text-teal-700">Aktif: {omTindakCount}</div>
            </div>
            <ArrowDown className="h-4 w-4 text-emerald-600" />
            <div className="w-full rounded-full border-2 border-emerald-600 bg-emerald-100 px-2 py-2.5 text-center text-[11px] font-extrabold text-emerald-900">
              Temuan ditutup ({omClosedCount})
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
