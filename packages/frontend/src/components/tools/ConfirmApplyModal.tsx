import { useId, type ReactNode } from 'react';
import { AlertTriangle, Loader } from 'lucide-react';
import { useDialogFocus } from '../../hooks/useDialogFocus';

interface ConfirmApplyModalProps {
  open: boolean;
  title: string;
  description?: string;
  children?: ReactNode;
  confirmLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmApplyModal({
  open,
  title,
  description,
  children,
  confirmLabel = 'Apply changes',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmApplyModalProps) {
  const id = useId();
  const cancel = () => {
    if (!busy) onCancel();
  };
  const dialogRef = useDialogFocus(open, cancel);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-xs" onClick={cancel} aria-hidden />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={description ? `${id}-description` : undefined}
        tabIndex={-1}
        className="relative mx-4 w-full max-w-lg rounded-md border border-border bg-surface p-6 shadow-md"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md border border-border-strong bg-surface-3">
            <AlertTriangle className="h-4 w-4 text-fg" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 id={`${id}-title`} className="text-base font-semibold text-fg">
              {title}
            </h3>
            {description ? (
              <p id={`${id}-description`} className="mt-1.5 text-sm text-fg-2">
                {description}
              </p>
            ) : null}
          </div>
        </div>
        {children ? (
          <div className="mt-4 max-h-72 overflow-y-auto space-y-2 text-sm">{children}</div>
        ) : null}
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onCancel} disabled={busy} className="btn-secondary">
            Cancel
          </button>
          <button type="button" onClick={onConfirm} disabled={busy} className="btn-primary">
            {busy ? <Loader className="h-3.5 w-3.5 animate-spin" /> : null}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
