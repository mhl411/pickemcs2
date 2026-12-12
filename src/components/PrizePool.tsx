import { animate, motion, useMotionValue, useTransform } from 'framer-motion';
import { useEffect } from 'react';
import type { PoolInfo } from '../lib/types';
import { money, num } from '../lib/format';

function AnimatedMoney({ cents }: { cents: number }) {
  const mv = useMotionValue(0);
  const text = useTransform(mv, (v) => money(Math.round(v)));
  useEffect(() => {
    const ctl = animate(mv, cents, { duration: 1.4, ease: [0.16, 1, 0.3, 1] });
    return () => ctl.stop();
  }, [cents, mv]);
  return <motion.span>{text}</motion.span>;
}

/** Витрина динамического призового пула. Все цифры приходят из RPC get_tournament_pool. */
export function PrizePool({ pool }: { pool: PoolInfo }) {
  const seasonPct = Math.max(0, 100 - pool.grand_pct - pool.master_pct);
  const rows = [
    { name: 'Grand Pick’Em Pool', sub: 'идеальная сетка · 0 ошибок', cents: pool.grand_cents, pct: pool.grand_pct, color: '#F59E0B', winners: pool.grand_winners },
    { name: 'Master Pool', sub: 'ровно 1 ошибка', cents: pool.master_cents, pct: pool.master_pct, color: '#10B981', winners: pool.master_winners },
    { name: 'В сезонный фонд', sub: 'топ сезонной таблицы', cents: pool.season_share_cents, pct: seasonPct, color: '#38BDF8', winners: null },
  ];

  return (
    <div className="panel tac-corners overflow-hidden p-5 sm:p-6">
      <div className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full bg-gold/15 blur-3xl" aria-hidden />
      <div className="relative flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="label text-gold/80">Призовой пул турнира</div>
          <div className="mt-1 bg-gradient-to-b from-amber-200 via-gold to-ember bg-clip-text font-display text-4xl tabular-nums text-transparent sm:text-5xl">
            <AnimatedMoney cents={pool.total_cents} />
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-mute">
            <span>
              Базовый фонд <b className="text-fog">{money(pool.base_cents)}</b>
            </span>
            <span>
              + отчисления подписок <b className="text-emerald">{money(pool.contributions_cents)}</b>
            </span>
          </div>
        </div>
        <div className="text-right">
          <div className="label">Участников</div>
          <div className="font-display text-2xl tabular-nums text-white">{num(pool.entries)}</div>
        </div>
      </div>

      <div className="relative mt-5 flex h-2 overflow-hidden rounded-full bg-ink">
        {rows.map((r) => (
          <motion.div
            key={r.name}
            initial={{ width: 0 }}
            animate={{ width: `${r.pct}%` }}
            transition={{ duration: 1, ease: 'easeOut' }}
            style={{ background: r.color }}
          />
        ))}
      </div>

      <div className="relative mt-4 grid gap-2 sm:grid-cols-3">
        {rows.map((r) => (
          <div key={r.name} className="rounded-xl border border-line bg-ink/60 px-3 py-2.5">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full" style={{ background: r.color }} />
              <span className="truncate text-sm font-bold text-white">{r.name}</span>
              <span className="ml-auto font-mono text-[11px] text-mute">{num(r.pct)}%</span>
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="text-[11px] text-mute">{r.sub}</span>
              <span className="font-display text-base tabular-nums" style={{ color: r.color }}>
                {money(r.cents)}
              </span>
            </div>
            {pool.settled && r.winners != null && (
              <div className="mt-1 text-[11px] text-fog">
                Победителей: <b>{r.winners}</b>
                {r.winners > 0 && <> · по {money(Math.floor(r.cents / r.winners))}</>}
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="relative mt-3 text-[11px] leading-relaxed text-mute">
        Пулы делятся поровну между участниками с активной Клубной подпиской. Нераспределённый остаток переходит в сезонный фонд.
        Расчёт выполняется только на сервере.
      </p>
    </div>
  );
}
