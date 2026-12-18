import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  AtSign,
  Building2,
  Eye,
  EyeOff,
  KeyRound,
  LogIn,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { saveAuthSession } from '../utils/auth';

const UNIT_PRESETS = ['Unit Patroli STO', 'Unit Korlap Area', 'Unit Tim OM', 'Unit Power & Genset'];

export default function UnitLoginScreen({ onAuthenticated }) {
  const [mode, setMode] = useState('login'); // 'login' | 'register'
  const [stos, setStos] = useState([]);
  const [hasCustomUsers, setHasCustomUsers] = useState(true);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);

  const [unitName, setUnitName] = useState('Unit Patroli STO');
  const [role, setRole] = useState('Petugas Lapangan');
  const [stoCode, setStoCode] = useState('ALL');
  const [fullName, setFullName] = useState('');
  const [telegramId, setTelegramId] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/api/auth/public-stos')
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data?.stos)) {
          setStos(data.stos);
        }
        if (typeof data?.hasCustomUsers === 'boolean') {
          setHasCustomUsers(data.hasCustomUsers);
        }
      })
      .catch(() => {});
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const body =
        mode === 'login'
          ? { username, password, remember }
          : {
              username,
              password,
              unit_name: unitName,
              role,
              sto_code: stoCode,
              full_name: fullName,
              telegram_id: telegramId,
              remember,
            };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Gagal memproses login unit.');
        return;
      }
      saveAuthSession(data.token, data.user, remember);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-[#F4F7FB] via-sky-50 to-cyan-50/70 px-4 py-8">
      <div className="w-full max-w-md space-y-4">
        <div className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl shadow-sky-900/10">
          <div className="border-b border-slate-100 bg-gradient-to-r from-sky-700 via-sky-600 to-cyan-500 px-6 py-5 text-center text-white">
            <div className="mx-auto flex w-48 items-center justify-center rounded-2xl bg-white p-2 shadow-md">
              <img src="/logo-sipas.jpg" alt="SIPAS — Sistem Patroli STO" className="h-auto w-full object-contain" />
            </div>
            <h1 className="mt-3 text-lg font-extrabold tracking-tight">Login Unit &amp; PIC SIPAS</h1>
            <p className="mt-0.5 text-[11px] text-sky-50">
              Masuk sesuai unit &amp; STO agar update Telegram otomatis men-tag PIC dan Korlap.
            </p>
          </div>

          <div className="p-5 sm:p-6">
            <div className="grid grid-cols-2 gap-1 rounded-2xl border border-slate-200 bg-slate-100 p-1 text-xs font-bold">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                }}
                className={`flex items-center justify-center gap-1.5 rounded-xl py-2 transition ${
                  mode === 'login' ? 'bg-white text-sky-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LogIn className="h-3.5 w-3.5" /> Masuk Akun
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError('');
                }}
                className={`flex items-center justify-center gap-1.5 rounded-xl py-2 transition ${
                  mode === 'register' ? 'bg-white text-sky-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <UserPlus className="h-3.5 w-3.5" /> Daftar Akun Unit
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-4 space-y-3">
              {mode === 'register' && (
                <>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">Unit Kerja *</label>
                    <input
                      required
                      value={unitName}
                      onChange={(e) => setUnitName(e.target.value)}
                      placeholder="Mis. Unit Patroli STO BOO"
                      className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                    />
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {UNIT_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setUnitName(preset)}
                          className={`rounded-lg px-2 py-0.5 text-[10px] font-semibold transition ${
                            unitName === preset
                              ? 'bg-sky-600 text-white'
                              : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-sky-50'
                          }`}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700">STO Penugasan *</label>
                      <select
                        value={stoCode}
                        onChange={(e) => setStoCode(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                      >
                        <option value="ALL">Semua STO (ALL)</option>
                        {stos.map((s) => (
                          <option key={s.id} value={s.code}>
                            {s.code} — {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700">Peran *</label>
                      <select
                        value={role}
                        onChange={(e) => setRole(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                      >
                        <option value="Petugas Lapangan">Petugas Lapangan</option>
                        <option value="Korlap">Korlap</option>
                        <option value="Tim OM">Tim OM</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">Nama Lengkap PIC *</label>
                    <input
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Contoh: Ahmad Fauzi"
                      className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700">
                      ID / @Username Telegram PIC
                    </label>
                    <div className="relative mt-1">
                      <AtSign className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-slate-400" />
                      <input
                        value={telegramId}
                        onChange={(e) => setTelegramId(e.target.value)}
                        placeholder="@ahmad_fauzi atau 6874834483"
                        className="w-full rounded-xl border border-slate-300 py-2 pr-3 pl-8 text-xs"
                      />
                    </div>
                    <p className="mt-0.5 text-[10px] text-slate-500">
                      Dipakai bot Telegram untuk otomatis men-tag Anda saat patroli/temuan dikirim.
                    </p>
                  </div>
                </>
              )}

              <div>
                <label className="block text-[11px] font-bold text-slate-700">Username Login *</label>
                <div className="relative mt-1">
                  <Users className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-slate-400" />
                  <input
                    required
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={mode === 'login' ? 'Mis. admin atau ahmad_boo' : 'Mis. ahmad_boo'}
                    className="w-full rounded-xl border border-slate-300 py-2 pr-3 pl-8 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700">Password / PIN *</label>
                <div className="relative mt-1">
                  <KeyRound className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-slate-400" />
                  <input
                    required
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimal 4 karakter / PIN"
                    className="w-full rounded-xl border border-slate-300 py-2 pr-9 pl-8 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute top-2 right-2.5 text-slate-400 hover:text-slate-600"
                    tabIndex={-1}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                />
                Ingat sesi login saya di perangkat ini
              </label>

              {error && (
                <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-sky-600 to-cyan-500 px-5 py-2.5 text-xs font-extrabold text-white shadow-md transition hover:from-sky-500 hover:to-cyan-400 disabled:opacity-50"
              >
                {mode === 'login' ? <LogIn className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />}
                {submitting
                  ? 'Memproses...'
                  : mode === 'login'
                    ? 'Masuk ke Dashboard SIPAS'
                    : 'Buat Akun Unit & Masuk'}
              </button>
            </form>

            {mode === 'login' && !hasCustomUsers && (
              <div className="mt-4 rounded-2xl border border-sky-200 bg-sky-50/75 p-3 text-[11px] text-sky-950">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold">Akun Admin Awal (Siap Pakai):</div>
                    <div>
                      Username: <code>admin</code> • PIN: <code>123456</code>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setUsername('admin');
                      setPassword('123456');
                    }}
                    className="shrink-0 rounded-xl bg-sky-600 px-2.5 py-1.5 text-[10px] font-bold text-white hover:bg-sky-500"
                  >
                    Isi Otomatis
                  </button>
                </div>
              </div>
            )}

            <div className="mt-4 flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
              <span>Data Akun Unit tersinkron aman ke tab Akun_Unit Google Sheet</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
