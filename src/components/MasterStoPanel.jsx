import React, { useState } from 'react';
import {
  Building2,
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Fuel,
  MapPin,
  Navigation,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { formatWib } from '../utils/format';
import { requestBrowserGps } from '../utils/gps';
import UnitAccountsTab from './UnitAccountsTab';

export default function MasterStoPanel({ stos, points, unitUsers = [], currentUser = null, settings = {}, onRefresh }) {
  const [masterSubTab, setMasterSubTab] = useState('stos');
  const [selectedStoId, setSelectedStoId] = useState(stos[0]?.id || null);
  const [showNewSto, setShowNewSto] = useState(stos.length === 0);
  const [newSto, setNewSto] = useState({
    code: '',
    name: '',
    region: '',
    operation_mode: '24/7',
    has_monthly_tank: false,
    lat: -6.2,
    lng: 106.8166,
    geofence_radius_m: 350,
    assigned_officer: '',
    korlap_name: '',
  });

  const [newPointType, setNewPointType] = useState('IGB');
  const [newPointRoom, setNewPointRoom] = useState('');
  const [newPointName, setNewPointName] = useState('');
  const [saving, setSaving] = useState(false);
  const [editingSto, setEditingSto] = useState(null);
  const [gpsLoadingTarget, setGpsLoadingTarget] = useState('');
  const [gpsFillMsg, setGpsFillMsg] = useState('');

  // Google Sheets sync controls
  const [sheetIdInput, setSheetIdInput] = useState(
    settings.gsheet_spreadsheet_id || '1XZ6-ZmWA70TGZa0vfUxoJVRGDE7zq1dhDkDz_C016z4'
  );
  const [webhookUrl, setWebhookUrl] = useState(settings.gsheet_webhook_url || '');
  const [showSheetConfig, setShowSheetConfig] = useState(false);
  const [showAppsScriptModal, setShowAppsScriptModal] = useState(false);
  const [appsScriptCode, setAppsScriptCode] = useState('');
  const [copiedScript, setCopiedScript] = useState(false);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [webhookStatusMsg, setWebhookStatusMsg] = useState('');
  const [syncing, setSyncing] = useState('');
  const [syncMessage, setSyncMessage] = useState('');

  const activeSto = stos.find((s) => s.id === selectedStoId) || stos[0];
  const stoPoints = points.filter((p) => p.sto_id === activeSto?.id);

  const handleToggleMode = async (sto) => {
    const nextMode = sto.operation_mode === '24/7' ? '12/5' : '24/7';
    await fetch(`/api/stos/${sto.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operation_mode: nextMode }),
    });
    await onRefresh();
  };

  const handleToggleMonthlyTank = async (sto) => {
    await fetch(`/api/stos/${sto.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ has_monthly_tank: !sto.has_monthly_tank }),
    });
    await onRefresh();
  };

  const handleCreateSto = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch('/api/stos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newSto),
      });
      if (res.ok) {
        setShowNewSto(false);
        setNewSto({ ...newSto, code: '', name: '' });
        await onRefresh();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleAddPoint = async (e) => {
    e.preventDefault();
    if (!activeSto || !newPointRoom.trim()) return;
    await fetch(`/api/stos/${activeSto.id}/points`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: newPointType,
        name: newPointName.trim() || `${newPointType.toUpperCase()} — ${newPointRoom.trim()}`,
        location_room: newPointRoom.trim(),
        created_by: 'Admin STO',
      }),
    });
    setNewPointRoom('');
    setNewPointName('');
    await onRefresh();
  };

  const handleDeletePoint = async (ptId) => {
    await fetch(`/api/points/${ptId}`, { method: 'DELETE' });
    await onRefresh();
  };

  const handleUseMyGps = async (target) => {
    setGpsLoadingTarget(target);
    setGpsFillMsg('');
    try {
      const pos = await requestBrowserGps();
      if (target === 'new') {
        setNewSto((prev) => ({ ...prev, lat: Number(pos.lat.toFixed(6)), lng: Number(pos.lng.toFixed(6)) }));
      } else if (target === 'edit' && editingSto) {
        setEditingSto((prev) => ({ ...prev, lat: Number(pos.lat.toFixed(6)), lng: Number(pos.lng.toFixed(6)) }));
      }
      setGpsFillMsg(`Koordinat GPS perangkat diisi: ${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}`);
    } catch (err) {
      setGpsFillMsg(`Gagal baca GPS: ${err.message}`);
    } finally {
      setGpsLoadingTarget('');
    }
  };

  const handleSaveEditSto = async (e) => {
    e.preventDefault();
    if (!editingSto) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/stos/${editingSto.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editingSto.name,
          region: editingSto.region,
          lat: Number(editingSto.lat),
          lng: Number(editingSto.lng),
          geofence_radius_m: Number(editingSto.geofence_radius_m) || 350,
          assigned_officer: editingSto.assigned_officer,
          korlap_name: editingSto.korlap_name,
          operation_mode: editingSto.operation_mode,
          has_monthly_tank: Boolean(editingSto.has_monthly_tank),
        }),
      });
      if (res.ok) {
        setEditingSto(null);
        await onRefresh();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSheetConfig = async (e) => {
    e.preventDefault();
    await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gsheet_spreadsheet_id: sheetIdInput,
        gsheet_webhook_url: webhookUrl,
      }),
    });
    setSyncMessage('Konfigurasi Google Sheets disimpan.');
    setShowSheetConfig(false);
    await onRefresh();
  };

  const handlePullFromSheet = async () => {
    setSyncing('pull');
    setSyncMessage('');
    try {
      const res = await fetch('/api/gsheets/pull', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menarik data dari Google Sheets');
      setSyncMessage(
        `Berhasil tarik dari Google Sheets: ${data.importedStos || 0} STO, ${data.importedPoints || 0} titik, ${data.importedSlots || 0} slot, & ${data.importedFindings || 0} temuan OM disinkronkan (${data.mode}).`
      );
      await onRefresh();
    } catch (err) {
      setSyncMessage(`Error: ${err.message}`);
    } finally {
      setSyncing('');
    }
  };

  const handlePushToSheet = async () => {
    setSyncing('push');
    setSyncMessage('');
    try {
      const res = await fetch('/api/gsheets/push', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menyinkronkan ke Google Sheets');
      setSyncMessage(`Semua tabel SIPAS berhasil dikirim ke Google Sheets (${data.mode}).`);
      await onRefresh();
    } catch (err) {
      setSyncMessage(`Error: ${err.message}`);
    } finally {
      setSyncing('');
    }
  };

  const openAppsScriptModal = async () => {
    setShowAppsScriptModal(true);
    setWebhookStatusMsg('');
    if (!appsScriptCode) {
      const res = await fetch('/api/gsheets/apps-script');
      const data = await res.json();
      setAppsScriptCode(data.code || '');
    }
  };

  const handleCopyScript = async () => {
    if (!appsScriptCode) return;
    await navigator.clipboard.writeText(appsScriptCode);
    setCopiedScript(true);
    setTimeout(() => setCopiedScript(false), 2500);
  };

  const handleTestAndSaveWebhook = async (e) => {
    e.preventDefault();
    setTestingWebhook(true);
    setWebhookStatusMsg('');
    try {
      const res = await fetch('/api/gsheets/test-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          webhookUrl,
          spreadsheetId: sheetIdInput,
          save: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal menghubungi Apps Script');
      setWebhookStatusMsg(
        `Terhubung ke "${data.ping?.spreadsheetName || 'SIPAS'}"! Mode standalone Apps Script sekarang aktif.`
      );
      setSyncMessage('Apps Script Web App aktif — SIPAS siap berjalan lancar tanpa Antigravity.');
      await onRefresh();
    } catch (err) {
      setWebhookStatusMsg(`Gagal: ${err.message}`);
    } finally {
      setTestingWebhook(false);
    }
  };

  const activeSpreadsheetId = settings.gsheet_spreadsheet_id || sheetIdInput;
  const hasWebhook = Boolean((settings.gsheet_webhook_url || '').trim());

  return (
    <div className="space-y-6">
      {/* Google Sheets Integration Banner */}
      <div className="rounded-3xl border border-emerald-200 bg-gradient-to-r from-emerald-50/90 via-white to-sky-50/70 p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-600 text-white shadow-xs">
              <FileSpreadsheet className="h-5 w-5" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-extrabold text-slate-900">Database Google Sheets Terhubung</h2>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${hasWebhook
                    ? 'bg-emerald-600 text-white'
                    : 'bg-amber-100 text-amber-800'
                    }`}
                >
                  {hasWebhook ? 'Standalone Apps Script Aktif ✓' : 'Mode Sesi Antigravity'}
                </span>
                <a
                  href={`https://docs.google.com/spreadsheets/d/${activeSpreadsheetId}/edit`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 hover:bg-emerald-200"
                >
                  Buka Spreadsheet <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <p className="mt-0.5 text-xs text-slate-600">
                9 tab terstruktur: <code>Master_STO</code>, <code>Titik_Referensi</code>, <code>Patrol_Slots</code>,{' '}
                <code>Detail_Patroli</code>, <code>Temuan_OM</code>, <code>Log_Telegram</code>,{' '}
                <code>Log_Keamanan</code>, <code>Bot_Subscribers</code>, <code>Akun_Unit</code>.
                {settings.gsheet_last_sync_at && (
                  <span className="ml-2 text-[11px] font-medium text-emerald-700">
                    Sync terakhir: {formatWib(settings.gsheet_last_sync_at)}
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={Boolean(syncing)}
              onClick={handlePullFromSheet}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3.5 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
            >
              <Download className={`h-3.5 w-3.5 ${syncing === 'pull' ? 'animate-bounce' : ''}`} />
              {syncing === 'pull' ? 'Menarik...' : 'Tarik Master dari Sheet'}
            </button>
            <button
              type="button"
              disabled={Boolean(syncing)}
              onClick={handlePushToSheet}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:bg-emerald-500 disabled:opacity-50"
            >
              <Upload className={`h-3.5 w-3.5 ${syncing === 'push' ? 'animate-bounce' : ''}`} />
              {syncing === 'push' ? 'Mengirim...' : 'Push Semua Data ke Sheet'}
            </button>
            <button
              type="button"
              onClick={openAppsScriptModal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-sky-500"
            >
              <Code2 className="h-3.5 w-3.5" /> Pasang Apps Script (Standalone)
            </button>
            <button
              type="button"
              onClick={() => setShowSheetConfig((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Pengaturan
            </button>
          </div>
        </div>

        {syncMessage && (
          <div
            className={`mt-3 rounded-xl border px-3.5 py-2 text-xs font-semibold ${syncMessage.startsWith('Error')
              ? 'border-red-200 bg-red-50 text-red-700'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
              }`}
          >
            {syncMessage}
          </div>
        )}

        {showSheetConfig && (
          <form onSubmit={handleSaveSheetConfig} className="mt-4 grid grid-cols-1 gap-3 border-t border-emerald-200/60 pt-4 sm:grid-cols-12">
            <div className="sm:col-span-5">
              <label className="block text-[11px] font-bold text-slate-700">Spreadsheet ID atau URL</label>
              <input
                type="text"
                value={sheetIdInput}
                onChange={(e) => setSheetIdInput(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              />
            </div>
            <div className="sm:col-span-5">
              <label className="block text-[11px] font-bold text-slate-700">
                Apps Script Web App URL (Opsional untuk mode standalone)
              </label>
              <input
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://script.google.com/macros/s/.../exec"
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              />
            </div>
            <div className="flex items-end sm:col-span-2">
              <button
                type="submit"
                className="w-full rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-500"
              >
                Simpan
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Sub-tabs Master STO vs Akun Login Unit */}
      <div className="inline-flex flex-wrap gap-1 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-2xs">
        <button
          type="button"
          onClick={() => setMasterSubTab('stos')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition ${
            masterSubTab === 'stos' ? 'bg-sky-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Building2 className="h-3.5 w-3.5" /> Master STO &amp; Titik ({stos.length})
        </button>
        <button
          type="button"
          onClick={() => setMasterSubTab('users')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition ${
            masterSubTab === 'users' ? 'bg-sky-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Users className="h-3.5 w-3.5" /> Akun Login Unit &amp; PIC ({unitUsers.length})
        </button>
      </div>

      {masterSubTab === 'users' ? (
        <UnitAccountsTab stos={stos} unitUsers={unitUsers} currentUser={currentUser} onRefresh={onRefresh} />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-6">
          <div className="flex items-center justify-between rounded-3xl border border-slate-200 bg-white p-5 shadow-2xs">
            <div>
              <h2 className="text-base font-extrabold text-slate-900">Daftar Master STO</h2>
              <p className="text-xs text-slate-500">
                Atur pola operasional (12/5 vs 24/7), tangki bulanan, &amp; geofence.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowNewSto((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-500"
            >
              <Plus className="h-4 w-4" /> Tambah STO
            </button>
          </div>

          {showNewSto && (
            <form onSubmit={handleCreateSto} className="space-y-3 rounded-3xl border border-sky-200 bg-sky-50/70 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-extrabold text-sky-950">
                  Tambah STO Baru (Otomatis dibuat 1 Sumur, 1 EGB, 1 IGB)
                </div>
                <button
                  type="button"
                  onClick={() => handleUseMyGps('new')}
                  disabled={gpsLoadingTarget === 'new'}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-500"
                >
                  <Navigation className="h-3.5 w-3.5" />
                  {gpsLoadingTarget === 'new' ? 'Membaca GPS...' : 'Gunakan GPS Saya'}
                </button>
              </div>
              {gpsFillMsg && <div className="text-[11px] font-semibold text-sky-800">{gpsFillMsg}</div>}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">Kode STO *</label>
                  <input
                    required
                    placeholder="Mis: STO-BGR atau BOO"
                    value={newSto.code}
                    onChange={(e) => setNewSto({ ...newSto, code: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">Nama STO *</label>
                  <input
                    required
                    placeholder="Mis: STO Bogor"
                    value={newSto.name}
                    onChange={(e) => setNewSto({ ...newSto, name: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">Witel / Area</label>
                  <input
                    placeholder="Mis: Witel Bogor"
                    value={newSto.region}
                    onChange={(e) => setNewSto({ ...newSto, region: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">Radius Geofence (meter)</label>
                  <input
                    type="number"
                    placeholder="350"
                    value={newSto.geofence_radius_m}
                    onChange={(e) => setNewSto({ ...newSto, geofence_radius_m: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">Latitude Lokasi STO</label>
                  <input
                    type="number"
                    step="any"
                    value={newSto.lat}
                    onChange={(e) => setNewSto({ ...newSto, lat: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">Longitude Lokasi STO</label>
                  <input
                    type="number"
                    step="any"
                    value={newSto.lng}
                    onChange={(e) => setNewSto({ ...newSto, lng: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">Petugas Default</label>
                  <input
                    placeholder="Nama Petugas"
                    value={newSto.assigned_officer}
                    onChange={(e) => setNewSto({ ...newSto, assigned_officer: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">
                    Korlap Penanggung Jawab &amp; @Telegram
                  </label>
                  <input
                    placeholder="Contoh: Budi (@budi_korlap)"
                    value={newSto.korlap_name}
                    onChange={(e) => setNewSto({ ...newSto, korlap_name: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                  <p className="mt-0.5 text-[10px] text-slate-500">
                    Cantumkan <code>@username</code> Telegram agar otomatis di-tag saat petugas submit.
                  </p>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">Pola Shift</label>
                  <select
                    value={newSto.operation_mode}
                    onChange={(e) => setNewSto({ ...newSto, operation_mode: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    <option value="24/7">24/7 (3x cek/hari)</option>
                    <option value="12/5">12/5 (1x cek/hari)</option>
                  </select>
                </div>
                <label className="mt-5 flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={newSto.has_monthly_tank}
                    onChange={(e) => setNewSto({ ...newSto, has_monthly_tank: e.target.checked })}
                  />
                  Punya Tangki Bulanan
                </label>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewSto(false)}
                  className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[40px] rounded-xl bg-sky-600 px-5 py-1.5 text-xs font-bold text-white"
                >
                  Simpan STO
                </button>
              </div>
            </form>
          )}

          {editingSto && (
            <form onSubmit={handleSaveEditSto} className="space-y-3 rounded-3xl border border-amber-300 bg-amber-50/70 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-extrabold text-amber-950">Edit STO {editingSto.code}</div>
                <button
                  type="button"
                  onClick={() => handleUseMyGps('edit')}
                  disabled={gpsLoadingTarget === 'edit'}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-500"
                >
                  <Navigation className="h-3.5 w-3.5" />
                  {gpsLoadingTarget === 'edit' ? 'Membaca GPS...' : 'Set GPS Lokasi Saya'}
                </button>
              </div>
              {gpsFillMsg && <div className="text-[11px] font-semibold text-amber-900">{gpsFillMsg}</div>}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">Nama STO</label>
                  <input
                    required
                    value={editingSto.name}
                    onChange={(e) => setEditingSto({ ...editingSto, name: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">Radius Geofence (m)</label>
                  <input
                    type="number"
                    value={editingSto.geofence_radius_m}
                    onChange={(e) => setEditingSto({ ...editingSto, geofence_radius_m: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">Latitude</label>
                  <input
                    type="number"
                    step="any"
                    value={editingSto.lat}
                    onChange={(e) => setEditingSto({ ...editingSto, lat: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">Longitude</label>
                  <input
                    type="number"
                    step="any"
                    value={editingSto.lng}
                    onChange={(e) => setEditingSto({ ...editingSto, lng: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">Petugas</label>
                  <input
                    value={editingSto.assigned_officer}
                    onChange={(e) => setEditingSto({ ...editingSto, assigned_officer: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-700">Korlap &amp; @Telegram</label>
                  <input
                    placeholder="Contoh: Budi (@budi_korlap)"
                    value={editingSto.korlap_name}
                    onChange={(e) => setEditingSto({ ...editingSto, korlap_name: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingSto(null)}
                  className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[40px] rounded-xl bg-amber-600 px-5 py-1.5 text-xs font-bold text-white"
                >
                  Simpan Perubahan
                </button>
              </div>
            </form>
          )}

          <div className="space-y-3">
            {stos.map((sto) => (
              <div
                key={sto.id}
                onClick={() => setSelectedStoId(sto.id)}
                className={`cursor-pointer rounded-2xl border bg-white p-5 transition ${activeSto?.id === sto.id
                  ? 'border-sky-600 ring-2 ring-sky-500/20 shadow-md'
                  : 'border-slate-200 hover:border-slate-300 shadow-2xs'
                  }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="rounded-lg bg-sky-700 px-2.5 py-0.5 font-mono text-xs font-bold text-white">
                        {sto.code}
                      </span>
                      <span className="text-sm font-extrabold text-slate-900">{sto.name}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {sto.region} • Petugas: <strong className="text-slate-700">{sto.assigned_officer}</strong> • Korlap:{' '}
                      <strong className="text-slate-700">{sto.korlap_name}</strong>
                    </p>
                    <p className="mt-1 flex items-center gap-1 font-mono text-[11px] text-slate-400">
                      <MapPin className="h-3 w-3 text-sky-600" /> {sto.lat.toFixed(4)}, {sto.lng.toFixed(4)} (Radius{' '}
                      {sto.geofence_radius_m}m)
                    </p>
                  </div>
                  <Building2 className="h-5 w-5 text-slate-300" />
                </div>

                <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggleMode(sto);
                    }}
                    className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                  >
                    Pola: {sto.operation_mode} ({sto.operation_mode === '24/7' ? '3x/hari' : '1x/hari'})
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggleMonthlyTank(sto);
                    }}
                    className={`inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-[11px] font-bold ${sto.has_monthly_tank
                      ? 'border-cyan-200 bg-cyan-50 text-cyan-800'
                      : 'border-slate-200 bg-slate-50 text-slate-600'
                      }`}
                  >
                    <Fuel className="h-3.5 w-3.5" />
                    Tangki Bulanan: {sto.has_monthly_tank ? 'Ya' : 'Tidak'}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingSto({ ...sto });
                      setGpsFillMsg('');
                    }}
                    className="inline-flex items-center gap-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-bold text-amber-800 hover:bg-amber-100"
                  >
                    <Pencil className="h-3 w-3" /> Edit / Set GPS
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-6">
          {activeSto ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-2xs">
              <h3 className="text-base font-extrabold text-slate-900">
                Titik Referensi Grounding — {activeSto.code}
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Default minimal 1 titik per tipe (sumur, EGB, IGB) + titik tambahan yang disimpan sebagai referensi.
              </p>

              <form
                onSubmit={handleAddPoint}
                className="mt-4 grid grid-cols-1 gap-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-3.5 sm:grid-cols-12"
              >
                <select
                  value={newPointType}
                  onChange={(e) => setNewPointType(e.target.value)}
                  className="rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-bold sm:col-span-3"
                >
                  <option value="sumur">Sumur</option>
                  <option value="EGB">EGB</option>
                  <option value="IGB">IGB</option>
                </select>
                <input
                  required
                  value={newPointRoom}
                  onChange={(e) => setNewPointRoom(e.target.value)}
                  placeholder="Ruang / posisi..."
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:col-span-4"
                />
                <input
                  value={newPointName}
                  onChange={(e) => setNewPointName(e.target.value)}
                  placeholder="Label (opsional)"
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:col-span-3"
                />
                <button
                  type="submit"
                  className="rounded-xl bg-sky-600 px-3 py-2 text-xs font-bold text-white hover:bg-sky-500 sm:col-span-2"
                >
                  Tambah
                </button>
              </form>

              <div className="mt-4 space-y-2.5">
                {stoPoints.map((pt) => (
                  <div
                    key={pt.id}
                    className="flex items-center justify-between rounded-2xl border border-slate-200 px-4 py-3 text-xs"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-extrabold uppercase text-slate-800">
                          {pt.type}
                        </span>
                        <span className="font-bold text-slate-900">{pt.name}</span>
                        {pt.is_default ? (
                          <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                            Default
                          </span>
                        ) : (
                          <span className="rounded-md bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-700">
                            Referensi Tambahan
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        Ruang/Posisi: {pt.location_room} • Dibuat oleh: {pt.created_by}
                      </div>
                    </div>

                    {!pt.is_default && (
                      <button
                        type="button"
                        onClick={() => handleDeletePoint(pt.id)}
                        className="rounded-xl p-2 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        title="Hapus titik tambahan"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center text-xs text-slate-500">
              Tambahkan STO atau klik <strong>Tarik Master dari Sheet</strong> untuk mulai melihat daftar titik referensi.
            </div>
          )}
        </div>
      </div>
      )}

      {/* Apps Script Standalone Modal */}
      {showAppsScriptModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs">
          <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-3xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-sky-500/30 bg-gradient-to-r from-sky-700 to-sky-600 px-6 py-4 text-white">
              <div className="flex items-center gap-2.5">
                <Code2 className="h-5 w-5 text-cyan-400" />
                <div>
                  <h3 className="text-sm font-extrabold">Pasang Google Apps Script (Mode Mandiri Tanpa Antigravity)</h3>
                  <p className="text-[11px] text-slate-300">
                    Sekali pasang di Google Sheets Anda, web SIPAS bisa baca &amp; tulis langsung dari Terminal/server mana pun.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAppsScriptModal(false)}
                className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4 p-6 text-xs">
              <ol className="list-decimal space-y-1.5 rounded-2xl border border-sky-200 bg-sky-50/70 p-4 pl-8 text-slate-800">
                <li>
                  Buka{' '}
                  <a
                    href={`https://docs.google.com/spreadsheets/d/${activeSpreadsheetId}/edit`}
                    target="_blank"
                    rel="noreferrer"
                    className="font-bold text-sky-700 underline"
                  >
                    Spreadsheet SIPAS Anda
                  </a>{' '}
                  → klik menu <strong>Extensions → Apps Script</strong>.
                </li>
                <li>Hapus kode bawaan di <code>Code.gs</code>, lalu salin &amp; tempel kode di bawah ini dan simpan.</li>
                <li>
                  <strong>Wajib 1x Otorisasi &amp; Trigger 24/7:</strong> Di toolbar atas editor Apps Script, pilih fungsi{' '}
                  <code>otorisasiDanAktifkan247</code> lalu klik <strong>Run → Review permissions → Allow</strong> agar izin{' '}
                  <code>UrlFetchApp.fetch</code> (kirim Telegram) &amp; trigger 5 menit aktif penuh.
                </li>
                <li>
                  Klik <strong>Deploy → New deployment</strong> (atau <strong>Manage deployments → Edit → New version → Deploy</strong>) → tipe <strong>Web app</strong> → set{' '}
                  <em>Execute as</em>: <strong>Me</strong> &amp; <em>Who has access</em>: <strong>Anyone</strong>.
                </li>
                <li>Salin URL Web App (<code>.../exec</code>), tempel di form bawah lalu klik <strong>Uji Koneksi &amp; Simpan</strong>.</li>
              </ol>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="font-bold text-slate-800">Kode Google Apps Script (<code>scripts/google-apps-script.gs</code>)</span>
                  <button
                    type="button"
                    onClick={handleCopyScript}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-slate-700"
                  >
                    {copiedScript ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedScript ? 'Tersalin!' : 'Salin Kode Apps Script'}
                  </button>
                </div>
                <pre className="max-h-56 overflow-auto rounded-2xl border border-slate-800 bg-slate-950 p-4 font-mono text-[11px] leading-relaxed text-emerald-300">
                  {appsScriptCode || 'Memuat kode Apps Script...'}
                </pre>
              </div>

              <form onSubmit={handleTestAndSaveWebhook} className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <label className="block text-xs font-extrabold text-slate-800">
                  Tempel Web App URL Hasil Deploy (<code>https://script.google.com/macros/s/.../exec</code>)
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="url"
                    required
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    placeholder="https://script.google.com/macros/s/AKfycb.../exec"
                    className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={testingWebhook}
                    className="rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {testingWebhook ? 'Menguji...' : 'Uji Koneksi & Simpan'}
                  </button>
                </div>
                {webhookStatusMsg && (
                  <div
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold ${webhookStatusMsg.startsWith('Gagal')
                      ? 'border-red-200 bg-red-50 text-red-700'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      }`}
                  >
                    {webhookStatusMsg}
                  </div>
                )}
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
