import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, ExternalLink, Info, Mail, Paperclip, Send } from 'lucide-react';
import { useApp } from '../context/AppContext';

export function EmailCentrePage() {
  const {
    meta,
    customers,
    documents,
    emailMessages,
    settings,
    canWrite,
    routeParam,
    sendEmailMessage,
    setActivePage,
  } = useApp();

  const [selectedCustId, setSelectedCustId] = useState(routeParam || customers[0]?.id || '');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [templateTag, setTemplateTag] = useState('Custom');
  const [attachmentDocId, setAttachmentDocId] = useState('');
  const [formErr, setFormErr] = useState('');
  const [busy, setBusy] = useState(false);

  const custId = useId();
  const docId = useId();
  const subjId = useId();
  const bodyId = useId();

  const handledParamRef = useRef<string | null>(null);

  useEffect(() => {
    if (!routeParam) {
      handledParamRef.current = null;
    } else if (handledParamRef.current !== routeParam && customers.some((c) => c.id === routeParam)) {
      handledParamRef.current = routeParam;
      setSelectedCustId(routeParam);
      return;
    }
    if (!selectedCustId && customers[0]) {
      setSelectedCustId(customers[0].id);
    }
  }, [routeParam, customers, selectedCustId]);

  const selectedCustomer = customers.find((c) => c.id === selectedCustId);
  const customerDocs = useMemo(
    () => documents.filter((d) => d.customerId === selectedCustId && d.status !== 'Voided'),
    [documents, selectedCustId]
  );

  const applyTemplate = (tag: string) => {
    setTemplateTag(tag);
    if (!selectedCustomer) return;
    if (tag === 'Invoice Reminder') {
      setSubject(`Payment Reminder · ${settings.companyName || 'Account Statement'}`);
      setBody(
        `Dear ${selectedCustomer.name},\n\nFriendly reminder regarding your open invoice balance with ${
          settings.companyName || 'our company'
        }. Please send proof of payment once EFT is processed.\n\nKind regards,\n${settings.companyName || ''}`
      );
    } else if (tag === 'Quote Follow-up') {
      setSubject(`Quotation Follow-up · ${settings.companyName || ''}`);
      setBody(
        `Dear ${selectedCustomer.name},\n\nFollowing up on our quotation. Let us know if you would like to proceed or need any adjustments.\n\nKind regards,\n${
          settings.companyName || ''
        }`
      );
    }
  };

  const handleSubmit = async (logManual: boolean) => {
    setFormErr('');
    if (!selectedCustomer) {
      setFormErr('Please select a customer.');
      return;
    }
    if (!selectedCustomer.email) {
      setFormErr(`${selectedCustomer.name} has no email address on file.`);
      return;
    }
    if (!subject.trim() || !body.trim()) {
      setFormErr('Subject and email message body are required.');
      return;
    }

    setBusy(true);
    try {
      const res = await sendEmailMessage({
        customerId: selectedCustomer.id,
        subject: subject.trim(),
        body: body.trim(),
        templateTag: templateTag || undefined,
        attachmentDocId: attachmentDocId || undefined,
        logManual,
      });

      if (!res.ok) {
        setFormErr(res.error);
        return;
      }
      setSubject('');
      setBody('');
      setAttachmentDocId('');
    } finally {
      setBusy(false);
    }
  };

  const mailtoHref = selectedCustomer?.email
    ? `mailto:${encodeURIComponent(selectedCustomer.email)}?subject=${encodeURIComponent(
        subject
      )}&body=${encodeURIComponent(body)}`
    : '#';

  const statusBadge = (status?: string) => {
    if (status === 'sent') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-semibold rounded-md bg-emerald-50 text-emerald-800">
          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> Sent
        </span>
      );
    }
    if (status === 'failed') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-semibold rounded-md bg-red-50 text-red-800">
          <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" /> Failed
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-semibold rounded-md bg-stone-100 text-stone-700">
        Drafted / Logged manually (not sent by CentricLabs)
      </span>
    );
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 tabIndex={-1} className="text-2xl font-bold text-[#231F1B] outline-none">
          Client Email Centre
        </h1>
        <p className="text-sm text-stone-600 mt-0.5">
          {meta.mailConfigured
            ? 'Direct transactional email delivery is active with optional server-generated PDF invoice attachments.'
            : 'Automated server email delivery is not configured (MAIL_PROVIDER unset). Compose below to open your local email client and log communications honestly.'}
        </p>
      </div>

      {!meta.mailConfigured && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-3 text-sm text-amber-950">
          <Info className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <strong>Server mail provider not configured.</strong> CentricLabs will never pretend an unconfigured email
            was dispatched. Use <strong>Open in my email app</strong> to send via your mail client, then click{' '}
            <strong>Log as sent manually</strong> to keep your workspace audit trail up to date.
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Compose Card */}
        <section className="lg:col-span-6 bg-white border border-stone-200 rounded-xl p-5 space-y-4">
          <h2 className="text-base font-bold text-[#231F1B] flex items-center gap-2">
            <Mail className="w-4 h-4 text-[#A0431C]" aria-hidden="true" /> Compose Client Email
          </h2>

          {formErr && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
              {formErr}
            </div>
          )}

          {customers.length === 0 ? (
            <div className="p-6 text-center bg-stone-50 rounded-lg space-y-2">
              <p className="text-sm text-stone-700">Add a customer before composing emails.</p>
              <button
                type="button"
                onClick={() => setActivePage('customers')}
                className="min-h-[44px] px-4 py-2 bg-[#231F1B] text-white text-sm font-semibold rounded-lg"
              >
                Go to Customers
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <label htmlFor={custId} className="block text-sm font-medium text-stone-800 mb-1">
                  Recipient Customer
                </label>
                <select
                  id={custId}
                  value={selectedCustId}
                  onChange={(e) => {
                    setSelectedCustId(e.target.value);
                    setAttachmentDocId('');
                    setFormErr('');
                  }}
                  className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg bg-white"
                >
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.company ? `${c.company} (${c.name})` : c.name} — {c.email || 'NO EMAIL ON FILE'}
                    </option>
                  ))}
                </select>
              </div>

              {selectedCustomer && !selectedCustomer.email && (
                <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <strong>{selectedCustomer.name}</strong> does not have an email address on file.
                  </span>
                  <button
                    type="button"
                    onClick={() => setActivePage('customers', selectedCustomer.id)}
                    className="min-h-[40px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-700 text-white"
                  >
                    Add Email Address
                  </button>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => applyTemplate('Invoice Reminder')}
                  className="min-h-[40px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-stone-100 hover:bg-stone-200 text-[#231F1B]"
                >
                  Template: Overdue / EFT Reminder
                </button>
                <button
                  type="button"
                  onClick={() => applyTemplate('Quote Follow-up')}
                  className="min-h-[40px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-stone-100 hover:bg-stone-200 text-[#231F1B]"
                >
                  Template: Quote Follow-up
                </button>
              </div>

              {customerDocs.length > 0 && (
                <div>
                  <label htmlFor={docId} className="block text-sm font-medium text-stone-800 mb-1">
                    Attach Real Generated PDF Document (optional)
                  </label>
                  <select
                    id={docId}
                    value={attachmentDocId}
                    onChange={(e) => setAttachmentDocId(e.target.value)}
                    className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg bg-white"
                  >
                    <option value="">-- No PDF attachment --</option>
                    {customerDocs.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.number}.pdf ({d.status})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label htmlFor={subjId} className="block text-sm font-medium text-stone-800 mb-1">
                  Subject <span className="text-red-700">*</span>
                </label>
                <input
                  id={subjId}
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Invoice / Quotation subject..."
                  className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
                />
              </div>

              <div>
                <label htmlFor={bodyId} className="block text-sm font-medium text-stone-800 mb-1">
                  Message <span className="text-red-700">*</span>
                </label>
                <textarea
                  id={bodyId}
                  rows={5}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder="Write message to client..."
                  className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
                />
              </div>

              {canWrite && (
                <div className="flex flex-wrap gap-2.5 pt-1">
                  {meta.mailConfigured ? (
                    <button
                      type="button"
                      onClick={() => void handleSubmit(false)}
                      disabled={busy || !selectedCustomer?.email}
                      className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 bg-[#231F1B] hover:bg-[#0F0D0B] text-white text-sm font-semibold rounded-lg disabled:opacity-60"
                    >
                      <Send className="w-4 h-4" aria-hidden="true" />
                      {busy ? 'Sending...' : 'Send Email'}
                    </button>
                  ) : (
                    <>
                      <a
                        href={mailtoHref}
                        className={`min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 bg-[#231F1B] hover:bg-[#0F0D0B] text-white text-sm font-semibold rounded-lg ${
                          !selectedCustomer?.email ? 'pointer-events-none opacity-50' : ''
                        }`}
                      >
                        <ExternalLink className="w-4 h-4" aria-hidden="true" /> Open in my email app
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleSubmit(true)}
                        disabled={busy || !selectedCustomer?.email}
                        className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 border border-stone-300 bg-white hover:bg-stone-50 text-[#231F1B] text-sm font-semibold rounded-lg disabled:opacity-50"
                      >
                        {busy ? 'Logging...' : 'Log as sent manually'}
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Communication Log */}
        <section className="lg:col-span-6 bg-white border border-stone-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-stone-200">
            <h2 className="text-base font-bold text-[#231F1B]">Email Log ({emailMessages.length})</h2>
          </div>
          {emailMessages.length === 0 ? (
            <div className="p-8 text-center text-sm text-stone-600">No client emails logged yet.</div>
          ) : (
            <ul className="divide-y divide-stone-100 max-h-[60vh] overflow-y-auto">
              {emailMessages.map((m) => (
                <li key={m.id} className="p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-bold text-sm text-[#231F1B]">{m.subject}</div>
                    {statusBadge(m.status)}
                  </div>
                  <div className="text-xs text-stone-600">
                    To: <span className="font-medium text-stone-800">{m.toEmail}</span> · {m.timestamp}
                    {m.sentBy ? ` · By ${m.sentBy}` : ''}
                  </div>
                  {m.attachmentLabel && (
                    <div className="inline-flex items-center gap-1 text-xs font-mono text-[#A0431C] bg-orange-50 px-2 py-0.5 rounded">
                      <Paperclip className="w-3 h-3" aria-hidden="true" /> {m.attachmentLabel}
                    </div>
                  )}
                  {m.providerError && (
                    <div className="text-xs text-red-700 bg-red-50 p-2 rounded-lg">Error: {m.providerError}</div>
                  )}
                  <p className="text-sm text-stone-700 whitespace-pre-line">{m.body}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
