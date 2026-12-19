import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Globe,
  FolderGit2,
  BookOpen,
  Loader,
  AlertTriangle,
  RefreshCw,
  Plus,
  Search,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  PenLine,
  History,
  X,
} from 'lucide-react';
import {
  fetchSkills,
  getAuthToken,
  type SkillsResponse,
  type SkillsDirResult,
  type SkillFile,
} from '../api/client';
import { useWatcher } from '../hooks/useWatcher';
import { getAgentIcon } from '../lib/icons';
import { SkillPreview } from '../components/SkillPreview';
import {
  SkillEditor,
  type SkillSaveOptions,
  type SkillSaveResult,
} from '../components/SkillEditor';
import { displayPath } from '../lib/paths';
import { Page, SplitView, EmptyState } from '../components/Layout';
import { ConfirmModal } from '../components/ConfirmModal';
import { useToast } from '../context/ToastContext';

type Scope = 'global' | 'project';

interface ProjectDestination {
  id: string;
  label: string;
  path: string;
  scope: 'global' | 'project';
  writable: boolean;
  exists: boolean;
}

interface SkillFileSnapshot {
  path: string;
  content: string;
  lastModified: string;
  contentHash: string;
  scope?: 'global' | 'project';
  writable?: boolean;
}

interface CopyPreviewResponse {
  source: {
    path: string;
    scope: 'global' | 'project';
    name: string;
    description: string;
    suggestedSlug: string;
    content: string;
    lastModified: string | null;
    contentHash: string | null;
  };
  destination: {
    path: string;
    directory: string;
    scope: 'global' | 'project';
    slug: string;
    writable: boolean;
    exists: boolean;
    content: string | null;
    lastModified: string | null;
    contentHash: string | null;
  };
  conflict: boolean;
  content: string;
}

interface CopyResult {
  path: string;
  content: string;
  lastModified: string;
  contentHash: string;
}

class SkillRequestError extends Error {
  status: number;
  current?: { content?: string };

  constructor(status: number, message: string, current?: { content?: string }) {
    super(message);
    this.name = 'SkillRequestError';
    this.status = status;
    this.current = current;
  }
}

async function skillsRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const token = getAuthToken();
  const headers = new Headers(options?.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(url, { ...options, headers });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const currentRaw = body.current;
    const current =
      currentRaw &&
      typeof currentRaw === 'object' &&
      typeof (currentRaw as Record<string, unknown>).content === 'string'
        ? { content: (currentRaw as { content: string }).content }
        : undefined;
    throw new SkillRequestError(
      res.status,
      typeof body.message === 'string' ? body.message : res.statusText || 'Request failed',
      current,
    );
  }
  return res.json() as Promise<T>;
}

function isConflictError(err: unknown): err is SkillRequestError {
  return (
    err instanceof SkillRequestError &&
    err.status === 409 &&
    typeof err.current?.content === 'string'
  );
}

function sanitizeSlugInput(value: string): string {
  return value
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[^A-Za-z0-9]+/, '')
    .slice(0, 128);
}

function defaultSlugForSkill(skill: SkillFile): string {
  const parts = skill.absolutePath.replace(/\\/g, '/').split('/');
  const raw =
    parts[parts.length - 1] === 'SKILL.md' ? (parts[parts.length - 2] ?? skill.name) : skill.name;
  return sanitizeSlugInput(raw) || 'skill';
}

function groupTitle(group: SkillsDirResult): string {
  if (group.agentLabel) return group.agentLabel;
  const parts = group.absolutePath.replace(/\/+$/, '').split('/');
  return parts.slice(-2).join('/');
}

const COLLAPSED_KEY = 'aidit-skills-collapsed-v2';

/** Null until the user collapses/expands something; then their choice is remembered. */
function loadCollapsed(): Set<string> | null {
  try {
    const raw = window.localStorage.getItem(COLLAPSED_KEY);
    return raw ? new Set(JSON.parse(raw) as string[]) : null;
  } catch {
    return null;
  }
}

function saveCollapsed(collapsed: Set<string>): void {
  try {
    window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsed]));
  } catch {
    /* storage unavailable — collapse state just won't persist */
  }
}

function newSkillTemplate(name: string): string {
  return `---\nname: ${name}\ndescription: What this skill does and when the agent should use it.\n---\n\n# ${name}\n\n## Instructions\n\n`;
}

interface SafeEditorSession {
  skill: SkillFile;
  group: SkillsDirResult;
  content: string;
  lastModified: string;
  contentHash: string;
  backupsOpen: boolean;
}

export function Skills() {
  const [data, setData] = useState<SkillsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scope, setScope] = useState<Scope>('global');
  const [query, setQuery] = useState('');
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [newSkillDir, setNewSkillDir] = useState<string | null>(null);
  const [savedCollapsed, setCollapsed] = useState<Set<string> | null>(loadCollapsed);
  const didInitScope = useRef(false);
  const { subscribe, unsubscribe } = useWatcher();
  const { addToast } = useToast();

  const [destinations, setDestinations] = useState<ProjectDestination[]>([]);
  const [openingEditorPath, setOpeningEditorPath] = useState<string | null>(null);
  const [editorSession, setEditorSession] = useState<SafeEditorSession | null>(null);
  const [editorDirty, setEditorDirty] = useState(false);
  const [discardEditorOpen, setDiscardEditorOpen] = useState(false);
  const [newSkillDirty, setNewSkillDirty] = useState(false);
  const [pendingNewAction, setPendingNewAction] = useState<(() => void) | null>(null);
  const [previewRevision, setPreviewRevision] = useState(0);

  const [copySource, setCopySource] = useState<{ skill: SkillFile; group: SkillsDirResult } | null>(
    null,
  );
  const [copyDestDir, setCopyDestDir] = useState('');
  const [copyName, setCopyName] = useState('');
  const [copyPreview, setCopyPreview] = useState<CopyPreviewResponse | null>(null);
  const [copyLoading, setCopyLoading] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchSkills();
      setData(result);
      if (!didInitScope.current) {
        if (result.global.length === 0 && result.project.length > 0) setScope('project');
        didInitScope.current = true;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load skills');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const loadDestinations = useCallback(async () => {
    try {
      const result = await skillsRequest<{
        destinations: (ProjectDestination & { agentId?: string | null })[];
      }>('/api/skills/destinations');
      setDestinations(result.destinations.filter((d) => d.writable && d.scope === 'project'));
    } catch {
      /* destinations are only needed for copy; fail silently */
    }
  }, []);

  useEffect(() => {
    void loadDestinations();
  }, [loadDestinations]);

  useEffect(() => {
    const handler = () => void loadDestinations();
    subscribe('registry:updated', handler);
    return () => unsubscribe('registry:updated', handler);
  }, [subscribe, unsubscribe, loadDestinations]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const handler = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => load(), 300);
    };
    subscribe('config:changed', handler);
    return () => {
      unsubscribe('config:changed', handler);
      if (timer) clearTimeout(timer);
    };
  }, [subscribe, unsubscribe, load]);

  const groups = useMemo(
    () => (scope === 'global' ? data?.global : data?.project) ?? [],
    [data, scope],
  );
  const counts = {
    global: data?.global.reduce((n, g) => n + g.skills.length, 0) ?? 0,
    project: data?.project.reduce((n, g) => n + g.skills.length, 0) ?? 0,
  };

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

  // Keep a skill selected so the detail pane is never empty when there are skills.
  useEffect(() => {
    if (!selected && filtered[0]) setSelectedPath(filtered[0].skills[0].absolutePath);
  }, [selected, filtered]);

  const runWithNewSkillGuard = useCallback(
    (action: () => void) => {
      if (newSkillDir && newSkillDirty) setPendingNewAction(() => action);
      else action();
    },
    [newSkillDir, newSkillDirty],
  );

  const select = (skill: SkillFile) => {
    runWithNewSkillGuard(() => {
      setSelectedPath(skill.absolutePath);
      setNewSkillDir(null);
    });
  };

  const closeEditor = useCallback(() => {
    setEditorSession(null);
    setEditorDirty(false);
    setDiscardEditorOpen(false);
  }, []);

  const openSafeEditor = useCallback(
    async (skill: SkillFile, group: SkillsDirResult, backupsOpen: boolean) => {
      if (group.scope !== 'project') return;
      setOpeningEditorPath(skill.absolutePath);
      try {
        const result = await skillsRequest<SkillFileSnapshot>(
          `/api/skills/file?path=${encodeURIComponent(skill.absolutePath)}`,
        );
        setEditorDirty(false);
        setDiscardEditorOpen(false);
        setEditorSession({
          skill,
          group,
          content: result.content,
          lastModified: result.lastModified,
          contentHash: result.contentHash,
          backupsOpen,
        });
      } catch (err) {
        addToast('error', err instanceof Error ? err.message : 'Failed to load skill file');
      } finally {
        setOpeningEditorPath(null);
      }
    },
    [addToast],
  );

  const handleExistingSave = useCallback(
    async (content: string, _filename?: string, options?: SkillSaveOptions) => {
      if (!editorSession) throw new Error('No skill is open');
      const body: Record<string, unknown> = {
        path: editorSession.skill.absolutePath,
        content,
      };
      if (!options?.force) {
        if (options?.expectedLastModified !== undefined) {
          body.expectedLastModified = options.expectedLastModified;
        }
        if (options?.expectedContentHash !== undefined) {
          body.expectedContentHash = options.expectedContentHash;
        }
      }
      const result = await skillsRequest<SkillFileSnapshot>('/api/skills/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      setEditorSession((prev) =>
        prev
          ? {
              ...prev,
              content: result.content,
              lastModified: result.lastModified,
              contentHash: result.contentHash,
            }
          : prev,
      );
      addToast('success', 'Skill saved');
      setPreviewRevision((n) => n + 1);
      await load();
      return result as SkillSaveResult;
    },
    [editorSession, addToast, load],
  );

  const openCopy = (skill: SkillFile, group: SkillsDirResult) => {
    const suggested = defaultSlugForSkill(skill);
    const preferred =
      group.scope === 'project'
        ? (destinations.find((d) => d.path !== group.absolutePath) ?? destinations[0])
        : destinations[0];
    setCopySource({ skill, group });
    setCopyName(suggested);
    setCopyDestDir(preferred?.path ?? '');
    setCopyPreview(null);
    setCopyError(null);
    // Refresh registered destinations so newly added (even empty) project dirs are reachable.
    void loadDestinations();
  };

  useEffect(() => {
    if (copySource && !copyDestDir && destinations.length > 0) {
      setCopyDestDir(destinations[0].path);
    }
  }, [copySource, copyDestDir, destinations]);

  // Load a live preview whenever the copy source, destination, or name changes.
  useEffect(() => {
    if (!copySource || !copyDestDir || !copyName.trim()) {
      setCopyPreview(null);
      return;
    }
    let cancelled = false;
    setCopyLoading(true);
    setCopyError(null);
    const timer = setTimeout(() => {
      skillsRequest<CopyPreviewResponse>('/api/skills/copy/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourcePath: copySource.skill.absolutePath,
          destinationDir: copyDestDir,
          name: copyName.trim(),
        }),
      })
        .then((result) => {
          if (cancelled) return;
          setCopyPreview(result);
        })
        .catch((err) => {
          if (cancelled) return;
          setCopyPreview(null);
          setCopyError(err instanceof Error ? err.message : 'Failed to preview copy');
        })
        .finally(() => {
          if (!cancelled) setCopyLoading(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [copySource, copyDestDir, copyName]);

  const handleCopy = async () => {
    if (!copySource || !copyPreview || !copyDestDir) return;
    setCopying(true);
    setCopyError(null);
    try {
      const body: Record<string, unknown> = {
        sourcePath: copySource.skill.absolutePath,
        destinationDir: copyDestDir,
        name: copyName.trim(),
        content: copyPreview.content,
        overwrite: copyPreview.conflict,
        expectedLastModified: copyPreview.destination.lastModified,
        expectedContentHash: copyPreview.destination.contentHash,
      };
      const result = await skillsRequest<CopyResult>('/api/skills/copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      addToast('success', 'Skill copied');
      setCopySource(null);
      setScope('project');
      setSelectedPath(result.path);
      await load();
    } catch (err) {
      if (isConflictError(err)) {
        // Refresh the preview so the user sees the latest destination state.
        try {
          const refreshed = await skillsRequest<CopyPreviewResponse>('/api/skills/copy/preview', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sourcePath: copySource.skill.absolutePath,
              destinationDir: copyDestDir,
              name: copyName.trim(),
            }),
          });
          setCopyPreview(refreshed);
          addToast('warning', 'Destination changed on disk — review the updated preview');
        } catch {
          setCopyError(err instanceof Error ? err.message : 'Copy conflict');
        }
      } else {
        setCopyError(err instanceof Error ? err.message : 'Failed to copy skill');
      }
    } finally {
      setCopying(false);
    }
  };

  const description = `${counts.global + counts.project} skills across ${(data?.global.length ?? 0) + (data?.project.length ?? 0)} folders`;

  if (loading && !data) {
    return (
      <Page title="Skills" description="Agent Skills (SKILL.md) on this machine" bare>
        <div className="flex-1 flex items-center justify-center">
          <Loader className="w-5 h-5 text-fg-2 animate-spin" />
        </div>
      </Page>
    );
  }

  if (error) {
    return (
      <Page title="Skills">
        <div className="card">
          <EmptyState
            icon={AlertTriangle}
            title="Couldn't load skills"
            action={
              <button onClick={load} className="btn-secondary btn-sm">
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

  // Default view: only the first folder is expanded.
  const collapsed = savedCollapsed ?? new Set(groups.slice(1).map((g) => g.absolutePath));
  const updateCollapsed = (next: Set<string>) => {
    setCollapsed(next);
    saveCollapsed(next);
  };
  const toggleGroup = (path: string) => {
    const next = new Set(collapsed);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    updateCollapsed(next);
  };
  const searching = query.trim().length > 0;
  const allCollapsed =
    filtered.length > 0 && filtered.every((g) => collapsed.has(g.group.absolutePath));
  const toggleAll = () => {
    const next = new Set(collapsed);
    for (const { group } of filtered) {
      if (allCollapsed) next.delete(group.absolutePath);
      else next.add(group.absolutePath);
    }
    updateCollapsed(next);
  };

  const aside = (
    <>
      <div className="p-3 space-y-2 border-b border-border">
        <div className="segmented w-full">
          {(['global', 'project'] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() =>
                runWithNewSkillGuard(() => {
                  setScope(value);
                  setSelectedPath(null);
                  setNewSkillDir(null);
                })
              }
              className={`segment flex-1 justify-center ${scope === value ? 'segment-active' : ''}`}
            >
              {value === 'global' ? (
                <Globe className="w-3 h-3" />
              ) : (
                <FolderGit2 className="w-3 h-3" />
              )}
              {value === 'global' ? 'Global' : 'Project'}
              <span className="text-fg-3 tabular-nums">{counts[value]}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <label className="relative block flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-3" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter skills…"
              className="input h-8 pl-8"
            />
          </label>
          <button
            type="button"
            onClick={toggleAll}
            disabled={filtered.length === 0 || searching}
            className="btn-icon flex-shrink-0"
            title={allCollapsed ? 'Expand all' : 'Collapse all'}
            aria-label={allCollapsed ? 'Expand all groups' : 'Collapse all groups'}
          >
            {allCollapsed ? (
              <ChevronsUpDown className="w-4 h-4" />
            ) : (
              <ChevronsDownUp className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-3">
        {filtered.length === 0 ? (
          <p className="px-2.5 py-6 text-xs text-fg-3">
            {query
              ? `No skills match “${query}”.`
              : scope === 'project'
                ? 'No project skills in this directory.'
                : 'No global skills found.'}
          </p>
        ) : null}
        {filtered.map(({ group, skills }) => {
          const Icon = group.agentId ? getAgentIcon(group.agentId) : BookOpen;
          // While filtering, always show matches.
          const open = searching || !collapsed.has(group.absolutePath);
          return (
            <div key={group.absolutePath}>
              <div className="section-label section-label-sticky" title={group.absolutePath}>
                <button
                  type="button"
                  onClick={() => toggleGroup(group.absolutePath)}
                  disabled={searching}
                  aria-expanded={open}
                  className="flex flex-1 items-center gap-1.5 normal-case tracking-normal text-xs font-medium text-fg-2 hover:text-fg min-w-0 text-left disabled:opacity-100 disabled:cursor-default"
                >
                  <ChevronRight
                    className={`w-3 h-3 flex-shrink-0 text-fg-3 transition-transform ${open ? 'rotate-90' : ''}`}
                  />
                  <Icon className="w-3.5 h-3.5 flex-shrink-0" strokeWidth={1.75} />
                  <span className="truncate">{groupTitle(group)}</span>
                </button>
                <span className="flex items-center gap-1">
                  {scope === 'project' ? (
                    <button
                      type="button"
                      onClick={() => runWithNewSkillGuard(() => setNewSkillDir(group.absolutePath))}
                      className="btn-icon w-5 h-5"
                      title={`New skill in ${displayPath(group.absolutePath)}`}
                      aria-label="New skill"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  ) : null}
                  {skills.length}
                </span>
              </div>
              {open
                ? skills.map((skill) => {
                    const active = skill.absolutePath === selectedPath && !newSkillDir;
                    return (
                      <div
                        key={skill.absolutePath}
                        className={`list-row !items-start pr-1 ${active ? 'list-row-active' : ''}`}
                      >
                        <button
                          onClick={() => select(skill)}
                          className="flex-1 min-w-0 text-left !gap-0 flex flex-col"
                        >
                          <span
                            className={`w-full truncate text-sm ${active ? 'text-fg font-medium' : 'text-fg'}`}
                          >
                            {skill.name}
                          </span>
                          {skill.description ? (
                            <span className="w-full truncate text-xs text-fg-3">
                              {skill.description}
                            </span>
                          ) : null}
                        </button>
                        <span className="flex items-center gap-0.5 flex-shrink-0">
                          <button
                            type="button"
                            onClick={() => openCopy(skill, group)}
                            className="btn-icon w-5 h-5"
                            title="Copy to project"
                            aria-label="Copy skill to project"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                          {group.scope === 'project' ? (
                            <>
                              <button
                                type="button"
                                onClick={() => openSafeEditor(skill, group, false)}
                                disabled={openingEditorPath === skill.absolutePath}
                                className="btn-icon w-5 h-5"
                                title="Edit skill"
                                aria-label="Edit skill"
                              >
                                {openingEditorPath === skill.absolutePath ? (
                                  <Loader className="w-3 h-3 animate-spin" />
                                ) : (
                                  <PenLine className="w-3 h-3" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => openSafeEditor(skill, group, true)}
                                disabled={openingEditorPath === skill.absolutePath}
                                className="btn-icon w-5 h-5"
                                title="Backups and restore"
                                aria-label="Skill backups"
                              >
                                <History className="w-3 h-3" />
                              </button>
                            </>
                          ) : null}
                        </span>
                      </div>
                    );
                  })
                : null}
            </div>
          );
        })}
      </div>
    </>
  );

  const copyConflict = copyPreview?.conflict ?? false;

  return (
    <Page title="Skills" description={description} bare>
      <SplitView aside={aside}>
        {newSkillDir ? (
          <div className="p-6 h-full flex flex-col">
            <SkillEditor
              key={newSkillDir}
              filename=""
              initialContent={newSkillTemplate('my-skill')}
              isNew
              skillsDir={newSkillDir}
              expectedLastModified={null}
              expectedContentHash={null}
              onDirtyChange={setNewSkillDirty}
              onSave={async (content, name, options) => {
                const slug = sanitizeSlugInput((name ?? 'my-skill').trim()) || 'my-skill';
                const path = `${newSkillDir}/${slug}/SKILL.md`;
                const body: Record<string, unknown> = { path, content };
                if (!options?.force) {
                  if (options?.expectedLastModified !== undefined) {
                    body.expectedLastModified = options.expectedLastModified;
                  }
                  if (options?.expectedContentHash !== undefined) {
                    body.expectedContentHash = options.expectedContentHash;
                  }
                }
                const result = await skillsRequest<SkillFileSnapshot>('/api/skills/file', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(body),
                });
                addToast('success', 'Skill created');
                setNewSkillDir(null);
                setNewSkillDirty(false);
                setSelectedPath(path);
                setPreviewRevision((n) => n + 1);
                await load();
                return result as SkillSaveResult;
              }}
              onClose={() => setNewSkillDir(null)}
            />
          </div>
        ) : selected ? (
          <SkillPreview
            key={selected.skill.absolutePath}
            skill={selected.skill}
            group={selected.group}
            reloadKey={previewRevision}
            onEdit={() => {
              if (selected.group.scope !== 'project') return;
              void openSafeEditor(selected.skill, selected.group, false);
            }}
            editLoading={openingEditorPath === selected.skill.absolutePath}
          />
        ) : (
          <EmptyState icon={BookOpen} title="No skills here yet">
            Skills are folders containing a <code className="code">SKILL.md</code>. aidit looks in
            every agent&apos;s skills directory, including the shared{' '}
            <code className="code">~/.agents/skills</code>.
          </EmptyState>
        )}
      </SplitView>

      {editorSession ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
            onClick={() => {
              if (editorDirty) setDiscardEditorOpen(true);
              else closeEditor();
            }}
            aria-hidden
          />
          <div className="relative w-full max-w-4xl h-[85vh] bg-surface border border-border rounded-md shadow-md flex flex-col overflow-hidden p-5">
            <SkillEditor
              key={editorSession.skill.absolutePath}
              filename={editorSession.skill.filename}
              initialContent={editorSession.content}
              filePath={editorSession.skill.absolutePath}
              expectedLastModified={editorSession.lastModified}
              expectedContentHash={editorSession.contentHash}
              initialBackupsOpen={editorSession.backupsOpen}
              onDirtyChange={setEditorDirty}
              onSave={handleExistingSave}
              onRestored={async (result) => {
                setEditorSession((prev) =>
                  prev
                    ? {
                        ...prev,
                        content: result.content ?? prev.content,
                        lastModified: result.lastModified ?? prev.lastModified,
                        contentHash: result.contentHash ?? prev.contentHash,
                      }
                    : prev,
                );
                addToast('success', 'Backup restored');
                setPreviewRevision((n) => n + 1);
                await load();
              }}
              onClose={closeEditor}
            />
          </div>
        </div>
      ) : null}

      <ConfirmModal
        open={discardEditorOpen}
        title="Discard unsaved changes?"
        description="Your edits to this skill have not been saved. Closing the editor will discard them."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        onConfirm={closeEditor}
        onCancel={() => setDiscardEditorOpen(false)}
      />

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
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
            onClick={() => (copying ? undefined : setCopySource(null))}
            aria-hidden
          />
          <div className="relative w-full max-w-2xl max-h-[85vh] bg-surface border border-border rounded-md shadow-md flex flex-col overflow-hidden">
            <div className="flex items-center gap-2 px-5 py-3 border-b border-border flex-shrink-0">
              <Copy className="w-4 h-4 text-fg-2" />
              <span className="text-sm font-semibold text-fg">Copy skill to project</span>
              <button
                type="button"
                onClick={() => setCopySource(null)}
                disabled={copying}
                className="ml-auto btn-icon"
                aria-label="Close copy dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-3">
              <div>
                <p className="text-xs text-fg-2">Source</p>
                <p className="mt-1 font-mono text-xs text-fg break-all">
                  {displayPath(copySource.skill.absolutePath)}
                </p>
              </div>

              {destinations.length === 0 ? (
                <div className="card p-3 border-border-strong">
                  <p className="text-xs text-fg-2">
                    No enabled project skills directories are registered. Add one in Settings →
                    Paths first.
                  </p>
                </div>
              ) : (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block space-y-1">
                      <span className="text-xs text-fg-2">Destination directory</span>
                      <select
                        value={copyDestDir}
                        onChange={(e) => setCopyDestDir(e.target.value)}
                        className="input w-full text-xs"
                      >
                        {destinations.map((dest) => (
                          <option key={dest.id} value={dest.path}>
                            {dest.label} — {displayPath(dest.path)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs text-fg-2">Skill folder name</span>
                      <input
                        value={copyName}
                        onChange={(e) => setCopyName(e.target.value)}
                        className="input w-full text-xs"
                        placeholder="my-skill"
                      />
                    </label>
                  </div>

                  {copyError ? (
                    <div className="card p-3 border-border-strong">
                      <p className="text-xs text-fg">{copyError}</p>
                    </div>
                  ) : null}

                  {copyLoading ? (
                    <div className="flex items-center gap-2 text-xs text-fg-2">
                      <Loader className="w-3.5 h-3.5 animate-spin" />
                      Updating preview…
                    </div>
                  ) : null}

                  {copyPreview ? (
                    <div className="space-y-3">
                      <div>
                        <p className="text-xs text-fg-2">Destination file</p>
                        <p className="mt-1 font-mono text-xs text-fg break-all">
                          {displayPath(copyPreview.destination.path)}
                        </p>
                      </div>
                      {copyConflict ? (
                        <div className="card p-3 border-border-strong flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 flex-shrink-0 text-fg-2 mt-0.5" />
                          <p className="text-xs text-fg-2">
                            A skill already exists at this destination. Copying will overwrite it
                            and keep a backup of the current file.
                          </p>
                        </div>
                      ) : null}
                      {copyConflict && copyPreview.destination.content !== null ? (
                        <div>
                          <p className="text-xs text-fg-2 mb-1">Current destination content</p>
                          <pre className="max-h-36 overflow-auto rounded border border-border bg-surface-2 p-2 font-mono text-[11px] text-fg whitespace-pre-wrap">
                            {copyPreview.destination.content}
                          </pre>
                        </div>
                      ) : null}
                      <div>
                        <p className="text-xs text-fg-2 mb-1">Content to copy</p>
                        <pre className="max-h-48 overflow-auto rounded border border-border bg-surface-2 p-2 font-mono text-[11px] text-fg whitespace-pre-wrap">
                          {copyPreview.content}
                        </pre>
                      </div>
                    </div>
                  ) : null}
                </>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-border flex-shrink-0">
              <button
                type="button"
                onClick={() => setCopySource(null)}
                disabled={copying}
                className="btn-secondary btn-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleCopy}
                disabled={copying || copyLoading || !copyPreview || destinations.length === 0}
                className={copyConflict ? 'btn-danger btn-sm' : 'btn-primary btn-sm'}
              >
                {copying ? (
                  <Loader className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copyConflict ? 'Overwrite & copy' : 'Copy skill'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </Page>
  );
}
