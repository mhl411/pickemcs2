/**
 * Локализация: 5 языков, ключ сообщения — эталонный русский текст (как в gettext).
 * t('Текст {name}', { name })        → строка
 * tr('Текст <0>жирный</0> {x}', {x}, [<b />]) → ReactNode[] (теги — только заранее заданные элементы, без HTML-парсинга)
 * Подстановки вставляются как значения/React-узлы — никакого dangerouslySetInnerHTML.
 */
import { cloneElement, createContext, Fragment, isValidElement, useCallback, useContext, useEffect, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';

export const LANGS = [
  { code: 'ru', short: 'RU', label: 'Русский', locale: 'ru-RU' },
  { code: 'en', short: 'EN', label: 'English', locale: 'en-US' },
  { code: 'pt-BR', short: 'PT', label: 'Português (BR)', locale: 'pt-BR' },
  { code: 'zh-CN', short: 'ZH', label: '简体中文', locale: 'zh-CN' },
  { code: 'pl', short: 'PL', label: 'Polski', locale: 'pl-PL' },
] as const;
export type Lang = (typeof LANGS)[number]['code'];

// Словари грузятся по требованию (отдельные чанки): посетитель скачивает только свой язык
type Dict = Record<string, string>;
const DICTS: Partial<Record<Exclude<Lang, 'ru'>, Dict>> = {};
const LOADERS: Record<Exclude<Lang, 'ru'>, () => Promise<{ default: Dict }>> = {
  en: () => import('./locales/en.json'),
  'pt-BR': () => import('./locales/pt-BR.json'),
  'zh-CN': () => import('./locales/zh-CN.json'),
  pl: () => import('./locales/pl.json'),
};

/** Подключить словарь напрямую (пререндер в Node читает JSON с диска) */
export function registerDict(l: Exclude<Lang, 'ru'>, d: Dict) {
  DICTS[l] = d;
}

/** Загрузить словарь языка (RU — эталон, словаря не нужно) */
export async function loadLang(l: Lang): Promise<void> {
  if (l === 'ru' || DICTS[l]) return;
  DICTS[l] = (await LOADERS[l]()).default;
}
const STORAGE_KEY = 'pickem.lang';

function isLang(v: unknown): v is Lang {
  return LANGS.some((l) => l.code === v);
}

/** Сохранённый выбор → язык браузера (из 5 поддерживаемых) → RU для русскоязычного региона, иначе EN */
export function detectLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isLang(saved)) return saved;
  } catch {
    /* storage недоступен */
  }
  const prefs = typeof navigator !== 'undefined' ? (navigator.languages?.length ? navigator.languages : [navigator.language]) : [];
  for (const raw of prefs) {
    const p = (raw || '').toLowerCase();
    if (p.startsWith('ru') || p.startsWith('uk') || p.startsWith('be') || p.startsWith('kk')) return 'ru';
    if (p.startsWith('en')) return 'en';
    if (p.startsWith('pt')) return 'pt-BR';
    if (p.startsWith('zh')) return 'zh-CN';
    if (p.startsWith('pl')) return 'pl';
  }
  return 'en';
}

let current: Lang = detectLang();

export function getLang(): Lang {
  return current;
}

/** Установить язык до первого рендера (язык из URL важнее сохранённого) */
export function setLangSilently(l: Lang) {
  current = l;
  try {
    localStorage.setItem(STORAGE_KEY, l);
  } catch {
    /* ignore */
  }
}

/** Выполнить fn на другом языке (пререндер мета-тегов для всех языков) */
export function withLang<T>(l: Lang, fn: () => T): T {
  const prev = current;
  current = l;
  try {
    return fn();
  } finally {
    current = prev;
  }
}

/** Синхронизация языка с адресом (/ru/… → /en/…), подключается в main.tsx при реальных URL */
let urlSync: ((l: Lang) => void) | null = null;
export function onLangUrlChange(fn: (l: Lang) => void) {
  urlSync = fn;
}
export function getLocale(): string {
  return LANGS.find((l) => l.code === current)!.locale;
}

type Vars = Record<string, ReactNode>;

function lookup(src: string): string {
  if (current === 'ru') return src;
  const d = DICTS[current] ?? {};
  const hit = d[src] ?? DICTS.en?.[src];
  if (hit !== undefined) return hit;
  // каталог хранит ключи без краевых пробелов — пробелы JSX-фрагментов сохраняем как есть
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(src)!;
  const core = d[m[2]] ?? DICTS.en?.[m[2]];
  return core !== undefined ? m[1] + core + m[3] : src;
}

function fill(msg: string, vars?: Vars): string {
  if (!vars) return msg;
  return msg.replace(/\{([\w$]+)\}/g, (m, k: string) => (k in vars ? String(vars[k] ?? '') : m));
}

/** Перевод строки */
export function t(src: string, vars?: Vars): string {
  return fill(lookup(src), vars);
}

/** Перевод с React-узлами: {name} → значение, <n>…</n> → копия элемента els[n] с переведённым содержимым */
export function tr(src: string, vars: Vars = {}, els: ReactElement[] = []): ReactNode {
  const msg = lookup(src);
  const out: ReactNode[] = [];
  const re = /<(\d+)>([\s\S]*?)<\/\1>|<(\d+)\/>/g;
  let last = 0;
  let k = 0;
  const pushText = (s: string) => {
    for (const part of s.split(/(\{[\w$]+\})/)) {
      if (!part) continue;
      const m = /^\{([\w$]+)\}$/.exec(part);
      if (m && m[1] in vars) out.push(<Fragment key={k++}>{vars[m[1]]}</Fragment>);
      else out.push(part);
    }
  };
  let m: RegExpExecArray | null;
  while ((m = re.exec(msg))) {
    pushText(msg.slice(last, m.index));
    const idx = Number(m[1] ?? m[3]);
    const el = els[idx];
    if (isValidElement(el)) {
      if (m[3] !== undefined) out.push(cloneElement(el, { key: k++ }));
      else {
        const inner: ReactNode[] = [];
        for (const part of m[2].split(/(\{[\w$]+\})/)) {
          if (!part) continue;
          const mm = /^\{([\w$]+)\}$/.exec(part);
          inner.push(mm && mm[1] in vars ? <Fragment key={inner.length}>{vars[mm[1]]}</Fragment> : part);
        }
        out.push(cloneElement(el, { key: k++ }, ...inner));
      }
    } else pushText(m[2] ?? '');
    last = re.lastIndex;
  }
  pushText(msg.slice(last));
  return out;
}

/** Множественное число: формы передаются уже переведёнными [один, несколько, много] */
export function pluralIndex(n: number): 0 | 1 | 2 {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  switch (current) {
    case 'ru':
      if (a > 10 && a < 20) return 2;
      if (b > 1 && b < 5) return 1;
      if (b === 1) return 0;
      return 2;
    case 'pl':
      if (Math.abs(n) === 1) return 0;
      if (b > 1 && b < 5 && !(a > 11 && a < 15)) return 1;
      return 2;
    case 'pt-BR':
      return Math.abs(n) <= 1 ? 0 : 2;
    case 'en':
      return Math.abs(n) === 1 ? 0 : 2;
    default:
      return 2;
  }
}

// ---------------------------------------------------------------- React
const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({ lang: current, setLang: () => {} });

function applyDocument(l: Lang) {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = l;
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setState] = useState<Lang>(current);
  useEffect(() => applyDocument(lang), [lang]);
  const setLang = useCallback((l: Lang) => {
    // сначала словарь (один небольшой чанк), затем мгновенная смена всего интерфейса
    void loadLang(l).then(() => {
      urlSync?.(l);
      current = l;
      try {
        localStorage.setItem(STORAGE_KEY, l);
      } catch {
        /* ignore */
      }
      setState(l);
    });
  }, []);
  return <Ctx.Provider value={{ lang, setLang }}>{children}</Ctx.Provider>;
}

export function useLang() {
  return useContext(Ctx);
}

// ---------------------------------------------------------------- контент демо-базы
/** Точный перевод строки данных (имя сезона, площадка, бонус-вопрос): только если она есть в словаре */
function localizeDeep<T>(v: T): T {
  if (current === 'ru' || v == null) return v;
  if (typeof v === 'string') {
    const d = DICTS[current] ?? {};
    return ((d[v] ?? DICTS.en?.[v] ?? v) as unknown) as T;
  }
  if (Array.isArray(v)) return (v.map(localizeDeep) as unknown) as T;
  if (typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = localizeDeep(x);
    return out as T;
  }
  return v;
}

/** Обёртка демо-API: ответы и тексты ошибок проходят через словарь текущего языка */
export function localizeApi<A extends object>(api: A): A {
  const cache = new Map<PropertyKey, unknown>(); // стабильная идентичность методов
  return new Proxy(api, {
    get(target, prop, recv) {
      const v = Reflect.get(target, prop, recv);
      if (cache.has(prop)) return cache.get(prop);
      let w: unknown = v;
      if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) w = localizeApi(v as object);
      else if (typeof v === 'function') w = wrapFn(target, v as (...a: unknown[]) => unknown);
      if (w !== v) cache.set(prop, w);
      return w;
    },
  });
}

function wrapFn(target: object, v: (...a: unknown[]) => unknown) {
      return (...args: unknown[]) => {
        const r = v.apply(target, args);
        if (!(r instanceof Promise)) return r;
        return r.then(localizeDeep, (e: unknown) => {
          if (e instanceof Error) e.message = t(e.message);
          throw e;
        });
      };
}
