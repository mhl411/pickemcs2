/** SEO-конфиг: языковые сегменты URL, hreflang и локали Open Graph для 5 языков проекта */
import type { Lang } from '../i18n';

export const BRAND = "CS2 Pick'Em Club";

/** Сегмент URL: /ru/…, /en/…, /pt-br/…, /zh-cn/…, /pl/… */
export const LANG_SLUG: Record<Lang, string> = { ru: 'ru', en: 'en', 'pt-BR': 'pt-br', 'zh-CN': 'zh-cn', pl: 'pl' };
export const HREFLANG: Record<Lang, string> = { ru: 'ru', en: 'en', 'pt-BR': 'pt-BR', 'zh-CN': 'zh-CN', pl: 'pl' };
export const OG_LOCALE: Record<Lang, string> = { ru: 'ru_RU', en: 'en_US', 'pt-BR': 'pt_BR', 'zh-CN': 'zh_CN', pl: 'pl_PL' };
export const ALL_LANGS = Object.keys(LANG_SLUG) as Lang[];
/** x-default — английская версия (международная аудитория CS2) */
export const DEFAULT_LANG: Lang = 'en';

export function slugToLang(seg: string | undefined | null): Lang | null {
  const s = (seg ?? '').toLowerCase();
  return (ALL_LANGS.find((l) => LANG_SLUG[l] === s) as Lang | undefined) ?? null;
}

/** Абсолютный адрес сайта без завершающего «/»: VITE_SITE_URL при сборке или текущий origin + base */
export function siteUrl(): string {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const fromEnv = env?.VITE_SITE_URL;
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  if (typeof location !== 'undefined') return (location.origin + (env?.BASE_URL ?? '/')).replace(/\/+$/, '');
  return '';
}

/** Реальные URL (BrowserRouter) или песочница без адресной строки (MemoryRouter) */
export const URL_ROUTING = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_ROUTER !== 'memory';
