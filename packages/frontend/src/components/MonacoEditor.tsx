import { lazy, Suspense } from 'react';
import type { EditorProps } from '@monaco-editor/react';
import { Loader } from 'lucide-react';

/**
 * Loads the local Monaco bundle and @monaco-editor/react on demand, only when
 * an editor is actually mounted. lib/monaco must be imported first so the
 * loader is configured with the bundled Monaco instead of a CDN.
 */
const LazyEditor = lazy(async () => {
  await import('../lib/monaco');
  const { default: Editor } = await import('@monaco-editor/react');
  return { default: Editor };
});

export function MonacoEditor(props: EditorProps) {
  const { height = '100%' } = props;
  return (
    <Suspense
      fallback={
        <div
          className="flex items-center justify-center h-full min-h-[200px] text-fg-2"
          style={{ height: typeof height === 'number' ? height : undefined }}
        >
          <Loader className="w-4 h-4 animate-spin" />
        </div>
      }
    >
      <LazyEditor {...props} />
    </Suspense>
  );
}
