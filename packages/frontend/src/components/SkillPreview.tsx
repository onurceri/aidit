import { useState, useEffect, useCallback } from 'react';
import {
  Loader,
  AlertTriangle,
  Copy,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  Link2,
  Maximize2,
  PenLine,
} from 'lucide-react';
import type { SkillFile } from '../api/client';
import { getSkillFile } from '../lib/skillsApi';
import { describeSkillError, needsGlobalConfirm, type SkillGroup } from '../lib/skills';
import { displayPath } from '../lib/paths';
import { useToast } from '../context/ToastContext';
import { HistoryLink } from './history/HistoryLink';
import { SkillMarkdown } from './skills/SkillMarkdown';
import { FullscreenReader } from './skills/FullscreenReader';

interface SkillPreviewProps {
  skill: SkillFile;
  group: SkillGroup;
  onEdit: () => void;
  editLoading?: boolean;
  /** Bump to re-fetch the file after an external save or restore. */
  reloadKey?: number;
}

export function SkillPreview({
  skill,
  group,
  onEdit,
  editLoading = false,
  reloadKey = 0,
}: SkillPreviewProps) {
  const [content, setContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewRaw, setViewRaw] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const { addToast } = useToast();

  const global = needsGlobalConfirm(group, skill);

  // The parent keys this component by path, so a re-fetch keeps the shown content.
  useEffect(() => {
    let cancelled = false;
    setError(null);

    getSkillFile(skill.absolutePath)
      .then((result) => {
        if (!cancelled) setContent(result.content);
      })
      .catch((err) => {
        if (cancelled) return;
        setContent(null);
        setError(describeSkillError(err, 'Failed to load skill file'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [skill.absolutePath, skill.lastModified, skill.sizeBytes, reloadKey]);

  const handleCopyPath = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(skill.absolutePath);
      addToast('success', 'Path copied to clipboard');
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Failed to copy path to clipboard');
    }
  }, [skill.absolutePath, addToast]);

  return (
    <div className="flex flex-col min-h-full">
      <div className="sticky top-0 z-10 border-b border-border bg-bg/95 backdrop-blur-xs px-6 pt-5 pb-3">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-64 flex-1">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-fg truncate">{skill.name}</h2>
              {global ? (
                <span
                  className="badge"
                  title="Global skill: changes affect every project, so aidit asks before writing"
                >
                  <Globe className="w-3 h-3" />
                  global
                </span>
              ) : null}
              {skill.isSymlink ? (
                <span className="badge" title="Reached through a symbolic link">
                  <Link2 className="w-3 h-3" />
                  Linked
                </span>
              ) : null}
            </div>
            {skill.description ? (
              <p className="mt-1 text-sm text-fg-2 line-clamp-2">{skill.description}</p>
            ) : null}
            <button
              type="button"
              onClick={handleCopyPath}
              className="group mt-1.5 flex items-center gap-1.5 max-w-full text-xs text-fg-3 hover:text-fg font-mono"
              title="Copy path"
            >
              <FolderOpen className="w-3 h-3 flex-shrink-0" />
              <span className="truncate">{displayPath(skill.absolutePath)}</span>
              <Copy className="w-3 h-3 flex-shrink-0 opacity-0 group-hover:opacity-100" />
            </button>
            {skill.isSymlink && skill.realPath ? (
              <p className="mt-1 text-xs text-fg-3 font-mono break-all">
                Real file: {displayPath(skill.realPath)}
              </p>
            ) : null}
          </div>
          <div className="ml-auto flex items-center gap-1 flex-shrink-0">
            <div className="segmented mr-1">
              <button
                type="button"
                onClick={() => setViewRaw(false)}
                aria-pressed={!viewRaw}
                className={`segment ${!viewRaw ? 'segment-active' : ''}`}
              >
                <Eye className="w-3 h-3" />
                Preview
              </button>
              <button
                type="button"
                onClick={() => setViewRaw(true)}
                aria-pressed={viewRaw}
                className={`segment ${viewRaw ? 'segment-active' : ''}`}
              >
                <EyeOff className="w-3 h-3" />
                Source
              </button>
            </div>
            <HistoryLink path={skill.realPath ?? skill.absolutePath} />
            {content !== null ? (
              <button
                type="button"
                onClick={onEdit}
                disabled={editLoading}
                className="btn-secondary btn-sm"
              >
                {editLoading ? (
                  <Loader className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <PenLine className="w-3.5 h-3.5" />
                )}
                Edit
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="btn-icon"
              aria-label="Open in fullscreen reader"
              title="Fullscreen"
              disabled={content === null}
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      <div className="flex-1 px-6 py-5">
        <div className="max-w-3xl">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader className="w-5 h-5 text-fg-2 animate-spin" />
            </div>
          ) : null}

          {error ? (
            <div className="flex flex-col items-center gap-2 py-8">
              <AlertTriangle className="w-8 h-8 text-fg-3" />
              <p className="text-sm text-fg-2 text-center">{error}</p>
            </div>
          ) : null}

          {content ? <SkillMarkdown content={content} raw={viewRaw} /> : null}
        </div>
      </div>

      {expanded && content ? (
        <FullscreenReader
          title={skill.name}
          path={skill.absolutePath}
          content={content}
          raw={viewRaw}
          onClose={() => setExpanded(false)}
        />
      ) : null}
    </div>
  );
}
