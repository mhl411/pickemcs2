/** Что нужно помнить, пока игрок ходит в почту за ссылкой для входа: куда его вернуть и на какой адрес ушло письмо */
import { slugToLang } from '../seo/config';

const NEXT = 'pickem.next';
const SENT = 'pickem.login';
const LINK = 'pickem.link';
const HOUR = 3_600_000;

/** ключи входа из ссылки — только в своей вкладке, остальное общее для браузера */
const box = (key: string) => (key === LINK ? sessionStorage : localStorage);
function read<T extends { at: number }>(key: string, ttl: number): T | null {
  try {
    const v = JSON.parse(box(key).getItem(key) ?? 'null') as T | null;
    return v && Math.abs(Date.now() - v.at) < ttl ? v : null;
  } catch {
    return null;
  }
}
function write(key: string, v: object | null) {
  try {
    if (v) box(key).setItem(key, JSON.stringify(v));
    else box(key).removeItem(key);
  } catch {
    /* приватный режим */
  }
}

/**
 * Путь внутри сайта, на который можно вернуть, или null. Наружу и в чужую схему отсюда не уйти:
 * //host и /\host браузер понимает как другой сайт, а табуляцию и перевод строки в адресе просто выбрасывает.
 */
export function safePath(path: unknown): string | null {
  if (typeof path !== 'string' || path.length > 300) return null;
  // eslint-disable-next-line no-control-regex
  if (!/^\/(?![/\\])/.test(path) || /[\\\u0000-\u0020\u007f-\u009f]/.test(path)) return null;
  let p = path;
  // язык добавляет роутер: /ru/club превратился бы в /ru/ru/club
  for (let m = /^\/([^/?#]+)/.exec(p); m && slugToLang(m[1]); m = /^\/([^/?#]+)/.exec(p)) p = p.slice(m[0].length) || '/';
  if (!p.startsWith('/')) p = `/${p}`;
  if (/^[^?#]*\/\//.test(p) || /^\/login(?![^/?#])/i.test(p)) return null;
  return new URL(p, 'https://site.invalid').origin === 'https://site.invalid' ? p : null;
}

let explicit = false;
/** Куда вернуть после входа. Обычно это делает notePlace; вызывать самому — если нужно точнее (вкладка, выбранный тариф) */
export function rememberNext(path: string) {
  const p = safePath(path);
  if (!p) return;
  write(NEXT, { path: p, at: Date.now() });
  explicit = true;
}

let place: string | null = null;
/** Каждый переход по сайту: ушёл на /login — запоминаем, откуда. Явный rememberNext перед самим переходом важнее */
export function notePlace(path: string) {
  if (/^\/login(?![^/?#])/i.test(path)) {
    const from = explicit ? null : safePath(place);
    if (from) write(NEXT, { path: from, at: Date.now() });
    place = null;
  } else if (!/^\/(privacy|terms)(?![^/?#])/.test(path)) place = path; // с входа открывают и правила: они не место возврата
  explicit = false;
}

/** Сохранённый путь. Два часа: час живёт ссылка в письме, и запрашивают её не сразу */
export const peekNext = () => safePath(read<{ path: string; at: number }>(NEXT, 2 * HOUR)?.path);
/** Забрать сохранённый путь: второй раз он не сработает */
export function takeNext(): string | null {
  const p = peekNext();
  write(NEXT, null);
  return p;
}

/** Письмо со ссылкой отправлено. Хранится в браузере: пока игрок в почте, телефон может выгрузить вкладку */
export interface SentLink {
  email: string;
  at: number;
}
export function rememberSent(email: string): SentLink {
  const v = { email, at: Date.now() };
  write(SENT, v);
  return v;
}
/** Адрес помним сутки (подставить в форму), сама ссылка живёт час */
export const lastSent = () => read<SentLink>(SENT, 24 * HOUR);
export const linkAlive = (s: SentLink | null) => !!s && Date.now() - s.at < HOUR;
export const forgetSent = () => write(SENT, null);

/** Адрес почты из ключа входа; пусто — не прочитался */
export function tokenEmail(token: string): string {
  try {
    const body = atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'));
    return String(JSON.parse(new TextDecoder().decode(Uint8Array.from(body, (c) => c.charCodeAt(0)))).email ?? '').toLowerCase();
  } catch {
    return '';
  }
}
/** Письмо со ссылкой для этого адреса запрашивали в этом браузере */
export const askedHere = (email: string) => !!email && String(lastSent()?.email).trim().toLowerCase() === email;

/** Ссылка, по которой игрока спросили, входить ли. Она одноразовая: перезагрузка страницы с вопросом не должна её сжечь */
export interface LinkKeys {
  email: string;
  access_token: string;
  refresh_token: string;
}
export const holdLink = (v: LinkKeys | null) => write(LINK, v && { ...v, at: Date.now() });
export const heldLink = (): LinkKeys | null => read<LinkKeys & { at: number }>(LINK, HOUR);
