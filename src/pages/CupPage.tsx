import clsx from 'clsx';
import { useSeo } from '../seo/useSeo';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { Empty, Loader, Panel } from '../components/ui';
import { Briefing, BriefingLayout, RewardRow } from '../components/Briefing';
import { dateShort, money } from '../lib/format';
import { quarterProgress, quarterShare } from '../lib/quarter';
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

const PHASE: Record<QuarterPhase, { get label(): string; tone: string }> = {
  upcoming: { get label() { return tt('Скоро старт'); }, tone: 'border-sky/50 bg-sky/10 text-sky' },
  active: { get label() { return tt('Идёт квартал'); }, tone: 'border-emerald/50 bg-emerald/10 text-emerald' },
  closed: { get label() { return tt('Ждёт розыгрыша'); }, tone: 'border-gold/50 bg-gold/10 text-gold' },
  settled: { get label() { return tt('Разыгран'); }, tone: 'border-line-2 bg-white/5 text-fog' },
};

/** Последний день окна [start, end) для подписи дат */
const lastDay = (iso: string) => new Date(Date.parse(iso) - 1).toISOString();

export function CupPage() {
  useSeo({ kind: 'cup' });
  const { session } = useApp();
  const info = useAsync(() => api.getQuarterDraw(), [session?.userId]);
  const phone = useMediaQuery('(max-width: 1023px)');

  if (info.loading && !info.data) return <Loader />;
  const d = info.data?.draw;
  if (!d) return <Empty title={tt('Кубок ещё не объявлен')}>{tt('Администратор скоро откроет квартальный розыгрыш.')}</Empty>;

  const me = info.data?.me ?? null;
  // доля на игрока при текущем составе претендентов (без претендентов — как если бы победитель был один)
  const share0 = quarterShare(d.pool_cents, d.weight_zero, d.total_weight || d.weight_zero);
  const share1 = quarterShare(d.pool_cents, d.weight_one, d.total_weight || d.weight_one);

  const briefing = (
    <Briefing
      title={tt('Зачем играть за Кубок')}
      headline={<>{tr('Фонд {v} · 0–1 ошибка за квартал', { v: <b className="num text-gold">{money(d.pool_cents)}</b> })}</>}
      points={[
        <>{tt('Раз в 3 месяца платформа разыгрывает $10 000 среди VIP-игроков — сверх призов турниров и сезона.')}</>,
        <>{tr('Хватит <0>одного</0> турнира за квартал на 0 или 1 ошибку.', {}, [<b className="text-white" />])}</>,
        <>{tr('<0>«Защита от 1 ошибки»</0> (стаж 4+ мес.) помогает попасть в претенденты.', {}, [<b className="text-sky" />])}</>,
      ]}
      reward={
        <>
          <RewardRow label={tt('Фонд квартала')} value={money(d.pool_cents)} accent />
          <RewardRow label={tr('0 ошибок · {w} доли', { w: d.weight_zero })} value={tr('≈ {v}', { v: money(share0) })} />
          <RewardRow label={tr('1 ошибка · {w} доля', { w: d.weight_one })} value={tr('≈ {v}', { v: money(share1) })} />
          <RewardRow label={tt('Нет претендентов')} value={tt('→ следующий квартал')} />
        </>
      }
    />
  );

  return (
    <div className="phone-fit">
      <BriefingLayout fit briefing={briefing}>
        <div className="flex min-h-0 flex-1 flex-col gap-2 lg:gap-3">
          <Hero d={d} me={me} compact={phone} share0={share0} share1={share1} />
          <div className="phone-scroll grid grid-cols-1 content-start gap-2 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-3">
            <Checklist me={me} signedIn={!!session} d={d} />
            <div className="flex min-w-0 flex-col gap-2 lg:gap-3">
              <Rules d={d} />
              <LastDraw last={info.data?.last ?? null} />
            </div>
          </div>
        </div>
      </BriefingLayout>
    </div>
  );
}

// ---------------------------------------------------------------- герой: фонд, срок, претенденты
function Hero({ d, me, compact, share0, share1 }: { d: QuarterDraw; me: QuarterMe | null; compact: boolean; share0: number; share1: number }) {
  const now = useNow();
  const target = d.phase === 'upcoming' ? d.starts_at : d.ends_at;
  const left = Math.max(0, Date.parse(target) - now);
  const p = quarterProgress(d.starts_at, d.ends_at, now);
  const contenders = d.zero_count + d.one_count;

  return (
    <section
      className="relative shrink-0 overflow-hidden rounded-md border border-gold/30 bg-[#0f141d]"
      style={{ background: 'radial-gradient(120% 140% at 100% 0%, rgb(245 158 11 / 0.16), transparent 55%), linear-gradient(180deg, #121925, #0d121a)' }}
    >
      {/* геометрия трофея на фоне */}
      <Trophy className="pointer-events-none absolute -right-4 top-1/2 h-[150%] -translate-y-1/2 text-gold opacity-[0.08] lg:right-6 lg:h-[120%] lg:opacity-[0.12]" />
      <div className="relative grid gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,300px)] lg:gap-5 lg:p-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[11px] font-bold uppercase tracking-[0.2em] text-gold">{tt('Кубок $10 000 · {title}', { title: d.title })}</h1>
            <span className={clsx('rounded-sm border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em]', PHASE[d.phase].tone)}>{PHASE[d.phase].label}</span>
          </div>
          <div className="mt-1 flex items-end gap-3">
            <div
              className={clsx('num font-display font-bold leading-none tracking-tight', compact ? 'text-[44px]' : 'text-[64px] xl:text-[72px]')}
              style={{ background: 'linear-gradient(180deg, #FFE9A8 0%, #F5C451 45%, #C98A12 100%)', WebkitBackgroundClip: 'text', color: 'transparent' }}
            >
              {money(d.pool_cents)}
            </div>
            {d.carryover_in_cents > 0 && (
              <span className="num mb-1.5 rounded-sm border border-gold/40 px-1.5 py-0.5 text-[11px] font-bold text-gold">{tr('вкл. перенос {v}', { v: money(d.carryover_in_cents) })}</span>
            )}
          </div>
          <div className="mt-1 text-[12px] text-fog sm:text-[13px]">
            {tr('Квартальный фонд для VIP-игроков с <0>0</0> или <1>1</1> ошибкой · {from} — {to}', { from: dateShort(d.starts_at), to: dateShort(lastDay(d.ends_at)) }, [<b className="text-gold" />, <b className="text-emerald" />])}
          </div>

          {/* срок квартала */}
          <div className="mt-2.5 lg:mt-4">
            <div className="flex items-baseline justify-between gap-2 text-[11px] uppercase tracking-[0.12em] text-mute">
              <span>
                {d.phase === 'upcoming' ? tt('До старта квартала') : d.phase === 'active' ? tt('До финала квартала') : d.phase === 'closed' ? tt('Квартал завершён — идёт розыгрыш') : tr('Разыгран {date}', { date: dateShort(d.settled_at) })}
              </span>
              <span className="num normal-case tracking-normal text-fog">{Math.round(p * 100)}%</span>
            </div>
            {(d.phase === 'upcoming' || d.phase === 'active') && <Countdown ms={left} compact={compact} />}
            <div className="relative mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
              <div className="h-full rounded-full bg-gradient-to-r from-gold/70 to-gold" style={{ width: `${p * 100}%` }} />
              {[1 / 3, 2 / 3].map((x) => (
                <span key={x} className="absolute top-0 h-full w-px bg-[#0d121a]" style={{ left: `${x * 100}%` }} />
              ))}
            </div>
            <div className="mt-1 grid grid-cols-3 text-[10px] uppercase tracking-[0.1em] text-mute">
              <span>{tr('Месяц {n}', { n: 1 })}</span>
              <span className="text-center">{tr('Месяц {n}', { n: 2 })}</span>
              <span className="text-right">{tr('Месяц {n}', { n: 3 })}</span>
            </div>
          </div>
        </div>

        {/* претенденты */}
        <div className="grid min-w-0 grid-cols-3 gap-1.5 lg:grid-cols-1 lg:content-center lg:gap-2">
          <Contender tone="gold" label={tt('0 ошибок')} count={d.zero_count} sub={tr('×{w} · ≈ {v}', { w: d.weight_zero, v: money(share0) })} compact={compact} />
          <Contender tone="emerald" label={tt('1 ошибка')} count={d.one_count} sub={tr('×{w} · ≈ {v}', { w: d.weight_one, v: money(share1) })} compact={compact} />
          <div className={clsx('flex min-w-0 flex-col justify-center rounded border px-2.5 py-1.5', me?.qualified ? 'border-emerald/60 bg-emerald/10' : 'border-line bg-black/20')}>
            <span className="truncate text-[10px] font-bold uppercase tracking-[0.12em] text-mute">{me?.qualified ? tt('Вы в розыгрыше') : compact ? tt('Всего') : tt('Претендентов')}</span>
            <span className={clsx('num font-bold', compact ? 'text-[18px]' : 'text-[22px]', me?.qualified ? 'text-emerald' : 'text-white')}>
              {me?.qualified ? tr('≈ {v}', { v: money(me.est_share_cents) }) : contenders}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

function Contender({ tone, label, count, sub, compact }: { tone: 'gold' | 'emerald'; label: string; count: number; sub: ReactNode; compact: boolean }) {
  return (
    <div className={clsx('flex min-w-0 items-center justify-between gap-2 rounded border px-2.5 py-1.5', tone === 'gold' ? 'border-gold/40 bg-gold/[0.06]' : 'border-emerald/40 bg-emerald/[0.06]')}>
      <div className="min-w-0">
        <div className={clsx('truncate text-[10px] font-bold uppercase tracking-[0.12em]', tone === 'gold' ? 'text-gold' : 'text-emerald')}>{label}</div>
        <div className="num hidden truncate text-[10px] text-mute sm:block lg:text-[11px]">{sub}</div>
      </div>
      <span className={clsx('num shrink-0 font-bold text-white', compact ? 'text-[18px]' : 'text-[24px]')}>{count}</span>
    </div>
  );
}

function Countdown({ ms, compact }: { ms: number; compact: boolean }) {
  const s = Math.floor(ms / 1000);
  const parts: [number, string][] = [
    [Math.floor(s / 86400), tt('д')],
    [Math.floor((s % 86400) / 3600), tt('ч')],
    [Math.floor((s % 3600) / 60), tt('м')],
    [s % 60, tt('с')],
  ];
  return (
    <div className="mt-1 flex gap-1.5" role="timer">
      {parts.map(([v, u]) => (
        <span key={u} className={clsx('num flex items-baseline gap-0.5 rounded border border-line bg-black/30 font-bold text-white', compact ? 'px-1.5 py-0.5 text-[15px]' : 'px-2 py-1 text-[22px]')}>
          {String(v).padStart(2, '0')}
          <span className="text-[10px] font-semibold text-mute">{u}</span>
        </span>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- что сделать, чтобы выиграть
function Checklist({ me, signedIn, d }: { me: QuarterMe | null; signedIn: boolean; d: QuarterDraw }) {
  const steps: { done: boolean; title: string; text: ReactNode; cta?: ReactNode }[] = [
    {
      done: !!me?.is_vip,
      title: tt('VIP-подписка весь квартал'),
      text: tt('Активируй Клубную подписку и продлевай без перерыва — в розыгрыш попадают только VIP на момент финала квартала.'),
      cta: !me?.is_vip && <Link to={signedIn ? '/club' : '/login'} className="text-gold hover:underline">{signedIn ? tt('Подключить подписку →') : tt('Войти →')}</Link>,
    },
    {
      done: (me?.results ?? 0) > 0,
      title: tt('Фиксируй Pick\'Em до lock'),
      text: tt('Собирай сетку каждого этапа и жми «Зафиксировать» до дедлайна. Засчитываются турниры, рассчитанные в течение квартала.'),
      cta: (me?.results ?? 0) === 0 && <Link to="/tournaments" className="text-gold hover:underline">{tt('К турнирам →')}</Link>,
    },
    {
      done: !!me?.qualified,
      title: tt('0 или 1 ошибка за турнир'),
      text: (
        <>
          {tr('Достаточно одного такого турнира. <0>«Защита от 1 ошибки»</0> (стаж 4+ мес.) снимает ошибку до подсчёта.', {}, [<b className="text-sky" />])}
          {me && me.best_errors != null && !me.qualified && <span className="mt-0.5 block text-fog">{tr('Ваш лучший результат квартала: {n} ош.', { n: me.best_errors })}</span>}
        </>
      ),
    },
  ];
  const doneCount = steps.filter((s) => s.done).length;

  return (
    <Panel className="min-w-0 p-3 lg:p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-[15px] font-semibold uppercase tracking-[0.04em] text-white lg:text-[17px]">{tr('Как выиграть {v}', { v: money(d.prize_cents) })}</h2>
        {signedIn && <span className="num shrink-0 rounded-sm border border-line px-1.5 py-0.5 text-[11px] font-bold text-fog">{doneCount}/3</span>}
      </div>
      <ol className="mt-2 space-y-1.5 lg:mt-3 lg:space-y-2">
        {steps.map((s, i) => (
          <li key={i} className={clsx('flex gap-2.5 rounded border px-2.5 py-2', s.done ? 'border-emerald/40 bg-emerald/[0.06]' : 'border-line bg-[#161D2B]')}>
            <span className={clsx('num grid h-6 w-6 shrink-0 place-items-center rounded-sm text-[12px] font-bold', s.done ? 'bg-emerald text-ink' : 'border border-gold/50 text-gold')}>
              {s.done ? '✓' : i + 1}
            </span>
            <div className="min-w-0 text-[12.5px] leading-snug text-mute lg:text-[13px]">
              <div className="font-semibold text-white">{s.title}</div>
              <div>{s.text}</div>
              {s.cta && <div className="mt-0.5 font-semibold">{s.cta}</div>}
            </div>
          </li>
        ))}
      </ol>
      {me?.qualified && (
        <div className="mt-2 rounded border border-emerald/50 bg-emerald/10 px-2.5 py-2 text-[12.5px] text-emerald">
          {tr('Вы в претендентах: сейчас ваша доля ≈ <0>{v}</0>. Итог зафиксируется после финала квартала.', { v: money(me.est_share_cents) }, [<b className="num" />])}
        </div>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- правила делёжки и переноса
function Rules({ d }: { d: QuarterDraw }) {
  const rows: ReactNode[] = [
    tr('<0>Делёж:</0> 0 ошибок — {w0} доли, 1 ошибка — {w1} доля. Доля игрока = фонд × его доли / все доли претендентов.', { w0: d.weight_zero, w1: d.weight_one }, [<b className="text-white" />]),
    tr('<0>Учёт:</0> лучший результат за квартал после «Защиты от 1 ошибки», только турниры с активной подпиской.', {}, [<b className="text-white" />]),
    d.carry_unclaimed
      ? tr('<0>Нет претендентов:</0> весь фонд переходит в следующий квартал, остаток от округления — туда же. Выплаты никогда не превышают фонд.', {}, [<b className="text-gold" />])
      : tr('<0>Нет претендентов:</0> фонд квартала не разыгрывается. Выплаты никогда не превышают фонд.', {}, [<b className="text-gold" />]),
    tr('<0>Выплата:</0> доли зачисляются на баланс сервером один раз после финала — видно в истории начислений.', {}, [<b className="text-white" />]),
  ];
  return (
    <Panel className="min-w-0 p-3 lg:p-4">
      <h2 className="font-display text-[15px] font-semibold uppercase tracking-[0.04em] text-white lg:text-[17px]">{tt('Правила розыгрыша')}</h2>
      <ul className="mt-2 space-y-1.5 text-[12.5px] leading-snug text-mute lg:text-[13px]">
        {rows.map((r, i) => (
          <li key={i} className="flex gap-2">
            <span className="mt-[7px] h-1 w-1 shrink-0 bg-gold" aria-hidden />
            <span className="min-w-0">{r}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function LastDraw({ last }: { last: QuarterInfo['last'] }) {
  if (!last) return null;
  return (
    <Panel className="flex min-w-0 items-center gap-3 p-3">
      <Trophy className="h-8 w-8 shrink-0 text-gold" />
      <div className="min-w-0 text-[12.5px] leading-snug text-mute">
        <div className="font-semibold text-white">{tr('Прошлый розыгрыш · {title}', { title: last.title })}</div>
        {last.winners > 0
          ? tr('{winners} победителей · выплачено {paid}', { winners: last.winners, paid: <b className="num text-gold">{money(last.paid_cents)}</b> })
          : tr('Победителей не было — {v} перенесено в этот квартал', { v: <b className="num text-gold">{money(last.rolled_cents)}</b> })}
      </div>
    </Panel>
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
