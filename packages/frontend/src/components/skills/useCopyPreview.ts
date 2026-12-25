import { useEffect, useState } from 'react';
import { previewSkillCopy, type CopyPreview, type CopyRequest } from '../../lib/skillsApi';
import { describeSkillError } from '../../lib/skills';

interface Result {
  key: string;
  preview: CopyPreview | null;
  error: string | null;
}

/**
 * Live preview of a copy. A result only counts while it matches the current
 * options, so a late or outdated response can never be shown or submitted.
 */
export function useCopyPreview(request: CopyRequest) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const { sourcePath, destinationDir, name, includeAssets } = request;
  const ready = Boolean(destinationDir && name);
  const key = JSON.stringify([sourcePath, destinationDir, name, includeAssets, revision]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      previewSkillCopy({ sourcePath, destinationDir, name, includeAssets }).then(
        (preview) => {
          if (!cancelled) setResult({ key, preview, error: null });
        },
        (err: unknown) => {
          if (cancelled) return;
          setResult({
            key,
            preview: null,
            error: describeSkillError(err, 'Failed to preview copy'),
          });
        },
      );
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, ready, sourcePath, destinationDir, name, includeAssets]);

  const current = ready && result?.key === key ? result : null;
  return {
    preview: current?.preview ?? null,
    error: current?.error ?? null,
    loading: ready && !current,
    refresh: () => setRevision((n) => n + 1),
  };
}
