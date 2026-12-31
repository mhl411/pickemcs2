import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { clockMoved, clockZero, serverNow, syncClock } from '../../lib/stage-phase';
import type { PoolInfo } from '../../lib/types';

/** Банк турнира; заодно сверяем часы: в этом же ответе сервер называет своё время */
export async function loadPool(tournamentId: string): Promise<PoolInfo> {
  const askedAt = Date.now();
  const zero = clockZero();
  const pool = await api.getPool(tournamentId);
  // часы перевели, пока шёл ответ: который час, по нему уже не понять
  if (!clockMoved(zero)) syncClock(pool.now, askedAt);
  return pool;
}

/** Перерисовать экран ровно в момент ближайшего дедлайна, а не когда случится следующее обновление */
export function useLockTick(lockAts: string[]) {
  const [, tick] = useState(0);
  // без списка зависимостей: поправка часов и новый срок от администратора меняют остаток незаметно для React
  useEffect(() => {
    const left = Math.min(...lockAts.map((x) => Date.parse(x) - serverNow()).filter((ms) => ms > 0));
    if (left === Infinity) return;
    // setTimeout дольше ~24,8 суток срабатывает сразу, поэтому ждём не больше суток за раз
    const id = setTimeout(() => tick((x) => x + 1), Math.min(left + 20, 86_400_000));
    return () => clearTimeout(id);
  });
}
