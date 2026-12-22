import type { Stage } from '../../lib/types';
import { slotsToPayload, type PlayoffPicks, type SwissSlots } from './model';

/*
 * Черновик прогноза в браузере: сетка не пропадает, если игрок ушёл на вход, на другую вкладку
 * или начал собирать её на главной. Это не прогноз: засчитывается только то, что принял сервер
 * по кнопке «Зафиксировать». После сохранения или сброса черновик удаляется.
 */

const TTL = 7 * 86_400_000;
const keyOf = (stageId: string) => `pickem.draft.${stageId}`;

interface Draft {
  at: number;
  swiss?: SwissSlots;
  playoff?: PlayoffPicks;
}

function read(stageId: string): Draft | null {
  try {
    const raw = localStorage.getItem(keyOf(stageId));
    if (!raw) return null;
    const d = JSON.parse(raw) as Draft;
    if (!d || typeof d.at !== 'number' || Date.now() - d.at > TTL) {
      localStorage.removeItem(keyOf(stageId));
      return null;
    }
    return d;
  } catch {
    return null;
  }
}

function write(stageId: string, d: Omit<Draft, 'at'>) {
  try {
    localStorage.setItem(keyOf(stageId), JSON.stringify({ at: Date.now(), ...d }));
  } catch {
    /* приватный режим — черновик живёт до перезагрузки */
  }
}

export function clearDraft(stageId: string) {
  try {
    localStorage.removeItem(keyOf(stageId));
  } catch {
    /* хранилище недоступно */
  }
}

/** Черновик швейцарки/групп: подходит, только если число слотов совпадает и все команды есть в составе этапа */
export function readSwissDraft(stage: Stage, roster: ReadonlySet<string>): SwissSlots | null {
  const s = read(stage.id)?.swiss;
  if (!s) return null;
  const sizes = [
    [s['3-0'], stage.slots_30],
    [s.advance, stage.slots_adv],
    [s['0-3'], stage.slots_03],
  ] as const;
  if (sizes.some(([list, n]) => !Array.isArray(list) || list.length !== n)) return null;
  const ids = slotsToPayload(s).map((p) => p.team_id);
  return ids.every((id) => roster.has(id)) && new Set(ids).size === ids.length ? s : null;
}

export const writeSwissDraft = (stageId: string, swiss: SwissSlots) => write(stageId, { swiss });

/** Черновик плей-офф: только матчи этого этапа */
export function readPlayoffDraft(stageId: string, matchIds: ReadonlySet<string>): PlayoffPicks | null {
  const p = read(stageId)?.playoff;
  if (!p || typeof p !== 'object') return null;
  return Object.keys(p).every((id) => matchIds.has(id)) ? p : null;
}

export const writePlayoffDraft = (stageId: string, playoff: PlayoffPicks) => write(stageId, { playoff });
