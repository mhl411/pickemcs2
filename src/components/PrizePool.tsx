import { animate, motion, useMotionValue, useTransform } from 'framer-motion';
import { useEffect } from 'react';
import type { PoolInfo } from '../lib/types';
import { money, num } from '../lib/format';
import { tierLabel, TIER_TONE } from '../lib/tiers';
import { t as tt, tr } from '../i18n';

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
  const tiers = pool.tiers ?? [];
  return (
    <section className="panel tac-corners p-5" aria-label={tt('Призовой пул')}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <div className="label text-gold">{tt('Куш за 0 ошибок')}</div>
          <div className="num mt-1 text-3xl font-bold leading-none text-gold sm:text-[36px]">
            <AnimatedMoney cents={pool.jackpot_cents ?? pool.grand_cents} />
          </div>
          <div className="mt-1 text-[11px] text-mute">{tr('{num}% банка{v}', { num: num(tiers[0]?.pct ?? 40), v: pool.carryover_cents > 0 && <>{tr(' + перенос {v}', { v: <b className="text-gold">{money(pool.carryover_cents)}</b> })}</> })}</div>
        </div>
        <div className="ml-auto text-right">
          <div className="label">{tt('Банк турнира')}</div>
          <div className="num mt-1 text-lg font-bold text-white">{money(pool.tier_pool_cents ?? pool.total_cents - pool.carryover_cents)}</div>
          <div className="num text-[11px] text-mute">{tr('{vip_entrants} игроков · {num}% — игрокам', { vip_entrants: num(pool.vip_entrants), num: num(pool.rtp_bps / 100) })}</div>
        </div>
      </div>

      <div className="mt-4 flex h-1.5 overflow-hidden rounded-sm bg-ink">
        {tiers.map((t) => (
          <motion.div key={t.errors} initial={{ width: 0 }} animate={{ width: `${t.pct}%` }} transition={{ duration: 0.9, ease: 'easeOut' }} style={{ background: TIER_TONE[t.errors] }} />
        ))}
      </div>

      {/* лестница тиров: суммы и победителей считает сервер */}
      <ul className="mt-3 divide-y divide-line">
        {tiers.map((t) => (
          <li key={t.errors} className="flex items-center gap-3 py-2">
            <span className="h-6 w-0.5 shrink-0" style={{ background: TIER_TONE[t.errors] }} aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="truncate text-sm font-semibold text-white">{tierLabel(t.errors)}</span>
                <span className="num text-[11px] text-mute">{num(t.pct)}%</span>
              </div>
              <div className="truncate text-[11px] text-mute">
                {pool.settled
                  ? t.winners
                    ? tt('{winners} побед. · по {share_cents}', { winners: t.winners, share_cents: money(t.share_cents) })
                    : t.moved_to === 'carryover'
                      ? tt('нет победителей → перенос')
                      : tt('нет победителей → каскад ниже')
                  : t.errors === 0
                    ? tt('делится поровну · без победителя переносится целиком')
                    : t.errors === 4
                      ? tt('делится поровну · без победителей → перенос')
                      : tt('делится поровну · без победителей → в следующий тир')}
              </div>
            </div>
            <span className="num shrink-0 text-base font-bold" style={{ color: TIER_TONE[t.errors] }}>
              {money(t.total_cents)}
            </span>
          </li>
        ))}
        <li className="flex items-center gap-3 py-2">
          <span className="h-6 w-0.5 shrink-0 bg-[#7d8899]" aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-white">{tierLabel(5)}</div>
            <div className="truncate text-[11px] text-mute">{tt('без денег · бонус в сезонный рейтинг × стаж')}</div>
          </div>
          <span className="num shrink-0 text-base font-bold text-sky">{tr('+{num} очк.', { num: num(pool.five_error_bonus_points ?? 250) })}</span>
        </li>
      </ul>
      <p className="mt-2 text-[11px] leading-relaxed text-mute">{tr('Приз тира делится поровну между игроками. Если в тире никого нет, деньги не сгорают — уходят ниже или в куш следующего турнира. <0>«Защита от 1 ошибки»</0> (стаж 4+ мес.) поднимает на тир выше.', {}, [<b className="text-sky" />])}</p>
    </section>
  );
}
