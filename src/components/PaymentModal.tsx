import React, { useEffect, useId, useState } from 'react';
import { Banknote, CheckCircle2, CreditCard, Landmark, QrCode, Smartphone } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { PaymentMethod, QuoteInvoice } from '../types';
import { formatZAR, getDocumentBalance } from '../utils/format';
import { Modal } from './Modal';

interface PaymentModalProps {
  doc: QuoteInvoice;
  onClose: () => void;
}

const METHODS: { id: PaymentMethod; label: string; desc: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'EFT', label: 'EFT Bank Transfer', desc: 'Bank deposit or instant EFT', icon: Landmark },
  { id: 'Card', label: 'Card Payment', desc: 'Debit or credit card payment', icon: CreditCard },
  { id: 'SnapScan', label: 'SnapScan QR', desc: 'QR mobile payment', icon: QrCode },
  { id: 'Yoco', label: 'Yoco Terminal', desc: 'In-person card tap/chip', icon: Smartphone },
  { id: 'PayFast', label: 'PayFast Link', desc: 'Online EFT / card checkout', icon: CreditCard },
  { id: 'Cash', label: 'Cash', desc: 'Cash receipt recorded', icon: Banknote },
];

export function PaymentModal({ doc, onClose }: PaymentModalProps) {
  const { recordPayment, settings } = useApp();
  const balance = getDocumentBalance(doc);
  const [selected, setSelected] = useState<PaymentMethod>('EFT');
  const [amountInput, setAmountInput] = useState(balance.balanceDue.toFixed(2));
  const [reference, setReference] = useState(doc.number);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const amountId = useId();
  const refId = useId();
  const errId = useId();

  useEffect(() => {
    setAmountInput(balance.balanceDue.toFixed(2));
  }, [balance.balanceDue]);

  const parsedAmount = Number(amountInput);
  const amountValid =
    amountInput.trim() !== '' &&
    Number.isFinite(parsedAmount) &&
    parsedAmount >= 0.01 &&
    parsedAmount <= balance.balanceDue + 0.0001;

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!amountValid) {
      setError(`Enter a valid amount between R 0.01 and ${formatZAR(balance.balanceDue)}.`);
      return;
    }
    setError('');
    setBusy(true);
    try {
      const res = await recordPayment(doc.id, Number(parsedAmount.toFixed(2)), selected, reference.trim());
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Record Payment · ${doc.number}`}
      subtitle={`Customer: ${doc.customerCompany || doc.customerName}`}
      size="md"
      closeDisabled={busy}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="min-h-[44px] px-4 py-2 text-sm font-medium text-stone-700 bg-white border border-stone-300 rounded-lg hover:bg-stone-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="record-payment-form"
            disabled={busy || balance.balanceDue <= 0}
            className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2 bg-[#A0431C] hover:bg-[#6E2D10] text-white text-sm font-semibold rounded-lg disabled:opacity-60"
          >
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            {busy ? 'Recording...' : 'Record Payment'}
          </button>
        </>
      }
    >
      <form id="record-payment-form" onSubmit={handleConfirm} className="space-y-4">
        <div className="bg-stone-50 border border-stone-200 rounded-lg p-4 grid grid-cols-2 gap-3 text-sm">
          <div>
            <div className="text-xs font-medium text-stone-600">Invoice Total</div>
            <div className="font-mono font-semibold text-[#231F1B] mt-0.5">{formatZAR(balance.total)}</div>
          </div>
          <div className="text-right">
            <div className="text-xs font-medium text-stone-600">Balance Due</div>
            <div className="font-mono font-bold text-lg text-[#A0431C] mt-0.5">{formatZAR(balance.balanceDue)}</div>
          </div>
        </div>

        {error && (
          <div role="alert" id={errId} className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor={amountId} className="block text-sm font-medium text-stone-800 mb-1">
              Payment Amount (ZAR) <span className="text-red-700">*</span>
            </label>
            <input
              id={amountId}
              type="text"
              inputMode="decimal"
              value={amountInput}
              onChange={(e) => {
                setAmountInput(e.target.value);
                if (error) setError('');
              }}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? errId : undefined}
              data-autofocus
              className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#A0431C]"
            />
          </div>
          <div>
            <label htmlFor={refId} className="block text-sm font-medium text-stone-800 mb-1">
              Reference / Receipt No.
            </label>
            <input
              id={refId}
              type="text"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder={doc.number}
              className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#A0431C]"
            />
          </div>
        </div>

        <div>
          <div className="text-sm font-medium text-stone-800 mb-2">Payment Method</div>
          <div className="grid grid-cols-2 gap-2.5">
            {METHODS.map((m) => {
              const Icon = m.icon;
              const active = selected === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSelected(m.id)}
                  className={`min-h-[56px] p-3 rounded-lg border text-left transition-all ${
                    active
                      ? 'border-[#A0431C] bg-orange-50/70 ring-1 ring-[#A0431C]'
                      : 'border-stone-200 hover:border-stone-300 bg-white'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Icon className={`w-4 h-4 ${active ? 'text-[#A0431C]' : 'text-stone-600'}`} aria-hidden="true" />
                    <span className="text-sm font-semibold text-[#231F1B]">{m.label}</span>
                  </div>
                  <div className="text-xs text-stone-600 mt-0.5">{m.desc}</div>
                </button>
              );
            })}
          </div>
        </div>

        {selected === 'EFT' && settings.bankName && (
          <div className="p-3.5 rounded-lg bg-stone-50 border border-stone-200 text-xs text-stone-700 space-y-1">
            <div className="font-semibold text-[#231F1B]">
              {settings.bankName} {settings.branchCode ? `· Branch ${settings.branchCode}` : ''}
            </div>
            {settings.accountNumber && (
              <div>
                Account: <span className="font-mono font-semibold">{settings.accountNumber}</span>
              </div>
            )}
            <div>
              Payment Ref: <span className="font-mono font-semibold text-[#A0431C]">{reference || doc.number}</span>
            </div>
          </div>
        )}
      </form>
    </Modal>
  );
}
