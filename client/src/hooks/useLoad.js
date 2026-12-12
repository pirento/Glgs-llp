import { useCallback, useEffect, useRef, useState } from 'react';

// Load data for a page. A reply that comes back after the page moved on (deps changed) is ignored,
// so a slow old request never draws over the new page.
export function useLoad(fn, deps = []) {
  const [state, set] = useState({ data: null, error: null, loading: true });
  const run = useRef(0);
  const load = useCallback(async () => {
    const n = ++run.current;
    set(s => ({ ...s, loading: true, error: null }));
    try {
      const data = await fn();
      if (n === run.current) set({ data, error: null, loading: false });
    } catch (error) {
      if (n === run.current) set({ data: null, error, loading: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    load();
  }, [load]);
  return { ...state, reload: load };
}
