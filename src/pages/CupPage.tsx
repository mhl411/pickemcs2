import clsx from 'clsx';
import { useSeo } from '../seo/useSeo';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Glyph } from '../components/icons';
import { Empty, LoadError, Loader } from '../components/ui';
import { dateShort, money, plural } from '../lib/format';
import { quarterProgress, quarterRowShare, sharesText } from '../lib/quarter';
import { tierLabel } from '../lib/tiers';
import type { QuarterDraw, QuarterInfo, QuarterMe, QuarterPhase } from '../lib/types';
import { t as tt, tr } from '../i18n';

/** Тикающее «сейчас» для обратного отсчёта */
function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

const PHASE_TONE: Record<QuarterPhase, string> = { upcoming: 'text-sky', active: 'text-emerald', closed: 'text-gold', settled: 'text-fog' };

/** Границы квартала — полночь по UTC: в поясе игрока это соседний день, поэтому день берём из середины суток */
const day = (iso: string, hours: number) => dateShort(new Date(Date.parse(iso) + hours * 3_600_000).toISOString().slice(0, 10));
const firstDay = (iso: string) => day(iso, 12);
const lastDay = (iso: string) => day(iso, -12);

/** Личный статус: хватает ли подписки до последнего дня квартала */
interface Mine extends QuarterMe {
  covered: boolean;
}

export function CupPage() {
  useSeo({ kind: 'cup' });
  const { session, club } = useApp();
  const info = useAsync(() => api.getQuarterDraw(), [session?.userId]);
  const tiers = useAsync(() => api.listTiers(), []);

  if (!info.data) return info.error ? <LoadError error={info.error} retry={info.reload} title={tt('Не удалось загрузить Кубок')} /> : <Loader />;
  const d = info.data.draw;
  if (!d) return <Empty title={tt('Кубок ещё не объявлен')}>{tt('Новый квартал появится здесь, как только его объявят.')}</Empty>;

  const raw = info.data.me;
  // база до миграции 0025 не говорит, хватит ли подписки до финала: сравниваем с концом оплаченного периода сами
  const paidUntil = raw?.paid_until ?? club?.period_end ?? null;
  const me: Mine | null = raw && { ...raw, paid_until: paidUntil, covered: raw.covered ?? (raw.is_vip && (!paidUntil || Date.parse(paidUntil) >= Date.parse(d.ends_at))) };
  const shieldFrom = tiers.data?.filter((t) => t.shields_per_season > 0).map((t) => t.min_months).sort((x, y) => x - y)[0];

  return (
    <div className="pb-20 lg:pb-12 lg:pt-2">
      <div className="grid gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,1fr)_400px] lg:grid-rows-[auto_1fr] lg:gap-y-14">
        <Hero d={d} onEnd={info.reload} />
        <div className="max-lg:contents lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <Contenders d={d} me={me} />
          <div className="min-w-0 max-lg:order-last lg:mt-10">
            <Rules d={d} />
            <LastDraw last={info.data.last} award={d.status === 'settled' ? null : (me?.award_cents ?? null)} />
          </div>
        </div>
        <Checklist me={me} signedIn={!!session} d={d} shieldFrom={shieldFrom} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- фонд и срок квартала
function Hero({ d, onEnd }: { d: QuarterDraw; onEnd: () => unknown }) {
  const now = useNow();
  const counting = d.phase === 'upcoming' || d.phase === 'active';
  const target = d.phase === 'upcoming' ? d.starts_at : d.ends_at;
  const left = Math.max(0, Date.parse(target) - now);
  const p = quarterProgress(d.starts_at, d.ends_at, now);

  // отсчёт дошёл до нуля: перечитываем квартал один раз, с запасом на разницу часов
  const over = counting && left === 0;
  const end = useRef(onEnd);
  end.current = onEnd;
  useEffect(() => {
    if (!over) return;
    const t = setTimeout(() => end.current(), 3000);
    return () => clearTimeout(t);
  }, [over, target]);

  return (
    <section className="min-w-0">
      <h1 className="font-display text-[22px] leading-tight text-white lg:text-[30px]">{tt('Кубок {prize} · {title}', { prize: money(d.prize_cents), title: d.title })}</h1>
      <div className="mt-4 flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span className="num font-display text-[64px] font-bold leading-[0.95] text-gold sm:text-[96px] xl:text-[128px]">{money(d.pool_cents)}</span>
        {d.carryover_in_cents > 0 && <span className="num text-[14px] text-fog">{tr('вкл. перенос {v}', { v: money(d.carryover_in_cents) })}</span>}
      </div>
      <p className="mt-4 max-w-[60ch] text-[15px] leading-relaxed text-fog lg:text-[16px]">
        {tr('Квартальный фонд по долям делят игроки с подпиской, у которых есть турнир с <0>0</0> или <1>1</1> ошибкой · {from} — {to}', { from: firstDay(d.starts_at), to: lastDay(d.ends_at) }, [<b className="text-white" />, <b className="text-white" />])}
      </p>

      <div className="mt-6 lg:mt-8">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <span className={clsx('text-[14px] font-semibold', PHASE_TONE[d.phase])}>
            {d.phase === 'upcoming' ? tt('До старта квартала') : d.phase === 'active' ? tt('До финала квартала') : d.phase === 'closed' ? tt('Квартал завершён — считаем доли') : tr('Итоги подведены {date}', { date: dateShort(d.settled_at) })}
          </span>
          {counting && <Countdown ms={left} />}
        </div>
        <div className="mt-3 grid grid-cols-3 gap-1">
          {[0, 1, 2].map((m) => (
            <div key={m}>
              <div className="h-2 overflow-hidden rounded-[2px] bg-line-2">
                <div className="h-full bg-gold" style={{ width: `${Math.min(1, Math.max(0, p * 3 - m)) * 100}%` }} />
              </div>
              <div className="mt-2 text-[13px] text-mute">{tr('Месяц {n}', { n: m + 1 })}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

const link = 'text-white underline decoration-gold underline-offset-4 hover:decoration-white';

/** Сколько игроков уже претендуют и сколько придётся на каждого при текущем составе; после расчёта — кто выиграл */
function Contenders({ d, me }: { d: QuarterDraw; me: Mine | null }) {
  const settled = d.phase === 'settled';
  const rows = [
    { label: tt('0 ошибок'), n: d.zero_count, w: d.weight_zero, tone: 'text-gold' },
    { label: tt('1 ошибка'), n: d.one_count, w: d.weight_one, tone: 'text-white' },
  ];
  const won = me?.award_cents ?? 0;
  const mine: { tone: string; icon: 'check' | 'info' | 'warn'; text: ReactNode } | null = !me
    ? null
    : settled
      ? won > 0
        ? { tone: 'text-emerald', icon: 'check', text: tr('Вы выиграли <0>{v}</0>. Деньги уже на балансе — <1>к выплатам</1>.', { v: money(won) }, [<b className="num" />, <Link to="/payouts" className={link} />]) }
        : { tone: 'text-fog', icon: 'info', text: tt('Вас нет среди победителей этого квартала.') }
      : !me.qualified
        ? null
        : me.covered
          ? {
              tone: 'text-emerald', icon: 'check',
              text: d.phase === 'closed'
                ? tr('Вы среди победителей: ваша доля <0>{v}</0>. Деньги придут на баланс после подсчёта.', { v: `≈\u00a0${money(me.est_share_cents)}` }, [<b className="num" />])
                : tr('Вы в претендентах: сейчас ваша доля <0>{v}</0>. Итог зафиксируется после финала квартала.', { v: `≈\u00a0${money(me.est_share_cents)}` }, [<b className="num" />]),
            }
          : { tone: 'text-gold', icon: 'warn', text: tr('Результат есть: сейчас ваша доля <0>{v}</0>. Но подписка оплачена до {date} — без продления до финала доли не будет.', { v: `≈\u00a0${money(me.est_share_cents)}`, date: dateShort(me.paid_until) }, [<b className="num" />]) };
  return (
    <section className="panel tac-corners self-start p-4 lg:p-5">
      <h2 className="font-display text-[17px] text-white">{settled ? tt('Победителей') : tt('Претендентов')}: <span className="num">{d.zero_count + d.one_count}</span></h2>
      <table className="mt-3 w-full text-[14px]">
        <thead>
          <tr className="border-b border-line text-[12px] text-mute">
            <th className="py-2 text-left font-normal">{tt('Результат')}</th>
            <th className="py-2 text-right font-normal">{tt('Игроков')}</th>
            <th className="py-2 text-right font-normal">{tt('Вес доли')}</th>
            <th className="py-2 text-right font-normal">{tt('На игрока')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const share = money(quarterRowShare(d.pool_cents, r.w, r.n, d.total_weight));
            return (
              <tr key={r.label} className="border-b border-line last:border-0">
                <th scope="row" className="py-3 text-left font-semibold text-white">{r.label}</th>
                <td className="num py-3 text-right text-fog">{r.n}</td>
                <td className="num py-3 text-right text-fog">×{r.w}</td>
                <td className={clsx('num py-3 text-right font-bold', r.tone)}>{!settled ? tr('≈ {v}', { v: share }) : r.n ? share : '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!settled && (!d.zero_count || !d.one_count) && (
        <p className="mt-2 text-[12px] leading-snug text-mute">{tt('В пустой строке — сколько получил бы один игрок, если появится.')}</p>
      )}
      {mine && (
        <p className={clsx('mt-3 flex gap-2 border-t border-line pt-4 text-[14px] leading-snug', mine.tone)}>
          <Glyph name={mine.icon} className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{mine.text}</span>
        </p>
      )}
    </section>
  );
}

function Countdown({ ms }: { ms: number }) {
  const s = Math.floor(ms / 1000);
  const parts: [number, string][] = [
    [Math.floor(s / 86400), tt('д')],
    [Math.floor((s % 86400) / 3600), tt('ч')],
    [Math.floor((s % 3600) / 60), tt('м')],
    [s % 60, tt('с')],
  ];
  return (
    <span className="num flex gap-3 text-[20px] font-bold text-white lg:text-[24px]" role="timer">
      {parts.map(([v, u]) => (
        <span key={u}>
          {String(v).padStart(2, '0')}
          <span className="ml-0.5 text-[13px] font-normal text-mute">{u}</span>
        </span>
      ))}
    </span>
  );
}

// ---------------------------------------------------------------- что сделать, чтобы выиграть
function Checklist({ me, signedIn, d, shieldFrom }: { me: Mine | null; signedIn: boolean; d: QuarterDraw; shieldFrom?: number }) {
  const over = d.phase === 'closed' || d.phase === 'settled';
  const steps: { done: boolean; title: string; text: ReactNode; cta?: ReactNode }[] = [
    {
      done: !!me?.covered,
      title: tt('Подписка в последний день квартала'),
      text: (
        <>
          {tt('Фонд делят только те, у кого подписка активна в последний день квартала. Она нужна и раньше — на первый дедлайн турнира, который пойдёт в зачёт.')}
          {me && !me.covered && me.paid_until && (
            <span className="mt-0.5 block text-gold">
              {over || Date.parse(me.paid_until) < Date.now()
                ? tr('Оплаченный период закончился {date}.', { date: dateShort(me.paid_until) })
                : tr('Ваша подписка оплачена до {date} — продлите её до финала.', { date: dateShort(me.paid_until) })}
            </span>
          )}
        </>
      ),
      cta: !over && !me?.covered && <Link to={signedIn ? '/club' : '/login'} className={link}>{!signedIn ? tt('Войти') : me?.is_vip ? tt('К подписке') : tt('Подключить подписку')}</Link>,
    },
    {
      done: (me?.results ?? 0) > 0,
      title: tt('Фиксируй Pick\'Em до lock'),
      text: tt('Собирай сетку каждого этапа и жми «Зафиксировать» до дедлайна. Засчитываются турниры, рассчитанные в течение квартала.'),
      cta: !over && (me?.results ?? 0) === 0 && <Link to="/tournaments" className={link}>{tt('К турнирам')}</Link>,
    },
    {
      done: me?.best_errors != null && me.best_errors <= 1,
      title: tt('0 или 1 ошибка за турнир'),
      text: (
        <>
          {shieldFrom
            ? tr('Достаточно одного такого турнира. <0>«Защита от 1 ошибки»</0> (стаж {n}+ мес.) снимает ошибку до подсчёта.', { n: shieldFrom }, [<b className="text-sky" />])
            : tt('Достаточно одного такого турнира.')}
          {me?.best_errors != null && me.best_errors > 1 && <span className="mt-0.5 block text-fog">{tr('Ваш лучший результат квартала: {v}.', { v: tierLabel(me.best_errors) })}</span>}
        </>
      ),
    },
  ];
  const doneCount = steps.filter((s) => s.done).length;

  return (
    <section className="min-w-0">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-[20px] leading-tight text-white lg:text-[24px]">{tr('Как получить долю из {v}', { v: money(d.pool_cents) })}</h2>
        {signedIn && <span className="num text-[14px] text-fog">{doneCount}/3</span>}
      </div>
      <ol className="mt-3 divide-y divide-line border-y border-line">
        {steps.map((s, i) => (
          <li key={i} className="grid grid-cols-[28px_minmax(0,1fr)] gap-x-3 py-4 lg:grid-cols-[36px_minmax(0,1fr)]">
            <span className={clsx('num grid h-7 w-7 place-items-center rounded-full text-[14px] font-bold', s.done ? 'bg-emerald text-ink' : 'border border-line-2 text-fog')}>
              {s.done ? <Glyph name="check" className="h-4 w-4" /> : i + 1}
            </span>
            <div className="min-w-0 text-[14px] leading-relaxed text-fog">
              <h3 className="text-[15px] font-semibold tracking-normal text-white">{s.title}</h3>
              <p className="mt-0.5 max-w-[64ch]">{s.text}</p>
              {s.cta && <p className="mt-2">{s.cta}</p>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ---------------------------------------------------------------- правила делёжки и переноса
function Rules({ d }: { d: QuarterDraw }) {
  const rows: ReactNode[] = [
    tr('<0>Делёж:</0> 0 ошибок — {w0}, 1 ошибка — {w1}. Доля игрока = фонд × его доли / все доли претендентов.', { w0: sharesText(d.weight_zero), w1: sharesText(d.weight_one) }, [<b className="text-white" />]),
    tr('<0>Учёт:</0> лучший результат за квартал после «Защиты от 1 ошибки», только турниры, на первый дедлайн которых подписка была активна.', {}, [<b className="text-white" />]),
    d.carry_unclaimed
      ? tr('<0>Нет претендентов:</0> весь фонд переходит в следующий квартал, остаток от округления — туда же. Выплаты никогда не превышают фонд.', {}, [<b className="text-white" />])
      : tr('<0>Нет претендентов:</0> фонд квартала никому не достаётся и не переносится. Выплаты никогда не превышают фонд.', {}, [<b className="text-white" />]),
    tr('<0>Выплата:</0> доли зачисляются на баланс сервером один раз после финала — видно в истории начислений.', {}, [<b className="text-white" />]),
  ];
  return (
    <section>
      <h2 className="font-display text-[20px] leading-tight text-white lg:text-[24px]">{tt('Правила Кубка')}</h2>
      <ul className="mt-3 space-y-3 text-[14px] leading-relaxed text-fog">
        {rows.map((r, i) => (
          <li key={i}>{r}</li>
        ))}
      </ul>
    </section>
  );
}

function LastDraw({ last, award }: { last: QuarterInfo['last']; award: number | null }) {
  if (!last) return null;
  const n = last.winners;
  return (
    <section className="mt-6 flex items-center gap-4 border-t border-line pt-5">
      <Trophy className="h-10 w-10 shrink-0 text-gold" />
      <div className="min-w-0 text-[14px] leading-snug text-fog">
        <h3 className="font-semibold tracking-normal text-white">{tr('Прошлый квартал · {title}', { title: last.title })}</h3>
        <p className="mt-0.5">
          {n > 0
            ? tr('{winners} · выплачено {paid}', { winners: plural(n, [tt('{n} победитель', { n }), tt('{n} победителя', { n }), tt('{n} победителей', { n })]), paid: <b className="num text-white">{money(last.paid_cents)}</b> })
            : last.rolled_cents > 0
              ? tr('Победителей не было — {v} перенесено в следующий квартал', { v: <b className="num text-white">{money(last.rolled_cents)}</b> })
              : tt('Победителей не было, фонд не переносился.')}
        </p>
        {!!award && <p className="mt-0.5 text-emerald">{tr('Ваша доля — <0>{v}</0>, деньги на балансе.', { v: money(award) }, [<b className="num" />])}</p>}
      </div>
    </section>
  );
}

/** Трофей: чистая геометрия, цвет — currentColor */
export function Trophy({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="miter" aria-hidden>
      <path d="M18 8h28v14c0 9-6.3 16-14 16S18 31 18 22V8Z" />
      <path d="M18 13H9v5c0 6 4.5 10.5 10.5 11M46 13h9v5c0 6-4.5 10.5-10.5 11" />
      <path d="M32 38v10M24 56h16M27 48h10l2 8H25l2-8Z" />
      <path d="M26 15l6 4 6-4M32 19v9" strokeWidth="1.6" />
    </svg>
  );
}
