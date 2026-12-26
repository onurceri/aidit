import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, BookOpen, Loader, RefreshCw } from 'lucide-react';
import type { SkillFile } from '../api/client';
import { Page, SplitView, EmptyState } from '../components/Layout';
import { ConfirmModal } from '../components/ConfirmModal';
import { SkillPreview } from '../components/SkillPreview';
import { SkillEditor } from '../components/SkillEditor';
import { SkillList } from '../components/skills/SkillList';
import { CopySkillDialog } from '../components/skills/CopySkillDialog';
import { useSkillsData } from '../components/skills/useSkillsData';
import { useOfferUndo } from '../context/UndoContext';
import { useToast } from '../context/ToastContext';
import { getSkillFile, writeSkill, type SkillWriteTokens } from '../lib/skillsApi';
import {
  describeSkillError,
  findRemovedSkill,
  findSkill,
  groupTitle,
  needsGlobalConfirm,
  newSkillPath,
  newSkillTemplate,
  uniqueSkillCount,
  type SkillGroup,
  type SkillScope,
  type SkillsData,
} from '../lib/skills';

interface EditorSession {
  path: string;
  filename: string;
  realPath: string;
  global: boolean;
  content: string;
  lastModified: string;
  contentHash: string;
  backupsOpen: boolean;
  returnFocus: Element | null;
}

export function Skills() {
  const { data, destinations, unavailable, error, loading, load, loadDestinations } =
    useSkillsData();
  const [scope, setScope] = useState<SkillScope>('global');
  const [query, setQuery] = useState('');
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [newSkillGroup, setNewSkillGroup] = useState<SkillGroup | null>(null);
  const [openingPath, setOpeningPath] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorSession | null>(null);
  const [newSkillDirty, setNewSkillDirty] = useState(false);
  const [pendingNewAction, setPendingNewAction] = useState<(() => void) | null>(null);
  const [previewRevision, setPreviewRevision] = useState(0);
  const [copySource, setCopySource] = useState<{ skill: SkillFile; sourceDir: string } | null>(
    null,
  );
  const didInitScope = useRef(false);
  /** Other pages link to one skill with `?path=`. */
  const [params] = useSearchParams();
  const linkedPath = params.get('path');
  const previousData = useRef<SkillsData | null>(null);
  const { addToast } = useToast();
  const offerUndo = useOfferUndo();

  const groups = useMemo(
    () => (scope === 'global' ? data?.global : data?.project) ?? [],
    [data, scope],
  );
  const counts = {
    global: uniqueSkillCount(data?.global ?? []),
    project: uniqueSkillCount(data?.project ?? []),
  };
  const allGroups = [...(data?.global ?? []), ...(data?.project ?? [])];

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return groups
      .map((group) => ({
        group,
        skills: q
          ? group.skills.filter((s) =>
              `${s.name} ${s.description} ${groupTitle(group)}`.toLowerCase().includes(q),
            )
          : group.skills,
      }))
      .filter((g) => g.skills.length > 0);
  }, [groups, query]);

  const selected = useMemo(() => {
    for (const group of groups) {
      const skill = group.skills.find((s) => s.absolutePath === selectedPath);
      if (skill) return { skill, group };
    }
    return null;
  }, [groups, selectedPath]);

  useEffect(() => {
    if (!data || didInitScope.current) return;
    didInitScope.current = true;
    const linkedScope = (['global', 'project'] as const).find((name) =>
      data[name].some((group) => group.skills.some((s) => s.absolutePath === linkedPath)),
    );
    if (linkedScope) {
      setScope(linkedScope);
      setSelectedPath(linkedPath);
      return;
    }
    if (data.global.length === 0 && data.project.length > 0) setScope('project');
  }, [data, linkedPath]);

  // Must run before the auto-select effect below, so its choice wins.
  useEffect(() => {
    const previous = previousData.current;
    previousData.current = data;
    if (!previous || !data || previous === data || !selectedPath) return;
    const removed = findRemovedSkill(previous, data, selectedPath);
    if (removed) {
      addToast('warning', `"${removed.name}" was removed from disk`);
      setSelectedPath(null);
    }
  }, [data, selectedPath, addToast]);

  // Keep a skill selected so the detail pane is never empty when there are skills.
  useEffect(() => {
    if (!selected && filtered[0]) setSelectedPath(filtered[0].skills[0].absolutePath);
  }, [selected, filtered]);

  const runWithNewSkillGuard = useCallback(
    (action: () => void) => {
      if (newSkillGroup && newSkillDirty) setPendingNewAction(() => action);
      else action();
    },
    [newSkillGroup, newSkillDirty],
  );

  const openEditor = async (skill: SkillFile, group: SkillGroup, backupsOpen: boolean) => {
    const returnFocus = document.activeElement;
    setOpeningPath(skill.absolutePath);
    try {
      const file = await getSkillFile(skill.absolutePath);
      setEditor({
        path: skill.absolutePath,
        filename: skill.filename,
        realPath: file.realPath ?? skill.realPath ?? skill.absolutePath,
        global: needsGlobalConfirm(group, skill, file.requiresGlobalConfirm),
        content: file.content,
        lastModified: file.lastModified,
        contentHash: file.contentHash,
        backupsOpen,
        returnFocus,
      });
    } catch (err) {
      addToast('error', describeSkillError(err, 'Failed to load skill file'));
    } finally {
      setOpeningPath(null);
    }
  };

  const applyToEditor = (result: {
    content?: string;
    lastModified?: string;
    contentHash?: string;
  }) => {
    setEditor((prev) =>
      prev
        ? {
            ...prev,
            content: result.content ?? prev.content,
            lastModified: result.lastModified ?? prev.lastModified,
            contentHash: result.contentHash ?? prev.contentHash,
          }
        : prev,
    );
  };

  const afterWrite = async (message: string, undoId?: string | null, path = '') => {
    offerUndo(message, undoId, path);
    setPreviewRevision((n) => n + 1);
    await load();
  };

  const saveExisting = async (content: string, _name?: string, tokens: SkillWriteTokens = {}) => {
    if (!editor) throw new Error('No skill is open');
    const result = await writeSkill(editor.path, content, tokens);
    applyToEditor(result);
    await afterWrite('Skill saved');
    return result;
  };

  const createSkill = async (content: string, name?: string, tokens: SkillWriteTokens = {}) => {
    if (!newSkillGroup) throw new Error('No folder selected');
    const path = newSkillPath(newSkillGroup.absolutePath, name);
    const result = await writeSkill(path, content, tokens);
    await afterWrite('Skill created', result.undoId, path);
    setNewSkillGroup(null);
    setNewSkillDirty(false);
    setSelectedPath(path);
    return result;
  };

  const skillCount = uniqueSkillCount(allGroups);
  const description = `${skillCount} skill${skillCount === 1 ? '' : 's'} across ${allGroups.length} folder${allGroups.length === 1 ? '' : 's'}`;

  if (!data) {
    if (loading) {
      return (
        <Page title="Skills" description="Agent Skills (SKILL.md) on this machine" bare>
          <div className="flex-1 flex items-center justify-center">
            <Loader className="w-5 h-5 text-fg-2 animate-spin" />
          </div>
        </Page>
      );
    }
    return (
      <Page title="Skills">
        <div className="card">
          <EmptyState
            icon={AlertTriangle}
            title="Couldn't load skills"
            action={
              <button onClick={() => void load()} className="btn-secondary btn-sm">
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </button>
            }
          >
            {error}
          </EmptyState>
        </div>
      </Page>
    );
  }

  const aside = (
    <SkillList
      scope={scope}
      counts={counts}
      query={query}
      groups={groups}
      filtered={filtered}
      activePath={newSkillGroup ? null : selectedPath}
      openingPath={openingPath}
      onQueryChange={setQuery}
      onScopeChange={(value) =>
        runWithNewSkillGuard(() => {
          setScope(value);
          setSelectedPath(null);
          setNewSkillGroup(null);
        })
      }
      onSelect={(skill) =>
        runWithNewSkillGuard(() => {
          setSelectedPath(skill.absolutePath);
          setNewSkillGroup(null);
        })
      }
      onNew={(group) => runWithNewSkillGuard(() => setNewSkillGroup(group))}
      onCopy={(skill, group) => {
        setCopySource({ skill, sourceDir: group.absolutePath });
        // Refresh so newly added (even empty) directories are reachable.
        void loadDestinations();
      }}
      onEdit={(skill, group, backupsOpen) => void openEditor(skill, group, backupsOpen)}
    />
  );

  return (
    <Page title="Skills" description={description} bare>
      <SplitView aside={aside}>
        {newSkillGroup ? (
          <div className="p-6 h-full flex flex-col">
            <SkillEditor
              key={newSkillGroup.absolutePath}
              filename=""
              initialContent={newSkillTemplate('my-skill')}
              isNew
              skillsDir={newSkillGroup.absolutePath}
              expectedLastModified={null}
              expectedContentHash={null}
              global={needsGlobalConfirm(newSkillGroup)}
              targetPath={(name) => newSkillPath(newSkillGroup.absolutePath, name)}
              onDirtyChange={setNewSkillDirty}
              onSave={createSkill}
              onClose={() => setNewSkillGroup(null)}
            />
          </div>
        ) : selected ? (
          <SkillPreview
            key={selected.skill.absolutePath}
            skill={selected.skill}
            group={selected.group}
            reloadKey={previewRevision}
            onEdit={() => void openEditor(selected.skill, selected.group, false)}
            editLoading={openingPath === selected.skill.absolutePath}
          />
        ) : (
          <EmptyState icon={BookOpen} title="No skills here yet">
            Skills are folders containing a <code className="code">SKILL.md</code>. aidit looks in
            every agent&apos;s skills directory, including the shared{' '}
            <code className="code">~/.agents/skills</code>.
          </EmptyState>
        )}
      </SplitView>

      {editor ? (
        <SkillEditor
          key={editor.path}
          modal
          returnFocus={editor.returnFocus}
          filename={editor.filename}
          initialContent={editor.content}
          filePath={editor.path}
          expectedLastModified={editor.lastModified}
          expectedContentHash={editor.contentHash}
          initialBackupsOpen={editor.backupsOpen}
          global={editor.global}
          targetPath={() => editor.realPath}
          deletedOnDisk={!findSkill(data, editor.path)}
          onSave={saveExisting}
          onRestored={(result) => {
            applyToEditor(result);
            void afterWrite('Backup restored');
          }}
          onClose={() => setEditor(null)}
        />
      ) : null}

      <ConfirmModal
        open={pendingNewAction !== null}
        title="Discard unsaved changes?"
        description="Your new skill has not been saved. Leaving will discard it."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        onConfirm={() => {
          const action = pendingNewAction;
          setPendingNewAction(null);
          action?.();
        }}
        onCancel={() => setPendingNewAction(null)}
      />

      {copySource ? (
        <CopySkillDialog
          skill={copySource.skill}
          sourceDir={copySource.sourceDir}
          destinations={destinations}
          unavailable={unavailable}
          data={data}
          onClose={() => setCopySource(null)}
          onCopied={async (result) => {
            setCopySource(null);
            await load();
            setScope(result.destination.scope);
            setSelectedPath(result.path);
          }}
        />
      ) : null}
    </Page>
  );
}
