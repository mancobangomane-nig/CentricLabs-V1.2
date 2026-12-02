import React, { useId, useState } from 'react';
import { Download, FileCheck2, Shield, Trash2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { LegalDocumentKey, POLICY_VERSION } from '../data/legalPolicies';

interface LegalPrivacyPageProps {
  onOpenLegal: (doc: LegalDocumentKey) => void;
  onOpenCookiePrefs: () => void;
}

export function LegalPrivacyPage({ onOpenLegal, onOpenCookiePrefs }: LegalPrivacyPageProps) {
  const {
    user,
    meta,
    customers,
    deletionRequests,
    auditLog,
    isOwner,
    updateMarketingConsent,
    exportMyData,
    submitDeletionRequest,
  } = useApp();

  const [scope, setScope] = useState<'my-account' | 'entire-workspace' | 'customer-record'>('my-account');
  const [customerId, setCustomerId] = useState(customers[0]?.id || '');
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [executeNow, setExecuteNow] = useState(false);
  const [password, setPassword] = useState('');
  const [delError, setDelError] = useState('');
  const [delSuccess, setDelSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmExecuteOpen, setConfirmExecuteOpen] = useState(false);

  const scopeId = useId();
  const custSelectId = useId();
  const reasonId = useId();
  const pwId = useId();
  const confirmCheckId = useId();
  const execNowId = useId();

  const selectedCustomerId = customers.some((c) => c.id === customerId) ? customerId : customers[0]?.id || '';

  const runDeletion = async () => {
    setDelError('');
    setDelSuccess('');
    setBusy(true);
    try {
      const res = await submitDeletionRequest({
        scope,
        customerId: scope === 'customer-record' ? selectedCustomerId : undefined,
        reason: reason.trim() || 'POPIA Section 24 deletion request',
        confirmed,
        executeNow,
        password: executeNow ? password : undefined,
      });
      setConfirmExecuteOpen(false);
      if (!res.ok) {
        setDelError(res.error || 'Unable to process request.');
        return;
      }
      if (res.signedOut) return;
      setPassword('');
      setConfirmed(false);
      setReason('');
      if (res.executed && scope === 'customer-record') {
        setDelSuccess(
          `Customer CRM profile and emails erased (${res.reference}). ${
            res.retainedFinancialDocCount || 0
          } financial invoice(s)/quote(s) were anonymised to preserve SARS 5-year tax records.`
        );
      } else {
        setDelSuccess(`Deletion request ${res.reference || ''} logged for Information Officer review.`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDeletionSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setDelError('');
    if (scope === 'customer-record' && !selectedCustomerId) {
      setDelError('No customer record is available to erase.');
      return;
    }
    if (!confirmed) {
      setDelError('Please tick the confirmation checkbox first.');
      return;
    }
    if (executeNow) {
      if (!password) {
        setDelError('Enter your password to execute immediate erasure.');
        return;
      }
      setConfirmExecuteOpen(true);
      return;
    }
    void runDeletion();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 tabIndex={-1} className="text-2xl font-bold text-[#231F1B] outline-none">
          Privacy, POPIA Rights &amp; Security Audit
        </h1>
        <p className="text-sm text-stone-600 mt-0.5">
          Consent history, POPIA Section 23/24 export &amp; deletion workflows, and owner security logs.
        </p>
      </div>

      {/* Consent & Policy Version Summary */}
      <section className="bg-white border border-stone-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-[#231F1B] flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-[#A0431C]" aria-hidden="true" />
              Policy Acceptance &amp; Consent Record
            </h2>
            <p className="text-sm text-stone-600">
              Current active policy version: <span className="font-mono font-semibold">{POLICY_VERSION}</span> · Accepted
              version: <span className="font-mono font-semibold">{user?.consent?.policyVersion || 'Seed / Admin'}</span>
            </p>
            {user?.consent?.acceptedPrivacyAt && (
              <p className="text-xs text-stone-600">
                Accepted on{' '}
                {new Date(user.consent.acceptedPrivacyAt).toLocaleString('en-ZA', {
                  timeZone: 'Africa/Johannesburg',
                })}{' '}
                SAST
                {user.consent.ip ? ` · IP recorded: ${user.consent.ip}` : ''}
              </p>
            )}
            <p className="text-xs text-stone-600">
              Encryption at rest (DATA_ENCRYPTION_KEY):{' '}
              <strong className="text-[#231F1B]">
                {meta.encryptionAtRest
                  ? `AES-256-GCM Active${meta.encryption?.activeKeyId ? ` (Key: ${meta.encryption.activeKeyId})` : ''}`
                  : 'Not configured (Mandatory in Production)'}
              </strong>
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void exportMyData()}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] text-white"
            >
              <Download className="w-4 h-4" aria-hidden="true" /> Export My Data (JSON)
            </button>
            <button
              type="button"
              onClick={onOpenCookiePrefs}
              className="min-h-[44px] px-4 py-2 text-sm font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B]"
            >
              Cookie Preferences
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-stone-100">
          <div className="text-sm text-stone-700">
            Optional Product Update Emails:{' '}
            <strong>{user?.consent?.marketingOptIn ? 'Opted In' : 'Not Opted In'}</strong>
          </div>
          <button
            type="button"
            onClick={() => void updateMarketingConsent(!user?.consent?.marketingOptIn)}
            className="min-h-[44px] px-4 py-2 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B]"
          >
            {user?.consent?.marketingOptIn ? 'Withdraw Marketing Consent' : 'Opt In to Updates'}
          </button>
        </div>

        <div className="flex flex-wrap gap-3 text-xs">
          {(['privacy', 'terms', 'refund', 'cookies', 'licenses', 'business'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => onOpenLegal(k)}
              className="text-[#A0431C] font-semibold underline py-1 capitalize"
            >
              View {k}
            </button>
          ))}
        </div>
      </section>

      {/* POPIA Section 24 Deletion Form */}
      <section className="bg-white border border-stone-200 rounded-xl p-5 space-y-4">
        <h2 className="text-base font-bold text-[#231F1B] flex items-center gap-2">
          <Trash2 className="w-4 h-4 text-red-700" aria-hidden="true" />
          POPIA Section 24 Deletion / Anonymisation Request
        </h2>
        <p className="text-sm text-stone-600">
          Under SARS 5-year tax retention law, erasing a customer removes their CRM profile and emails while anonymising
          their name/phone on historical invoices. Sole-user account erasure deletes the entire workspace.
        </p>

        {delError && (
          <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
            {delError}
          </div>
        )}
        {delSuccess && (
          <div role="status" className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-900">
            {delSuccess}
          </div>
        )}

        <form onSubmit={handleDeletionSubmit} className="space-y-4 max-w-xl">
          <div>
            <label htmlFor={scopeId} className="block text-sm font-medium text-stone-800 mb-1">
              Deletion Scope
            </label>
            <select
              id={scopeId}
              value={scope}
              onChange={(e) => setScope(e.target.value as typeof scope)}
              className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg bg-white"
            >
              <option value="my-account">My User Account</option>
              {isOwner && <option value="customer-record">Specific Customer Record (Anonymises Tax Invoices)</option>}
              {isOwner && <option value="entire-workspace">Erase Entire Business Workspace</option>}
            </select>
          </div>

          {scope === 'customer-record' && isOwner && (
            <div>
              <label htmlFor={custSelectId} className="block text-sm font-medium text-stone-800 mb-1">
                Select Customer
              </label>
              {customers.length === 0 ? (
                <div className="p-3 rounded-lg bg-stone-50 border border-stone-200 text-sm text-stone-600">
                  No customers found in this workspace.
                </div>
              ) : (
                <select
                  id={custSelectId}
                  value={selectedCustomerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg bg-white"
                >
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.company ? `${c.company} (${c.name})` : c.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          <div>
            <label htmlFor={reasonId} className="block text-sm font-medium text-stone-800 mb-1">
              Reason (Optional)
            </label>
            <input
              id={reasonId}
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. POPIA right to erasure"
              className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
            />
          </div>

          <label htmlFor={execNowId} className="flex items-start gap-2.5 text-sm text-stone-800 cursor-pointer">
            <input
              id={execNowId}
              type="checkbox"
              checked={executeNow}
              onChange={(e) => setExecuteNow(e.target.checked)}
              className="mt-1 w-4 h-4 accent-[#A0431C]"
            />
            <span>Execute erasure immediately (requires your password; otherwise queues for Information Officer review)</span>
          </label>

          {executeNow && (
            <div>
              <label htmlFor={pwId} className="block text-sm font-medium text-stone-800 mb-1">
                Confirm Your Password <span className="text-red-700">*</span>
              </label>
              <input
                id={pwId}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
          )}

          <label htmlFor={confirmCheckId} className="flex items-start gap-2.5 text-sm text-stone-800 cursor-pointer">
            <input
              id={confirmCheckId}
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-1 w-4 h-4 accent-[#A0431C]"
            />
            <span>I confirm this deletion/anonymisation request is intentional.</span>
          </label>

          <button
            type="submit"
            disabled={busy || (scope === 'customer-record' && !selectedCustomerId)}
            className="min-h-[44px] px-5 py-2.5 bg-red-700 hover:bg-red-800 text-white text-sm font-semibold rounded-lg disabled:opacity-60"
          >
            {busy ? 'Processing...' : executeNow ? 'Execute Erasure Now' : 'Submit Request to Queue'}
          </button>
        </form>

        {deletionRequests.length > 0 && (
          <div className="pt-4 border-t border-stone-200 space-y-2">
            <h3 className="text-sm font-bold text-[#231F1B]">Recent Deletion Requests</h3>
            <ul className="space-y-1.5 text-xs text-stone-700">
              {deletionRequests.map((r) => (
                <li key={r.id} className="flex flex-wrap justify-between gap-2 bg-stone-50 px-3 py-2 rounded-lg">
                  <span>
                    <strong className="font-mono">{r.reference}</strong> · {r.scope} · {r.targetLabel}
                  </span>
                  <span className="font-semibold text-[#A0431C]">{r.status}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Owner-only Audit Log */}
      {isOwner && (
        <section className="bg-white border border-stone-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-stone-200 flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#A0431C]" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#231F1B]">Workspace Security &amp; Audit Log ({auditLog.length})</h2>
          </div>
          {auditLog.length === 0 ? (
            <div className="p-8 text-center text-sm text-stone-600">No audit events recorded yet.</div>
          ) : (
            <div className="overflow-x-auto max-h-96">
              <table className="w-full text-left border-collapse">
                <thead className="bg-stone-50 border-b border-stone-200 sticky top-0">
                  <tr>
                    <th className="px-4 py-2.5 text-xs font-semibold text-stone-700 uppercase">Timestamp</th>
                    <th className="px-4 py-2.5 text-xs font-semibold text-stone-700 uppercase">Actor</th>
                    <th className="px-4 py-2.5 text-xs font-semibold text-stone-700 uppercase">Event</th>
                    <th className="px-4 py-2.5 text-xs font-semibold text-stone-700 uppercase">Details</th>
                    <th className="px-4 py-2.5 text-xs font-semibold text-stone-700 uppercase">IP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 text-xs">
                  {auditLog.map((entry) => (
                    <tr key={entry.id}>
                      <td className="px-4 py-2.5 font-mono text-stone-600">
                        {new Date(entry.timestamp).toLocaleString('en-ZA', {
                          timeZone: 'Africa/Johannesburg',
                        })}{' '}
                        SAST
                      </td>
                      <td className="px-4 py-2.5 font-medium text-[#231F1B]">{entry.actorEmail || entry.actorName || '—'}</td>
                      <td className="px-4 py-2.5 font-mono text-[#A0431C]">{entry.action}</td>
                      <td className="px-4 py-2.5 text-stone-700">{entry.details || entry.entityType}</td>
                      <td className="px-4 py-2.5 font-mono text-stone-600">{entry.ip || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <ConfirmDialog
        open={confirmExecuteOpen}
        title="Confirm Immediate Erasure"
        message={
          scope === 'customer-record'
            ? 'This permanently removes customer contact PII and emails while anonymising historical invoices.'
            : scope === 'entire-workspace'
            ? 'This permanently deletes your entire business workspace, uploads, and user accounts.'
            : 'This permanently deletes your user account (and the workspace if you are the sole user).'
        }
        confirmLabel="Erase Permanently"
        tone="danger"
        busy={busy}
        onCancel={() => setConfirmExecuteOpen(false)}
        onConfirm={() => void runDeletion()}
      />
    </div>
  );
}
