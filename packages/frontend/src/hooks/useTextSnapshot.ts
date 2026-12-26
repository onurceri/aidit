import { useEffect, useState } from 'react';
import { describeSkillError } from '../lib/skills';
import type { TextApi, TextSnapshot } from '../lib/textApi';

/** The text of a listed file. It is read again whenever `version` changes; null id reads nothing. */
export function useTextSnapshot(api: TextApi, id: string | null, version: string) {
  const [snapshot, setSnapshot] = useState<TextSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    if (id === null) {
      setSnapshot(null);
      return;
    }
    let cancelled = false;
    api.open(id).then(
      (result) => {
        if (!cancelled) setSnapshot(result);
      },
      (err: unknown) => {
        if (cancelled) return;
        // Old text must not look current.
        setSnapshot(null);
        setError(describeSkillError(err, 'Failed to read the file'));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [api, id, version]);

  return { snapshot, error };
}
