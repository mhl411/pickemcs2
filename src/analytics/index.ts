/**
 * Аналитика и конверсии: GA4 + Google Ads через gtag.js с Google Consent Mode v2.
 *
 * Ключи — только из .env (в коде ничего не зашито):
 *   VITE_GA_ID                      — GA4 Measurement ID (G-XXXXXXX)
 *   VITE_GADS_ID                    — Google Ads ID (AW-XXXXXXXXX)
 *   VITE_GADS_LABEL_SUBMIT_PICKEM   — метка конверсии «прогноз сохранён» (ключевая)
 *   VITE_GADS_LABEL_SIGN_UP         — метка конверсии «регистрация»
 *   VITE_CONSENT_MODE               — basic (по умолчанию: gtag.js грузится только после согласия)
 *                                     | advanced (gtag.js сразу, всё denied → обезличенные пинги для моделирования)
 *
 * Согласие: по умолчанию ad_storage, analytics_storage, ad_user_data, ad_personalization = denied.
 * «Принять все» → granted; «Только необходимые» → остаётся denied, скрипты Google в basic-режиме не грузятся.
 * В dev-режиме каждое событие выводится в консоль.
 */
import { ANALYTICS_ENABLED, readConsent, type ConsentState } from './consent';

type Params = Record<string, string | number | boolean | null | undefined>;
type Gtag = (...args: unknown[]) => void;
declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: Gtag;
  }
}

const env = import.meta.env;
const GA_ID = env.VITE_GA_ID as string | undefined;
const GADS_ID = env.VITE_GADS_ID as string | undefined;
const LABELS: Partial<Record<string, string | undefined>> = {
  submit_pickem: env.VITE_GADS_LABEL_SUBMIT_PICKEM as string | undefined,
  sign_up: env.VITE_GADS_LABEL_SIGN_UP as string | undefined,
};
const MODE = (env.VITE_CONSENT_MODE as string | undefined) === 'advanced' ? 'advanced' : 'basic';
const DEV = !!env.DEV;

let loaded = false;
let configured = false;
/** сейчас отправлять можно: есть согласие или включён режим advanced (обезличенные пинги) */
let allowed = MODE === 'advanced';
/** просмотр страницы, который ещё не ушёл: отправляется сразу после согласия */
let pending: Params | null = null;

function log(kind: string, name: string, params?: Params) {
  if (!DEV) return;
  console.info(`%c[analytics]%c ${kind} %c${name}`, 'color:#F59E0B;font-weight:700', 'color:inherit', 'font-weight:700', params ?? '');
}

function gtag(...args: unknown[]) {
  if (!ANALYTICS_ENABLED || typeof window === 'undefined') return;
  window.dataLayer = window.dataLayer || [];
  // gtag ожидает объект arguments, а не массив
  // eslint-disable-next-line prefer-rest-params
  (window.gtag ??= function () {
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer!.push(arguments);
  })(...args);
}

const toGoogle = (c: ConsentState | null) => {
  const a = c?.analytics ? 'granted' : 'denied';
  const ads = c?.ads ? 'granted' : 'denied';
  return { analytics_storage: a, ad_storage: ads, ad_user_data: ads, ad_personalization: ads };
};

function loadScript() {
  if (loaded || !ANALYTICS_ENABLED) return;
  loaded = true;
  const s = document.createElement('script');
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent((GA_ID || GADS_ID)!)}`;
  document.head.appendChild(s);
}

/** Адрес без #…: после входа по ссылке из письма там ключи доступа к аккаунту — в Google они попасть не должны */
const pageUrl = () => location.origin + location.pathname + location.search;

function configure() {
  if (configured || !ANALYTICS_ENABLED) return;
  configured = true;
  gtag('js', new Date());
  gtag('set', { page_location: pageUrl() });
  // просмотры страниц шлём сами при смене маршрута (SPA), без автоматического page_view
  if (GA_ID) gtag('config', GA_ID, { send_page_view: false });
  if (GADS_ID) gtag('config', GADS_ID);
}

/** Вызывается один раз до рендера: значения по умолчанию Consent Mode v2 = denied */
export function initAnalytics() {
  const c = readConsent();
  log('consent', 'default', toGoogle(null));
  if (!ANALYTICS_ENABLED) return;
  gtag('consent', 'default', { ...toGoogle(null), functionality_storage: 'granted', security_storage: 'granted', wait_for_update: 500 });
  gtag('set', 'ads_data_redaction', true);
  if (c) gtag('consent', 'update', toGoogle(c));
  allow(c);
}

function allow(c: ConsentState | null) {
  allowed = MODE === 'advanced' || !!(c?.analytics || c?.ads);
  if (!allowed) return;
  configure();
  loadScript();
}

/** Выбор в плашке cookie → обновление Consent Mode (и загрузка gtag.js, если что-то разрешено) */
export function applyConsent(c: ConsentState) {
  log('consent', 'update', toGoogle(c));
  if (!ANALYTICS_ENABLED) return;
  gtag('consent', 'update', toGoogle(c));
  gtag('set', 'ads_data_redaction', !c.ads);
  allow(c);
  if (allowed && pending) sendPageView(pending);
}

/** Событие GA4 (+ конверсия Google Ads, если для события задана метка) */
export function track(name: string, params: Params = {}) {
  log('event', name, params);
  if (!allowed || !configured) return; // без согласия (и после его отзыва) в basic-режиме ничего не уходит
  gtag('event', name, params);
  const label = LABELS[name];
  if (GADS_ID && label) gtag('event', 'conversion', { send_to: `${GADS_ID}/${label}`, ...(params.value != null ? { value: params.value, currency: 'USD' } : {}) });
}

/** Просмотр страницы SPA */
export function trackPageView(path: string, title: string, language: string) {
  log('page_view', path, { title, language });
  if (!GA_ID) return;
  pending = { page_location: pageUrl(), page_path: path, page_title: title, language };
  if (allowed && configured) sendPageView(pending);
}

function sendPageView(p: Params) {
  pending = null;
  gtag('set', { page_location: p.page_location });
  gtag('event', 'page_view', p);
}
