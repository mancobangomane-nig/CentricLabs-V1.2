import React, { useEffect, useId, useState } from 'react';
import { Cookie, Settings2 } from 'lucide-react';
import { LegalDocumentKey } from '../data/legalPolicies';
import { Modal } from './Modal';

export interface CookieConsentState {
  essential: true;
  preferences: boolean;
  decidedAt: string;
}

const CONSENT_STORAGE_KEY = 'cl_cookie_consent';

export function getStoredCookieConsent(): CookieConsentState | null {
  try {
    const raw = localStorage.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.decidedAt === 'string') {
      return {
        essential: true,
        preferences: Boolean(parsed.preferences),
        decidedAt: parsed.decidedAt,
      };
    }
  } catch {
    // ignore storage restriction
  }
  return null;
}

export function saveCookieConsent(preferences: boolean): CookieConsentState {
  const state: CookieConsentState = {
    essential: true,
    preferences,
    decidedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
  return state;
}

interface CookieBannerProps {
  onOpenLegal: (doc: LegalDocumentKey) => void;
  forceOpen?: boolean;
  onCloseForceOpen?: () => void;
}

export function CookieBanner({ onOpenLegal, forceOpen = false, onCloseForceOpen }: CookieBannerProps) {
  const [stored, setStored] = useState<CookieConsentState | null>(() => getStoredCookieConsent());
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [allowPreferences, setAllowPreferences] = useState(true);
  const prefCheckboxId = useId();

  useEffect(() => {
    if (forceOpen) {
      setAllowPreferences(stored ? stored.preferences : true);
      setPrefsOpen(true);
    }
  }, [forceOpen, stored]);

  const acceptAll = () => {
    setStored(saveCookieConsent(true));
    setPrefsOpen(false);
    onCloseForceOpen?.();
  };

  const rejectOptional = () => {
    setStored(saveCookieConsent(false));
    setPrefsOpen(false);
    onCloseForceOpen?.();
  };

  const saveCustom = () => {
    setStored(saveCookieConsent(allowPreferences));
    setPrefsOpen(false);
    onCloseForceOpen?.();
  };

  const handleClosePrefs = () => {
    setPrefsOpen(false);
    onCloseForceOpen?.();
  };

  return (
    <>
      {!stored && !prefsOpen && (
        <aside
          aria-label="Cookie and privacy consent banner"
          className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-5 sm:max-w-lg z-40 bg-white border border-stone-300 rounded-xl shadow-2xl p-4 sm:p-5 pb-safe"
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-orange-50 text-[#A0431C] flex items-center justify-center shrink-0">
              <Cookie className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="flex-1 min-w-0">
              <h2 className="text-sm font-bold text-[#231F1B]">Cookie & Browser Storage Notice</h2>
              <p className="text-sm text-stone-700 mt-1 leading-relaxed">
                CentricLabs uses a strictly necessary <code className="font-mono text-xs">HttpOnly</code> authentication
                cookie (<code className="font-mono text-xs">cl_session</code>) and essential local storage for offline
                queue resilience. We run <strong>zero advertising or analytics trackers</strong>. Read our{' '}
                <button
                  type="button"
                  onClick={() => onOpenLegal('cookies')}
                  className="text-[#A0431C] font-semibold underline hover:text-[#6E2D10]"
                >
                  Cookie Policy
                </button>
                .
              </p>

              <div className="mt-3.5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={rejectOptional}
                  className="min-h-[44px] px-3.5 py-2 text-sm font-semibold rounded-lg border border-stone-300 bg-white text-stone-800 hover:bg-stone-50"
                >
                  Essential Only
                </button>
                <button
                  type="button"
                  onClick={acceptAll}
                  className="min-h-[44px] px-3.5 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] hover:bg-[#0F0D0B] text-white"
                >
                  Accept Preferences
                </button>
                <button
                  type="button"
                  onClick={() => setPrefsOpen(true)}
                  className="min-h-[44px] px-3 py-2 text-sm font-medium text-[#A0431C] hover:bg-orange-50 rounded-lg inline-flex items-center gap-1.5"
                >
                  <Settings2 className="w-4 h-4" aria-hidden="true" /> Manage
                </button>
              </div>
            </div>
          </div>
        </aside>
      )}

      <Modal
        open={prefsOpen}
        onClose={handleClosePrefs}
        title="Cookie & Storage Preferences"
        subtitle="Manage optional local storage preferences. Necessary security cookies remain active."
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={rejectOptional}
              className="min-h-[44px] px-4 py-2 text-sm font-medium text-stone-800 bg-white border border-stone-300 rounded-lg hover:bg-stone-50"
            >
              Essential Only
            </button>
            <button
              type="button"
              onClick={saveCustom}
              className="min-h-[44px] px-4 py-2 text-sm font-semibold bg-[#231F1B] hover:bg-[#0F0D0B] text-white rounded-lg"
            >
              Save Choice
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="p-3.5 rounded-lg bg-stone-50 border border-stone-200">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-[#231F1B]">Strictly Necessary Auth Cookie</span>
              <span className="text-xs font-semibold text-[#A0431C] bg-orange-50 px-2.5 py-0.5 rounded-md">
                Always Active
              </span>
            </div>
            <p className="text-sm text-stone-600 mt-1">
              <code className="font-mono text-xs">cl_session</code> (HttpOnly) authenticates your workspace session
              and isolates tenant data.
            </p>
          </div>

          <div className="p-3.5 rounded-lg border border-stone-200 flex items-start justify-between gap-3">
            <div>
              <label htmlFor={prefCheckboxId} className="text-sm font-semibold text-[#231F1B] cursor-pointer block">
                UI Preferences Storage
              </label>
              <p className="text-sm text-stone-600 mt-1">
                Remembers your cookie consent choice and display preferences locally.
              </p>
            </div>
            <input
              id={prefCheckboxId}
              type="checkbox"
              checked={allowPreferences}
              onChange={(e) => setAllowPreferences(e.target.checked)}
              className="mt-1 w-5 h-5 accent-[#A0431C] rounded cursor-pointer shrink-0"
            />
          </div>
        </div>
      </Modal>
    </>
  );
}
