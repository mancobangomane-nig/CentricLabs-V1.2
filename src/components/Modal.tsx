import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

// Global modal stack ensures Escape/backdrop only dismisses the top-most dialog and inert/scroll-lock stay balanced.
const modalStack: symbol[] = [];
let previousOverflow: string | null = null;

function setBackgroundInert(inert: boolean) {
  const root = document.getElementById('app-shell-root');
  if (!root) return;
  if (inert) {
    root.setAttribute('inert', '');
    root.setAttribute('aria-hidden', 'true');
  } else {
    root.removeAttribute('inert');
    root.removeAttribute('aria-hidden');
  }
}

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  closeDisabled?: boolean;
  hideCloseButton?: boolean;
  headerExtra?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

const SIZE_CLASSES: Record<NonNullable<ModalProps['size']>, string> = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
};

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  size = 'md',
  closeDisabled = false,
  hideCloseButton = false,
  headerExtra,
  children,
  footer,
}: ModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const tokenRef = useRef<symbol | null>(null);
  const onCloseRef = useRef(onClose);
  const closeDisabledRef = useRef(closeDisabled);
  onCloseRef.current = onClose;
  closeDisabledRef.current = closeDisabled;

  useEffect(() => {
    if (!open) return;

    const token = Symbol('modal');
    tokenRef.current = token;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    modalStack.push(token);

    if (modalStack.length === 1) {
      previousOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      setBackgroundInert(true);
    }

    // Move focus into dialog on mount
    const raf = requestAnimationFrame(() => {
      const container = dialogRef.current;
      if (!container) return;
      const autoFocusTarget = container.querySelector<HTMLElement>('[autofocus], [data-autofocus]');
      if (autoFocusTarget) {
        autoFocusTarget.focus();
        return;
      }
      const focusable = getFocusableElements(container);
      if (focusable.length > 0) {
        focusable[0]!.focus();
      } else {
        container.focus();
      }
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== token) return;

      if (e.key === 'Escape') {
        if (!closeDisabledRef.current) {
          e.preventDefault();
          onCloseRef.current();
        }
        return;
      }

      if (e.key === 'Tab') {
        const container = dialogRef.current;
        if (!container) return;
        const focusable = getFocusableElements(container);
        if (focusable.length === 0) {
          e.preventDefault();
          container.focus();
          return;
        }
        const first = focusable[0]!;
        const last = focusable[focusable.length - 1]!;
        if (e.shiftKey) {
          if (document.activeElement === first || !container.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last || !container.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', handleKeyDown, true);
      const idx = modalStack.indexOf(token);
      if (idx !== -1) modalStack.splice(idx, 1);
      if (tokenRef.current === token) tokenRef.current = null;

      if (modalStack.length === 0) {
        document.body.style.overflow = previousOverflow ?? '';
        previousOverflow = null;
        setBackgroundInert(false);
      }

      if (previouslyFocused && typeof previouslyFocused.focus === 'function' && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, [open]);

  if (!open) return null;

  const modalNode = (
    <div
      className="fixed inset-0 z-50 bg-stone-900/60 backdrop-blur-[1px] flex items-end sm:items-center justify-center sm:p-4 overflow-y-auto"
      onMouseDown={(e) => {
        if (
          e.target === e.currentTarget &&
          !closeDisabled &&
          modalStack[modalStack.length - 1] === tokenRef.current
        ) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`w-full ${SIZE_CLASSES[size]} bg-white rounded-t-2xl sm:rounded-xl shadow-2xl border border-stone-200 max-h-[92vh] flex flex-col outline-none`}
      >
        <div className="px-5 py-4 border-b border-stone-200 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id={titleId} className="text-lg font-bold text-[#231F1B] truncate">
                {title}
              </h2>
              {subtitle && <p className="text-sm text-stone-600 mt-0.5">{subtitle}</p>}
            </div>
            {!hideCloseButton && (
              <button
                type="button"
                onClick={() => {
                  if (!closeDisabled) onClose();
                }}
                disabled={closeDisabled}
                aria-label={`Close ${title}`}
                className="min-h-[44px] min-w-[44px] shrink-0 rounded-lg text-stone-600 hover:bg-stone-100 hover:text-stone-900 flex items-center justify-center cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            )}
          </div>
          {headerExtra && <div className="mt-3 pt-3 border-t border-stone-100">{headerExtra}</div>}
        </div>

        <div className="p-5 overflow-y-auto flex-1">{children}</div>

        {footer && (
          <div className="px-5 py-4 bg-stone-50 border-t border-stone-200 rounded-b-2xl flex flex-wrap items-center justify-end gap-2.5 shrink-0 pb-safe">
            {footer}
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}

function getFocusableElements(root: HTMLElement): HTMLElement[] {
  const selector =
    'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(
    (el) => el.offsetParent !== null || el.getClientRects().length > 0
  );
}
