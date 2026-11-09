import { useCallback, useEffect, useState } from 'react';

const STORAGE_KEY = 'unread-messages';

type Counts = Record<string, number>;

const load = (): Counts => {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
};

const useUnreadCounts = (openProjectId?: string) => {
  const [counts, setCounts] = useState<Counts>(load);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(counts));
    } catch {
      // Private browsing
    }
  }, [counts]);

  useEffect(() => {
    if (!openProjectId) return;
    setCounts(previous => {
      if (!previous[openProjectId]) return previous;
      const next = { ...previous };
      delete next[openProjectId];
      return next;
    });
  }, [openProjectId]);

  const increment = useCallback(
    (projectId: string) => setCounts(previous => ({ ...previous, [projectId]: (previous[projectId] ?? 0) + 1 })),
    []
  );

  return { counts, increment };
};

export default useUnreadCounts;
