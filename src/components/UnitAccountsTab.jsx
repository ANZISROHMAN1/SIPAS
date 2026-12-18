import React, { useState } from 'react';
import { AtSign, Building2, Check, KeyRound, Pencil, Plus, Trash2, UserCheck, Users } from 'lucide-react';

const ROLES = ['Petugas Lapangan', 'Korlap', 'Tim OM', 'Admin STO'];

export default function UnitAccountsTab({ stos = [], unitUsers = [], currentUser, onRefresh }) {
  const isAdmin = !currentUser || currentUser.role === 'Admin STO';
  const [showCreate, setShowCreate] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [form, setForm] = useState({
    username: '',
    password: '',
    unit_name: 'Unit Patroli STO',
    role: 'Petugas Lapangan',
    sto_code: stos[0]?.code || 'ALL',
    full_name: '',
    telegram_id: '',
  });
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const handleCreate = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ ok: false, text: data.error || 'Gagal membuat akun unit.' });
        return;
      }
      setShowCreate(false);
      setForm({
        username: '',
        password: '',
        unit_name: 'Unit Patroli STO',
        role: 'Petugas Lapangan',
        sto_code: stos[0]?.code || 'ALL',
        full_name: '',
        telegram_id: '',
      });
      setFeedback({ ok: true, text: `Akun unit "${data.user.username}" berhasil ditambahkan & disinkronkan.` });
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editingUser) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/users/${editingUser.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          unit_name: editingUser.unit_name,
          role: editingUser.role,
          sto_code: editingUser.sto_code,
          full_name: editingUser.full_name,
          telegram_id: editingUser.telegram_id,
          active: Boolean(editingUser.active),
          ...(editingUser.newPassword ? { password: editingUser.newPassword } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ ok: false, text: data.error || 'Gagal menyimpan perubahan akun.' });
        return;
      }
      setEditingUser(null);
      setFeedback({ ok: true, text: `Profil "${data.user.full_name}" diperbarui & disinkronkan.` });
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (u) => {
    setFeedback(null);
    const res = await fetch(`/api/users/${u.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: !u.active }),
    });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ ok: false, text: data.error || 'Gagal ubah status akun.' });
      return;
    }
    await onRefresh();
  };

  const handleDelete = async (u) => {
    setFeedback(null);
    const res = await fetch(`/api/users/${u.id}`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) {
      setFeedback({ ok: false, text: data.error || 'Gagal menghapus akun.' });
      return;
    }
    setFeedback({ ok: true, text: `Akun "${u.username}" dihapus.` });
    await onRefresh();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div>
          <h2 className="text-base font-extrabold text-slate-900">
            Akun Login Per Unit &amp; Tag PIC Telegram ({unitUsers.length})
          </h2>
          <p className="text-xs text-slate-500">
            Setiap unit memiliki login, STO tugas, nama PIC, dan @username/ID Telegram agar bot otomatis men-tag PIC terkait.
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-500"
          >
            <Plus className="h-4 w-4" /> Tambah Akun Unit
          </button>
        )}
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-2xl border px-4 py-2.5 text-xs font-semibold ${
            feedback.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          <Check className="h-4 w-4 shrink-0" />
          <span>{feedback.text}</span>
        </div>
      )}

      {showCreate && isAdmin && (
        <form onSubmit={handleCreate} className="space-y-3 rounded-3xl border border-sky-200 bg-sky-50/70 p-5">
          <div className="text-xs font-extrabold text-sky-950">Buat Akun Login Unit Baru</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-700">Username Login *</label>
              <input
                required
                placeholder="Mis. rahmat_boo"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700">Password / PIN *</label>
              <input
                required
                type="password"
                placeholder="Minimal 4 karakter"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700">Unit Kerja *</label>
              <input
                required
                placeholder="Mis. Patroli Lapangan BOO"
                value={form.unit_name}
                onChange={(e) => setForm({ ...form, unit_name: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700">STO Tugas *</label>
              <select
                value={form.sto_code}
                onChange={(e) => setForm({ ...form, sto_code: e.target.value })}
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
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700">Nama PIC *</label>
              <input
                required
                placeholder="Nama lengkap PIC"
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-[11px] font-bold text-slate-700">
                ID / @Username Telegram PIC
              </label>
              <input
                placeholder="Contoh: @rahmat_sto atau 6874834483"
                value={form.telegram_id}
                onChange={(e) => setForm({ ...form, telegram_id: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="rounded-xl border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-sky-600 px-5 py-1.5 text-xs font-bold text-white"
            >
              Simpan Akun Unit
            </button>
          </div>
        </form>
      )}

      {editingUser && isAdmin && (
        <form onSubmit={handleSaveEdit} className="space-y-3 rounded-3xl border border-amber-300 bg-amber-50/75 p-5">
          <div className="text-xs font-extrabold text-amber-950">
            Edit Akun Unit: <code>{editingUser.username}</code>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-700">Unit Kerja</label>
              <input
                required
                value={editingUser.unit_name}
                onChange={(e) => setEditingUser({ ...editingUser, unit_name: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700">STO Tugas</label>
              <select
                value={editingUser.sto_code}
                onChange={(e) => setEditingUser({ ...editingUser, sto_code: e.target.value })}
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
              <label className="block text-[11px] font-bold text-slate-700">Peran</label>
              <select
                value={editingUser.role}
                onChange={(e) => setEditingUser({ ...editingUser, role: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700">Nama PIC</label>
              <input
                required
                value={editingUser.full_name}
                onChange={(e) => setEditingUser({ ...editingUser, full_name: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700">ID / @Username Telegram</label>
              <input
                placeholder="@username atau Chat ID"
                value={editingUser.telegram_id}
                onChange={(e) => setEditingUser({ ...editingUser, telegram_id: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700">Reset Password / PIN (Opsional)</label>
              <input
                type="password"
                placeholder="Kosongkan jika tidak ganti"
                value={editingUser.newPassword || ''}
                onChange={(e) => setEditingUser({ ...editingUser, newPassword: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingUser(null)}
              className="rounded-xl border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-amber-600 px-5 py-1.5 text-xs font-bold text-white"
            >
              Simpan Perubahan
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {unitUsers.map((u) => (
          <div
            key={u.id}
            className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs"
          >
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-lg bg-sky-700 px-2 py-0.5 font-mono text-[10px] font-bold text-white">
                    <Building2 className="h-3 w-3" /> {u.sto_code}
                  </span>
                  <span className="rounded-lg bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-800">
                    {u.unit_name}
                  </span>
                  <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                    {u.role}
                  </span>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                    u.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {u.active ? 'Aktif' : 'Nonaktif'}
                </span>
              </div>

              <div className="mt-2.5 flex items-center gap-2 text-sm font-extrabold text-slate-900">
                <UserCheck className="h-4 w-4 text-sky-600" />
                <span>{u.full_name}</span>
                <span className="font-mono text-xs font-normal text-slate-400">@{u.username}</span>
              </div>

              <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-600">
                <AtSign className="h-3.5 w-3.5 text-sky-600" />
                <span>
                  Tag Telegram:{' '}
                  {u.telegram_id ? (
                    <strong className="font-mono text-sky-800">{u.telegram_id}</strong>
                  ) : (
                    <span className="text-amber-700">Belum diisi (tag nama biasa)</span>
                  )}
                </span>
              </div>
            </div>

            {isAdmin && (
              <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-2.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setEditingUser({ ...u, newPassword: '' })}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1 font-bold text-slate-700 hover:bg-slate-100"
                >
                  <Pencil className="h-3 w-3" /> Edit / Reset PIN
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleActive(u)}
                  className="rounded-xl border border-slate-200 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {u.active ? 'Nonaktifkan' : 'Aktifkan'}
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(u)}
                  className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-2.5 py-1 font-bold text-red-700 hover:bg-red-100"
                >
                  <Trash2 className="h-3 w-3" /> Hapus
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
