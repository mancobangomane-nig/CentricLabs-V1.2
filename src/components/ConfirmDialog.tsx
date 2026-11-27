import React, { useEffect, useId, useState } from 'react';
import { AlertTriangle, HelpCircle } from 'lucide-react';
import { Modal } from './Modal';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'warning' | 'primary';
  requireReason?: boolean;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: (reason?: string) => void | Promise<void>;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'warning',
  requireReason = false,
  reasonLabel = 'Reason',
  reasonPlaceholder = 'Enter reason (required)...',
  busy = false,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const reasonId = useId();
  const reasonErrId = useId();

  useEffect(() => {
    if (!open) {
      setReason('');
      setReasonError('');
    }
  }, [open]);

  const handleConfirm = () => {
    if (requireReason) {
      const trimmed = reason.trim();
      if (trimmed.length < 3) {
        setReasonError('Please enter a brief reason (at least 3 characters).');
        return;
      }
      setReasonError('');
      void onConfirm(trimmed);
      return;
    }
    void onConfirm();
  };

  const confirmBtnClass =
    tone === 'danger'
      ? 'bg-red-700 hover:bg-red-800 text-white'
      : tone === 'warning'
      ? 'bg-amber-700 hover:bg-amber-800 text-white'
      : 'bg-[#231F1B] hover:bg-[#0F0D0B] text-white';

  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      closeDisabled={busy}
      footer={
        <>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="min-h-[44px] px-4 py-2.5 text-sm font-medium text-stone-700 bg-white border border-stone-300 rounded-lg hover:bg-stone-100 disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={busy}
            className={`min-h-[44px] px-5 py-2.5 text-sm font-semibold rounded-lg disabled:opacity-60 ${confirmBtnClass}`}
          >
            {busy ? 'Please wait...' : confirmLabel}
          </button>
        </>
      }
    >
      <div className="flex items-start gap-3.5">
        <div
          className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
            tone === 'danger'
              ? 'bg-red-100 text-red-700'
              : tone === 'warning'
              ? 'bg-amber-100 text-amber-800'
              : 'bg-orange-50 text-[#A0431C]'
          }`}
        >
          {tone === 'primary' ? (
            <HelpCircle className="w-5 h-5" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-5 h-5" aria-hidden="true" />
          )}
        </div>
        <div className="text-sm text-stone-700 leading-relaxed flex-1">
          <p>{message}</p>
          {requireReason && (
            <div className="mt-3">
              <label htmlFor={reasonId} className="block text-sm font-medium text-stone-800 mb-1">
                {reasonLabel} <span className="text-red-700">*</span>
              </label>
              <input
                id={reasonId}
                type="text"
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  if (reasonError) setReasonError('');
                }}
                placeholder={reasonPlaceholder}
                aria-invalid={Boolean(reasonError)}
                aria-describedby={reasonError ? reasonErrId : undefined}
                data-autofocus
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#A0431C]"
              />
              {reasonError && (
                <p id={reasonErrId} className="mt-1 text-xs text-red-700 font-medium">
                  {reasonError}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
