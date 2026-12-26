import { useState } from 'react';
import { ClipboardCopy } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { ManualCopyDialog } from './ManualCopyDialog';

/** Puts a text on the clipboard. When that is refused, shows it so it can be copied by hand. */
export function CopyTextButton({
  text,
  label = 'Copy text',
  disabled = false,
  primary = false,
}: {
  text: string;
  label?: string;
  disabled?: boolean;
  primary?: boolean;
}) {
  const { addToast } = useToast();
  const [manual, setManual] = useState<string | null>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      addToast('success', 'Copied to the clipboard. No file was changed.');
    } catch {
      setManual(text);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void copy()}
        disabled={disabled}
        className={`${primary ? 'btn-primary' : 'btn-secondary'} btn-sm`}
      >
        <ClipboardCopy className="h-3.5 w-3.5" />
        {label}
      </button>
      {manual !== null ? <ManualCopyDialog text={manual} onClose={() => setManual(null)} /> : null}
    </>
  );
}
