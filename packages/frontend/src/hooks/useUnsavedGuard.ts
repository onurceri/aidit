import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

interface DiscardPrompt {
  title: string;
  description: string;
  action: () => void;
}

/**
 * Asks before unsaved input is thrown away: by actions passed to `requestDiscard`,
 * by in-app links (`onLeave` then drops the input) and by closing the tab.
 */
export function useUnsavedGuard(dirty: boolean, onLeave: () => void) {
  const navigate = useNavigate();
  const [prompt, setPrompt] = useState<DiscardPrompt | null>(null);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const requestDiscard = useCallback((description: string, action: () => void) => {
    if (!dirtyRef.current) action();
    else setPrompt({ title: 'Discard unsaved changes?', description, action });
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  useEffect(() => {
    if (!dirty) return;
    const handler = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const target = event.target as Element | null;
      const anchor = target?.closest('a');
      if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return;
      const href = anchor.getAttribute('href');
      if (!href || href.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(href)) return;
      event.preventDefault();
      event.stopPropagation();
      requestDiscard('Navigating away will discard your unsaved edits.', () => {
        onLeave();
        navigate(href);
      });
    };
    document.addEventListener('click', handler, true);
    return () => document.removeEventListener('click', handler, true);
  }, [dirty, navigate, onLeave, requestDiscard]);

  const confirm = () => {
    setPrompt(null);
    prompt?.action();
  };
  const cancel = () => setPrompt(null);

  return { requestDiscard, prompt, confirm, cancel };
}
