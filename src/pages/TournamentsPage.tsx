import clsx from 'clsx';
import { useSeo } from '../seo/useSeo';
import { motion } from 'framer-motion';
import { useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { useCountdown } from '../hooks/useCountdown';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { tierLabel } from '../lib/tiers';
import { stageClosed } from '../lib/stage-phase';
import { Empty, Loader } from '../components/ui';
import { TeamLogo } from '../components/TeamLogo';
import { TierBadge } from '../components/club';
import { Briefing, BriefingLayout, LiveAmount, RewardRow } from '../components/Briefing';
import { money, num, plural } from '../lib/format';
import type { PoolInfo, Stage, Team, Tournament, TournamentBundle } from '../lib/types';
import { t as tt, tr } from '../i18n';

/*
 * Вход на сайт: баннеры турниров в духе брифинга CS2 Major —
 * формат и статус, одна строка «что ждёт внутри», полоса участников и крупный призовой фонд.
 */

const isLocked = stageClosed;
const dollars = (cents: number) => money(Math.floor(cents / 100) * 100);

export function TournamentsPage() {
  const { pathname } = useLocation();
  useSeo({ kind: /\/tournaments\/?$/.test(pathname) ? 'tournaments' : 'home' });
  const list = useAsync(() => api.listTournaments(), []);
  const teams = useAsync(() => api.listTeams(), []);
  const phone = useMediaQuery('(max-width: 1023px)');
  if (list.loading && !list.data) return <Loader />;

  const items = (list.data ?? []).filter((t) => t.status !== 'draft');
  const live = items.filter((t) => t.status !== 'finished').sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const done = items.filter((t) => t.status === 'finished');
  // главный баннер — ближайший открытый не-VIP турнир
  const featured = live.find((t) => !t.is_vip && t.status === 'upcoming') ?? live[0];
  const rest = live.filter((t) => t !== featured);
  const teamMap = new Map((teams.data ?? []).map((t) => [t.id, t]));

  if (phone) {
    // телефон: брифинг свёрнут, турниры — плотные строки во внутренней прокрутке, страница не листается
    return (
      <div className="phone-fit gap-1.5">
        <h1 className="shrink-0 px-0.5 font-display text-[15px] font-semibold uppercase leading-tight tracking-[0.03em] text-white">{tt("Турниры Counter-Strike 2 · Pick'Em")}</h1>
        <div className="shrink-0">
          <TournamentsBriefing t={featured ?? null} />
        </div>
        {!items.length && <Empty title={tt('Пока нет турниров')}>{tt('Администратор скоро опубликует ближайший турнир.')}</Empty>}
        <div className="phone-scroll space-y-1.5">
          {[...(featured ? [featured] : []), ...rest].map((t, i) => (
            <PhoneTournamentRow key={t.id} t={t} featured={i === 0 && !!featured} teamMap={teamMap} />
          ))}
          {done.length > 0 && <div className="label px-1 pt-1">{tt('Завершённые')}</div>}
          {done.map((t) => (
            <PhoneTournamentRow key={t.id} t={t} teamMap={teamMap} />
          ))}
        </div>
      </div>
    );
  }

  // десктоп: один экран — главный баннер целиком, остальные турниры плотными карточками во внутренней прокрутке
  return (
    <div className="phone-fit">
      <BriefingLayout fit briefing={<TournamentsBriefing t={featured ?? null} />}>
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <h1 className="shrink-0 font-display text-[15px] font-semibold uppercase leading-none tracking-[0.03em] text-white xl:text-[17px]">{tt("Турниры Counter-Strike 2 · Pick'Em")}</h1>
          {!items.length && <Empty title={tt('Пока нет турниров')}>{tt('Администратор скоро опубликует ближайший турнир.')}</Empty>}
          {featured && (
            <div className="grid shrink-0 grid-cols-1 gap-3 2xl:grid-cols-[minmax(0,1fr)_340px]">
              <TournamentBanner t={featured} teamMap={teamMap} index={1} featured />
              <div className="hidden 2xl:block">
                <SectionBanners />
              </div>
            </div>
          )}
          {(rest.length > 0 || done.length > 0) && (
            <div className="phone-scroll -mr-1 pr-1">
              <div className="label mb-1.5">{tt('Другие турниры')}</div>
              <div className="grid grid-cols-2 gap-2 2xl:grid-cols-3">
                {[...rest, ...done].map((t) => (
                  <PhoneTournamentRow key={t.id} t={t} teamMap={teamMap} />
                ))}
              </div>
            </div>
          )}
        </div>
      </BriefingLayout>
    </div>
  );
}

// =============================================================================== брифинг раздела

/** «Как работает турнирный Pick'Em»: правила в 3 тезисах + фонд ближайшего турнира (все суммы — из серверного get_tournament_pool) */
function TournamentsBriefing({ t }: { t: Tournament | null }) {
  const pool = useAsync(() => (t ? api.getPool(t.id) : Promise.resolve(null)), [t?.id]);
  const p = pool.data;
  const rtp = p ? p.rtp_bps / 100 : 90;
  return (
    <Briefing
      title={tt('Как играть в Pick\'Em')}
      headline={p ? <>{tr('Куш за 0 ошибок {v}', { v: <b className="num text-gold">{dollars(p.jackpot_cents)}</b> })}</> : tt('Угадай, кто пройдёт дальше')}
      points={[
        <>{tt('Угадай, кто пройдёт этап: раздели команды по корзинам до таймера.')}</>,
        <>{tr('Чем меньше ошибок за турнир — тем больше приз. {rtp}% банка — игрокам.', { rtp: num(rtp) })}</>,
        <>{tr('Стаж подписки 4+ мес. даёт <0>защиту от 1 ошибки</0>.', {}, [<b className="text-sky" />])}</>,
      ]}
      rewardLabel={t ? tt('Банк · {name}', { name: t.name }) : tt('Банк турнира')}
      reward={
        p && t ? (
          <>
            <LiveAmount cents={p.total_cents} format={dollars} className="text-[24px] font-bold leading-none text-white" />
            <div className="mt-1 text-[11px] text-mute">{tr('{vip_entrants} игроков × {entry_contribution_cents} · {rtp}% — игрокам{v}', { vip_entrants: num(p.vip_entrants), entry_contribution_cents: money(p.entry_contribution_cents), rtp: num(rtp), v: p.carryover_cents > 0 && <>{tr(' · перенос {carryover_cents}', { carryover_cents: dollars(p.carryover_cents) })}</> })}</div>
            <div className="mt-2 rounded-sm border border-gold/40 bg-gold/10 px-2.5 py-2">
              <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-gold">{tt('Куш за 0 ошибок')}</div>
              <div className="num text-xl font-bold leading-tight text-gold">{dollars(p.jackpot_cents)}</div>
              <div className="text-[11px] text-mute">{tr('{num}% банка{v} · не выиграли — копится', { num: num(p.tiers[0]?.pct ?? 40), v: p.carryover_cents > 0 ? tt(' + перенос {carryover_cents}', { carryover_cents: dollars(p.carryover_cents) }) : '' })}</div>
            </div>
            <div className="mt-1.5">
              {p.tiers.slice(1).map((x) => (
                <RewardRow key={x.errors} label={`${tierLabel(x.errors)} · ${num(x.pct)}%`} value={dollars(x.total_cents)} />
              ))}
              <RewardRow label={tierLabel(5)} value={tt('+{five_error_bonus_points} очк.', { five_error_bonus_points: num(p.five_error_bonus_points) })} />
            </div>
            <Link to={`/tournaments/${t.slug}`} className="mt-3 flex h-10 w-full items-center justify-center rounded bg-gold font-display text-sm font-semibold uppercase tracking-[0.06em] text-ink hover:bg-amber-400">{tt('Собрать сетку')}</Link>
          </>
        ) : (
          <p className="text-xs text-mute">{tt('Фонд появится, когда администратор опубликует турнир.')}</p>
        )
      }
    />
  );
}

// =============================================================================== строка турнира (телефон)

/** Плотная строка турнира: статус, формат, lock, фонд и куш за 100% — ~76px */
function PhoneTournamentRow({ t, featured, teamMap }: { t: Tournament; featured?: boolean; teamMap?: Map<string, Team> }) {
  const data = useAsync(() => Promise.all([api.getBundle(t.slug), api.getPool(t.id)]), [t.slug, t.id]);
  const [bundle, pool] = data.data ?? [null, null];
  const roster = rosterOf(bundle);
  const stages = bundle?.stages ?? [];
  const current = stages.find((s) => !isLocked(s)) ?? stages[stages.length - 1];
  const allLocked = stages.length > 0 && stages.every(isLocked);
  const open = !allLocked && t.status !== 'finished';
  return (
    <Link
      to={`/tournaments/${t.slug}`}
      className={clsx(
        'relative block overflow-hidden rounded-md border bg-[#121824] px-2.5 py-2 active:border-gold/70',
        featured ? 'border-gold/40' : t.is_vip ? 'border-gold/30' : 'border-[#232d3d]',
      )}
      aria-label={tt('{name}: открыть Pick\'Em', { name: t.name })}
    >
      {featured && <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(80% 120% at 100% 0%, rgb(245 158 11 / 0.10), transparent 60%)' }} aria-hidden />}
      <div className="relative flex items-center gap-1.5">
        <StatusPill open={open} finished={t.status === 'finished' || !!t.settled_at} live={t.status === 'live'} />
        <span className="truncate text-[10px] font-bold uppercase tracking-[0.1em] text-mute">{formatTag(t, bundle, current)}</span>
        {t.is_vip && <span className="shrink-0 rounded-sm bg-gold px-1 text-[10px] font-bold uppercase text-ink">VIP</span>}
        <span className="ml-auto shrink-0 text-[11px]">{open && current && <LockCountdown at={current.lock_at} />}</span>
      </div>
      <div className="relative mt-1 flex items-end justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate font-display text-[15px] font-semibold uppercase leading-tight tracking-[0.03em] text-white">{t.name}</div>
          <div className="truncate text-[11px] text-mute">{featured ? hookLine(t, current, allLocked) : `${current ? (current.kind === 'playoffs' ? tt('Плей-офф') : current.name) : ''}${t.location ? ` · ${t.location}` : ''}`}</div>
        </div>
        <div className="shrink-0 text-right">
          <div className="num text-[15px] font-bold leading-none text-white">{pool ? dollars(pool.total_cents) : '—'}</div>
          <div className="num text-[11px] text-emerald">{pool ? tt('куш {grand_cents}', { grand_cents: dollars(pool.grand_cents) }) : ''}</div>
        </div>
      </div>
      {roster.length > 0 && (
        <div className="relative mt-1.5 flex items-center gap-1" aria-label={tt('Участники: {length} команд', { length: roster.length })}>
          <span className="flex min-w-0 flex-1 gap-0.5 overflow-hidden">
            {roster.slice(0, 10).map((id) => (
              <TeamLogo key={id} team={teamMap?.get(id)} size={22} />
            ))}
          </span>
          <span className="num shrink-0 text-[10px] text-mute">
            {roster.length > 10 ? `+${roster.length - 10} · ` : ''}
            {roster.length} {plural(roster.length, [tt('команда'), tt('команды'), tt('команд')])}
          </span>
        </div>
      )}
    </Link>
  );
}

// =============================================================================== баннер турнира

function formatTag(t: Tournament, b: TournamentBundle | null | undefined, current?: Stage): string {
  if (current?.kind === 'playoffs' || t.format === 'single_elim') return `Playoffs • ${t.playoff_size} teams • Bo3`;
  if (current?.variant === 'groups' || t.format === 'groups_playoffs') return `Groups • ${current?.team_count ?? 16} teams`;
  if (t.format === 'swiss_playoffs') return `Swiss • ${current?.team_count ?? 16} teams • Bo3`;
  const n = b?.stages.filter((s) => s.kind === 'swiss').length ?? 3;
  return `Swiss ×${n} • ${current?.team_count ?? 16} teams`;
}

function hookLine(t: Tournament, current: Stage | undefined, allLocked: boolean): string {
  if (t.status === 'finished' || t.settled_at) return tt('Итоги подведены — смотри, кто угадал');
  if (allLocked) return tt('Приём закрыт — следи за своей сеткой по ходу матчей');
  if (current?.kind === 'playoffs') return tt('Угадай чемпиона и всех победителей плей-офф');
  if (current?.variant === 'groups') return tt('Угадай {slots_adv} команд, которые выйдут из групп', { slots_adv: current.slots_adv });
  return tt('Угадай, кто пройдёт этап — 3:0, 3:1/3:2 и 0:3');
}

function TournamentBanner({ t, teamMap, index, featured }: { t: Tournament; teamMap: Map<string, Team>; index: number; featured?: boolean }) {
  const data = useAsync(() => Promise.all([api.getBundle(t.slug), api.getPool(t.id)]), [t.slug, t.id]);
  const [bundle, pool] = data.data ?? [null, null];
  const stages = bundle?.stages ?? [];
  const current = stages.find((s) => !isLocked(s)) ?? stages[stages.length - 1];
  const allLocked = stages.length > 0 && stages.every(isLocked);
  const open = !allLocked && t.status !== 'finished';
  const max = 16;

  const roster = rosterOf(bundle);

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(index, 6) * 0.04 }} className="h-full min-w-0">
      <Link
        to={`/tournaments/${t.slug}`}
        className={clsx(
          'group relative flex h-full flex-col overflow-hidden rounded-md border bg-[#121824] transition-colors duration-200',
          'hover:border-gold/70 focus-visible:border-gold focus-visible:outline-none',
          t.is_vip ? 'border-gold/35' : 'border-[#232d3d]',
        )}
        aria-label={tt('{name}: открыть Pick\'Em', { name: t.name })}
      >
        <BannerBackdrop featured={featured} />
        <CornerMarks code={`T-${String(index).padStart(2, '0')}`} slug={t.slug} />

        <div className={clsx('relative flex flex-1 gap-4 p-4', featured && 'sm:p-6')}>
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2 pr-16">
            <StatusPill open={open} finished={t.status === 'finished' || !!t.settled_at} live={t.status === 'live'} />
            <span className="rounded-sm border border-[#2e3a4e] bg-black/30 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-fog">
              {formatTag(t, bundle, current)}
            </span>
            {t.is_vip && <span className="rounded-sm bg-gold px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-ink">VIP · Major Legend</span>}
          </div>

          <div>
            <h2 className={clsx('font-display leading-[0.95] text-white', featured ? 'text-3xl sm:text-5xl' : 'text-2xl')}>{t.name}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-mute">
              {current && <span className="text-fog">{current.kind === 'playoffs' ? tt('Плей-офф') : current.name}</span>}
              {t.location && <span>{t.location}</span>}
              {open && current && <LockCountdown at={current.lock_at} />}
            </div>
          </div>

          <p className={clsx('text-sm leading-snug text-[#c3cad6]', featured && 'sm:text-base')}>{hookLine(t, current, allLocked)}</p>

          <div className="mt-auto">
            <PrizeBlock pool={pool} featured={featured} />
          </div>
        </div>
        <Participants ids={roster} teamMap={teamMap} featured={featured} max={max} expected={expectedTeams(t, current)} />
        </div>

        <div className="relative flex items-center justify-between border-t border-[#232d3d] bg-black/25 px-4 py-2.5 text-sm">
          <span className="font-display text-fog transition-colors group-hover:text-white">{open ? tt('Собрать Pick’Em') : tt('Открыть сетку')}</span>
          <span className="flex items-center gap-1 font-display text-gold">{tr('Войти<0>▸</0>', {}, [<span className="inline-block transition-transform duration-200 group-hover:translate-x-1" />])}</span>
        </div>
      </Link>
    </motion.div>
  );
}

/** Участники турнира: состав первого этапа (или пары первого раунда плей-офф) */
function rosterOf(bundle: TournamentBundle | null | undefined): string[] {
  if (!bundle) return [];
  const first = [...bundle.stages].sort((a, b) => a.ord - b.ord).find((s) => s.kind === 'swiss');
  if (first) return bundle.stageTeams.filter((x) => x.stage_id === first.id).map((x) => x.team_id);
  return bundle.matches.filter((m) => m.round === 1).flatMap((m) => [m.team_a, m.team_b]).filter((x): x is string => !!x);
}

function expectedTeams(t: Tournament, current?: Stage): number {
  if (t.format === 'single_elim') return t.playoff_size;
  return current?.team_count ?? 16;
}

/**
 * Правый блок баннера: живая сетка эмблем участников и счётчик команд.
 * Наведение (или тап по эмблеме на телефоне) показывает название команды, а не уводит со страницы.
 */
function Participants({ ids, teamMap, featured, max, expected }: { ids: string[]; teamMap: Map<string, Team>; featured?: boolean; max: number; expected: number }) {
  const [active, setActive] = useState<string | null>(null);
  const size = featured ? 34 : 28;
  const shown = ids.slice(0, max);
  const empty = Math.max(0, Math.min(max, expected) - shown.length);
  const cur = active ? teamMap.get(active) : null;
  return (
    <aside
      className={clsx('hidden shrink-0 flex-col rounded border border-[#2a3446] bg-[#0b0f17]/80 p-2 sm:flex', featured ? 'w-[188px]' : 'w-[156px]')}
      aria-label={tt('Участники: {length} команд', { length: ids.length })}
      onMouseLeave={() => setActive(null)}
    >
      <div className="flex items-baseline justify-between gap-1 px-0.5">
        <span className="whitespace-nowrap text-[10px] font-bold uppercase tracking-[0.12em] text-gold">{tt('Участники')}</span>
        <span className="num whitespace-nowrap text-[10px] text-fog">
          {ids.length || expected} {plural(ids.length || expected, [tt('команда'), tt('команды'), tt('команд')])}
        </span>
      </div>
      <div className="mt-1.5 grid grid-cols-4 gap-1">
        {shown.map((id) => {
          const team = teamMap.get(id);
          return (
            <span
              key={id}
              role="button"
              tabIndex={-1}
              title={team?.name}
              onMouseEnter={() => setActive(id)}
              onClick={(e) => {
                // тап по эмблеме показывает название, а не открывает турнир
                e.preventDefault();
                e.stopPropagation();
                setActive(id);
              }}
              className={clsx('grid aspect-square place-items-center rounded-sm transition', active === id ? 'bg-gold/15 ring-1 ring-gold/60' : 'hover:bg-white/[0.04]')}
            >
              <TeamLogo team={team} size={size} />
            </span>
          );
        })}
        {Array.from({ length: empty }).map((_, i) => (
          <span key={`e${i}`} className="grid aspect-square place-items-center rounded-sm border border-dashed border-[#2a3446] text-[11px] text-[#56637a]">
            ?
          </span>
        ))}
      </div>
      <div className="mt-1.5 h-4 truncate px-0.5 text-center text-[11px] leading-4">
        {cur ? (
          <span className="text-white">
            {cur.name} <span className="font-mono text-mute">· {cur.tag}</span>
          </span>
        ) : ids.length ? (
          <span className="text-mute">{tr('{v}наведите на эмблему', { v: ids.length > max ? `+${ids.length - max} · ` : '' })}</span>
        ) : (
          <span className="text-mute">{tt('состав после жеребьёвки')}</span>
        )}
      </div>
    </aside>
  );
}

function PrizeBlock({ pool, featured }: { pool: PoolInfo | null | undefined; featured?: boolean }) {
  if (!pool) return <div className="h-[86px] rounded border border-[#232d3d] bg-black/20" />;
  const perfect = pool.settled && pool.grand_winners > 0 ? Math.floor(pool.grand_cents / pool.grand_winners) : pool.grand_cents;
  return (
    <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-px overflow-hidden rounded border border-[#2a3446] bg-[#2a3446]">
      <div className="relative bg-[#0b0f17] px-3 py-2.5">
        <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-gold">{tt('Банк турнира')}</div>
        <div className={clsx('num mt-1 font-bold leading-none text-white', featured ? 'text-3xl sm:text-4xl' : 'text-2xl')}>{dollars(pool.total_cents)}</div>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-mute">
          <span>{tr('{v} игроков · {num}% — игрокам', { v: <b className="num text-fog">{num(pool.vip_entrants)}</b>, num: num(pool.rtp_bps / 100) })}</span>
          {pool.carryover_cents > 0 && (
            <span className="rounded-sm bg-gold/15 px-1 font-bold text-gold" title={tt('Невыигранный банк прошлых турниров')}>{tr('перенос +{carryover_cents}', { carryover_cents: dollars(pool.carryover_cents) })}</span>
          )}
        </div>
      </div>
      <div className="bg-[#0f1520] px-3 py-2.5">
        <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-emerald">{tt('Куш за 0 ошибок')}</div>
        <div className={clsx('num mt-1 font-bold leading-none text-emerald', featured ? 'text-2xl sm:text-3xl' : 'text-xl')}>{dollars(perfect)}</div>
        <div className="mt-1 text-[11px] text-mute">{tr('за 1 ошибку — {master_cents}', { master_cents: dollars(pool.master_cents) })}</div>
      </div>
    </div>
  );
}

function StatusPill({ open, finished, live }: { open: boolean; finished: boolean; live: boolean }) {
  if (finished) return <span className="rounded-sm border border-[#2e3a4e] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-mute">Final</span>;
  return (
    <span
      className={clsx(
        'flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em]',
        open ? 'border-emerald/50 bg-emerald/10 text-emerald' : 'border-ruby/40 bg-ruby/10 text-red-300',
      )}
    >
      <span className={clsx('h-1.5 w-1.5 rounded-full', open ? 'bg-emerald' : 'bg-ruby')} />
      {open ? 'Open' : live ? 'Locked · Live' : 'Locked'}
    </span>
  );
}

function LockCountdown({ at }: { at: string }) {
  const c = useCountdown(at);
  if (c.done) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    <span className={clsx('num font-bold', c.total < 3_600_000 ? 'text-red-300' : 'text-gold')}>
      lock {c.days > 0 ? tt('{days}д ', { days: c.days }) : ''}
      {pad(c.hours)}:{pad(c.minutes)}:{pad(c.seconds)}
    </span>
  );
}

/** Фактура: сетка-миллиметровка, мягкий янтарный свет из угла, диагональная штриховка справа */
function BannerBackdrop({ featured }: { featured?: boolean }) {
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      <div className="grid-glow absolute inset-0 opacity-70" />
      <div
        className="absolute inset-0 opacity-90 transition-opacity duration-300 group-hover:opacity-100"
        style={{ background: `radial-gradient(${featured ? '70% 90%' : '80% 100%'} at 100% 0%, rgb(245 158 11 / 0.10), transparent 60%)` }}
      />
      <div className="absolute -right-10 top-0 h-full w-40 rotate-12 opacity-[0.06]" style={{ background: 'repeating-linear-gradient(90deg, #F59E0B 0 2px, transparent 2px 10px)' }} />
    </div>
  );
}

/** Микро-маркировки в углах, как на брифинге: код слота и координаты сетки */
function CornerMarks({ code, slug }: { code: string; slug: string }) {
  const seed = [...slug].reduce((a, c) => a + c.charCodeAt(0), 0);
  const coord = `${(seed % 90).toString().padStart(2, '0')}.${(seed % 7) + 1}N · ${(seed % 180).toString().padStart(3, '0')}.${(seed % 9) + 1}E`;
  const tick = 'absolute h-2.5 w-2.5 border-[#3a475d] transition-colors duration-200 group-hover:border-gold';
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      <span className={clsx(tick, 'left-1.5 top-1.5 border-l border-t')} />
      <span className={clsx(tick, 'right-1.5 top-1.5 border-r border-t')} />
      <span className={clsx(tick, 'bottom-1.5 left-1.5 border-b border-l')} />
      <span className={clsx(tick, 'bottom-1.5 right-1.5 border-b border-r')} />
      <span className="absolute right-4 top-3 font-mono text-[9px] tracking-[0.15em] text-[#56637a] group-hover:text-gold/80">{code}</span>
      <span className="absolute bottom-[46px] right-4 hidden font-mono text-[9px] tracking-[0.12em] text-[#3d485c] sm:block">{coord}</span>
    </div>
  );
}

// =============================================================================== баннеры разделов

function SectionBanners() {
  const { session, club } = useApp();
  const seasons = useAsync(() => api.listSeasons(), []);
  const season = seasons.data?.find((s) => s.status === 'active') ?? seasons.data?.[0];
  const fund = season ? season.prize_fund_cents + season.rollover_cents : null;

  const items: { to: string; code: string; title: string; hook: string; figure: ReactNode; figLabel: string; tone: string }[] = [
    {
      to: '/season',
      code: 'S-01',
      title: tt('Сезонный рейтинг'),
      hook: tt('Очки всех турниров сезона в одной таблице — топ делит фонд'),
      figure: fund != null ? dollars(fund) : '—',
      figLabel: tt('фонд сезона'),
      tone: 'text-sky',
    },
    {
      to: '/club',
      code: 'C-01',
      title: tt('Клубная подписка'),
      hook: club?.club_active ? tt('Не прерывай подписку — стаж даёт бонус к очкам и защиту от ошибки') : tt('Качай стаж подписки и забирай бонус в сезоне'),
      figure: club?.tier ? <TierBadge tier={club.tier} /> : '+30%',
      figLabel: club?.tier ? tt('{streak_months} мес. подряд', { streak_months: club.streak_months }) : tt('бонус Major Legend'),
      tone: 'text-gold',
    },
    {
      to: '/payouts',
      code: 'P-01',
      title: tt('Выплаты и заявки'),
      hook: session ? tt('Призы турниров и сезона — вывод на свой кошелёк') : tt('Выигрыши зачисляются на баланс и выводятся заявкой'),
      figure: money(club?.wallet.available_cents ?? 0),
      figLabel: tt('доступно'),
      tone: 'text-emerald',
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 xl:grid-cols-1">
      {items.map((it) => (
        <Link key={it.to} to={it.to} className="group relative flex items-center gap-3 overflow-hidden rounded-md border border-[#232d3d] bg-[#121824] p-3.5 transition-colors hover:border-gold/70">
          <BannerBackdrop />
          <span className="pointer-events-none absolute right-2.5 top-2 font-mono text-[9px] tracking-[0.15em] text-[#56637a] group-hover:text-gold/80" aria-hidden>
            {it.code}
          </span>
          <div className="relative min-w-0 flex-1">
            <div className="font-display text-base leading-tight text-white">{it.title}</div>
            <div className="mt-0.5 line-clamp-2 text-xs leading-snug text-mute">{it.hook}</div>
          </div>
          <div className="relative shrink-0 text-right">
            <div className={clsx('num text-lg font-bold leading-none', it.tone)}>{it.figure}</div>
            <div className="mt-1 text-[10px] uppercase tracking-[0.08em] text-mute">{it.figLabel}</div>
          </div>
          <span className="relative font-display text-gold transition-transform duration-200 group-hover:translate-x-1" aria-hidden>
            ▸
          </span>
        </Link>
      ))}
    </div>
  );
}
