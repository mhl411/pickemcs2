/*
 * Общие места сезона (миграция 0025): равные очки и число верных слотов — одно место на всех,
 * деньги всех занятых мест делятся поровну. До этой миграции общих мест не бывает, и всё сводится к одному игроку.
 */

/** Сколько игроков делят место. 0 — неизвестно: список обрезан по limit, за его краем могут быть ещё равные */
export function tiedAt(rows: { rank: number }[], limit: number): (rank: number) => number {
  const n = new Map<number, number>();
  for (const r of rows) n.set(r.rank, (n.get(r.rank) ?? 0) + 1);
  if (rows.length >= limit) n.set(rows[rows.length - 1].rank, 0);
  return (rank) => n.get(rank) ?? 0;
}

/** «4» или «4–6», если место общее */
export const placeText = (rank: number, tied: number) => (tied > 1 ? `${rank}–${rank + tied - 1}` : String(rank));

/** Сколько получит каждый из tied игроков на этом месте, центы — как в settle_season. null — место не призовое */
export function seasonShare(fund: number, table: number[], rank: number, tied = 1): number | null {
  if (rank > table.length || tied < 1) return null;
  const pct = table.slice(rank - 1, rank - 1 + tied).reduce((s, x) => s + x, 0);
  // добавка гасит хвост двоичных дробей: в базе расчёт идёт в точных десятичных
  return Math.floor((fund * pct) / 100 / tied + 1e-6);
}
