import { useCallback, useEffect, useRef, useState } from 'react';

interface State<T> {
  key: unknown[];
  data?: T;
  error: unknown;
  loading: boolean;
}

/**
 * Загрузчик данных: data / error / loading + reload().
 * deps — чьи это данные (турнир, игрок, лига): при смене старые данные сразу убираются, чтобы не показать чужие.
 * refreshOn — повод перечитать то же самое: старые данные остаются на экране, пока не придут новые.
 */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[], refreshOn: unknown[] = []) {
  const [state, setState] = useState<State<T>>({ key: deps, error: null, loading: true });
  const seq = useRef(0);

  let cur = state;
  if (deps.some((d, i) => !Object.is(d, state.key[i]))) {
    cur = { key: deps, error: null, loading: true };
    setState(cur);
  }
  const { key } = cur;
  const live = useRef(key);

  const run = useCallback(async () => {
    if (live.current !== key) return; // вызвали с прежнего экрана: загрузку нового нельзя отменять
    const id = ++seq.current;
    const put = (part: Partial<State<T>>) => {
      if (id === seq.current) setState((s) => (s.key === key ? { ...s, ...part } : s));
    };
    put({ loading: true });
    try {
      put({ data: await fn(), error: null, loading: false });
    } catch (error) {
      put({ error, loading: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ...refreshOn]);

  useEffect(() => {
    live.current = key;
    void run();
    return () => void seq.current++;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  const setData = useCallback((data: T) => setState((s) => ({ ...s, data })), []);
  return { data: cur.data, error: cur.error, loading: cur.loading, reload: run, setData };
}
