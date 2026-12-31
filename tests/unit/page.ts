import * as React from 'react';

/** Страница без браузера: React только раздаёт хуки, поэтому хватает их короткой замены. Отрисовка, потом эффекты, пока всё не успокоится */
export function page<P, T>(use: (props: P) => T, props: P) {
  type Cell = { v?: unknown; deps?: unknown[]; run?: () => unknown; stop?: unknown };
  const cells: Cell[] = [];
  let [i, dirty, out] = [0, true, undefined as T];
  const cell = (init: () => Cell) => (cells[i++] ??= init());
  const same = (a?: unknown[], b?: unknown[]) => !!a && !!b && a.every((x, n) => Object.is(x, b[n]));
  const effect = (run: () => unknown, deps?: unknown[]) => {
    const c = cell(() => ({}));
    c.run = same(c.deps, deps) ? undefined : run;
    c.deps = deps;
  };
  const hooks = {
    useState: (init: unknown) => {
      const c = cell(() => ({ v: init }));
      const set = (x: unknown) => {
        c.v = typeof x === 'function' ? x(c.v) : x;
        dirty = true;
      };
      return [c.v, set];
    },
    useRef: (current: unknown) => cell(() => ({ v: { current } })).v,
    useMemo: (fn: () => unknown, deps: unknown[]) => {
      const c = cell(() => ({}));
      if (!same(c.deps, deps)) Object.assign(c, { v: fn(), deps });
      return c.v;
    },
    useCallback: (fn: unknown, deps: unknown[]) => hooks.useMemo(() => fn, deps),
    useEffect: effect,
    useLayoutEffect: effect,
  };
  const react = (React as unknown as Record<string, { H: unknown }>).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  return (next?: P): T => {
    if (next) props = next;
    for (dirty ||= !!next; dirty; ) {
      [dirty, i, react.H] = [false, 0, hooks];
      out = use(props);
      react.H = null;
      for (const c of cells) {
        if (!c.run) continue;
        if (typeof c.stop === 'function') c.stop();
        c.stop = c.run();
        c.run = undefined;
      }
    }
    return out;
  };
}
