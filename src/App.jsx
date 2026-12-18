import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  AtSign,
  Bot,
  Building2,
  ClipboardList,
  Clock,
  GitBranch,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  UserCheck,
  UserCog,
  Wrench,
  X,
} from 'lucide-react';
import ShiftSlotDashboard from './components/ShiftSlotDashboard';
import PatrolFormWizard from './components/PatrolFormWizard';
import OmFindingsBoard from './components/OmFindingsBoard';
import MasterStoPanel from './components/MasterStoPanel';
import TelegramAndSecurityPanel from './components/TelegramAndSecurityPanel';
import FlowchartExplorer from './components/FlowchartExplorer';
import EmergencyModal from './components/EmergencyModal';
import MobilePreviewShell from './components/MobilePreviewShell';
import UnitLoginScreen from './components/UnitLoginScreen';
import { clearAuthSession, getStoredAuthToken, getStoredAuthUser, saveAuthSession } from './utils/auth';
import { formatWib } from './utils/format';

export default function App() {
  const [currentUser, setCurrentUser] = useState(() => getStoredAuthUser());
  const [activeTab, setActiveTab] = useState('dashboard');
  const [activeSlotId, setActiveSlotId] = useState(null);
  const [role, setRole] = useState(() => getStoredAuthUser()?.role || 'Petugas Lapangan');
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [profileForm, setProfileForm] = useState({
    unit_name: '',
    sto_code: 'ALL',
    full_name: '',
    telegram_id: '',
    password: '',
  });
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState(null);
  const [emergencyOpen, setEmergencyOpen] = useState(false);
  const isInsideMobileFrame =
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('mobileFrame') === '1';
  const [mobilePreviewOpen, setMobilePreviewOpen] = useState(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('preview') === 'mobile'
  );

  const [data, setData] = useState({
    stos: [],
    points: [],
    slots: [],
    findings: [],
    telegramLogs: [],
    securityLogs: [],
    settings: {},
    telegramStatus: {},
    subscribers: [],
    unitUsers: [],
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [nowIso, setNowIso] = useState(() => new Date().toISOString());

  const fetchDashboard = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch('/api/dashboard');
      const json = await res.json();
      setData(json);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const syncAllData = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch('/api/sync', { method: 'POST' });
      const json = await res.json();
      if (res.ok && json.stos) {
        setData(json);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const handleAuthenticated = useCallback((user) => {
    setCurrentUser(user);
    if (user?.role) setRole(user.role);
  }, []);

  const handleLogout = useCallback(() => {
    clearAuthSession();
    setCurrentUser(null);
    setActiveSlotId(null);
    setActiveTab('dashboard');
    setProfileModalOpen(false);
  }, []);

  const openProfileModal = useCallback(() => {
    if (!currentUser) return;
    setProfileFeedback(null);
    setProfileForm({
      unit_name: currentUser.unit_name || 'Unit Patroli STO',
      sto_code: currentUser.sto_code || 'ALL',
      full_name: currentUser.full_name || '',
      telegram_id: currentUser.telegram_id || '',
      password: '',
    });
    setProfileModalOpen(true);
  }, [currentUser]);

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setProfileSaving(true);
    setProfileFeedback(null);
    try {
      const res = await fetch('/api/auth/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profileForm),
      });
      const json = await res.json();
      if (!res.ok) {
        setProfileFeedback({ ok: false, text: json.error || 'Gagal memperbarui profil unit.' });
        return;
      }
      const remember = Boolean(window.localStorage.getItem('sipas_unit_token'));
      saveAuthSession(json.token, json.user, remember);
      setCurrentUser(json.user);
      if (json.user?.role) setRole(json.user.role);
      setProfileFeedback({ ok: true, text: 'Profil PIC & @Telegram tersimpan & disinkronkan.' });
      await fetchDashboard();
      setTimeout(() => setProfileModalOpen(false), 700);
    } catch (err) {
      setProfileFeedback({ ok: false, text: err.message });
    } finally {
      setProfileSaving(false);
    }
  };

  useEffect(() => {
    const token = getStoredAuthToken();
    if (!token) return;
    let cancelled = false;
    fetch('/api/auth/me')
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 401) {
          clearAuthSession();
          setCurrentUser(null);
          return;
        }
        const json = await res.json();
        if (!cancelled && json?.ok && json.user) {
          setCurrentUser(json.user);
          if (json.user.role) setRole(json.user.role);
          const remember = Boolean(window.localStorage.getItem('sipas_unit_token'));
          saveAuthSession(token, json.user, remember);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (currentUser) {
      fetchDashboard();
    } else {
      setLoading(false);
    }
    const poll = setInterval(() => {
      if (currentUser) fetchDashboard();
    }, 15000);
    const clock = setInterval(() => setNowIso(new Date().toISOString()), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [fetchDashboard, currentUser]);

  const openFindingsCount = data.findings.filter((f) => f.status !== 'DITUTUP').length;
  const openSlotsCount = data.slots.filter((s) => s.status === 'OPEN').length;
  const missedSlotsCount = data.slots.filter((s) => s.status === 'TERLEWAT').length;

  const handleOpenSlot = (slotId) => {
    setActiveSlotId(slotId);
    setActiveTab('form');
  };

  const navItems = [
    {
      id: 'dashboard',
      label: 'Shift & Monitor Slot',
      shortLabel: 'Shift',
      desc: 'Jadwal 12/5 & 24/7, SLA 1 jam',
      icon: Activity,
      badge: openSlotsCount || null,
      badgeTone: 'bg-sky-500 text-white',
    },
    {
      id: 'om',
      label: 'Tindak Lanjut OM',
      shortLabel: 'Tim OM',
      desc: 'Verifikasi, eskalasi & tutup',
      icon: Wrench,
      badge: openFindingsCount || null,
      badgeTone: 'bg-orange-500 text-white',
    },
    {
      id: 'master',
      label: 'Master STO & Akun',
      shortLabel: 'Master',
      desc: 'STO, titik & akun unit PIC',
      icon: Building2,
    },
    {
      id: 'telegram',
      label: 'Bot Telegram & Audit',
      shortLabel: 'Bot',
      desc: 'Notif OM, Korlap & Anti-Fake GPS',
      icon: Bot,
    },
    {
      id: 'flowchart',
      label: 'Peta Alur Flowchart',
      shortLabel: 'Alur',
      desc: 'Visualisasi alur kerja sistem',
      icon: GitBranch,
    },
  ];

  const pageMeta = {
    dashboard: {
      title: 'Command Center Patroli STO',
      subtitle: 'Pantau siklus shift (12/5 & 24/7), batas SLA 1 jam + 2 reminder, dan status slot hijau.',
    },
    form: {
      title: `Eksekusi Patroli Slot #${activeSlotId || ''}`,
      subtitle: 'Ikuti verifikasi GPS anti-spoofing, kamera real-time ber-watermark, grounding, dan solar.',
    },
    om: {
      title: 'Meja Tindak Lanjut Tim OM',
      subtitle: 'Verifikasi laporan temuan & darurat, eskalasi lapangan, hingga penutupan temuan.',
    },
    master: {
      title: 'Master Data STO & Titik Referensi',
      subtitle: 'Kelola pola operasional STO, tangki solar bulanan, geofence, serta titik Sumur, EGB, dan IGB.',
    },
    telegram: {
      title: 'Integrasi Bot Telegram & Audit Keamanan',
      subtitle: 'Pantau pesan otomatis ke Tim OM & Korlap serta catatan blokir Fake GPS / galeri.',
    },
    flowchart: {
      title: 'Peta Interaktif Alur Flowchart SIPAS',
      subtitle: 'Ringkasan alur standar eksekusi patroli lapangan hingga penyelesaian temuan Tim OM.',
    },
  }[activeTab];

  if (!currentUser) {
    return <UnitLoginScreen onAuthenticated={handleAuthenticated} />;
  }

  return (
    <div className="min-h-screen bg-[#F4F7FB] text-slate-900">
      <div className="flex min-h-screen flex-col lg:flex-row">
        {/* Desktop Sidebar — Clean Light White + SIPAS Electric Blue */}
        <aside className="hidden shrink-0 flex-col border-r border-slate-200 bg-white text-slate-900 lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-80 lg:overflow-y-auto">
          {/* Seamless Edge-to-Edge Logo Showcase */}
          <div className="border-b border-slate-100 px-3 py-2.5">
            <button
              type="button"
              onClick={() => setActiveTab('dashboard')}
              className="group flex w-full flex-col items-center overflow-hidden rounded-2xl bg-white p-1 transition hover:bg-sky-50/40 focus:outline-none"
              title="SIPAS — Sistem Patroli STO"
            >
              <img
                src="/logo-sipas.jpg"
                alt="SIPAS — Sistem Patroli STO"
                className="h-auto w-full scale-[1.08] object-contain transition-transform duration-200 group-hover:scale-[1.12]"
              />
            </button>
          </div>

          {/* Unit Login Info & Live Clock */}
          <div className="mx-3 my-3 rounded-2xl border border-sky-100 bg-sky-50/60 p-3">
            <div className="flex items-center justify-between text-[11px] text-slate-600">
              <span className="inline-flex items-center gap-1 font-semibold">
                <Clock className="h-3.5 w-3.5 text-sky-600" /> Waktu Sistem
              </span>
              <span className="inline-flex items-center gap-1 font-bold text-emerald-600">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" /> Live
              </span>
            </div>
            <div className="mt-0.5 font-mono text-xs font-bold text-slate-900 tabular-nums">{formatWib(nowIso)}</div>

            <div className="mt-2.5 space-y-2 border-t border-sky-100 pt-2.5">
              <div className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-2xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900">
                      <UserCheck className="h-3.5 w-3.5 shrink-0 text-sky-600" />
                      <span className="truncate">{currentUser.full_name}</span>
                    </div>
                    <div className="mt-0.5 truncate text-[11px] font-semibold text-slate-600">
                      {currentUser.unit_name}
                    </div>
                  </div>
                  <span className="shrink-0 rounded-lg bg-sky-100 px-2 py-0.5 font-mono text-[10px] font-extrabold text-sky-800">
                    {currentUser.sto_code || 'ALL'}
                  </span>
                </div>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                  <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                    {currentUser.role}
                  </span>
                  {currentUser.telegram_id ? (
                    <span className="inline-flex max-w-[140px] items-center gap-1 truncate rounded-md bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-700">
                      <AtSign className="h-3 w-3 shrink-0" />
                      <span className="truncate">{currentUser.telegram_id.replace(/^@/, '')}</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={openProfileModal}
                      className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 hover:bg-amber-100"
                    >
                      + Isi @Telegram
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={openProfileModal}
                  className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                >
                  <UserCog className="h-3.5 w-3.5 text-sky-600" /> Edit Profil
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center justify-center gap-1 rounded-xl border border-red-200 bg-white px-2 py-1.5 text-[11px] font-bold text-red-600 hover:bg-red-50"
                >
                  <LogOut className="h-3.5 w-3.5" /> Keluar
                </button>
              </div>
            </div>
          </div>

          {/* Navigation Menu */}
          <nav className="flex-1 space-y-1 px-3">
            <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">
              Menu Utama
            </div>
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left transition ${
                    isActive
                      ? 'bg-gradient-to-r from-sky-600 to-cyan-500 text-white shadow-md shadow-sky-500/25'
                      : 'text-slate-700 hover:bg-sky-50 hover:text-sky-900'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                        isActive ? 'bg-white/20 text-white' : 'bg-sky-50 text-sky-600'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <div className={`truncate text-xs font-bold ${isActive ? 'text-white' : 'text-slate-900'}`}>
                        {item.label}
                      </div>
                      <div
                        className={`truncate text-[10px] ${
                          isActive ? 'text-sky-50 font-medium' : 'text-slate-500'
                        }`}
                      >
                        {item.desc}
                      </div>
                    </div>
                  </div>
                  {item.badge ? (
                    <span
                      className={`ml-2 shrink-0 rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                        isActive ? 'bg-white text-sky-700' : item.badgeTone
                      }`}
                    >
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}

            {activeSlotId && (
              <button
                onClick={() => setActiveTab('form')}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left transition ${
                  activeTab === 'form'
                    ? 'bg-emerald-600 text-white shadow-md'
                    : 'border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                }`}
              >
                <div className="flex items-center gap-3">
                  <span
                    className={`flex h-8 w-8 items-center justify-center rounded-lg ${
                      activeTab === 'form' ? 'bg-white/20' : 'bg-emerald-100 text-emerald-700'
                    }`}
                  >
                    <ClipboardList className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="text-xs font-bold">Form Slot #{activeSlotId}</div>
                    <div className="text-[10px] opacity-85">Patroli sedang dibuka</div>
                  </div>
                </div>
              </button>
            )}
          </nav>

          {/* Bottom Emergency CTA */}
          <div className="p-3">
            <div className="rounded-2xl border border-red-200 bg-red-50/90 p-3">
              <div className="flex items-center gap-2 text-xs font-extrabold text-red-900">
                <AlertOctagon className="h-4 w-4 text-red-600" />
                Kondisi Darurat STO?
              </div>
              <button
                type="button"
                onClick={() => setEmergencyOpen(true)}
                className="mt-2.5 flex w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-3 py-2.5 text-xs font-extrabold text-white shadow-sm transition hover:bg-red-500"
              >
                <AlertOctagon className="h-4 w-4" />
                Lapor Darurat Sekarang
              </button>
            </div>
          </div>
        </aside>

        {/* Main Workspace Area */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Mobile Header — Compact & Thumb Friendly */}
          <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md lg:hidden">
            <div className="flex items-center justify-between gap-2 px-3 py-1.5">
              <button
                type="button"
                onClick={() => setActiveTab('dashboard')}
                className="flex items-center gap-2 focus:outline-none"
              >
                <img
                  src="/logo-sipas.jpg"
                  alt="SIPAS — Sistem Patroli STO"
                  className="h-14 w-auto object-contain sm:h-16"
                />
              </button>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={openProfileModal}
                  title="Edit Profil Unit & @Telegram"
                  className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-bold text-slate-800 hover:bg-sky-50"
                >
                  <UserCheck className="h-3.5 w-3.5 shrink-0 text-sky-600" />
                  <span className="max-w-[78px] truncate">{currentUser.full_name}</span>
                  <span className="rounded bg-sky-100 px-1 py-0.5 font-mono text-[9px] font-extrabold text-sky-800">
                    {currentUser.sto_code || 'ALL'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  title="Keluar Akun Unit"
                  className="rounded-xl border border-red-200 bg-white p-2 text-red-600 hover:bg-red-50"
                >
                  <LogOut className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={syncAllData}
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 active:bg-slate-100"
                  title="Sinkronkan 2 arah dengan Google Sheet"
                >
                  <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin text-sky-600' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setEmergencyOpen(true)}
                  className="inline-flex h-9 items-center gap-1 rounded-xl bg-red-600 px-3 text-xs font-extrabold text-white shadow-xs active:bg-red-700"
                >
                  <AlertOctagon className="h-4 w-4" />
                  Darurat
                </button>
              </div>
            </div>
          </header>

          {/* Top Context Strip */}
          <div className="border-b border-slate-200/80 bg-white/90 px-3 py-2.5 backdrop-blur-sm sm:px-6 sm:py-3.5">
            <div className="flex w-full flex-wrap items-center justify-between gap-2 sm:gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-base font-extrabold tracking-tight text-slate-900 sm:text-xl">
                    {pageMeta.title}
                  </h1>
                  <span className="hidden items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200 sm:inline-flex">
                    <ShieldCheck className="h-3.5 w-3.5" /> Anti-Fake GPS &amp; Non-Galeri Aktif
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500 sm:text-xs">{pageMeta.subtitle}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {missedSlotsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('telegram')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                  >
                    <span className="h-2 w-2 rounded-full bg-red-600 animate-ping" />
                    {missedSlotsCount} Slot Terlewat (Info Korlap)
                  </button>
                )}

                {!isInsideMobileFrame && (
                  <button
                    type="button"
                    onClick={() => setMobilePreviewOpen(true)}
                    className="hidden items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-bold text-sky-800 shadow-2xs transition hover:bg-sky-100 lg:inline-flex"
                  >
                    <Smartphone className="h-3.5 w-3.5" />
                    Preview HP
                  </button>
                )}

                <button
                  type="button"
                  onClick={syncAllData}
                  className="hidden items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-2xs transition hover:bg-slate-50 lg:inline-flex"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin text-sky-600' : ''}`} />
                  Sinkronkan Data
                </button>
              </div>
            </div>
          </div>

          {/* Main Content */}
          <main className="w-full flex-1 px-3 py-4 pb-28 sm:px-6 sm:py-5 lg:pb-8">
            {loading ? (
              <div className="flex flex-col items-center justify-center rounded-3xl border border-slate-200 bg-white p-16 text-center shadow-xs">
                <img src="/logo-sipas.jpg" alt="SIPAS" className="h-24 w-auto animate-pulse object-contain" />
                <p className="mt-4 text-sm font-semibold text-slate-600">Memuat Sistem Patroli STO...</p>
              </div>
            ) : activeTab === 'form' && activeSlotId ? (
              <PatrolFormWizard
                slotId={activeSlotId}
                initialSlot={data.slots.find((s) => s.id === activeSlotId) || null}
                initialPoints={(() => {
                  const currentSlot = data.slots.find((s) => s.id === activeSlotId);
                  return currentSlot ? data.points.filter((p) => p.sto_id === currentSlot.sto_id) : [];
                })()}
                officerDefault={currentUser.full_name || (role === 'Petugas Lapangan' ? '' : role)}
                onSlotUpdated={(updatedSlot) => {
                  setData((prev) => ({
                    ...prev,
                    slots: prev.slots.map((s) => (s.id === updatedSlot.id ? { ...s, ...updatedSlot } : s)),
                  }));
                }}
                onBack={() => {
                  setActiveTab('dashboard');
                  fetchDashboard();
                }}
                onSubmitted={() => {
                  fetchDashboard();
                }}
              />
            ) : activeTab === 'om' ? (
              <OmFindingsBoard findings={data.findings} onRefresh={fetchDashboard} role={role} currentUser={currentUser} />
            ) : activeTab === 'master' ? (
              <MasterStoPanel
                stos={data.stos}
                points={data.points}
                unitUsers={data.unitUsers || []}
                currentUser={currentUser}
                settings={data.settings}
                onRefresh={fetchDashboard}
              />
            ) : activeTab === 'telegram' ? (
              <TelegramAndSecurityPanel
                telegramLogs={data.telegramLogs}
                securityLogs={data.securityLogs}
                settings={data.settings}
                telegramStatus={data.telegramStatus}
                subscribers={data.subscribers || []}
                onRefresh={fetchDashboard}
              />
            ) : activeTab === 'flowchart' ? (
              <FlowchartExplorer
                slots={data.slots}
                findings={data.findings}
                securityLogs={data.securityLogs}
                onNavigate={(tab) => setActiveTab(tab)}
              />
            ) : (
              <ShiftSlotDashboard
                stos={data.stos}
                slots={data.slots}
                findings={data.findings}
                telegramLogs={data.telegramLogs}
                settings={data.settings}
                role={role}
                currentUser={currentUser}
                onOpenSlot={handleOpenSlot}
                onOpenOm={() => setActiveTab('om')}
                onOpenTelegram={() => setActiveTab('telegram')}
                onOpenMaster={() => setActiveTab('master')}
                onRefresh={fetchDashboard}
              />
            )}
          </main>
        </div>
      </div>

      {/* Floating return pill when form is open on mobile */}
      {activeSlotId && activeTab !== 'form' && (
        <button
          type="button"
          onClick={() => setActiveTab('form')}
          className="fixed bottom-20 right-3 z-30 inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3.5 py-2 text-xs font-extrabold text-white shadow-lg ring-2 ring-white lg:hidden"
        >
          <ClipboardList className="h-3.5 w-3.5" /> Form Slot #{activeSlotId}
        </button>
      )}

      {/* Mobile Bottom Navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur-md lg:hidden">
        <div className="mx-auto grid max-w-lg grid-cols-5 gap-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`relative flex flex-col items-center justify-center rounded-xl py-1.5 text-[10px] font-bold transition ${
                  isActive ? 'bg-sky-600 text-white shadow-xs' : 'text-slate-600 active:bg-slate-100'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span className="mt-0.5 truncate max-w-full px-1">{item.shortLabel || item.label}</span>
                {item.badge ? (
                  <span
                    className={`absolute right-1.5 top-1 rounded-full px-1 text-[9px] font-extrabold ${
                      isActive ? 'bg-white text-sky-700' : 'bg-red-600 text-white'
                    }`}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </nav>

      <EmergencyModal
        open={emergencyOpen}
        onClose={() => setEmergencyOpen(false)}
        stos={data.stos}
        officerDefault={currentUser.full_name || role}
        defaultStoCode={currentUser.sto_code}
        onCreated={() => {
          fetchDashboard();
          setActiveTab('om');
        }}
      />

      {profileModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">Profil Akun Unit &amp; PIC Telegram</h3>
                <p className="text-[11px] text-slate-500">
                  @{currentUser.username} • Peran: <strong>{currentUser.role}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setProfileModalOpen(false)}
                className="rounded-xl p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="mt-4 space-y-3">
              <div>
                <label className="text-xs font-bold text-slate-700">Unit / Divisi</label>
                <input
                  type="text"
                  required
                  value={profileForm.unit_name}
                  onChange={(e) => setProfileForm((p) => ({ ...p, unit_name: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="text-xs font-bold text-slate-700">STO Tugas</label>
                  <select
                    value={profileForm.sto_code}
                    onChange={(e) => setProfileForm((p) => ({ ...p, sto_code: e.target.value }))}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold focus:border-sky-500 focus:outline-none"
                  >
                    <option value="ALL">Semua STO (ALL)</option>
                    {data.stos.map((s) => (
                      <option key={s.id} value={s.code}>
                        {s.code} — {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700">Nama Lengkap PIC</label>
                  <input
                    type="text"
                    required
                    value={profileForm.full_name}
                    onChange={(e) => setProfileForm((p) => ({ ...p, full_name: e.target.value }))}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-sky-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700">ID / @Username Telegram PIC</label>
                <input
                  type="text"
                  value={profileForm.telegram_id}
                  onChange={(e) => setProfileForm((p) => ({ ...p, telegram_id: e.target.value }))}
                  placeholder="@username_telegram atau angka Chat ID"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs focus:border-sky-500 focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Bot Telegram otomatis men-tag handle ini pada setiap laporan patroli, darurat, &amp; update OM.
                </p>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700">Password / PIN Baru (Opsional)</label>
                <input
                  type="password"
                  value={profileForm.password}
                  onChange={(e) => setProfileForm((p) => ({ ...p, password: e.target.value }))}
                  placeholder="Kosongkan jika tidak ingin mengganti"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-sky-500 focus:outline-none"
                />
              </div>

              {profileFeedback && (
                <div
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                    profileFeedback.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-red-200 bg-red-50 text-red-700'
                  }`}
                >
                  {profileFeedback.text}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setProfileModalOpen(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={profileSaving}
                  className="rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-500 disabled:opacity-60"
                >
                  {profileSaving ? 'Menyimpan...' : 'Simpan Profil'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {!isInsideMobileFrame && (
        <MobilePreviewShell open={mobilePreviewOpen} onClose={() => setMobilePreviewOpen(false)} />
      )}
    </div>
  );
}
