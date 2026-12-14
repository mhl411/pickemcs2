import { getLocale, pluralIndex } from '../i18n';

export function money(cents: number | null | undefined, currency = 'USD'): string {
  const v = (cents ?? 0) / 100;
  return new Intl.NumberFormat(getLocale(), { style: 'currency', currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: v % 1 === 0 ? 0 : 2 }).format(v);
}

export function num(v: number | null | undefined, digits = 0): string {
  return new Intl.NumberFormat(getLocale(), { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(v ?? 0);
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat(getLocale(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

export function dateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat(getLocale(), { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(iso));
}

/** ISO → значение для <input type="datetime-local"> в локальной зоне */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(v: string): string {
  return new Date(v).toISOString();
}

export function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** forms — уже переведённые [одна, несколько, много]; правило выбора формы — по текущему языку */
export function plural(n: number, forms: [string, string, string]): string {
  return forms[pluralIndex(n)];
}

/** Подтверждение действия. В песочницах, где window.confirm заблокирован, считаем ответ положительным. */
export function ask(message: string): boolean {
  try {
    if (window.self !== window.top) return true;
    return window.confirm(message);
  } catch {
    return true;
  }
}
