/*
 * Фаза стейджа — зеркало серверной public.stage_phase():
 *   draft → UPCOMING (состав не сформирован), open → OPEN до lock_at,
 *   locked или now() ≥ lock_at → LOCKED, settled → FINISHED.
 * Сервер открывает стейдж только со сформированным составом, поэтому статуса и времени достаточно.
 * Это только витрина: приём прогнозов проверяет сервер (save_stage_picks / триггер таблиц прогнозов).
 */
import type { Stage } from './types';
import { t as tt } from '../i18n';

export type StagePhase = 'upcoming' | 'open' | 'locked' | 'finished';

export function stagePhase(s: Pick<Stage, 'status' | 'lock_at'>, now = Date.now()): StagePhase {
  if (s.status === 'settled') return 'finished';
  if (s.status === 'draft') return 'upcoming';
  if (s.status === 'locked' || now >= Date.parse(s.lock_at)) return 'locked';
  return 'open';
}

/** Стейдж закрыт для правки (всё, кроме OPEN) */
export const stageClosed = (s: Pick<Stage, 'status' | 'lock_at'>) => stagePhase(s) !== 'open';

/** Приём закрыт, матчи идут или закончились: только такие этапы входят в живой счёт */
export const stageStarted = (s: Pick<Stage, 'status' | 'lock_at'>) => ['locked', 'finished'].includes(stagePhase(s));

export const PHASE_META: Record<StagePhase, { label: string; short: string; tone: string }> = {
  upcoming: { get label() { return tt('Ожидает итогов предыдущего этапа'); }, short: 'SOON', tone: 'text-sky border-sky/40 bg-sky/10' },
  open: { get label() { return tt('Приём прогнозов открыт'); }, short: 'OPEN', tone: 'text-emerald border-emerald/40 bg-emerald/10' },
  locked: { get label() { return tt('Прогнозы заморожены, идут матчи'); }, short: 'LOCKED', tone: 'text-red-300 border-ruby/40 bg-ruby/10' },
  finished: { get label() { return tt('Итоги этапа зафиксированы'); }, short: 'FINISHED', tone: 'text-fog border-line-2 bg-white/[0.04]' },
};

/** Компактный остаток до lock_at: «2д 04:12» / «04:12:33» */
export function shortCountdown(lockAt: string, now = Date.now()): string {
  const ms = Math.max(0, Date.parse(lockAt) - now);
  const d = Math.floor(ms / 86_400_000);
  const h = Math.floor(ms / 3_600_000) % 24;
  const m = Math.floor(ms / 60_000) % 60;
  const sec = Math.floor(ms / 1000) % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return d > 0 ? tt('{d}д {h}:{m}', { d, h: p(h), m: p(m) }) : `${p(h)}:${p(m)}:${p(sec)}`;
}
