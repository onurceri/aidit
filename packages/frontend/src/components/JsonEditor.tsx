import { useState, useCallback, useEffect, useId, useRef } from 'react';
import type { OnMount } from '@monaco-editor/react';
import { Loader, Check, AlertTriangle } from 'lucide-react';
import { MonacoEditor } from './MonacoEditor';

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

interface JsonEditorProps {
  content: string;
  language?: 'json' | 'jsonc' | 'yaml' | 'toml' | 'ini';
  readOnly?: boolean;
  onSave?: (content: string) => Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
}

export function JsonEditor({
  content,
  language = 'json',
  readOnly = false,
  onSave,
  onDirtyChange,
}: JsonEditorProps) {
  const [editorContent, setEditorContent] = useState(content);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const editorContentRef = useRef(content);
  const onSaveRef = useRef(onSave);
  const onDirtyChangeRef = useRef(onDirtyChange);
  const readOnlyRef = useRef(readOnly);
  const savingRef = useRef(false);
  const submittedRef = useRef('');
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Monaco picks the JSON rules by model path, so each editor gets its own.
  const modelPath = `editor-${useId().replace(/\W/g, '')}.${language}`;

  onSaveRef.current = onSave;
  onDirtyChangeRef.current = onDirtyChange;
  readOnlyRef.current = readOnly;

  const dirty = editorContent !== content;

  // Reset the editor when the caller switches to a different config/file.
  useEffect(() => {
    if (content === editorContentRef.current) return;
    // The written file arriving must not replace what was typed during the save.
    if (savingRef.current && editorContentRef.current !== submittedRef.current) return;
    editorContentRef.current = content;
    setEditorContent(content);
    setSaveStatus('idle');
    setSaveError(null);
    if (savedTimerRef.current) {
      clearTimeout(savedTimerRef.current);
      savedTimerRef.current = undefined;
    }
  }, [content]);

  useEffect(() => {
    onDirtyChangeRef.current?.(dirty);
  }, [dirty]);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    };
  }, []);

  const handleSave = useCallback(async () => {
    if (!onSaveRef.current || readOnlyRef.current || savingRef.current) return;
    // Read from Monaco directly so Ctrl/Cmd+S always saves the current text,
    // even if the editor action closure was registered on mount.
    const current = editorRef.current?.getValue() ?? editorContentRef.current;
    savingRef.current = true;
    submittedRef.current = current;
    setSaveStatus('saving');
    setSaveError(null);
    try {
      await onSaveRef.current(current);
      setSaveStatus('saved');
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      savedTimerRef.current = setTimeout(() => setSaveStatus('idle'), 2000);
    } catch (err) {
      setSaveStatus('error');
      setSaveError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      savingRef.current = false;
    }
  }, []);

  const handleMount: OnMount = useCallback(
    (editor, monaco) => {
      editorRef.current = editor;

      editor.addAction({
        id: 'save-content',
        label: 'Save Config',
        keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
        run: () => {
          void handleSave();
        },
      });
    },
    [handleSave],
  );

  const lines = editorContent.split('\n').length;
  const height = Math.min(Math.max(lines * 18 + 40, 200), 600);
  const editorTheme = document.documentElement.dataset.theme === 'light' ? 'vs' : 'vs-dark';

  return (
    <div className="relative">
      {!readOnly ? (
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2 text-xs">
            {dirty && saveStatus !== 'saving' ? (
              <span className="text-fg-2">Unsaved changes</span>
            ) : null}
            {saveStatus === 'saving' ? (
              <span className="flex items-center gap-1.5 text-fg-2">
                <Loader className="w-3 h-3 animate-spin" />
                Saving…
              </span>
            ) : null}
            {saveStatus === 'saved' ? (
              <span className="flex items-center gap-1.5 text-fg">
                <Check className="w-3 h-3" />
                Saved
              </span>
            ) : null}
            {saveStatus === 'error' ? (
              <span className="flex items-center gap-1.5 text-fg">
                <AlertTriangle className="w-3 h-3" />
                {saveError ?? 'Save failed'}
              </span>
            ) : null}
          </div>
          <span className="text-xs text-fg-2">Cmd/Ctrl+S to save</span>
        </div>
      ) : null}
      <div className="rounded-md border border-border overflow-hidden">
        <MonacoEditor
          height={height}
          path={modelPath}
          language={language === 'jsonc' ? 'json' : language}
          value={editorContent}
          theme={editorTheme}
          onChange={(value) => {
            const next = value ?? '';
            editorContentRef.current = next;
            setEditorContent(next);
            setSaveStatus((prev) => (prev === 'saving' ? prev : 'idle'));
            setSaveError(null);
          }}
          onMount={handleMount}
          options={{
            readOnly,
            minimap: { enabled: false },
            lineNumbers: 'on',
            scrollBeyondLastLine: false,
            wordWrap: 'on',
            fontSize: 13,
            tabSize: 2,
            renderLineHighlight: readOnly ? 'none' : 'line',
            overviewRulerLanes: readOnly ? 0 : 3,
            hideCursorInOverviewRuler: readOnly,
            overviewRulerBorder: !readOnly,
            lineNumbersMinChars: 3,
          }}
        />
      </div>
    </div>
  );
}
