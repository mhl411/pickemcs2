import { animate, motion, useMotionValue, useTransform } from 'framer-motion';
import { useEffect } from 'react';
import type { PoolInfo } from '../lib/types';
import { money, num } from '../lib/format';

function AnimatedMoney({ cents }: { cents: number }) {
  const mv = useMotionValue(0);
  const text = useTransform(mv, (v) => money(Math.round(v)));
  useEffect(() => {
    const ctl = animate(mv, cents, { duration: 1.2, ease: [0.16, 1, 0.3, 1] });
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
    { name: 'Сезонный фонд', sub: 'топ сезонной таблицы', cents: pool.season_share_cents, pct: seasonPct, color: '#60A5FA', winners: null },
  ];

  return (
    <section className="panel tac-corners p-5" aria-label="Призовой пул">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="label text-gold">Prize pool</div>
          <div className="num mt-1 text-4xl font-bold leading-none text-white sm:text-[44px]">
            <AnimatedMoney cents={pool.total_cents} />
          </div>
        </div>
        <div className="text-right">
          <div className="label">VIP-участников</div>
          <div className="num mt-1 text-xl font-bold text-fog">{num(pool.vip_entrants)}</div>
        </div>
      </div>

      {/* формула банка: всё считает сервер, здесь только витрина */}
      <dl className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded border border-line bg-line text-xs">
        {[
          ['VIP-участники', `${num(pool.vip_entrants)} × ${money(pool.entry_contribution_cents)}`, 'text-fog'],
          ['Контур', money(pool.gross_cents), 'text-fog'],
          [`RTP ${num(pool.rtp_bps / 100)}%`, money(pool.total_cents - pool.carryover_cents), 'text-emerald'],
          ['Перенос', `+${money(pool.carryover_cents)}`, 'text-sky'],
        ].map(([k, v, c]) => (
          <div key={k} className="bg-carbon px-3 py-2">
            <dt className="text-mute">{k}</dt>
            <dd className={`num mt-0.5 font-bold ${c}`}>{v}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-4 flex h-1.5 overflow-hidden rounded-sm bg-ink">
        {rows.map((r) => (
          <motion.div key={r.name} initial={{ width: 0 }} animate={{ width: `${r.pct}%` }} transition={{ duration: 0.9, ease: 'easeOut' }} style={{ background: r.color }} />
        ))}
      </div>

      <ul className="mt-3 divide-y divide-line">
        {rows.map((r) => (
          <li key={r.name} className="flex items-center gap-3 py-2.5">
            <span className="h-7 w-0.5 shrink-0" style={{ background: r.color }} aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="truncate text-sm font-semibold text-white">{r.name}</span>
                <span className="num text-[11px] text-mute">{num(r.pct)}%</span>
              </div>
              <div className="truncate text-[11px] text-mute">
                {r.sub}
                {pool.settled && r.winners != null && <span className="text-fog"> · победителей: {r.winners}</span>}
              </div>
            </div>
            <span className="num shrink-0 text-base font-bold" style={{ color: r.color }}>
              {money(r.cents)}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] leading-relaxed text-mute">
        Банк = floor(VIP-участники × вклад × RTP) + перенос. Тиры делятся поровну с округлением вниз — выплаты никогда не превышают банк. Если в тире нет
        победителей, его доля {pool.carryover_enabled ? 'переносится в следующий турнир' : 'уходит в сезонный фонд'}. Расчёт выполняется только на сервере.
      </p>
    </section>
  );
}
