import React, { Suspense, lazy, useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  FileText,
  FolderLock,
  Info,
  LayoutDashboard,
  LogOut,
  Mail,
  MapPin,
  Menu,
  Package,
  Phone,
  Receipt,
  RefreshCw,
  Settings,
  ShieldCheck,
  UserCheck,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { PASSWORD_MIN_LENGTH } from '../shared/validators';
import { BrandLogo } from './components/BrandLogo';
import { CookieBanner } from './components/CookieBanner';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginScreen } from './components/LoginScreen';
import { Modal } from './components/Modal';
import { AppProvider, ToastTone, useApp } from './context/AppContext';
import { LegalDocumentKey, PLATFORM_BUSINESS_DETAILS } from './data/legalPolicies';
import { PageId } from './types';

const LegalModal = lazy(() => import('./components/LegalModal').then((m) => ({ default: m.LegalModal })));
const CustomersPage = lazy(() => import('./pages/CustomersPage').then((m) => ({ default: m.CustomersPage })));
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const EmailCentrePage = lazy(() => import('./pages/EmailCentrePage').then((m) => ({ default: m.EmailCentrePage })));
const ExpensesPage = lazy(() => import('./pages/ExpensesPage').then((m) => ({ default: m.ExpensesPage })));
const HRLitePage = lazy(() => import('./pages/HRLitePage').then((m) => ({ default: m.HRLitePage })));
const LegalPrivacyPage = lazy(() => import('./pages/LegalPrivacyPage').then((m) => ({ default: m.LegalPrivacyPage })));
const QuotesInvoicesPage = lazy(() => import('./pages/QuotesInvoicesPage').then((m) => ({ default: m.QuotesInvoicesPage })));
const ReportsPage = lazy(() => import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const StaffLeavePage = lazy(() => import('./pages/StaffLeavePage').then((m) => ({ default: m.StaffLeavePage })));
const StockPage = lazy(() => import('./pages/StockPage').then((m) => ({ default: m.StockPage })));

interface NavItem {
  id: PageId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: ('owner' | 'staff' | 'accountant')[];
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: ['owner', 'staff', 'accountant'] },
  { id: 'quotes-invoices', label: 'Quotes & Invoices', icon: FileText, roles: ['owner', 'staff', 'accountant'] },
  { id: 'customers', label: 'Customers', icon: Users, roles: ['owner', 'staff', 'accountant'] },
  { id: 'stock', label: 'Stock', icon: Package, roles: ['owner', 'staff', 'accountant'] },
  { id: 'expenses', label: 'Expenses', icon: Receipt, roles: ['owner', 'accountant'] },
  { id: 'staff-leave', label: 'Staff & Leave', icon: UserCheck, roles: ['owner', 'staff'] },
  { id: 'hr-lite', label: 'HR Vault', icon: FolderLock, roles: ['owner'] },
  { id: 'reports', label: 'Reports & VAT', icon: BarChart3, roles: ['owner', 'accountant'] },
  { id: 'email', label: 'Email Centre', icon: Mail, roles: ['owner', 'staff'] },
  { id: 'settings', label: 'Settings', icon: Settings, roles: ['owner', 'staff', 'accountant'] },
  { id: 'privacy', label: 'Privacy & Legal', icon: ShieldCheck, roles: ['owner', 'staff', 'accountant'] },
];

function ForcePasswordChangeModal() {
  const { user, changePassword, logout } = useApp();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const curId = useId();
  const newId = useId();

  if (!user?.mustChangePassword) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const res = await changePassword(currentPassword, newPassword);
      if (!res.ok) setErr(res.error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={() => undefined}
      closeDisabled
      hideCloseButton
      title="Password Update Required"
      subtitle="Your account currently uses a temporary password. Choose a personal password before continuing."
      size="sm"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {err && (
          <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
            {err}
          </div>
        )}
        <div>
          <label htmlFor={curId} className="block text-sm font-medium text-stone-800 mb-1">
            Temporary / Current Password <span className="text-red-700">*</span>
          </label>
          <input
            id={curId}
            type="password"
            required
            data-autofocus
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
          />
        </div>
        <div>
          <label htmlFor={newId} className="block text-sm font-medium text-stone-800 mb-1">
            New Password (min {PASSWORD_MIN_LENGTH} chars) <span className="text-red-700">*</span>
          </label>
          <input
            id={newId}
            type="password"
            required
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
          />
        </div>
        <div className="flex items-center justify-between gap-3 pt-2">
          <button
            type="button"
            onClick={() => void logout()}
            className="min-h-[44px] px-4 py-2 text-sm font-medium text-stone-700 underline"
          >
            Sign Out
          </button>
          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] px-5 py-2.5 bg-[#231F1B] text-white text-sm font-semibold rounded-lg disabled:opacity-60"
          >
            {busy ? 'Saving...' : 'Set Personal Password'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function PolicyReconsentModal({ onOpenLegal }: { onOpenLegal: (k: LegalDocumentKey) => void }) {
  const { user, meta, acceptUpdatedPolicies } = useApp();
  const [busy, setBusy] = useState(false);

  if (!user?.needsPolicyReconsent || user.mustChangePassword) return null;

  return (
    <Modal
      open
      onClose={() => undefined}
      closeDisabled
      hideCloseButton
      title="Updated Privacy Policy & Terms"
      subtitle={`Our legal disclosures updated to version ${meta.policyVersion}.`}
      size="sm"
    >
      <div className="space-y-4 text-sm text-stone-700">
        <p>
          We updated our POPIA Privacy Policy and Terms to reflect self-hosted fonts, SARS tax invoice compliance, and
          encrypted offline browser storage details. Please review and accept to continue.
        </p>
        <div className="flex gap-3 text-xs">
          <button
            type="button"
            onClick={() => onOpenLegal('privacy')}
            className="text-[#A0431C] font-semibold underline"
          >
            Read Privacy Policy
          </button>
          <button
            type="button"
            onClick={() => onOpenLegal('terms')}
            className="text-[#A0431C] font-semibold underline"
          >
            Read Terms of Service
          </button>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await acceptUpdatedPolicies();
            } finally {
              setBusy(false);
            }
          }}
          className="w-full min-h-[44px] bg-[#231F1B] text-white text-sm font-semibold rounded-lg disabled:opacity-60"
        >
          {busy ? 'Recording...' : 'Acknowledge & Continue'}
        </button>
      </div>
    </Modal>
  );
}

function ToastRegion() {
  const { toasts, dismissToast, pauseToast, resumeToast } = useApp();

  const politeToasts = toasts.filter((t) => t.tone !== 'error');
  const assertiveToasts = toasts.filter((t) => t.tone === 'error');

  const styleFor = (tone: ToastTone) => {
    switch (tone) {
      case 'error':
        return {
          box: 'bg-red-950 text-white border-red-800',
          icon: <AlertCircle className="w-4 h-4 text-red-300 shrink-0" aria-hidden="true" />,
        };
      case 'warning':
        return {
          box: 'bg-amber-950 text-white border-amber-800',
          icon: <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" aria-hidden="true" />,
        };
      case 'info':
        return {
          box: 'bg-stone-900 text-white border-stone-700',
          icon: <Info className="w-4 h-4 text-[#F0B97F] shrink-0" aria-hidden="true" />,
        };
      default:
        return {
          box: 'bg-[#231F1B] text-white border-[#3B342D]',
          icon: <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" aria-hidden="true" />,
        };
    }
  };

  return (
    <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] bottom-safe-toast pointer-events-none">
      {/* Permanent aria-live regions mounted at all times */}
      <div aria-live="polite" aria-atomic="false" className="flex flex-col gap-2">
        {politeToasts.map((t) => {
          const st = styleFor(t.tone);
          return (
            <div
              key={t.id}
              role="status"
              onMouseEnter={() => pauseToast(t.id)}
              onMouseLeave={() => resumeToast(t.id)}
              className={`pointer-events-auto border rounded-lg px-4 py-3 shadow-lg flex items-center justify-between gap-3 text-sm ${st.box}`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {st.icon}
                <span className="leading-snug">{t.message}</span>
              </div>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                aria-label="Dismiss notification"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-white/10 shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>

      <div aria-live="assertive" aria-atomic="false" className="flex flex-col gap-2">
        {assertiveToasts.map((t) => {
          const st = styleFor(t.tone);
          return (
            <div
              key={t.id}
              role="alert"
              onMouseEnter={() => pauseToast(t.id)}
              onMouseLeave={() => resumeToast(t.id)}
              className={`pointer-events-auto border rounded-lg px-4 py-3 shadow-lg flex items-center justify-between gap-3 text-sm ${st.box}`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {st.icon}
                <span className="leading-snug">{t.message}</span>
              </div>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                aria-label="Dismiss error notification"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-white/10 shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function AuthenticatedApp() {
  const {
    user,
    authLoading,
    workspaceLoading,
    workspaceError,
    retryWorkspace,
    settings,
    activePage,
    setActivePage,
    logout,
    isOffline,
    offlineSyncState,
    pendingSyncCount,
    syncIssues,
  } = useApp();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [legalDoc, setLegalDoc] = useState<LegalDocumentKey | null>(null);
  const [cookiePrefsOpen, setCookiePrefsOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);

  // Move focus to page <h1> when switching routes
  useEffect(() => {
    const h1 = mainRef.current?.querySelector<HTMLElement>('h1');
    if (h1) {
      h1.focus();
    }
  }, [activePage]);

  // Close mobile menu drawer on Escape key
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#F4F1EA] flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-stone-200 rounded-xl p-6 space-y-4 animate-pulse">
          <div className="h-7 w-44 bg-stone-200 rounded-lg" />
          <div className="h-4 w-64 bg-stone-100 rounded-lg" />
          <div className="h-24 w-full bg-stone-100 rounded-lg" />
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <div id="app-shell-root">
          <LoginScreen
            onOpenLegal={(doc) => setLegalDoc(doc)}
            onOpenCookiePrefs={() => setCookiePrefsOpen(true)}
          />
        </div>
        {legalDoc && (
          <Suspense fallback={null}>
            <LegalModal docKey={legalDoc} onSelectDoc={setLegalDoc} onClose={() => setLegalDoc(null)} />
          </Suspense>
        )}
        <CookieBanner
          onOpenLegal={(doc) => setLegalDoc(doc)}
          forceOpen={cookiePrefsOpen}
          onCloseForceOpen={() => setCookiePrefsOpen(false)}
        />
        <ToastRegion />
      </>
    );
  }

  const allowedNav = NAV_ITEMS.filter((item) => item.roles.includes(user.role));

  const renderPage = () => {
    if (workspaceError && workspaceLoading === false) {
      return (
        <div role="alert" className="bg-white border border-red-200 rounded-xl p-8 text-center max-w-md mx-auto my-8 space-y-4">
          <AlertCircle className="w-10 h-10 text-red-700 mx-auto" aria-hidden="true" />
          <h1 tabIndex={-1} className="text-lg font-bold text-[#231F1B] outline-none">
            Could not load workspace
          </h1>
          <p className="text-sm text-stone-600">{workspaceError}</p>
          <button
            type="button"
            onClick={() => void retryWorkspace()}
            className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 bg-[#231F1B] text-white text-sm font-semibold rounded-lg"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" /> Retry
          </button>
        </div>
      );
    }

    if (workspaceLoading && !settings.companyName) {
      return (
        <div className="space-y-4 animate-pulse">
          <div className="h-8 w-64 bg-stone-200 rounded-lg" />
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-28 bg-white border border-stone-200 rounded-xl" />
            ))}
          </div>
          <div className="h-64 bg-white border border-stone-200 rounded-xl" />
        </div>
      );
    }

    const pageNode = (() => {
      switch (activePage) {
        case 'dashboard':
          return <DashboardPage />;
        case 'quotes-invoices':
          return <QuotesInvoicesPage />;
        case 'customers':
          return <CustomersPage />;
        case 'stock':
          return <StockPage />;
        case 'expenses':
          return <ExpensesPage />;
        case 'staff-leave':
          return <StaffLeavePage />;
        case 'hr-lite':
          return <HRLitePage />;
        case 'reports':
          return <ReportsPage />;
        case 'email':
          return <EmailCentrePage />;
        case 'settings':
          return <SettingsPage />;
        case 'privacy':
          return (
            <LegalPrivacyPage
              onOpenLegal={(doc) => setLegalDoc(doc)}
              onOpenCookiePrefs={() => setCookiePrefsOpen(true)}
            />
          );
        default:
          return <DashboardPage />;
      }
    })();

    return (
      <Suspense
        fallback={
          <div className="space-y-4 animate-pulse" aria-busy="true" aria-label="Loading page">
            <div className="h-8 w-56 bg-stone-200 rounded-lg" />
            <div className="h-48 bg-white border border-stone-200 rounded-xl" />
          </div>
        }
      >
        {pageNode}
      </Suspense>
    );
  };

  return (
    <>
      <div id="app-shell-root" className="min-h-screen flex flex-col lg:flex-row bg-[#F4F1EA]">
        {/* Skip to main link */}
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2 focus:bg-[#231F1B] focus:text-white focus:rounded-lg focus:text-sm focus:font-semibold"
        >
          Skip to main content
        </a>

        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-[#1C1815] text-white no-print">
          <div className="px-5 py-5 border-b border-white/10">
            <BrandLogo tone="light" size={32} />
            <div className="mt-3 text-xs text-stone-300 truncate">{settings.companyName || 'New SME Workspace'}</div>
          </div>

          <nav aria-label="Workspace navigation" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
            {allowedNav.map((item) => {
              const Icon = item.icon;
              const active = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActivePage(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`w-full min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                    active ? 'bg-[#B4532A] text-white font-semibold shadow-sm' : 'text-stone-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="p-4 border-t border-white/10 space-y-3">
            {offlineSyncState !== 'online' && (
              <button
                type="button"
                onClick={() => setActivePage('dashboard')}
                className={`w-full px-3 py-2 rounded-lg text-xs font-semibold flex items-center justify-between gap-2 ${
                  offlineSyncState === 'attention'
                    ? 'bg-red-500/20 text-red-200 border border-red-400/30'
                    : 'bg-amber-500/20 text-amber-200 border border-amber-400/30'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 truncate">
                  {offlineSyncState === 'syncing' ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                  ) : (
                    <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">
                    {offlineSyncState === 'attention'
                      ? `${syncIssues.length} Sync Issue(s)`
                      : offlineSyncState === 'syncing'
                      ? 'Syncing Queue...'
                      : offlineSyncState === 'offline'
                      ? 'Offline Mode'
                      : 'Encrypted Queue'}
                  </span>
                </span>
                <span className="font-mono shrink-0">{pendingSyncCount}</span>
              </button>
            )}
            <div className="text-xs text-stone-300">
              <div className="font-semibold text-white truncate">{user.name}</div>
              <div className="truncate">{user.title}</div>
            </div>
            <button
              type="button"
              onClick={() => void logout()}
              className="w-full min-h-[44px] flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-sm font-semibold text-white"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" /> Sign Out
            </button>
          </div>
        </aside>

        {/* Mobile Header */}
        <header className="lg:hidden bg-[#231F1B] text-white px-4 py-3 flex items-center justify-between gap-3 sticky top-0 z-30 no-print">
          <BrandLogo tone="light" size={28} />
          <div className="flex items-center gap-2">
            {offlineSyncState !== 'online' && (
              <button
                type="button"
                onClick={() => setActivePage('dashboard')}
                aria-label="View offline sync status"
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold ${
                  offlineSyncState === 'attention'
                    ? 'bg-red-500/25 text-red-200'
                    : 'bg-amber-500/20 text-amber-200'
                }`}
              >
                {offlineSyncState === 'syncing' ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{pendingSyncCount}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={mobileMenuOpen}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg bg-white/10"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </header>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden bg-[#231F1B] text-white px-4 pb-4 space-y-1 border-b border-white/15 no-print">
            {allowedNav.map((item) => {
              const Icon = item.icon;
              const active = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActivePage(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium ${
                    active ? 'bg-[#B4532A] text-white font-semibold shadow-sm' : 'text-stone-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                void logout();
              }}
              className="w-full min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-semibold text-red-200 hover:bg-white/10"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" /> Sign Out
            </button>
          </div>
        )}

        {/* Main Content + Footer */}
        <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
          <main id="main-content" ref={mainRef} className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
            <ErrorBoundary scope={activePage}>{renderPage()}</ErrorBoundary>
          </main>

          <footer className="bg-white border-t border-stone-200 px-4 sm:px-6 py-4 pb-20 lg:pb-4 no-print">
            <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-stone-600">
              <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
                <span className="font-semibold text-[#231F1B]">{PLATFORM_BUSINESS_DETAILS.legalEntity}</span>
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-[#A0431C]" aria-hidden="true" />
                  {PLATFORM_BUSINESS_DETAILS.address}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Phone className="w-3.5 h-3.5 text-[#A0431C]" aria-hidden="true" />
                  {PLATFORM_BUSINESS_DETAILS.phone}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={() => setLegalDoc('privacy')} className="underline hover:text-[#231F1B]">
                  Privacy
                </button>
                <button type="button" onClick={() => setLegalDoc('terms')} className="underline hover:text-[#231F1B]">
                  Terms
                </button>
                <button type="button" onClick={() => setLegalDoc('cookies')} className="underline hover:text-[#231F1B]">
                  Cookies
                </button>
                <button type="button" onClick={() => setCookiePrefsOpen(true)} className="underline hover:text-[#231F1B]">
                  Cookie Preferences
                </button>
              </div>
            </div>
          </footer>
        </div>

        {/* Mobile Bottom Tab Bar with safe-area-inset-bottom */}
        <nav
          aria-label="Quick mobile navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 bg-white border-t border-stone-200 flex items-center justify-around z-30 pb-safe no-print"
        >
          {allowedNav.slice(0, 4).map((item) => {
            const Icon = item.icon;
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActivePage(item.id)}
                className={`min-h-[48px] flex-1 flex flex-col items-center justify-center gap-0.5 px-1 text-xs font-medium ${
                  active ? 'text-[#A0431C] font-semibold' : 'text-stone-600'
                }`}
              >
                <Icon className="w-4 h-4" aria-hidden="true" />
                <span className="truncate max-w-[76px]">{item.label.split(' ')[0]}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <ForcePasswordChangeModal />
      <PolicyReconsentModal onOpenLegal={(doc) => setLegalDoc(doc)} />
      {legalDoc && (
        <Suspense fallback={null}>
          <LegalModal docKey={legalDoc} onSelectDoc={setLegalDoc} onClose={() => setLegalDoc(null)} />
        </Suspense>
      )}
      <CookieBanner
        onOpenLegal={(doc) => setLegalDoc(doc)}
        forceOpen={cookiePrefsOpen}
        onCloseForceOpen={() => setCookiePrefsOpen(false)}
      />
      <ToastRegion />
    </>
  );
}

export function App() {
  return (
    <ErrorBoundary scope="application">
      <AppProvider>
        <AuthenticatedApp />
      </AppProvider>
    </ErrorBoundary>
  );
}

export default App;
