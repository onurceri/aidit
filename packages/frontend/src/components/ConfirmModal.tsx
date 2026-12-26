import { useId, useRef, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useDialogFocus } from '../hooks/useDialogFocus';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  /** Shown under the description, e.g. a list of what will change. */
  children?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'default';
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({
  open,
  title,
  description,
  children,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger',
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  const id = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useDialogFocus(open, onCancel, variant === 'danger' ? cancelRef : confirmRef);

  if (!open) return null;

  const confirmClass = variant === 'danger' ? 'btn-danger' : 'btn-primary';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div
        className="absolute inset-0 bg-black/40 backdrop-blur-xs"
        onClick={onCancel}
        aria-hidden
      />
      <div
        ref={dialogRef}
        role={variant === 'danger' ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-description`}
        tabIndex={-1}
        className="relative mx-4 w-full max-w-md rounded-md border border-border bg-surface p-6 shadow-md"
      >
        <div className="flex items-start gap-3">
          {variant === 'danger' && (
            <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md border border-border-strong bg-surface-3">
              <AlertTriangle className="w-4 h-4 text-fg" />
            </div>
          )}
          <div className="flex-1 min-w-0">
            <h3 id={`${id}-title`} className="text-base font-semibold text-fg">
              {title}
            </h3>
            <p id={`${id}-description`} className="mt-1.5 text-sm text-fg-2">
              {description}
            </p>
            {children}
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button ref={cancelRef} onClick={onCancel} className="btn-secondary">
            {cancelLabel}
          </button>
          <button ref={confirmRef} onClick={onConfirm} className={confirmClass}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
