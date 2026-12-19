/** Согласие на cookie: хранится в localStorage, версия — чтобы переспросить при изменении политики */
export interface ConsentState {
  v: 1;
  /** аналитика (GA4) */
  analytics: boolean;
  /** реклама (Google Ads: ad_storage, ad_user_data, ad_personalization) */
  ads: boolean;
  ts: string;
}

const KEY = 'pickem.consent';

export function readConsent(): ConsentState | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as ConsentState;
    return c && c.v === 1 ? c : null;
  } catch {
    return null;
  }
}

export function writeConsent(analytics: boolean, ads: boolean): ConsentState {
  const c: ConsentState = { v: 1, analytics, ads, ts: new Date().toISOString() };
  try {
    localStorage.setItem(KEY, JSON.stringify(c));
  } catch {
    /* приватный режим — выбор действует до перезагрузки */
  }
  window.dispatchEvent(new CustomEvent('pickem:consent-saved'));
  return c;
}

/** Открыть плашку заново (ссылка «Настройки cookie» в футере) */
export function openConsentSettings() {
  window.dispatchEvent(new CustomEvent('pickem:consent'));
}
