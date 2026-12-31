/*
 * Фаза стейджа — зеркало серверной public.stage_phase():
 *   draft → UPCOMING (состав не сформирован), open → OPEN до lock_at,
 *   locked или now() ≥ lock_at → LOCKED, settled → FINISHED.
 * Сервер открывает стейдж только со сформированным составом, поэтому статуса и времени достаточно.
 * Это только витрина: приём прогнозов проверяет сервер (save_stage_picks / триггер таблиц прогнозов).
 */
import type { BonusQuestion, Stage } from './types';
import { t as tt } from '../i18n';

let shift = 0;
let synced = false;
/** Часы устройства без времени работы страницы: число меняется, когда часы перевели или устройство спало */
export const clockZero = () => Date.now() - performance.now();
export const clockMoved = (since: number) => Math.abs(clockZero() - since) > 5000;
let zero = 0;
/** Сейчас по часам сервера: приём закрывает он, а часы на устройстве бывают сбиты */
export const serverNow = () => Date.now() + shift;
/** Сервер называл своё время, и часы устройства с тех пор не переводили. База без миграции 0025 не называет его никогда */
export const clockSynced = () => synced && !clockMoved(zero);

/**
 * Сверить часы: now — время сервера из ответа (PoolInfo.now), askedAt — когда ушёл запрос.
 * Сервер назвал время где-то между askedAt и gotAt: пока поправка этому не противоречит, таймер не дёргаем.
 */
export function syncClock(now: string | undefined, askedAt: number, gotAt = Date.now()) {
  const at = Date.parse(now ?? '');
  if (Number.isNaN(at)) return;
  synced = true;
  zero = clockZero();
  if (shift < at - gotAt || shift > at - askedAt) shift = at - (askedAt + gotAt) / 2;
}
export type StagePhase = 'upcoming' | 'open' | 'locked' | 'finished';

export function stagePhase(s: Pick<Stage, 'status' | 'lock_at'>, now = serverNow()): StagePhase {
  if (s.status === 'settled') return 'finished';
  if (s.status === 'draft') return 'upcoming';
  if (s.status === 'locked' || now >= Date.parse(s.lock_at)) return 'locked';
  return 'open';
}

/**
 * Можно ли уже сказать «приём закрыт, несохранённое не засчитано».
 * wait — срок вышел, но прогноз спрашивали раньше (asked): последнее сохранение могло дойти, надо спросить ещё раз; или часы
 *   устройства с тех пор перевели, и срок, может быть, не вышел;
 * maybe — так считают только часы устройства, а сервер своего времени не называл: верить им, но ничего не удалять;
 * closed — наверняка. said — об этом говорит статус, а не время.
 */
export type Gate = 'open' | 'wait' | 'maybe' | 'closed';
export function deadlineGate(lockAt: string, said: boolean, asked?: number): Gate {
  const at = Date.parse(lockAt);
  if (said) return 'closed';
  if (serverNow() < at) return 'open';
  if (asked !== undefined && (asked + shift < at || synced !== clockSynced())) return 'wait';
  return synced && asked !== undefined ? 'closed' : 'maybe';
}

/** Стейдж закрыт для правки (всё, кроме OPEN) */
export const stageClosed = (s: Pick<Stage, 'status' | 'lock_at'>) => stagePhase(s) !== 'open';

/** Приём закрыт, матчи идут или закончились: только такие этапы входят в живой счёт */
export const stageStarted = (s: Pick<Stage, 'status' | 'lock_at'>) => ['locked', 'finished'].includes(stagePhase(s));

/** Этап, с которым сейчас работает игрок: открытый → последний начавшийся → первый */
export const currentStage = <T extends Pick<Stage, 'status' | 'lock_at'>>(stages: T[]): T | undefined =>
  stages.find((s) => stagePhase(s) === 'open') ?? [...stages].reverse().find((s) => stagePhase(s) !== 'upcoming') ?? stages[0];

/** На вопрос ещё можно ответить: не отменён, срок не вышел и верный ответ не внесён */
export const questionOpen = (q: Pick<BonusQuestion, 'lock_at' | 'is_void' | 'correct_option_id'>) =>
  !q.is_void && !q.correct_option_id && serverNow() < Date.parse(q.lock_at);

export const PHASE_META: Record<StagePhase, { label: string; short: string; tone: string }> = {
  upcoming: { get label() { return tt('Ожидает итогов предыдущего этапа'); }, short: 'SOON', tone: 'text-sky border-sky/40 bg-sky/10' },
  open: { get label() { return tt('Приём прогнозов открыт'); }, short: 'OPEN', tone: 'text-emerald border-emerald/40 bg-emerald/10' },
  locked: { get label() { return tt('Прогнозы заморожены, идут матчи'); }, short: 'LOCKED', tone: 'text-red-300 border-ruby/40 bg-ruby/10' },
  finished: { get label() { return tt('Итоги этапа зафиксированы'); }, short: 'FINISHED', tone: 'text-fog border-line-2 bg-white/[0.04]' },
};

/** Подпись фазы для игрока: перед первым этапом нет предыдущего, он ждёт только состав */
export const phaseLabel = (p: StagePhase, first: boolean) => (p === 'upcoming' && first ? tt('Приём откроется, когда объявят состав') : PHASE_META[p].label);

/** Компактный остаток до lock_at: «2д 04:12» / «04:12:33» */
export function shortCountdown(lockAt: string, now = serverNow()): string {
  const ms = Math.max(0, Date.parse(lockAt) - now);
  const d = Math.floor(ms / 86_400_000);
  const h = Math.floor(ms / 3_600_000) % 24;
  const m = Math.floor(ms / 60_000) % 60;
  const sec = Math.floor(ms / 1000) % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return d > 0 ? tt('{d}д {h}:{m}', { d, h: p(h), m: p(m) }) : `${p(h)}:${p(m)}:${p(sec)}`;
}
