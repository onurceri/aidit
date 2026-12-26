import { useEffect, useId, useRef } from 'react';
import { Dialog } from '../skills/Dialog';

/** Selected text to copy by hand when the browser refuses clipboard access. */
export function ManualCopyDialog({ text, onClose }: { text: string; onClose: () => void }) {
  const titleId = useId();
  const textRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => textRef.current?.select(), []);

  return (
    <Dialog labelledBy={titleId} onClose={onClose} className="max-w-2xl space-y-3 p-5">
      <h2 id={titleId} className="text-sm font-semibold text-fg">
        Nothing was copied
      </h2>
      <p className="text-xs text-fg-2">
        The browser did not allow access to the clipboard. The text is selected below, so you can
        copy it with your keyboard.
      </p>
      <textarea
        ref={textRef}
        readOnly
        value={text}
        aria-label="Text to copy"
        className="input h-64 w-full resize-none font-mono text-xs"
      />
      <div className="flex justify-end">
        <button type="button" onClick={onClose} className="btn-secondary btn-sm">
          Close
        </button>
      </div>
    </Dialog>
  );
}
