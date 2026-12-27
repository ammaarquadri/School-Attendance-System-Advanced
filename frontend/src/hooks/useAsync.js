import { useCallback, useEffect, useRef, useState } from 'react';
import { getErrorMessage } from '../lib/errors.js';

/**
 * Runs an async loader and tracks loading / error / data. Re-runs when `deps` change; `reload()` runs it again.
 * Out-of-date responses (the user changed a filter while a request was in flight) are ignored.
 */
export function useAsync(loader, deps = []) {
  const [state, setState] = useState({ data: null, error: '', loading: true });
  const seq = useRef(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  const run = useCallback(async ({ silent = false } = {}) => {
    const id = ++seq.current;
    if (!silent) setState((s) => ({ ...s, loading: true, error: '' }));
    try {
      const data = await loaderRef.current();
      if (id === seq.current) setState({ data, error: '', loading: false });
    } catch (e) {
      if (id === seq.current) setState((s) => ({ data: silent ? s.data : null, error: getErrorMessage(e), loading: false }));
    }
  }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { run(); return () => { seq.current += 1; }; }, deps);

  return { ...state, reload: run, setData: (data) => setState((s) => ({ ...s, data })) };
}
