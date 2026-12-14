/**
 * Кубок $10 000: клиентская копия правил для подписей и демо-витрины.
 * Деньги считает и начисляет только сервер (миграция 0013: admin_settle_quarter_draw).
 */
import type { QuarterPhase } from './types';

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

/** Доля прошедшего времени квартала, 0…1 */
export function quarterProgress(startsAt: string, endsAt: string, now = Date.now()): number {
  const a = Date.parse(startsAt);
  const b = Date.parse(endsAt);
  return Math.min(1, Math.max(0, (now - a) / Math.max(1, b - a)));
}

/** Квартал, в который попадает дата: [начало, конец) и подпись «Q4 2026» */
export function quarterOf(d: Date) {
  const q = Math.floor(d.getMonth() / 3);
  const start = new Date(d.getFullYear(), q * 3, 1);
  const end = new Date(d.getFullYear(), q * 3 + 3, 1);
  return { title: `Q${q + 1} ${d.getFullYear()}`, starts_at: start.toISOString(), ends_at: end.toISOString() };
}
