import React, { useCallback, useEffect, useId, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Layers,
  Lock,
  MonitorSmartphone,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  UserCheck,
  UserMinus,
  Users,
} from 'lucide-react';
import { getPasswordStrength, isValidSAVatNumber, PASSWORD_MIN_LENGTH } from '../../shared/validators';
import { useApp } from '../context/AppContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Modal } from '../components/Modal';
import { ActiveSessionInfo, StockValuationMethod, SubscriptionPlanId, TeamAccessUser, UserRole } from '../types';

type SettingsTab = 'company' | 'documents' | 'security' | 'team' | 'plan';

export function SettingsPage() {
  const {
    meta,
    user,
    settings,
    teamAccess,
    isOwner,
    notify,
    uploadFile,
    updateSettings,
    changePassword,
    setupMfa,
    enableMfa,
    disableMfa,
    listSessions,
    revokeSession,
    revokeOtherSessions,
    rotateEncryptionKey,
    addTeamMember,
    updateTeamRole,
    resetTeamPassword,
    resetTeamMfa,
    setTeamActive,
    deleteTeamMember,
  } = useApp();

  const [tab, setTab] = useState<SettingsTab>(isOwner ? 'company' : 'security');

  // Company & Banking state
  const [companyName, setCompanyName] = useState(settings.companyName);
  const [tradingAs, setTradingAs] = useState(settings.tradingAs);
  const [regNumber, setRegNumber] = useState(settings.regNumber);
  const [vatRegistered, setVatRegistered] = useState(
    settings.vatRegistered !== undefined ? Boolean(settings.vatRegistered) : Boolean(settings.vatNumber)
  );
  const [vatNumber, setVatNumber] = useState(settings.vatNumber);
  const [vatDefault, setVatDefault] = useState(settings.vatEnabledByDefault);
  const [address, setAddress] = useState(settings.address);
  const [phone, setPhone] = useState(settings.phone);
  const [email, setEmail] = useState(settings.email);
  const [bankName, setBankName] = useState(settings.bankName);
  const [accountName, setAccountName] = useState(settings.accountName);
  const [accountNumber, setAccountNumber] = useState(settings.accountNumber);
  const [branchCode, setBranchCode] = useState(settings.branchCode);
  const [accountType, setAccountType] = useState(settings.accountType);
  const [logoUrl, setLogoUrl] = useState(settings.logoUrl || '');
  const [settingsErr, setSettingsErr] = useState('');

  // Document & Stock settings
  const [invPrefix, setInvPrefix] = useState(settings.invoicePrefix || 'INV');
  const [quoPrefix, setQuoPrefix] = useState(settings.quotePrefix || 'QUO');
  const [cnPrefix, setCnPrefix] = useState(settings.creditNotePrefix || 'CN');
  const [nextInv, setNextInv] = useState(String(settings.nextInvoiceNumber || 1));
  const [nextQuo, setNextQuo] = useState(String(settings.nextQuoteNumber || 1));
  const [nextCn, setNextCn] = useState(String(settings.nextCreditNoteNumber || 1));
  const [valuationMethod, setValuationMethod] = useState<StockValuationMethod>(
    settings.valuationMethod || 'weighted_average'
  );
  const [materialThreshold, setMaterialThreshold] = useState(
    String(settings.materialAdjustmentThreshold ?? 5000)
  );
  const [allowBackorder, setAllowBackorder] = useState(Boolean(settings.allowBackorder));

  // Security (change password, TOTP MFA, active sessions, key rotation)
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [pwErr, setPwErr] = useState('');

  const [mfaSetupData, setMfaSetupData] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [mfaPw, setMfaPw] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [mfaErr, setMfaErr] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);

  const [sessions, setSessions] = useState<ActiveSessionInfo[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [rotateConfirmOpen, setRotateConfirmOpen] = useState(false);
  const [resetMfaTarget, setResetMfaTarget] = useState<TeamAccessUser | null>(null);

  // Team management
  const [inviteOpen, setInviteOpen] = useState(false);
  const [invName, setInvName] = useState('');
  const [invEmail, setInvEmail] = useState('');
  const [invRole, setInvRole] = useState<UserRole>('staff');
  const [invTempPw, setInvTempPw] = useState('');
  const [teamErr, setTeamErr] = useState('');

  const [resetTarget, setResetTarget] = useState<TeamAccessUser | null>(null);
  const [resetTempPw, setResetTempPw] = useState('');
  const [toggleActiveTarget, setToggleActiveTarget] = useState<TeamAccessUser | null>(null);
  const [removeTarget, setRemoveTarget] = useState<TeamAccessUser | null>(null);

  const [busy, setBusy] = useState(false);

  // Field IDs
  const compId = useId();
  const tradId = useId();
  const regId = useId();
  const vatRegCheckId = useId();
  const vatNoId = useId();
  const vatDefId = useId();
  const addrId = useId();
  const phoneId = useId();
  const emailId = useId();
  const bankId = useId();
  const accNameId = useId();
  const accNoId = useId();
  const branchId = useId();
  const accTypeId = useId();
  const logoInputId = useId();
  const invPrefId = useId();
  const quoPrefId = useId();
  const cnPrefId = useId();
  const nextInvId = useId();
  const nextQuoId = useId();
  const nextCnId = useId();
  const valMethodId = useId();
  const matThresholdId = useId();
  const backorderId = useId();
  const curPwId = useId();
  const newPwId = useId();
  const mfaPwId = useId();
  const mfaCodeId = useId();
  const invNameId = useId();
  const invEmailId = useId();
  const invRoleId = useId();
  const invPwId = useId();
  const resetPwId = useId();

  const vatValid = isValidSAVatNumber(vatNumber);
  const pwStrength = getPasswordStrength(newPw);

  useEffect(() => {
    setNextInv(String(settings.nextInvoiceNumber || 1));
  }, [settings.nextInvoiceNumber]);

  useEffect(() => {
    setNextQuo(String(settings.nextQuoteNumber || 1));
  }, [settings.nextQuoteNumber]);

  useEffect(() => {
    setNextCn(String(settings.nextCreditNoteNumber || 1));
  }, [settings.nextCreditNoteNumber]);

  useEffect(() => {
    setLogoUrl(settings.logoUrl || '');
  }, [settings.logoUrl]);

  const loadActiveSessions = useCallback(async () => {
    setSessionsLoading(true);
    try {
      const res = await listSessions();
      if (res.ok) {
        setSessions(res.data);
      }
    } finally {
      setSessionsLoading(false);
    }
  }, [listSessions]);

  useEffect(() => {
    if (tab === 'security') {
      void loadActiveSessions();
    }
  }, [tab, loadActiveSessions]);

  const switchTab = (nextTab: SettingsTab) => {
    setTab(nextTab);
    setSettingsErr('');
    setPwErr('');
    setMfaErr('');
  };

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsErr('');
    setBusy(true);
    try {
      const res = await updateSettings({
        companyName: companyName.trim(),
        tradingAs: tradingAs.trim(),
        regNumber: regNumber.trim(),
        vatRegistered,
        vatNumber: vatRegistered ? vatNumber.trim() : '',
        vatEnabledByDefault: vatRegistered && vatValid ? vatDefault : false,
        address: address.trim(),
        phone: phone.trim(),
        email: email.trim(),
        bankName: bankName.trim(),
        accountName: accountName.trim(),
        accountNumber: accountNumber.trim(),
        branchCode: branchCode.trim(),
        accountType: accountType.trim(),
        logoUrl,
      });
      if (!res.ok) setSettingsErr(res.error);
    } finally {
      setBusy(false);
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSettingsErr('');
    const res = await uploadFile(file, 'logo');
    if (!res.ok) {
      setSettingsErr(res.error);
      return;
    }
    setLogoUrl(res.data.url);
  };

  const handleSaveDocuments = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsErr('');
    setBusy(true);
    try {
      const res = await updateSettings({
        invoicePrefix: invPrefix.trim().toUpperCase() || 'INV',
        quotePrefix: quoPrefix.trim().toUpperCase() || 'QUO',
        creditNotePrefix: cnPrefix.trim().toUpperCase() || 'CN',
        nextInvoiceNumber: Number(nextInv) || 1,
        nextQuoteNumber: Number(nextQuo) || 1,
        nextCreditNoteNumber: Number(nextCn) || 1,
        valuationMethod,
        materialAdjustmentThreshold: Math.max(0, Number(materialThreshold) || 0),
        allowBackorder,
      });
      if (!res.ok) setSettingsErr(res.error);
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwErr('');
    setBusy(true);
    try {
      const res = await changePassword(currentPw, newPw);
      if (!res.ok) {
        setPwErr(res.error);
        return;
      }
      setCurrentPw('');
      setNewPw('');
    } finally {
      setBusy(false);
    }
  };

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTeamErr('');
    setBusy(true);
    try {
      const res = await addTeamMember(invName.trim(), invEmail.trim(), invRole, invTempPw);
      if (!res.ok) {
        setTeamErr(res.error);
        return;
      }
      setInviteOpen(false);
      setInvName('');
      setInvEmail('');
      setInvTempPw('');
    } finally {
      setBusy(false);
    }
  };

  const handleResetPwSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setTeamErr('');
    setBusy(true);
    try {
      const res = await resetTeamPassword(resetTarget.id, resetTempPw);
      if (!res.ok) {
        setTeamErr(res.error);
        return;
      }
      setResetTarget(null);
      setResetTempPw('');
    } finally {
      setBusy(false);
    }
  };

  const handlePlanSelect = async (plan: SubscriptionPlanId) => {
    setBusy(true);
    try {
      await updateSettings({ plan });
    } finally {
      setBusy(false);
    }
  };

  const handleStartMfaSetup = async () => {
    setMfaErr('');
    setBackupCodes(null);
    setBusy(true);
    try {
      const res = await setupMfa();
      if (!res.ok) {
        setMfaErr(res.error);
        return;
      }
      setMfaSetupData(res.data);
      setMfaPw('');
      setMfaCode('');
    } finally {
      setBusy(false);
    }
  };

  const handleEnableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setMfaErr('');
    setBusy(true);
    try {
      const res = await enableMfa(mfaPw, mfaCode.trim());
      if (!res.ok) {
        setMfaErr(res.error);
        return;
      }
      setMfaSetupData(null);
      setMfaPw('');
      setMfaCode('');
      setBackupCodes(res.data.backupCodes);
      void loadActiveSessions();
    } finally {
      setBusy(false);
    }
  };

  const handleDisableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setMfaErr('');
    setBusy(true);
    try {
      const res = await disableMfa(mfaPw, mfaCode.trim());
      if (!res.ok) {
        setMfaErr(res.error);
        return;
      }
      setMfaPw('');
      setMfaCode('');
      setBackupCodes(null);
      void loadActiveSessions();
    } finally {
      setBusy(false);
    }
  };

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(`${label} copied to clipboard.`, 'success');
    } catch {
      notify(`Copy manually from the box above (${label}).`, 'warning');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 tabIndex={-1} className="text-2xl font-bold text-[#231F1B] outline-none">
          Workspace Settings &amp; Security
        </h1>
        <p className="text-sm text-stone-600 mt-0.5">
          Business details, SARS VAT configuration, team permissions, and account password security.
        </p>
      </div>

      {/* Tab Bar */}
      <div className="flex flex-wrap gap-2 border-b border-stone-200 pb-3">
        {isOwner && (
          <>
            <button
              type="button"
              onClick={() => switchTab('company')}
              className={`min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg border ${
                tab === 'company'
                  ? 'bg-[#231F1B] text-white border-[#231F1B]'
                  : 'bg-white text-stone-700 border-stone-300'
              }`}
            >
              <Settings className="w-4 h-4" aria-hidden="true" /> Company &amp; Banking
            </button>
            <button
              type="button"
              onClick={() => switchTab('documents')}
              className={`min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg border ${
                tab === 'documents'
                  ? 'bg-[#231F1B] text-white border-[#231F1B]'
                  : 'bg-white text-stone-700 border-stone-300'
              }`}
            >
              <Layers className="w-4 h-4" aria-hidden="true" /> Numbering &amp; Stock
            </button>
          </>
        )}
        <button
          type="button"
          onClick={() => switchTab('security')}
          className={`min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg border ${
            tab === 'security'
              ? 'bg-[#231F1B] text-white border-[#231F1B]'
              : 'bg-white text-stone-700 border-stone-300'
          }`}
        >
          <Lock className="w-4 h-4" aria-hidden="true" /> Security &amp; Password
        </button>
        {isOwner && (
          <>
            <button
              type="button"
              onClick={() => switchTab('team')}
              className={`min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg border ${
                tab === 'team'
                  ? 'bg-[#231F1B] text-white border-[#231F1B]'
                  : 'bg-white text-stone-700 border-stone-300'
              }`}
            >
              <Users className="w-4 h-4" aria-hidden="true" /> Team Access
            </button>
            <button
              type="button"
              onClick={() => switchTab('plan')}
              className={`min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg border ${
                tab === 'plan'
                  ? 'bg-[#231F1B] text-white border-[#231F1B]'
                  : 'bg-white text-stone-700 border-stone-300'
              }`}
            >
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Plan (billing not yet active)
            </button>
          </>
        )}
      </div>

      {settingsErr && (
        <div role="alert" className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
          {settingsErr}
        </div>
      )}

      {tab === 'company' && isOwner && (
        <form onSubmit={handleSaveCompany} className="bg-white border border-stone-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#231F1B]">Business &amp; Tax Registration</h2>
            <span
              className={`px-3 py-1 rounded-full text-xs font-semibold ${
                settings.onboardingCompleted ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'
              }`}
            >
              {settings.onboardingCompleted ? 'Onboarding Complete' : 'Onboarding Incomplete'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor={compId} className="block text-sm font-medium text-stone-800 mb-1">
                Registered Company Name <span className="text-red-700">*</span>
              </label>
              <input
                id={compId}
                type="text"
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={tradId} className="block text-sm font-medium text-stone-800 mb-1">
                Trading As
              </label>
              <input
                id={tradId}
                type="text"
                value={tradingAs}
                onChange={(e) => setTradingAs(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={regId} className="block text-sm font-medium text-stone-800 mb-1">
                CIPC Registration No. (YYYY/NNNNNN/NN)
              </label>
              <input
                id={regId}
                type="text"
                value={regNumber}
                onChange={(e) => setRegNumber(e.target.value)}
                placeholder="2021/482910/07"
                className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={vatNoId} className="block text-sm font-medium text-stone-800 mb-1">
                SARS VAT Number (10 digits starting with 4)
              </label>
              <input
                id={vatNoId}
                type="text"
                inputMode="numeric"
                disabled={!vatRegistered}
                value={vatRegistered ? vatNumber : ''}
                onChange={(e) => setVatNumber(e.target.value)}
                placeholder={vatRegistered ? '4190284751' : 'Enable VAT vendor registration below'}
                className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg disabled:bg-stone-100"
              />
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor={vatRegCheckId} className="flex items-center gap-2.5 text-sm text-stone-800 cursor-pointer">
              <input
                id={vatRegCheckId}
                type="checkbox"
                checked={vatRegistered}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setVatRegistered(checked);
                  if (!checked) setVatDefault(false);
                }}
                className="w-4 h-4 accent-[#A0431C]"
              />
              <span>Business is registered with SARS for VAT (standard/zero-rated tax invoices)</span>
            </label>

            <label htmlFor={vatDefId} className="flex items-center gap-2.5 text-sm text-stone-800 cursor-pointer">
              <input
                id={vatDefId}
                type="checkbox"
                disabled={!vatRegistered || !vatValid}
                checked={vatRegistered && vatValid && vatDefault}
                onChange={(e) => setVatDefault(e.target.checked)}
                className="w-4 h-4 accent-[#A0431C]"
              />
              <span>
                Enable 15% SA VAT by default on new quotes &amp; invoices{' '}
                {(!vatRegistered || !vatValid) && (
                  <span className="text-xs text-stone-600">(requires VAT registration + valid 10-digit VAT number)</span>
                )}
              </span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-3">
              <label htmlFor={addrId} className="block text-sm font-medium text-stone-800 mb-1">
                Physical Business Address <span className="text-red-700">*</span>
              </label>
              <input
                id={addrId}
                type="text"
                required
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Street, Suburb, City, Postal Code"
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={phoneId} className="block text-sm font-medium text-stone-800 mb-1">
                Business Phone
              </label>
              <input
                id={phoneId}
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+27 12 342 8810"
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
            <div className="md:col-span-2">
              <label htmlFor={emailId} className="block text-sm font-medium text-stone-800 mb-1">
                Accounts / Reply-To Email
              </label>
              <input
                id={emailId}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
          </div>

          <hr className="border-stone-200" />
          <h3 className="text-base font-bold text-[#231F1B]">EFT Banking Details (for Invoices)</h3>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor={bankId} className="block text-sm font-medium text-stone-800 mb-1">
                Bank Name <span className="text-red-700">*</span>
              </label>
              <input
                id={bankId}
                type="text"
                required
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                placeholder="e.g. First National Bank"
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={accNameId} className="block text-sm font-medium text-stone-800 mb-1">
                Account Holder
              </label>
              <input
                id={accNameId}
                type="text"
                value={accountName}
                onChange={(e) => setAccountName(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={accTypeId} className="block text-sm font-medium text-stone-800 mb-1">
                Account Type
              </label>
              <input
                id={accTypeId}
                type="text"
                value={accountType}
                onChange={(e) => setAccountType(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={accNoId} className="block text-sm font-medium text-stone-800 mb-1">
                Account Number (6–16 digits) <span className="text-red-700">*</span>
              </label>
              <input
                id={accNoId}
                type="text"
                inputMode="numeric"
                required
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={branchId} className="block text-sm font-medium text-stone-800 mb-1">
                Universal Branch Code (6 digits) <span className="text-red-700">*</span>
              </label>
              <input
                id={branchId}
                type="text"
                inputMode="numeric"
                required
                value={branchCode}
                onChange={(e) => setBranchCode(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-2">
            {logoUrl && (
              <img
                src={logoUrl}
                alt="Company logo"
                width={56}
                height={56}
                className="w-14 h-14 rounded-lg object-contain border border-stone-200 p-1"
              />
            )}
            <label
              htmlFor={logoInputId}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 border border-stone-300 rounded-lg text-sm font-medium text-stone-800 hover:bg-stone-50 cursor-pointer"
            >
              <Upload className="w-4 h-4" aria-hidden="true" /> Upload Logo (PNG/JPG/WEBP)
            </label>
            <input
              id={logoInputId}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleLogoUpload}
              className="sr-only"
            />
            {logoUrl && (
              <button
                type="button"
                onClick={() => setLogoUrl('')}
                className="min-h-[44px] px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 rounded-lg"
              >
                Remove Logo
              </button>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-6 py-2.5 bg-[#231F1B] hover:bg-[#0F0D0B] text-white text-sm font-semibold rounded-lg disabled:opacity-60"
            >
              {busy ? 'Saving...' : 'Save Business Details'}
            </button>
          </div>
        </form>
      )}

      {tab === 'documents' && isOwner && (
        <form onSubmit={handleSaveDocuments} className="bg-white border border-stone-200 rounded-xl p-6 space-y-5 max-w-2xl">
          <h2 className="text-base font-bold text-[#231F1B]">Sequential Numbering, Costing &amp; Stock Rules</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor={invPrefId} className="block text-sm font-medium text-stone-800 mb-1">
                Invoice Prefix
              </label>
              <input
                id={invPrefId}
                type="text"
                value={invPrefix}
                onChange={(e) => setInvPrefix(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={nextInvId} className="block text-sm font-medium text-stone-800 mb-1">
                Next Invoice Number
              </label>
              <input
                id={nextInvId}
                type="text"
                inputMode="numeric"
                value={nextInv}
                onChange={(e) => setNextInv(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={quoPrefId} className="block text-sm font-medium text-stone-800 mb-1">
                Quote Prefix
              </label>
              <input
                id={quoPrefId}
                type="text"
                value={quoPrefix}
                onChange={(e) => setQuoPrefix(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={nextQuoId} className="block text-sm font-medium text-stone-800 mb-1">
                Next Quote Number
              </label>
              <input
                id={nextQuoId}
                type="text"
                inputMode="numeric"
                value={nextQuo}
                onChange={(e) => setNextQuo(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={cnPrefId} className="block text-sm font-medium text-stone-800 mb-1">
                Credit Note Prefix
              </label>
              <input
                id={cnPrefId}
                type="text"
                value={cnPrefix}
                onChange={(e) => setCnPrefix(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={nextCnId} className="block text-sm font-medium text-stone-800 mb-1">
                Next Credit Note Number
              </label>
              <input
                id={nextCnId}
                type="text"
                inputMode="numeric"
                value={nextCn}
                onChange={(e) => setNextCn(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={valMethodId} className="block text-sm font-medium text-stone-800 mb-1">
                Inventory Valuation Method
              </label>
              <select
                id={valMethodId}
                value={valuationMethod}
                onChange={(e) => setValuationMethod(e.target.value as StockValuationMethod)}
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg bg-white"
              >
                <option value="weighted_average">Weighted Average Cost</option>
                <option value="fifo">FIFO (First-In, First-Out Lots)</option>
              </select>
            </div>
            <div>
              <label htmlFor={matThresholdId} className="block text-sm font-medium text-stone-800 mb-1">
                Material Adjustment Approval Threshold (ZAR)
              </label>
              <input
                id={matThresholdId}
                type="text"
                inputMode="decimal"
                value={materialThreshold}
                onChange={(e) => setMaterialThreshold(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg"
              />
            </div>
          </div>

          <label htmlFor={backorderId} className="flex items-center gap-2.5 text-sm text-stone-800 cursor-pointer">
            <input
              id={backorderId}
              type="checkbox"
              checked={allowBackorder}
              onChange={(e) => setAllowBackorder(e.target.checked)}
              className="w-4 h-4 accent-[#A0431C]"
            />
            <span>Default allow backorder override when issuing invoices above stock on hand</span>
          </label>

          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] px-5 py-2.5 bg-[#231F1B] hover:bg-[#0F0D0B] text-white text-sm font-semibold rounded-lg disabled:opacity-60"
          >
            {busy ? 'Saving...' : 'Save Numbering & Stock Settings'}
          </button>
        </form>
      )}

      {tab === 'security' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Password Change */}
            <form onSubmit={handlePasswordChange} className="bg-white border border-stone-200 rounded-xl p-6 space-y-4">
              <h2 className="text-base font-bold text-[#231F1B] flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#A0431C]" aria-hidden="true" />
                Change Account Password
              </h2>
              <p className="text-sm text-stone-600">
                Changing your password rotates your session token version and signs out all other active sessions.
              </p>

              {pwErr && (
                <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
                  {pwErr}
                </div>
              )}

              <div>
                <label htmlFor={curPwId} className="block text-sm font-medium text-stone-800 mb-1">
                  Current Password <span className="text-red-700">*</span>
                </label>
                <input
                  id={curPwId}
                  type="password"
                  required
                  autoComplete="current-password"
                  value={currentPw}
                  onChange={(e) => setCurrentPw(e.target.value)}
                  className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
                />
              </div>

              <div>
                <label htmlFor={newPwId} className="block text-sm font-medium text-stone-800 mb-1">
                  New Password (min {PASSWORD_MIN_LENGTH} characters) <span className="text-red-700">*</span>
                </label>
                <input
                  id={newPwId}
                  type="password"
                  required
                  autoComplete="new-password"
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
                />
                {newPw && (
                  <div className="mt-2 text-xs text-stone-600">
                    Strength: <strong className="text-[#231F1B]">{pwStrength.label}</strong> ·{' '}
                    {pwStrength.checks.length ? '✓ Length OK' : `Needs ${PASSWORD_MIN_LENGTH}+ chars`}
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] px-5 py-2.5 bg-[#231F1B] hover:bg-[#0F0D0B] text-white text-sm font-semibold rounded-lg disabled:opacity-60"
              >
                {busy ? 'Updating...' : 'Update Password'}
              </button>
            </form>

            {/* Authenticator TOTP MFA */}
            <div className="bg-white border border-stone-200 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold text-[#231F1B] flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#A0431C]" aria-hidden="true" />
                  Two-Factor Authentication (TOTP)
                </h2>
                <span
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold ${
                    user?.mfaEnabled ? 'bg-emerald-50 text-emerald-800' : 'bg-stone-100 text-stone-700'
                  }`}
                >
                  {user?.mfaEnabled ? 'Enabled' : 'Not Enabled'}
                </span>
              </div>

              <p className="text-sm text-stone-600">
                Protect your account with a 6-digit code from an authenticator app (Google Authenticator, Authy, 1Password).
              </p>

              {mfaErr && (
                <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
                  {mfaErr}
                </div>
              )}

              {backupCodes && backupCodes.length > 0 && (
                <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wide text-amber-900">
                    Save Your Single-Use Backup Recovery Codes
                  </div>
                  <p className="text-xs text-amber-900">
                    Store these codes safely offline. Each code works once if you lose access to your authenticator app.
                  </p>
                  <div className="grid grid-cols-2 gap-1.5 font-mono text-xs bg-white p-3 rounded border border-amber-200">
                    {backupCodes.map((c) => (
                      <div key={c} className="text-[#231F1B] font-semibold">
                        {c}
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyText(backupCodes.join('\n'), 'Backup codes')}
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-white border border-amber-300 text-amber-950"
                  >
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" /> Copy Recovery Codes
                  </button>
                </div>
              )}

              {!user?.mfaEnabled ? (
                !mfaSetupData ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleStartMfaSetup()}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2.5 bg-[#A0431C] hover:bg-[#6E2D10] text-white text-sm font-semibold rounded-lg disabled:opacity-60"
                  >
                    <ShieldCheck className="w-4 h-4" aria-hidden="true" /> Set Up Authenticator App
                  </button>
                ) : (
                  <form onSubmit={handleEnableMfa} className="space-y-3 pt-1">
                    <div className="p-3 rounded-lg bg-stone-50 border border-stone-200 space-y-2 text-xs">
                      <div className="font-semibold text-[#231F1B]">1. Add this key to your authenticator app</div>
                      <div className="flex items-center justify-between gap-2 bg-white px-3 py-2 rounded border border-stone-200 font-mono text-sm">
                        <span className="break-all select-all">{mfaSetupData.secret}</span>
                        <button
                          type="button"
                          onClick={() => void handleCopyText(mfaSetupData.secret, 'Authenticator secret')}
                          className="shrink-0 p-1.5 rounded hover:bg-stone-100 text-stone-700"
                          aria-label="Copy secret key"
                        >
                          <Copy className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-stone-600 truncate">URI: {mfaSetupData.otpauthUri}</span>
                        <button
                          type="button"
                          onClick={() => void handleCopyText(mfaSetupData.otpauthUri, 'otpauth URI')}
                          className="shrink-0 text-[#A0431C] font-semibold underline"
                        >
                          Copy URI
                        </button>
                      </div>
                    </div>

                    <div>
                      <label htmlFor={mfaPwId} className="block text-sm font-medium text-stone-800 mb-1">
                        Current Password <span className="text-red-700">*</span>
                      </label>
                      <input
                        id={mfaPwId}
                        type="password"
                        required
                        value={mfaPw}
                        onChange={(e) => setMfaPw(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label htmlFor={mfaCodeId} className="block text-sm font-medium text-stone-800 mb-1">
                        6-Digit Verification Code <span className="text-red-700">*</span>
                      </label>
                      <input
                        id={mfaCodeId}
                        type="text"
                        required
                        inputMode="numeric"
                        value={mfaCode}
                        onChange={(e) => setMfaCode(e.target.value)}
                        placeholder="123456"
                        className="w-full px-3 py-2 text-sm font-mono border border-stone-300 rounded-lg"
                      />
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="submit"
                        disabled={busy}
                        className="min-h-[44px] px-4 py-2 bg-[#231F1B] text-white text-sm font-semibold rounded-lg disabled:opacity-60"
                      >
                        {busy ? 'Verifying...' : 'Enable MFA'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMfaSetupData(null);
                          setMfaErr('');
                        }}
                        className="min-h-[44px] px-4 py-2 border border-stone-300 text-sm rounded-lg bg-white"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )
              ) : (
                <form onSubmit={handleDisableMfa} className="space-y-3 pt-1">
                  <div className="text-xs text-stone-600">
                    Backup recovery codes remaining:{' '}
                    <strong className="font-mono text-[#231F1B]">{user.mfaBackupCodesRemaining ?? 0}</strong>
                  </div>
                  <div>
                    <label htmlFor={mfaPwId} className="block text-sm font-medium text-stone-800 mb-1">
                      Current Password to Disable <span className="text-red-700">*</span>
                    </label>
                    <input
                      id={mfaPwId}
                      type="password"
                      required
                      value={mfaPw}
                      onChange={(e) => setMfaPw(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label htmlFor={mfaCodeId} className="block text-sm font-medium text-stone-800 mb-1">
                      6-Digit Authenticator or Backup Code <span className="text-red-700">*</span>
                    </label>
                    <input
                      id={mfaCodeId}
                      type="text"
                      required
                      value={mfaCode}
                      onChange={(e) => setMfaCode(e.target.value)}
                      placeholder="123456 or ABCD-EFGH"
                      className="w-full px-3 py-2 text-sm font-mono border border-stone-300 rounded-lg"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="min-h-[44px] px-4 py-2 border border-red-300 bg-red-50 hover:bg-red-100 text-red-900 text-sm font-semibold rounded-lg disabled:opacity-60"
                  >
                    {busy ? 'Disabling...' : 'Disable Two-Factor Authentication'}
                  </button>
                </form>
              )}
            </div>
          </div>

          {/* Active Sessions Management */}
          <div className="bg-white border border-stone-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-stone-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#231F1B] flex items-center gap-2">
                  <MonitorSmartphone className="w-4 h-4 text-[#A0431C]" aria-hidden="true" />
                  Active Signed-In Sessions ({sessions.length})
                </h2>
                <p className="text-xs text-stone-600">
                  Server-tracked sessions expire after 2 hours of inactivity or 8 hours absolute lifetime.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={sessionsLoading}
                  onClick={() => void loadActiveSessions()}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B]"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${sessionsLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                  Refresh
                </button>
                {sessions.length > 1 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await revokeOtherSessions();
                        await loadActiveSessions();
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="min-h-[40px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#231F1B] text-white disabled:opacity-60"
                  >
                    Sign Out Other Sessions
                  </button>
                )}
              </div>
            </div>

            {sessions.length === 0 ? (
              <div className="p-6 text-sm text-stone-600">
                {sessionsLoading ? 'Loading sessions...' : 'No active sessions reported.'}
              </div>
            ) : (
              <div className="divide-y divide-stone-100">
                {sessions.map((s) => (
                  <div key={s.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-sm font-semibold text-[#231F1B] flex items-center gap-2">
                        <span className="truncate">{s.userAgent || 'Browser session'}</span>
                        {s.isCurrent && (
                          <span className="px-2 py-0.5 text-[11px] font-bold rounded bg-emerald-50 text-emerald-800 border border-emerald-200 shrink-0">
                            Current Session
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-stone-600 font-mono">
                        IP: {s.ip} · Last active {new Date(s.lastActivityAt).toLocaleString('en-ZA', { timeZone: 'Africa/Johannesburg' })} SAST
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const res = await revokeSession(s.id);
                          if (res.ok && !res.data.signedOut) {
                            await loadActiveSessions();
                          }
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="min-h-[40px] px-3 py-1.5 text-xs font-semibold rounded-lg border border-red-200 bg-red-50 text-red-800 shrink-0"
                    >
                      {s.isCurrent ? 'Sign Out Here' : 'Revoke Session'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Encryption & Key Rotation (Owner-Only) */}
          {isOwner && (
            <div className="bg-white border border-stone-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-base font-bold text-[#231F1B] flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-[#A0431C]" aria-hidden="true" />
                  At-Rest AES-256-GCM Encryption &amp; Key Versioning
                </h2>
                <p className="text-sm text-stone-600">
                  Status:{' '}
                  <strong className="text-[#231F1B]">
                    {meta.encryption?.enabled
                      ? `Active (Key ID: ${meta.encryption.activeKeyId || 'default'})`
                      : meta.encryptionAtRest
                      ? 'Active'
                      : 'Key not configured in development mode'}
                  </strong>
                  {meta.encryption?.mandatory ? ' · Mandatory in production' : ''}
                </p>
              </div>
              <button
                type="button"
                disabled={busy || !(meta.encryption?.enabled || meta.encryptionAtRest)}
                onClick={() => setRotateConfirmOpen(true)}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] hover:bg-[#0F0D0B] text-white disabled:opacity-50 shrink-0"
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" /> Rotate Encryption Key
              </button>
            </div>
          )}
        </div>
      )}

      {tab === 'team' && isOwner && (
        <div className="bg-white border border-stone-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-stone-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#231F1B]">Team Access &amp; Roles ({teamAccess.length})</h2>
              <p className="text-xs text-stone-600">
                New or password-reset users are forced to set their own password on next sign-in.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setInvName('');
                setInvEmail('');
                setInvRole('staff');
                setInvTempPw('');
                setTeamErr('');
                setInviteOpen(true);
              }}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 bg-[#231F1B] text-white text-sm font-semibold rounded-lg"
            >
              <Plus className="w-4 h-4" aria-hidden="true" /> Invite Team User
            </button>
          </div>

          <div className="divide-y divide-stone-100">
            {teamAccess.map((member) => {
              const isSelf = member.id === user?.id;
              return (
                <div
                  key={member.id}
                  className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3"
                >
                  <div>
                    <div className="text-sm font-bold text-[#231F1B]">
                      {member.name} {isSelf && <span className="text-xs text-[#A0431C]">(You)</span>}
                    </div>
                    <div className="text-xs text-stone-600">
                      {member.email} · {member.active ? 'Active' : 'Deactivated'} ·{' '}
                      {member.mfaEnabled ? 'MFA Enabled' : 'MFA Off'}
                      {member.mustChangePassword ? ' · Must change temp password' : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`Role for ${member.name}`}
                      disabled={isSelf}
                      value={member.role}
                      onChange={(e) => void updateTeamRole(member.id, e.target.value as UserRole)}
                      className="min-h-[40px] px-3 py-1.5 text-sm border border-stone-300 rounded-lg bg-white disabled:opacity-60"
                    >
                      <option value="owner">Owner</option>
                      <option value="staff">Staff</option>
                      <option value="accountant">Accountant</option>
                    </select>

                    {!isSelf && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setTeamErr('');
                            setResetTarget(member);
                            setResetTempPw('');
                          }}
                          className="min-h-[40px] inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B]"
                        >
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" /> Reset PW
                        </button>
                        {member.mfaEnabled && (
                          <button
                            type="button"
                            onClick={() => setResetMfaTarget(member)}
                            className="min-h-[40px] inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-amber-300 bg-amber-50 text-amber-900"
                          >
                            <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" /> Reset MFA
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setToggleActiveTarget(member)}
                          className="min-h-[40px] inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-stone-800"
                        >
                          {member.active ? (
                            <>
                              <UserMinus className="w-3.5 h-3.5" aria-hidden="true" /> Deactivate
                            </>
                          ) : (
                            <>
                              <UserCheck className="w-3.5 h-3.5" aria-hidden="true" /> Reactivate
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setRemoveTarget(member)}
                          className="min-h-[40px] inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-red-200 bg-red-50 text-red-800"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" /> Remove
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'plan' && isOwner && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-stone-100 border border-stone-300 text-sm text-stone-800">
            <strong>Online billing is not yet active in this release.</strong> Choosing a tier below records your
            preferred workspace tier only — no charges are processed and no feature limits are artificially locked.
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {(
              [
                { id: 'starter', title: 'Starter Tier', desc: 'Single-operator SME invoicing, stock & expenses.' },
                { id: 'growth', title: 'Growth Tier', desc: 'Multi-user team roles, HR Vault & VAT working summary.' },
                { id: 'pro', title: 'Pro Tier', desc: 'Full workspace scale & priority POPIA support.' },
              ] as const
            ).map((p) => {
              const active = settings.plan === p.id;
              return (
                <div
                  key={p.id}
                  className={`p-5 rounded-xl border bg-white space-y-3 ${
                    active ? 'border-[#A0431C] ring-2 ring-[#A0431C]/20' : 'border-stone-200'
                  }`}
                >
                  <div className="text-base font-bold text-[#231F1B]">{p.title}</div>
                  <p className="text-sm text-stone-600">{p.desc}</p>
                  <div className="text-xs font-semibold text-stone-600">Billing gateway pending activation</div>
                  <button
                    type="button"
                    disabled={busy || active}
                    onClick={() => void handlePlanSelect(p.id)}
                    className={`w-full min-h-[44px] rounded-lg text-sm font-semibold ${
                      active
                        ? 'bg-orange-50 text-[#A0431C] border border-orange-200'
                        : 'bg-[#231F1B] text-white hover:bg-[#0F0D0B]'
                    }`}
                  >
                    {active ? 'Current Selected Tier' : 'Select Preference'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Invite User Modal */}
      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title="Invite Team Member"
        size="sm"
        closeDisabled={busy}
        footer={
          <>
            <button
              type="button"
              onClick={() => setInviteOpen(false)}
              disabled={busy}
              className="min-h-[44px] px-4 py-2 text-sm border border-stone-300 rounded-lg bg-white disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="invite-form"
              disabled={busy}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] text-white disabled:opacity-60"
            >
              {busy ? 'Inviting...' : 'Create User'}
            </button>
          </>
        }
      >
        <form id="invite-form" onSubmit={handleInviteSubmit} className="space-y-4">
          {teamErr && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
              {teamErr}
            </div>
          )}
          <div>
            <label htmlFor={invNameId} className="block text-sm font-medium text-stone-800 mb-1">
              Full Name <span className="text-red-700">*</span>
            </label>
            <input
              id={invNameId}
              type="text"
              required
              data-autofocus
              value={invName}
              onChange={(e) => setInvName(e.target.value)}
              className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
            />
          </div>
          <div>
            <label htmlFor={invEmailId} className="block text-sm font-medium text-stone-800 mb-1">
              Work Email <span className="text-red-700">*</span>
            </label>
            <input
              id={invEmailId}
              type="email"
              required
              value={invEmail}
              onChange={(e) => setInvEmail(e.target.value)}
              className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
            />
          </div>
          <div>
            <label htmlFor={invRoleId} className="block text-sm font-medium text-stone-800 mb-1">
              Role
            </label>
            <select
              id={invRoleId}
              value={invRole}
              onChange={(e) => setInvRole(e.target.value as UserRole)}
              className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg bg-white"
            >
              <option value="staff">Staff (Sales &amp; Stock)</option>
              <option value="accountant">Accountant (Read-Only Finance)</option>
              <option value="owner">Co-Owner (Full Access)</option>
            </select>
          </div>
          <div>
            <label htmlFor={invPwId} className="block text-sm font-medium text-stone-800 mb-1">
              Temporary Password (min {PASSWORD_MIN_LENGTH} chars) <span className="text-red-700">*</span>
            </label>
            <input
              id={invPwId}
              type="password"
              required
              value={invTempPw}
              onChange={(e) => setInvTempPw(e.target.value)}
              className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
            />
          </div>
        </form>
      </Modal>

      {/* Reset Team Password Modal */}
      <Modal
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title={resetTarget ? `Reset Password · ${resetTarget.name}` : 'Reset Password'}
        size="sm"
        closeDisabled={busy}
        footer={
          <>
            <button
              type="button"
              onClick={() => setResetTarget(null)}
              disabled={busy}
              className="min-h-[44px] px-4 py-2 text-sm border border-stone-300 rounded-lg bg-white disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="reset-team-pw-form"
              disabled={busy}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] text-white disabled:opacity-60"
            >
              {busy ? 'Resetting...' : 'Set Temporary Password'}
            </button>
          </>
        }
      >
        <form id="reset-team-pw-form" onSubmit={handleResetPwSubmit} className="space-y-4">
          {teamErr && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
              {teamErr}
            </div>
          )}
          <p className="text-sm text-stone-600">
            This immediately revokes existing sessions for {resetTarget?.email} and requires them to pick a new
            password on next sign-in.
          </p>
          <div>
            <label htmlFor={resetPwId} className="block text-sm font-medium text-stone-800 mb-1">
              New Temporary Password (min {PASSWORD_MIN_LENGTH} chars)
            </label>
            <input
              id={resetPwId}
              type="password"
              required
              data-autofocus
              value={resetTempPw}
              onChange={(e) => setResetTempPw(e.target.value)}
              className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
            />
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(toggleActiveTarget)}
        title={toggleActiveTarget?.active ? `Deactivate ${toggleActiveTarget?.name}?` : `Reactivate ${toggleActiveTarget?.name}?`}
        message={
          toggleActiveTarget?.active
            ? 'Deactivated users are immediately signed out and blocked from logging in until reactivated.'
            : 'Reactivating allows this user to sign in again.'
        }
        confirmLabel={toggleActiveTarget?.active ? 'Deactivate User' : 'Reactivate User'}
        tone={toggleActiveTarget?.active ? 'warning' : 'primary'}
        busy={busy}
        onCancel={() => setToggleActiveTarget(null)}
        onConfirm={async () => {
          if (!toggleActiveTarget) return;
          setBusy(true);
          try {
            await setTeamActive(toggleActiveTarget.id, !toggleActiveTarget.active);
            setToggleActiveTarget(null);
          } finally {
            setBusy(false);
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title={`Remove ${removeTarget?.name}?`}
        message="This permanently removes the user login and linked staff HR profile from your workspace."
        confirmLabel="Remove User"
        tone="danger"
        busy={busy}
        onCancel={() => setRemoveTarget(null)}
        onConfirm={async () => {
          if (!removeTarget) return;
          setBusy(true);
          try {
            await deleteTeamMember(removeTarget.id);
            setRemoveTarget(null);
          } finally {
            setBusy(false);
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(resetMfaTarget)}
        title={`Reset Two-Factor Auth for ${resetMfaTarget?.name}?`}
        message="This clears their authenticator secret and revokes active sessions so they can sign in with email and password again."
        confirmLabel="Reset MFA"
        tone="warning"
        busy={busy}
        onCancel={() => setResetMfaTarget(null)}
        onConfirm={async () => {
          if (!resetMfaTarget) return;
          setBusy(true);
          try {
            await resetTeamMfa(resetMfaTarget.id);
            setResetMfaTarget(null);
          } finally {
            setBusy(false);
          }
        }}
      />

      <ConfirmDialog
        open={rotateConfirmOpen}
        title="Rotate Workspace Encryption Key?"
        message="Creates an encrypted backup snapshot first, then re-encrypts workspace secrets and uploads using the currently active DATA_ENCRYPTION_KEY_ID."
        confirmLabel="Rotate Encryption Key"
        tone="primary"
        busy={busy}
        onCancel={() => setRotateConfirmOpen(false)}
        onConfirm={async () => {
          setBusy(true);
          try {
            await rotateEncryptionKey();
            setRotateConfirmOpen(false);
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}
