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
  return lang ? { lang, rest: tail.join('/') } : { lang: null, rest: p };
}

export function bootUrlLang() {
  if (!URL_ROUTING) return;
  const { lang, rest } = splitPath();
  if (lang) setLangSilently(lang);
  else {
    const l = detectLang();
    setLangSilently(l);
    history.replaceState(history.state, '', `${BASE}${LANG_SLUG[l]}/${rest}${location.search}${location.hash}`);
  }
  onLangUrlChange((l) => {
    const { rest: r } = splitPath();
    history.replaceState(null, '', `${BASE}${LANG_SLUG[l]}/${r}${location.search}${location.hash}`);
  });
}

/** basename роутера для текущего языка: /pickemcs2/ru */
export function routerBase(l: Lang): string {
  return `${BASE}${LANG_SLUG[l]}`;
}
