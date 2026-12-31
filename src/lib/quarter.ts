/**
 * Кубок $10 000: клиентская копия правил для подписей и демо-витрины.
 * Деньги считает и начисляет только сервер (миграция 0013: admin_settle_quarter_draw).
 */
import type { QuarterPhase } from './types';
import { t as tt } from '../i18n';
import { plural } from './format';

export const QUARTER_PRIZE_CENTS = 1_000_000;

export function quarterPhase(status: 'scheduled' | 'settled', startsAt: string, endsAt: string, now = Date.now()): QuarterPhase {
  if (status === 'settled') return 'settled';
  if (now < Date.parse(startsAt)) return 'upcoming';
  if (now < Date.parse(endsAt)) return 'active';
  return 'closed';
}

/** Доля = floor(фонд × вес / Σ весов) — как _quarter_share на сервере */
export function quarterShare(pool: number, weight: number, totalWeight: number): number {
  return totalWeight > 0 ? Math.floor((pool * weight) / totalWeight) : 0;
}

/**
 * Доля одного игрока в строке «0 ошибок» или «1 ошибка»: сколько он получит, если квартал закончится сейчас.
 * Строка пуста — считаем, как если бы в ней появился один игрок: иначе сумма долей больше самого фонда.
 */
export const quarterRowShare = (pool: number, weight: number, count: number, totalWeight: number) =>
  quarterShare(pool, weight, count > 0 ? totalWeight : totalWeight + weight);

/** «2 доли» */
export const sharesText = (n: number) => plural(n, [tt('{n} доля', { n }), tt('{n} доли', { n }), tt('{n} долей', { n })]);

/** Доля прошедшего времени квартала, 0…1 */
export function quarterProgress(startsAt: string, endsAt: string, now = Date.now()): number {
  const a = Date.parse(startsAt);
  const b = Date.parse(endsAt);
  return Math.min(1, Math.max(0, (now - a) / Math.max(1, b - a)));
}

/** Квартал, в который попадает дата: [начало, конец) и подпись «Q4 2026». Границы — по UTC, как на сервере */
export function quarterOf(d: Date) {
  const y = d.getUTCFullYear();
  const q = Math.floor(d.getUTCMonth() / 3);
  return { title: `Q${q + 1} ${y}`, starts_at: new Date(Date.UTC(y, q * 3, 1)).toISOString(), ends_at: new Date(Date.UTC(y, q * 3 + 3, 1)).toISOString() };
}
