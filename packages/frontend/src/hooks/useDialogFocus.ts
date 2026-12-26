import { useEffect, useRef, type RefObject } from 'react';
import { FOCUSABLE_SELECTOR, nextFocusIndex } from '../lib/focusTrap';

/** Open dialogs, innermost last; only that one reacts to the keyboard. */
const stack: HTMLElement[] = [];

/**
 * Keyboard behaviour of a modal dialog: moves focus in (to `initialFocusRef` or the
 * first control), traps Tab, closes on Escape and restores focus afterwards.
 * Attach the returned ref to the dialog element and give it `tabIndex={-1}`.
 */
export function useDialogFocus(
  open: boolean,
  onClose: () => void,
  initialFocusRef?: RefObject<HTMLElement | null>,
) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const node = ref.current;
    if (!open || !node) return;

    const opener = document.activeElement as HTMLElement | null;
    const focusables = () => [...node.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)];
    stack.push(node);
    (initialFocusRef?.current ?? focusables()[0] ?? node).focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || stack[stack.length - 1] !== node) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
      } else if (event.key === 'Tab') {
        event.preventDefault();
        const items = focusables();
        const current = items.indexOf(document.activeElement as HTMLElement);
        const next = nextFocusIndex(items.length, current, event.shiftKey);
        (items[next] ?? node).focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      stack.splice(stack.indexOf(node), 1);
      if (opener?.isConnected) opener.focus();
    };
  }, [open, initialFocusRef]);

  return ref;
}
