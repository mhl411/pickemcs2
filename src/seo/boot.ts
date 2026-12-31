/**
 * Реальные URL: язык — первый сегмент пути (/ru/…, /en/…, /pt-br/…, /zh-cn/…, /pl/…).
 * Адрес без языка (/, /season, старые ссылки) заменяется на /{язык}/… — язык из сохранённого выбора/браузера.
 * Смена языка в переключателе меняет сегмент в адресе, путь внутри раздела сохраняется.
 */
import { detectLang, onLangUrlChange, setLangSilently, type Lang } from '../i18n';
import { LANG_SLUG, slugToLang, URL_ROUTING } from './config';

const BASE = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');

function splitPath(): { lang: Lang | null; rest: string } {
  const p = location.pathname.startsWith(BASE) ? location.pathname.slice(BASE.length) : location.pathname.replace(/^\//, '');
  const [seg, ...tail] = p.split('/');
  const lang = slugToLang(seg);
  // index.html — тот же адрес: файлы сайта открываются и так
  return { lang, rest: (lang ? tail.join('/') : p).replace(/(^|\/)index\.html$/, '$1') };
}

/**
 * Чем кончился переход по ссылке из письма: ok — вход выполняется, error — код ошибки Supabase.
 * Читаем здесь, до создания клиента Supabase (он разбирает адрес первым), поэтому main.tsx подключает этот файл раньше App.
 * При ошибке адрес сразу становится страницей входа — она всё объяснит.
 */
export const emailLink: { ok: boolean; error: string | null } = { ok: false, error: null };
if (URL_ROUTING && typeof location !== 'undefined') {
  const hash = new URLSearchParams(location.hash.slice(1));
  const query = new URLSearchParams(location.search);
  const { lang, rest } = splitPath();
  emailLink.ok = hash.has('access_token');
  // в строке запроса error бывает и у возврата с оплаты: ссылка из письма всегда ведёт на главную
  emailLink.error = hash.get('error_code') ?? (hash.has('error_description') ? hash.get('error') : null) ?? (rest ? null : query.get('error_code'));
  if (emailLink.error) history.replaceState(null, '', `${BASE}${lang ? `${LANG_SLUG[lang]}/` : ''}login`);
}

export function bootUrlLang() {
  if (!URL_ROUTING) return;
  const { lang, rest } = splitPath();
  const l = lang ?? detectLang();
  setLangSilently(l);
  if (!lang || /\/index\.html$/.test(location.pathname)) history.replaceState(history.state, '', `${BASE}${LANG_SLUG[l]}/${rest}${location.search}${location.hash}`);
  onLangUrlChange((next) => {
    const { rest: r } = splitPath();
    history.replaceState(null, '', `${BASE}${LANG_SLUG[next]}/${r}${location.search}${location.hash}`);
  });
}

/** basename роутера для текущего языка: /pickemcs2/ru */
export function routerBase(l: Lang): string {
  return `${BASE}${LANG_SLUG[l]}`;
}
