import { useState } from 'react';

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

/** By default only the first folder is expanded. */
export function useCollapsedGroups(paths: string[]) {
  const [saved, setSaved] = useState<Set<string> | null>(loadCollapsed);
  const collapsed = saved ?? new Set(paths.slice(1));
  const update = (next: Set<string>) => {
    setSaved(next);
    saveCollapsed(next);
  };
  return {
    isCollapsed: (path: string) => collapsed.has(path),
    setCollapsed: (targets: string[], value: boolean) => {
      const next = new Set(collapsed);
      for (const path of targets) {
        if (value) next.add(path);
        else next.delete(path);
      }
      update(next);
    },
  };
}
