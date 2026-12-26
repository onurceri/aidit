import { useEffect, useRef, type ReactNode } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface DialogProps {
  /** Id of the element that titles the dialog. */
  labelledBy: string;
  onClose: () => void;
  /** Set while a confirmation is stacked on top, which then owns the keyboard. */
  suspended?: boolean;
  /** Where focus goes on close, when the trigger lost focus before opening. */
  returnFocus?: Element | null;
  className: string;
  overlayClassName?: string;
  children: ReactNode;
}

export function Dialog({
  labelledBy,
  onClose,
  suspended = false,
  returnFocus,
  className,
  overlayClassName = 'p-4',
  children,
}: DialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef({ onClose, suspended, returnFocus });
  stateRef.current = { onClose, suspended, returnFocus };

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const previous = stateRef.current.returnFocus ?? document.activeElement;
    if (!panel.contains(document.activeElement)) panel.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || stateRef.current.suspended) return;
      const target = event.target instanceof Element ? event.target : null;
      const owner = target?.closest('[role="dialog"], [role="alertdialog"]');
      if (owner && owner !== panel) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        stateRef.current.onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (el) => el.getClientRects().length > 0,
      );
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const outside = !panel.contains(active) || active === panel;
      if (!first || !last) {
        event.preventDefault();
      } else if (event.shiftKey && (outside || active === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (!panel.contains(active) || active === last)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  return (
    <div className={`fixed inset-0 z-50 flex items-center justify-center ${overlayClassName}`}>
      <div
        className="absolute inset-0 bg-black/50 backdrop-blur-xs"
        onClick={() => stateRef.current.onClose()}
        aria-hidden
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={`relative w-full bg-surface border border-border rounded-md shadow-md flex flex-col overflow-hidden focus:outline-hidden ${className}`}
      >
        {children}
      </div>
    </div>
  );
}
