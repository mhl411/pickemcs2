/*
 * Лестница ошибок 0–5. Сервер считает выплаты сам (public._tier_distribution);
 * здесь — только подписи и копия формулы для демо-витрины без сервера.
 */
import type { PoolTier } from './types';
import { t as tt } from '../i18n';
import { plural } from './format';

export const DEFAULT_TIER_PCTS = [40, 25, 17, 13, 5];

/** «3 ошибки»: подпись тира 0–5 и любого большего числа (переводится при каждом вызове — язык можно сменить на лету) */
export function tierLabel(i: number): string {
  return [tt('0 ошибок'), tt('1 ошибка'), tt('2 ошибки'), tt('3 ошибки'), tt('4 ошибки'), tt('5 ошибок')][i] ?? `${i} ${plural(i, [tt('ошибка'), tt('ошибки'), tt('ошибок')])}`;
}

export const TIER_TONE = ['#F59E0B', '#10B981', '#34D399', '#60A5FA', '#A78BFA', '#7d8899'] as const;

/** Подпись тира по числу ошибок после щита */
export function errorTierLabel(errors: number | null | undefined): string {
  return errors == null ? '—' : tierLabel(errors);
}

/** pool из entry_scores → подпись (tier0…tier4, старые grand/master) */
export function poolLabel(pool: string | null | undefined): string | null {
  if (!pool) return null;
  if (pool === 'grand') return tt('Тир 0 ошибок');
  if (pool === 'master') return tt('Тир 1 ошибка');
  const k = Number(pool.replace('tier', ''));
  return Number.isFinite(k) ? tt('Тир {v}', { v: tierLabel(k) }) : pool;
}

/** Демо-копия серверного _tier_distribution (до расчёта: по одному «победителю» в тире, без каскада) */
export function tierDistribution(pool: number, carryIn: number, pcts: number[], counts = [1, 1, 1, 1, 1]) {
  const tiers: PoolTier[] = [];
  let cascade = 0;
  let carry = 0;
  let paid = 0;
  let bases = 0;
  for (let k = 0; k < 5; k++) {
    const base = Math.floor((pool * (pcts[k] ?? 0)) / 100);
    bases += base;
    const total = base + (k === 0 ? carryIn : cascade);
    const n = counts[k] ?? 0;
    let share = 0;
    let p = 0;
    let moved = 0;
    if (n > 0) {
      share = Math.floor(total / n);
      p = share * n;
      carry += total - p;
      if (k > 0) cascade = 0;
    } else if (k === 0 || k === 4) {
      carry += total;
      moved = total;
      if (k === 4) cascade = 0;
    } else {
      cascade = total;
      moved = total;
    }
    paid += p;
    tiers.push({
      errors: k, pct: pcts[k] ?? 0, base_cents: base, incoming_cents: total - base, total_cents: total, winners: n,
      share_cents: share, paid_cents: p, moved_cents: moved, moved_to: n > 0 ? null : k === 0 || k === 4 ? 'carryover' : `tier${k + 1}`,
    });
  }
  return { tiers, paid_cents: paid, carryover_out_cents: carry, remainder_cents: pool - bases };
}
