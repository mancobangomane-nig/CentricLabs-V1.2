import React, { useEffect, useId, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  MapPin,
  Phone,
  ShieldCheck,
} from 'lucide-react';
import { getPasswordStrength, PASSWORD_MIN_LENGTH } from '../../shared/validators';
import { useApp } from '../context/AppContext';
import { LegalDocumentKey, PLATFORM_BUSINESS_DETAILS } from '../data/legalPolicies';
import { BackdropSlides } from './BackdropSlides';
import { BrandLogo } from './BrandLogo';

interface LoginScreenProps {
  onOpenLegal: (doc: LegalDocumentKey) => void;
  onOpenCookiePrefs: () => void;
}

type AuthMode = 'signin' | 'signup' | 'forgot' | 'reset';

export function LoginScreen({ onOpenLegal, onOpenCookiePrefs }: LoginScreenProps) {
  const { meta, login, verifyMfaLogin, signup, forgotPassword, resetPassword, verifyEmailToken } = useApp();

  const [mode, setMode] = useState<AuthMode>('signin');
  const [name, setName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [mfaChallengeToken, setMfaChallengeToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [verifyBanner, setVerifyBanner] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [acceptedPrivacy, setAcceptedPrivacy] = useState(false);
  const [marketingOptIn, setMarketingOptIn] = useState(false);

  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [retryAfterSec, setRetryAfterSec] = useState(0);
  const [busy, setBusy] = useState(false);

  const emailId = useId();
  const passwordId = useId();
  const nameId = useId();
  const companyId = useId();
  const phoneId = useId();
  const resetTokenId = useId();
  const mfaCodeId = useId();
  const termsId = useId();
  const privacyId = useId();
  const marketingId = useId();
  const errId = useId();

  // Check URL hash for #/reset-password?token=... or #/verify-email?token=...
  useEffect(() => {
    const hash = window.location.hash;
    if (hash.startsWith('#/reset-password')) {
      const qIdx = hash.indexOf('?');
      if (qIdx !== -1) {
        const params = new URLSearchParams(hash.slice(qIdx + 1));
        const tok = params.get('token');
        if (tok) {
          setResetToken(tok);
          setMode('reset');
        }
      }
    } else if (hash.startsWith('#/verify-email')) {
      const qIdx = hash.indexOf('?');
      if (qIdx !== -1) {
        const params = new URLSearchParams(hash.slice(qIdx + 1));
        const tok = params.get('token');
        if (tok) {
          void verifyEmailToken(tok).then((res) => {
            if (res.ok) {
              setVerifyBanner({ tone: 'success', text: res.message || 'Email verified. You can now sign in.' });
            } else {
              setVerifyBanner({ tone: 'error', text: res.error || 'Email verification failed.' });
            }
          });
        }
      }
    }
  }, [verifyEmailToken]);

  // Countdown for 429 Retry-After lockout
  useEffect(() => {
    if (retryAfterSec <= 0) return;
    const t = setInterval(() => {
      setRetryAfterSec((s) => (s > 1 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(t);
  }, [retryAfterSec]);

  const strength = getPasswordStrength(password);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError('');
    setInfoMsg('');
    setPassword('');
    setMfaChallengeToken(null);
    setMfaCode('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    setBusy(true);

    try {
      if (mode === 'signin') {
        if (mfaChallengeToken) {
          const res = await verifyMfaLogin(mfaChallengeToken, mfaCode.trim());
          if (!res.ok) {
            setError(res.error || 'Invalid authenticator or backup recovery code.');
            if (res.retryAfterSeconds) setRetryAfterSec(res.retryAfterSeconds);
          }
          return;
        }
        const res = await login(email, password);
        if (!res.ok) {
          if (res.mfaRequired && res.mfaChallengeToken) {
            setMfaChallengeToken(res.mfaChallengeToken);
            setMfaCode('');
            setInfoMsg('Enter the 6-digit code from your authenticator app or a single-use backup code.');
            return;
          }
          setError(res.error || 'Invalid email or password.');
          if (res.retryAfterSeconds) setRetryAfterSec(res.retryAfterSeconds);
        }
        return;
      }

      if (mode === 'signup') {
        const res = await signup({
          name,
          companyName,
          phone,
          email,
          password,
          acceptedTerms,
          acceptedPrivacy,
          marketingOptIn,
        });
        if (!res.ok) {
          setError(res.error || 'Unable to create workspace.');
          return;
        }
        if (res.requiresVerification) {
          setInfoMsg(res.message || 'Please check your email to verify your account before signing in.');
          setMode('signin');
          setPassword('');
        }
        return;
      }

      if (mode === 'forgot') {
        const res = await forgotPassword(email);
        if (!res.ok) {
          setError(res.error || 'Unable to process reset request.');
        } else {
          setInfoMsg(res.message || 'If an account matches that email, reset instructions were sent.');
        }
        return;
      }

      if (mode === 'reset') {
        const res = await resetPassword(resetToken, password);
        if (!res.ok) {
          setError(res.error || 'Unable to reset password.');
        } else {
          setInfoMsg(res.message || 'Password updated. Sign in with your new password.');
          setMode('signin');
          setPassword('');
        }
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative min-h-screen flex flex-col">
      <BackdropSlides />
      <main className="relative z-10 flex-1 flex items-center justify-center p-4 sm:p-6 lg:p-10">
        <div className="w-full max-w-5xl bg-white/95 backdrop-blur-md rounded-2xl shadow-2xl border border-white/30 overflow-hidden grid grid-cols-1 lg:grid-cols-12">
          {/* Left Column: Authentic Brand & Architecture Summary */}
          <div className="lg:col-span-5 bg-[#16120F]/85 text-white p-7 sm:p-10 flex flex-col justify-between">
            <div className="space-y-6">
              <BrandLogo tone="light" size={38} />

              <div>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight leading-tight">
                  Run your whole business from one place
                </h1>
                <p className="text-sm text-stone-200 mt-3 leading-relaxed">
                  Quotes, tax invoices, stock, expenses, staff leave, HR documents and client emails: all in Rands,
                  built for South African small businesses.
                </p>
              </div>

              <ul className="space-y-3 text-sm text-stone-100">
                <li className="flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-[#F0B97F] mt-0.5 shrink-0" aria-hidden="true" />
                  <span>Accurate Rand totals with 15% VAT built in, and access that matches each person's role</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Lock className="w-4 h-4 text-[#F0B97F] mt-0.5 shrink-0" aria-hidden="true" />
                  <span>Secure sign-in and tools to help you meet your POPIA obligations</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#F0B97F] mt-0.5 shrink-0" aria-hidden="true" />
                  <span>No adverts and no third-party tracking on your data</span>
                </li>
              </ul>

              {meta.demo && (
                <div className="rounded-xl bg-white/10 border border-white/15 p-4 space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-[#F0B97F]">
                    Demo Seed Mode Active (SEED_DEMO=true)
                  </div>
                  <p className="text-xs text-stone-200 leading-relaxed">
                    Demo accounts (<code className="font-mono">owner@centriclabs.co.za</code>,{' '}
                    <code className="font-mono">sales@centriclabs.co.za</code>,{' '}
                    <code className="font-mono">accounts@centriclabs.co.za</code>) are seeded using your{' '}
                    <code className="font-mono">INITIAL_ADMIN_PASSWORD</code> env var or the one-time generated
                    passwords printed in the server startup log.
                  </p>
                </div>
              )}
            </div>

            <div className="pt-8 mt-8 border-t border-white/15 text-xs text-stone-300 space-y-1">
              <div className="font-semibold text-white">{PLATFORM_BUSINESS_DETAILS.legalEntity}</div>
              <div>{PLATFORM_BUSINESS_DETAILS.address}</div>
            </div>
          </div>

          {/* Right Column: Auth Form */}
          <div className="lg:col-span-7 p-6 sm:p-10 flex flex-col justify-center">
            <div className="max-w-md w-full mx-auto space-y-5">
              {/* Plain Mode Switch Buttons (not broken ARIA tablist) */}
              <div className="flex gap-1 p-1 rounded-lg bg-stone-100 border border-stone-200">
                <button
                  type="button"
                  aria-pressed={mode === 'signin'}
                  onClick={() => switchMode('signin')}
                  className={`min-h-[44px] flex-1 px-4 py-2 text-sm font-semibold rounded-md transition-colors ${
                    mode === 'signin'
                      ? 'bg-white text-[#231F1B] shadow-sm'
                      : 'bg-transparent text-stone-600 hover:text-[#231F1B]'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  aria-pressed={mode === 'signup'}
                  onClick={() => switchMode('signup')}
                  className={`min-h-[44px] flex-1 px-4 py-2 text-sm font-semibold rounded-md transition-colors ${
                    mode === 'signup'
                      ? 'bg-white text-[#231F1B] shadow-sm'
                      : 'bg-transparent text-stone-600 hover:text-[#231F1B]'
                  }`}
                >
                  Create Workspace
                </button>
              </div>

              <div>
                <h2 className="text-xl font-bold text-[#231F1B]">
                  {mode === 'signin'
                    ? mfaChallengeToken
                      ? 'Two-factor authentication'
                      : 'Sign in to your workspace'
                    : mode === 'signup'
                    ? 'Register your SME workspace'
                    : mode === 'forgot'
                    ? 'Reset your password'
                    : 'Choose a new password'}
                </h2>
                <p className="text-sm text-stone-600 mt-1">
                  {mode === 'signin'
                    ? mfaChallengeToken
                      ? `Verify sign-in for ${email || 'your account'}.`
                      : 'Enter your work email and password.'
                    : mode === 'signup'
                    ? 'Creates a blank isolated tenant workspace ready for your business.'
                    : mode === 'forgot'
                    ? 'Enter your registered email to receive a password reset link (requires server mail config).'
                    : 'Paste the reset token from your email and choose a strong new password.'}
                </p>
              </div>

              {verifyBanner && (
                <div
                  role="status"
                  className={`p-3.5 rounded-lg border text-sm ${
                    verifyBanner.tone === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-900'
                  }`}
                >
                  {verifyBanner.text}
                </div>
              )}

              {infoMsg && (
                <div role="status" className="p-3.5 rounded-lg bg-orange-50 border border-orange-200 text-sm text-[#6E2D10]">
                  {infoMsg}
                </div>
              )}

              {error && (
                <div
                  id={errId}
                  role="alert"
                  className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900 flex items-start gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                  <div>
                    <div>{error}</div>
                    {retryAfterSec > 0 && (
                      <div className="text-xs font-mono font-semibold mt-1">
                        Rate limit active — retry available in {retryAfterSec}s
                      </div>
                    )}
                  </div>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                {mode === 'signup' && (
                  <>
                    <div>
                      <label htmlFor={nameId} className="block text-sm font-medium text-stone-800 mb-1">
                        Full Name <span className="text-red-700">*</span>
                      </label>
                      <input
                        id={nameId}
                        type="text"
                        required
                        autoFocus
                        autoComplete="name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="e.g. Naledi Khoza"
                        className="w-full px-3.5 py-2.5 text-base sm:text-sm border border-stone-300 bg-white rounded-lg focus:outline-none focus:ring-2 focus:ring-[#A0431C]/60 focus:border-[#A0431C]"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor={companyId} className="block text-sm font-medium text-stone-800 mb-1">
                          Company Name <span className="text-red-700">*</span>
                        </label>
                        <input
                          id={companyId}
                          type="text"
                          required
                          autoComplete="organization"
                          value={companyName}
                          onChange={(e) => setCompanyName(e.target.value)}
                          placeholder="Registered or trading name"
                          className="w-full px-3.5 py-2.5 text-base sm:text-sm border border-stone-300 bg-white rounded-lg focus:outline-none focus:ring-2 focus:ring-[#A0431C]/60 focus:border-[#A0431C]"
                        />
                      </div>
                      <div>
                        <label htmlFor={phoneId} className="block text-sm font-medium text-stone-800 mb-1">
                          Business Phone
                        </label>
                        <input
                          id={phoneId}
                          type="tel"
                          inputMode="tel"
                          autoComplete="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="+27 82 555 0101"
                          className="w-full px-3.5 py-2.5 text-base sm:text-sm border border-stone-300 bg-white rounded-lg focus:outline-none focus:ring-2 focus:ring-[#A0431C]/60 focus:border-[#A0431C]"
                        />
                      </div>
                    </div>
                  </>
                )}

                {mode === 'signin' && mfaChallengeToken && (
                  <div>
                    <label htmlFor={mfaCodeId} className="block text-sm font-medium text-stone-800 mb-1">
                      Authenticator or Backup Code <span className="text-red-700">*</span>
                    </label>
                    <input
                      id={mfaCodeId}
                      type="text"
                      required
                      autoFocus
                      autoComplete="one-time-code"
                      value={mfaCode}
                      onChange={(e) => setMfaCode(e.target.value)}
                      placeholder="123456 or ABCD-EFGH"
                      className="w-full px-3.5 py-2.5 text-base sm:text-sm font-mono tracking-wider border border-stone-300 bg-white rounded-lg focus:outline-none focus:ring-2 focus:ring-[#A0431C]/60 focus:border-[#A0431C]"
                    />
                  </div>
                )}

                {((mode === 'signin' && !mfaChallengeToken) || mode === 'signup' || mode === 'forgot') && (
                  <div>
                    <label htmlFor={emailId} className="block text-sm font-medium text-stone-800 mb-1">
                      Work Email <span className="text-red-700">*</span>
                    </label>
                    <input
                      id={emailId}
                      type="email"
                      required
                      autoFocus={mode !== 'signup'}
                      autoComplete="email"
                      inputMode="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@company.co.za"
                      aria-invalid={Boolean(error)}
                      aria-describedby={error ? errId : undefined}
                      className="w-full px-3.5 py-2.5 text-base sm:text-sm border border-stone-300 bg-white rounded-lg focus:outline-none focus:ring-2 focus:ring-[#A0431C]/60 focus:border-[#A0431C]"
                    />
                  </div>
                )}

                {mode === 'reset' && (
                  <div>
                    <label htmlFor={resetTokenId} className="block text-sm font-medium text-stone-800 mb-1">
                      Reset Token <span className="text-red-700">*</span>
                    </label>
                    <input
                      id={resetTokenId}
                      type="text"
                      required
                      autoFocus
                      value={resetToken}
                      onChange={(e) => setResetToken(e.target.value)}
                      placeholder="Paste reset token"
                      className="w-full px-3.5 py-2.5 text-base sm:text-sm font-mono border border-stone-300 bg-white rounded-lg focus:outline-none focus:ring-2 focus:ring-[#A0431C]/60 focus:border-[#A0431C]"
                    />
                  </div>
                )}

                {((mode === 'signin' && !mfaChallengeToken) || mode === 'signup' || mode === 'reset') && (
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label htmlFor={passwordId} className="block text-sm font-medium text-stone-800">
                        {mode === 'reset' ? 'New Password' : 'Password'} <span className="text-red-700">*</span>
                      </label>
                      {mode === 'signin' && (
                        <button
                          type="button"
                          onClick={() => switchMode('forgot')}
                          className="text-xs font-semibold text-[#A0431C] hover:underline py-1"
                        >
                          Forgot password?
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        id={passwordId}
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={
                          mode === 'signin'
                            ? 'Enter your password'
                            : `Minimum ${PASSWORD_MIN_LENGTH} characters`
                        }
                        className="w-full pl-3.5 pr-12 py-2.5 text-base sm:text-sm border border-stone-300 bg-white rounded-lg focus:outline-none focus:ring-2 focus:ring-[#A0431C]/60 focus:border-[#A0431C]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center text-stone-600 hover:text-[#231F1B] rounded-lg"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Eye className="w-4 h-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>

                    {(mode === 'signup' || mode === 'reset') && password.length > 0 && (
                      <div className="mt-2 p-3 rounded-lg bg-stone-50 border border-stone-200 space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-stone-600">Password strength</span>
                          <span className="font-semibold text-[#231F1B]">{strength.label}</span>
                        </div>
                        <div className="grid grid-cols-4 gap-1.5">
                          {[1, 2, 3, 4].map((bar) => (
                            <div
                              key={bar}
                              className={`h-1.5 rounded-full ${
                                strength.score >= bar
                                  ? strength.score >= 3
                                    ? 'bg-[#A0431C]'
                                    : 'bg-amber-600'
                                  : 'bg-stone-200'
                              }`}
                            />
                          ))}
                        </div>
                        <ul className="text-xs text-stone-600 space-y-0.5">
                          <li className={strength.checks.length ? 'text-[#A0431C] font-medium' : ''}>
                            {strength.checks.length ? '✓' : '○'} At least {PASSWORD_MIN_LENGTH} characters
                          </li>
                          <li className={strength.checks.notCommon ? 'text-[#A0431C] font-medium' : 'text-red-700'}>
                            {strength.checks.notCommon ? '✓' : '✕'} Not a commonly breached password
                          </li>
                        </ul>
                      </div>
                    )}
                  </div>
                )}

                {mode === 'signup' && (
                  <div className="space-y-2.5 pt-1">
                    <label htmlFor={termsId} className="flex items-start gap-2.5 text-sm text-stone-700 cursor-pointer">
                      <input
                        id={termsId}
                        type="checkbox"
                        checked={acceptedTerms}
                        onChange={(e) => setAcceptedTerms(e.target.checked)}
                        className="mt-0.5 w-4 h-4 accent-[#A0431C]"
                      />
                      <span>
                        I accept the{' '}
                        <button
                          type="button"
                          onClick={() => onOpenLegal('terms')}
                          className="text-[#A0431C] font-semibold underline"
                        >
                          Terms of Service
                        </button>{' '}
                        and{' '}
                        <button
                          type="button"
                          onClick={() => onOpenLegal('refund')}
                          className="text-[#A0431C] font-semibold underline"
                        >
                          Refund Policy
                        </button>
                        . <span className="text-red-700">*</span>
                      </span>
                    </label>

                    <label htmlFor={privacyId} className="flex items-start gap-2.5 text-sm text-stone-700 cursor-pointer">
                      <input
                        id={privacyId}
                        type="checkbox"
                        checked={acceptedPrivacy}
                        onChange={(e) => setAcceptedPrivacy(e.target.checked)}
                        className="mt-0.5 w-4 h-4 accent-[#A0431C]"
                      />
                      <span>
                        I acknowledge the{' '}
                        <button
                          type="button"
                          onClick={() => onOpenLegal('privacy')}
                          className="text-[#A0431C] font-semibold underline"
                        >
                          POPIA Privacy Policy
                        </button>
                        . <span className="text-red-700">*</span>
                      </span>
                    </label>

                    <label
                      htmlFor={marketingId}
                      className="flex items-start gap-2.5 text-sm text-stone-700 cursor-pointer"
                    >
                      <input
                        id={marketingId}
                        type="checkbox"
                        checked={marketingOptIn}
                        onChange={(e) => setMarketingOptIn(e.target.checked)}
                        className="mt-0.5 w-4 h-4 accent-[#A0431C]"
                      />
                      <span>Optional: send me product updates and SA compliance notes via email.</span>
                    </label>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy || retryAfterSec > 0}
                  className="w-full min-h-[48px] bg-[#A0431C] hover:bg-[#6E2D10] text-white font-semibold text-sm rounded-lg transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  <KeyRound className="w-4 h-4" aria-hidden="true" />
                  {busy
                    ? 'Please wait...'
                    : mode === 'signin'
                    ? mfaChallengeToken
                      ? 'Verify Code & Sign In'
                      : 'Sign In'
                    : mode === 'signup'
                    ? 'Create Isolated Workspace'
                    : mode === 'forgot'
                    ? 'Send Password Reset Link'
                    : 'Update Password'}
                </button>

                {(mode === 'forgot' || mode === 'reset' || (mode === 'signin' && mfaChallengeToken)) && (
                  <button
                    type="button"
                    onClick={() => switchMode('signin')}
                    className="w-full min-h-[44px] text-sm font-medium text-stone-700 hover:text-[#231F1B] underline"
                  >
                    Back to Sign In
                  </button>
                )}
              </form>
            </div>
          </div>
        </div>
      </main>

      <footer className="relative z-10 bg-[#16120F]/85 backdrop-blur-md border-t border-white/10 px-6 py-5">
        <div className="max-w-6xl mx-auto flex flex-col lg:flex-row items-center justify-between gap-4 text-xs text-stone-300">
          <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1.5">
            <span className="font-semibold text-white">{PLATFORM_BUSINESS_DETAILS.legalEntity}</span>
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-[#F0B97F]" aria-hidden="true" />
              {PLATFORM_BUSINESS_DETAILS.address}
            </span>
            <a
              href={`tel:${PLATFORM_BUSINESS_DETAILS.phone.replace(/[^\d+]/g, '')}`}
              className="inline-flex items-center gap-1.5 hover:text-white"
            >
              <Phone className="w-3.5 h-3.5 text-[#F0B97F]" aria-hidden="true" />
              {PLATFORM_BUSINESS_DETAILS.phone}
            </a>
            <a href={`mailto:${PLATFORM_BUSINESS_DETAILS.contactEmail}`} className="inline-flex items-center gap-1.5 hover:text-white">
              <Mail className="w-3.5 h-3.5 text-[#F0B97F]" aria-hidden="true" />
              {PLATFORM_BUSINESS_DETAILS.contactEmail}
            </a>
          </div>

          <nav aria-label="Legal and compliance policies" className="flex flex-wrap items-center justify-center gap-4">
            <button type="button" onClick={() => onOpenLegal('privacy')} className="hover:text-white underline py-1">
              Privacy Policy
            </button>
            <button type="button" onClick={() => onOpenLegal('terms')} className="hover:text-white underline py-1">
              Terms
            </button>
            <button type="button" onClick={() => onOpenLegal('refund')} className="hover:text-white underline py-1">
              Refund Policy
            </button>
            <button type="button" onClick={() => onOpenLegal('cookies')} className="hover:text-white underline py-1">
              Cookies
            </button>
            <button type="button" onClick={() => onOpenLegal('licenses')} className="hover:text-white underline py-1">
              Licenses
            </button>
            <button type="button" onClick={onOpenCookiePrefs} className="hover:text-white underline py-1">
              Cookie Preferences
            </button>
          </nav>
        </div>
      </footer>
    </div>
  );
}
