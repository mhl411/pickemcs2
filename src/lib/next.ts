/** Куда вернуть игрока после входа по ссылке из письма (ссылка ведёт на главную) */
const KEY = 'pickem.next';

export function rememberNext(path: string) {
  try {
    if (path.startsWith('/') && !path.startsWith('//')) localStorage.setItem(KEY, JSON.stringify({ path, at: Date.now() }));
  } catch {
    /* ignore */
  }
}

/** Забрать сохранённый путь (действует 1 час) */
export function takeNext(): string | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    localStorage.removeItem(KEY);
    const v = JSON.parse(raw) as { path: string; at: number };
    return Date.now() - v.at < 3_600_000 ? v.path : null;
  } catch {
    return null;
  }
}
