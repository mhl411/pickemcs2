import type { PoolInfo } from '../lib/types';
import { money, num, plural } from '../lib/format';
import { useShieldMonths } from '../hooks/useShieldMonths';
import { tierLabel, TIER_TONE } from '../lib/tiers';
import { t as tt, tr } from '../i18n';

/** Откуда берётся фонд: сколько игроков внесли взнос и какая часть взносов уходит в призы */
export function poolLine(pool: PoolInfo): string {
  const share = tt('{num}% взносов уходит в призы', { num: num(pool.rtp_bps / 100) });
  return pool.vip_entrants ? `${num(pool.vip_entrants)} ${plural(pool.vip_entrants, [tt('игрок'), tt('игрока'), tt('игроков')])} · ${share}` : share;
}

/** Витрина динамического призового пула. Все цифры приходят из RPC get_tournament_pool. */
export function PrizePool({ pool }: { pool: PoolInfo }) {
  const shieldFrom = useShieldMonths();
  const tiers = pool.tiers ?? [];
  // перенос выключен: всё невыигранное уходит в сезонный фонд
  const carry = pool.carryover_enabled !== false;
  return (
    <section aria-label={tt('Призовой пул')}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <div className="text-[13px] text-mute">{tt('Куш за 0 ошибок')}</div>
          <div className="num mt-1 text-3xl font-bold leading-none text-gold sm:text-[36px]">
            {money(pool.jackpot_cents ?? pool.grand_cents)}
          </div>
          <div className="mt-1 text-[12px] text-mute">{tr('{num}% фонда{v}', { num: num(tiers[0]?.pct ?? 40), v: pool.carryover_cents > 0 && <>{tr(' + перенос {v}', { v: <b className="text-gold">{money(pool.carryover_cents)}</b> })}</> })}</div>
        </div>
        <div className="ml-auto text-right">
          <div className="text-[13px] text-mute">{tt('Призовой фонд')}</div>
          <div className="num mt-1 text-lg font-bold text-white">{money(pool.total_cents)}</div>
          {pool.carryover_cents > 0 && <div className="num text-[12px] text-gold">{tt('с переносом {carryover_cents}', { carryover_cents: money(pool.carryover_cents) })}</div>}
          <div className="text-[12px] text-mute">{poolLine(pool)}</div>
        </div>
      </div>

      <div className="mt-4 flex h-1.5 overflow-hidden rounded-sm bg-ink">
        {tiers.map((t) => (
          <div key={t.errors} style={{ width: `${t.pct}%`, background: TIER_TONE[t.errors] }} />
        ))}
      </div>

      {/* лестница тиров: суммы и победителей считает сервер */}
      <ul className="mt-3 divide-y divide-line">
        {tiers.map((t) => (
          <li key={t.errors} className="flex items-center gap-3 py-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-[2px]" style={{ background: TIER_TONE[t.errors] }} aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="truncate text-sm font-semibold text-white">{tierLabel(t.errors)}</span>
                <span className="num text-[12px] text-mute">{num(t.pct)}%</span>
              </div>
              <div className="text-[12px] leading-snug text-mute">
                {pool.settled
                  ? t.winners
                    ? tt('{winners} побед. · по {share_cents}', { winners: t.winners, share_cents: money(t.share_cents) })
                    : t.moved_to === 'carryover'
                      ? carry ? tt('нет победителей → перенос') : tt('нет победителей → в сезонный фонд')
                      : tt('нет победителей → каскад ниже')
                  : t.errors !== 0 && t.errors !== 4
                    ? tt('делится поровну · без победителей → в следующий тир')
                    : !carry
                      ? tt('делится поровну · без победителей → в сезонный фонд')
                      : t.errors === 0
                        ? tt('делится поровну · без победителя переносится целиком')
                        : tt('делится поровну · без победителей → перенос')}
              </div>
            </div>
            <span className="num shrink-0 text-base font-bold" style={{ color: TIER_TONE[t.errors] }}>
              {money(t.total_cents)}
            </span>
          </li>
        ))}
        <li className="flex items-center gap-3 py-2">
          <span className="h-2.5 w-2.5 shrink-0 rounded-[2px] bg-mute" aria-hidden />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-white">{tierLabel(5)}</div>
            <div className="text-[12px] leading-snug text-mute">{tt('без денег · бонус в сезонный рейтинг × стаж, если заполнены все слоты')}</div>
          </div>
          <span className="num shrink-0 text-base font-bold text-sky">{tr('+{num} очк.', { num: num(pool.five_error_bonus_points ?? 250) })}</span>
        </li>
      </ul>
      <p className="mt-2 text-[12px] leading-relaxed text-mute">
        {carry
          ? tr('Приз тира делится поровну между игроками. Если в тире никого нет, деньги не сгорают — уходят ниже или в куш следующего турнира. <0>«Защита от 1 ошибки»</0> (стаж {n}+ мес.; по рангу на момент последнего сохранения прогноза) поднимает на тир выше.', { n: shieldFrom }, [<b className="text-sky" />])
          : tr('Приз тира делится поровну между игроками. Если в тире никого нет, деньги не сгорают — уходят ниже или в сезонный фонд. <0>«Защита от 1 ошибки»</0> (стаж {n}+ мес.; по рангу на момент последнего сохранения прогноза) поднимает на тир выше.', { n: shieldFrom }, [<b className="text-sky" />])}
      </p>
    </section>
  );
}
