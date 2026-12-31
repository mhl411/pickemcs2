import { getLocale, pluralIndex } from '../i18n';
import { URL_ROUTING } from '../seo/config';

export function money(cents: number | null | undefined, currency = 'USD'): string {
  const v = (cents ?? 0) / 100;
  return new Intl.NumberFormat(getLocale(), { style: 'currency', currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: v % 1 === 0 ? 0 : 2 }).format(v);
}

export function num(v: number | null | undefined, digits = 0): string {
  return new Intl.NumberFormat(getLocale(), { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(v ?? 0);
}

/** Русская дата кончается на « г.»: внутри фразы получались две точки подряд */
const clean = (s: string) => s.replace(/\s?г\.(?=$|,)/, '');

/** Год — только если он не текущий */
export function dateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const year = d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
  return clean(new Intl.DateTimeFormat(getLocale(), { day: '2-digit', month: 'short', year, hour: '2-digit', minute: '2-digit' }).format(d));
}

export function dateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  // «2027-02-05» без времени — полночь по Гринвичу: западнее неё это ещё вчера
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00` : iso);
  return clean(new Intl.DateTimeFormat(getLocale(), { day: '2-digit', month: 'short', year: 'numeric' }).format(d));
}

/** ISO → значение для <input type="datetime-local"> в локальной зоне */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Значение поля → ISO; null — пусто, набрано не до конца или год не похож на настоящий */
export function fromLocalInput(v: string): string | null {
  const d = new Date(v);
  const year = d.getFullYear();
  return year >= 2020 && year <= 2099 ? d.toISOString() : null;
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

/** Подтверждение действия. Без вопроса — только в сборке для песочниц: там window.confirm заблокирован. Обычный сайт спрашивает и во фрейме */
export const ask = (message: string): boolean => !URL_ROUTING || window.confirm(message);
