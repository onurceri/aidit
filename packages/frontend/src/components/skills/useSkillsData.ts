import { useCallback, useEffect, useRef, useState } from 'react';
import { useScan } from '../../hooks/useScan';
import { useToast } from '../../context/ToastContext';
import { listDestinations, listSkills, type SkillDestinations } from '../../lib/skillsApi';
import { describeSkillError, shouldReloadOnScan, type SkillsData } from '../../lib/skills';

/** The skills list and copy destinations, refreshed whenever a new scan arrives. */
export function useSkillsData() {
  const [data, setData] = useState<SkillsData | null>(null);
  const [destinations, setDestinations] = useState<SkillDestinations>({
    destinations: [],
    unavailable: [],
  });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const { lastScanned } = useScan();
  const { addToast } = useToast();
  const hasData = useRef(false);
  const sequence = useRef(0);
  const latest = useRef<Promise<void>>(Promise.resolve());

  /** Resolves once the newest requested data has been applied. */
  const load = useCallback((): Promise<void> => {
    const seq = ++sequence.current;
    setLoading(true);
    const run: Promise<void> = listSkills().then(
      (result) => {
        if (seq !== sequence.current) return latest.current;
        hasData.current = true;
        setData(result);
        setError(null);
        setLoading(false);
      },
      (err: unknown) => {
        if (seq !== sequence.current) return latest.current;
        const message = describeSkillError(err, 'Failed to load skills');
        // A failed background reload must not replace the page (and any open editor).
        if (hasData.current) addToast('error', message);
        else setError(message);
        setLoading(false);
      },
    );
    latest.current = run;
    return run;
  }, [addToast]);

  const loadDestinations = useCallback(async () => {
    try {
      setDestinations(await listDestinations());
    } catch {
      /* destinations are only needed for copy; fail silently */
    }
  }, []);

  useEffect(() => {
    void load();
    void loadDestinations();
  }, [load, loadDestinations]);

  const seenScan = useRef(lastScanned);
  useEffect(() => {
    const reload = shouldReloadOnScan(seenScan.current, lastScanned);
    seenScan.current = lastScanned;
    if (reload) {
      void load();
      void loadDestinations();
    }
  }, [lastScanned, load, loadDestinations]);

  return { data, ...destinations, error, loading, load, loadDestinations };
}
