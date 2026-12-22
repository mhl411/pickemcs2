import clsx from 'clsx';
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useSeo } from '../seo/useSeo';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { tierLabel } from '../lib/tiers';
import { stageClosed } from '../lib/stage-phase';
import { stageTabLabel } from '../lib/constants';
import { Empty, Loader } from '../components/ui';
import { TeamLogo } from '../components/TeamLogo';
import { LockClock } from '../components/LockTimer';
import { SwissBoard } from '../features/pickem/SwissBoard';
import { readSwissDraft, writeSwissDraft } from '../features/pickem/draft';
import { filledCount, slotsFromPicks, totalSlots, type SwissSlots } from '../features/pickem/model';
import { dateShort, money, num, plural } from '../lib/format';
import type { PoolInfo, Stage, Team, Tournament, TournamentBundle } from '../lib/types';
import { t as tt, tr } from '../i18n';

/*
 * Главная. Первый экран — сам продукт: ближайший турнир и его доска, где можно сразу расставить команды
 * (черновик подхватит страница турнира). Ниже — расписание остальных турниров и лестница призов.
 */

const dollars = (cents: number) => money(Math.floor(cents / 100) * 100);
const NO_RESULTS = new Map<string, never>();

export function TournamentsPage() {
  const { pathname } = useLocation();
  useSeo({ kind: /\/tournaments\/?$/.test(pathname) ? 'tournaments' : 'home' });
  const list = useAsync(() => api.listTournaments(), []);
  const teams = useAsync(() => api.listTeams(), []);
  const teamMap = useMemo(() => new Map((teams.data ?? []).map((t) => [t.id, t])), [teams.data]);
  if (list.loading && !list.data) return <Loader />;

  const items = (list.data ?? []).filter((t) => t.status !== 'draft');
  const live = items.filter((t) => t.status !== 'finished').sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const done = items.filter((t) => t.status === 'finished');
  // первый экран — ближайший открытый не-VIP турнир
  const featured = live.find((t) => !t.is_vip && t.status === 'upcoming') ?? live[0];
  const rest = [...live.filter((t) => t !== featured), ...done];
  // единственный турнир уже на первом экране: раздел без строк не показываем, заголовок страницы остаётся для поиска и скринридера
  const onlyFeatured = !!featured && !rest.length;

  return (
    <div className="pb-12 lg:pt-2">
      {featured && <Featured key={featured.id} t={featured} teamMap={teamMap} />}

      <section className={clsx(featured && !onlyFeatured && 'mt-12 lg:mt-16')}>
        <h1 className={onlyFeatured ? 'sr-only' : 'font-display text-[22px] leading-tight text-white lg:text-[28px]'}>{tt("Турниры Counter-Strike 2 · Pick'Em")}</h1>
        {!items.length && (
          <div className="mt-4">
            <Empty title={tt('Пока нет турниров')}>{tt('Администратор скоро опубликует ближайший турнир.')}</Empty>
          </div>
        )}
        {rest.length > 0 && (
          <ul className="mt-3 divide-y divide-line border-y border-line lg:mt-5">
            {rest.map((t) => (
              <TournamentRow key={t.id} t={t} teamMap={teamMap} />
            ))}
          </ul>
        )}
      </section>

      {featured && <PrizeLadder t={featured} />}
    </div>
  );
}

const currentStage = (b: TournamentBundle | null | undefined) => b?.stages.find((s) => !stageClosed(s)) ?? b?.stages[b.stages.length - 1];

/** Участники турнира: состав первого этапа (или пары первого раунда плей-офф) */
function rosterOf(bundle: TournamentBundle | null | undefined): string[] {
  if (!bundle) return [];
  const first = [...bundle.stages].sort((a, b) => a.ord - b.ord).find((s) => s.kind === 'swiss');
  if (first) return bundle.stageTeams.filter((x) => x.stage_id === first.id).map((x) => x.team_id);
  return bundle.matches.filter((m) => m.round === 1).flatMap((m) => [m.team_a, m.team_b]).filter((x): x is string => !!x);
}

function hookLine(t: Tournament, current: Stage | undefined, closed: boolean): string {
  if (t.status === 'finished' || t.settled_at) return tt('Итоги подведены — смотри, кто угадал');
  if (closed) return tt('Приём закрыт — следи за своей сеткой по ходу матчей');
  if (current?.kind === 'playoffs') return tt('Угадай чемпиона и всех победителей плей-офф');
  if (current?.variant === 'groups') return tt('Угадай {slots_adv} команд, которые выйдут из групп', { slots_adv: current.slots_adv });
  return tt('Угадай, кто пройдёт этап — 3:0, 3:1/3:2 и 0:3');
}

// =============================================================================== первый экран

function Featured({ t, teamMap }: { t: Tournament; teamMap: Map<string, Team> }) {
  const { session, toast } = useApp();
  const bundle = useAsync(() => api.getBundle(t.slug), [t.slug]);
  const pool = useAsync(() => api.getPool(t.id), [t.id]);
  const entry = useAsync(() => api.getMyEntry(t.id), [t.id, session?.userId]);
  const phone = useMediaQuery('(max-width: 1023px)');
  const b = bundle.data;
  const stage = currentStage(b);
  const closed = !!stage && stageClosed(stage);
  const board = stage?.kind === 'swiss' && !closed ? stage : null;
  const stageTeams = useMemo(
    () =>
      board
        ? b!.stageTeams
            .filter((s) => s.stage_id === board.id)
            .sort((x, y) => (x.seed ?? 99) - (y.seed ?? 99))
            .map((s) => teamMap.get(s.team_id))
            .filter((x): x is Team => !!x)
        : [],
    [b, board, teamMap],
  );

  const [slots, setSlots] = useState<SwissSlots | null>(null);
  useEffect(() => {
    if (!board || !stageTeams.length) return;
    const saved = slotsFromPicks((entry.data?.swiss ?? []).filter((p) => p.stage_id === board.id), board);
    setSlots(readSwissDraft(board, new Set(stageTeams.map((x) => x.id))) ?? saved);
  }, [board, stageTeams, entry.data]);

  const picked = slots && board ? filledCount(slots) : 0;
  const href = `/tournaments/${t.slug}`;
  const p = pool.data;
  // банк собирается из взносов: пока участников нет, вместо нулей показываем доли (они ниже, в «Чем меньше ошибок…»)
  const emptyPool = !!p && p.jackpot_cents <= 0;

  return (
    <section className="grid gap-6 lg:grid-cols-[minmax(300px,0.42fr)_minmax(0,1fr)] lg:gap-10 xl:gap-14">
      <div className="flex min-w-0 flex-col">
        <h2 className="font-display text-[40px] leading-[0.98] text-white sm:text-[52px] min-[85rem]:text-[68px]">{t.name}</h2>
        <p className="mt-4 max-w-[36ch] text-[16px] leading-snug text-fog [text-wrap:balance] lg:text-[18px]">{hookLine(t, stage, closed)}</p>

        <div className="mt-6 grid grid-cols-2 gap-x-6 gap-y-5 lg:mt-8 lg:grid-cols-1">
          {!emptyPool && (
            <div>
              <div className="text-[13px] text-mute">{tt('Куш за 0 ошибок')}</div>
              <div className="num mt-1 text-[28px] font-bold leading-none text-gold lg:text-[44px]">{p ? dollars(p.jackpot_cents) : '—'}</div>
            </div>
          )}
          <div>
            <div className="text-[13px] text-mute">{tt('Приём закроется через')}</div>
            <div className="mt-1 text-[20px] leading-[28px] lg:text-[26px] lg:leading-tight">{stage ? <LockClock lockAt={stage.lock_at} forcedLocked={closed} /> : <span className="num text-mute">—</span>}</div>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3 lg:mt-8">
          <Link to={href} className="press flex h-[52px] w-full items-center justify-center rounded-sm bg-gold px-8 font-display text-[17px] font-semibold uppercase tracking-[0.03em] text-ink hover:bg-amber-400 sm:w-auto">
            {closed || picked ? tt('Открыть сетку') : tt('Собрать сетку')}
          </Link>
          <Link to="/guide" className="flex min-h-11 items-center text-[15px] font-medium text-fog underline decoration-line-2 underline-offset-[6px] hover:text-white">
            {tt('Как играть')}
          </Link>
        </div>
        <p className="mt-3 min-h-[2.6em] text-[13px] leading-snug text-mute lg:mt-4">
          {picked && board
            ? tt('Выбрано {n} из {total}. Прогноз засчитывается, когда нажмёшь «Зафиксировать» на странице турнира.', { n: picked, total: totalSlots(board) })
            : p
              ? !p.vip_entrants
                ? `${tt('{num}% — игрокам', { num: num(p.rtp_bps / 100) })}, ${tt('делится поровну')}`
                : tr('{v} игроков · {num}% — игрокам', { v: <span className="num">{num(p.vip_entrants)}</span>, num: num(p.rtp_bps / 100) })
              : null}
        </p>
      </div>

      <div className="min-w-0">
        {board && slots && stageTeams.length ? (
          <SwissBoard
            stage={board}
            teams={stageTeams}
            slots={slots}
            onChange={(s) => {
              setSlots(s);
              writeSwissDraft(board.id, s);
            }}
            locked={false}
            results={NO_RESULTS}
            matches={b!.swissMatches.filter((m) => m.stage_id === board.id)}
            showResults={false}
            onFull={(l) => toast(tt('Корзина «{l}» заполнена — уберите команду или бросьте на занятый слот для замены', { l }))}
          />
        ) : (
          b && !board ? <TeamWall ids={rosterOf(b)} teamMap={teamMap} count={stage?.team_count ?? 16} size={phone ? 30 : 48} /> : <BoardSkeleton />
        )}
      </div>
    </section>
  );
}

/** Место доски, пока грузятся данные: те же размеры, чтобы экран не прыгал */
function BoardSkeleton() {
  return (
    <div aria-hidden>
      <div className="grid grid-cols-8 gap-1 sm:gap-1.5">
        {Array.from({ length: 16 }, (_, i) => (
          <span key={i} className="h-[58px] rounded-sm bg-carbon sm:h-[clamp(76px,13.5vh,148px)]" />
        ))}
      </div>
      <div className="my-2 h-9 sm:my-3" />
      <div className="grid grid-cols-2 gap-2 sm:gap-3 sm:[grid-template-columns:2fr_6fr_2fr]">
        {['', 'order-last col-span-2 sm:order-none sm:col-span-1', ''].map((x, i) => (
          <span key={i} className={clsx('h-[104px] rounded-md bg-carbon sm:h-[calc(clamp(84px,16.5vh,168px)+60px)]', x)} />
        ))}
      </div>
    </div>
  );
}

/** Состав турнира, когда расставлять команды нельзя: этап закрыт или это плей-офф */
function TeamWall({ ids, teamMap, count, size }: { ids: string[]; teamMap: Map<string, Team>; count: number; size: number }) {
  const cells = ids.length ? ids : Array.from({ length: Math.min(16, count || 16) }, () => null);
  return (
    <ul className="grid grid-cols-4 gap-1 sm:grid-cols-8 sm:gap-1.5 lg:grid-cols-4 xl:grid-cols-8" aria-label={tt('Участники: {length} команд', { length: ids.length })}>
      {cells.slice(0, 16).map((id, i) => {
        const team = id ? teamMap.get(id) : undefined;
        return (
          <li key={id ?? i} className="flex h-[84px] min-w-0 flex-col items-center justify-center gap-2 rounded-sm border border-line bg-carbon-2 sm:h-[120px]">
            {team && (
              <>
                <TeamLogo team={team} size={size} />
                <span className="line-clamp-2 max-w-full px-1 text-center text-[12px] font-semibold leading-tight text-fog">{team.name}</span>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// =============================================================================== расписание

function TournamentRow({ t, teamMap }: { t: Tournament; teamMap: Map<string, Team> }) {
  const data = useAsync(() => Promise.all([api.getBundle(t.slug), api.getPool(t.id)]), [t.slug, t.id]);
  const [bundle, pool] = data.data ?? [null, null];
  const stage = currentStage(bundle);
  const roster = rosterOf(bundle);
  const finished = t.status === 'finished' || !!t.settled_at;
  const open = !!stage && !stageClosed(stage) && !finished;
  const bucketIndex = stage ? bundle!.stages.filter((x) => x.kind === 'swiss' && x.ord < stage.ord).length : 0;
  return (
    <li>
      <Link
        to={`/tournaments/${t.slug}`}
        aria-label={tt("{name}: открыть Pick'Em", { name: t.name })}
        className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-4 transition-colors duration-150 hover:bg-carbon focus-visible:-outline-offset-2 lg:grid-cols-[170px_minmax(0,1.1fr)_minmax(0,1fr)_120px_120px] lg:gap-x-6 lg:px-3"
      >
        <span className="text-[13px] max-lg:order-1 max-lg:col-span-2">
          {finished ? (
            <span className="text-mute">{tt('Завершён')}</span>
          ) : stage ? (
            <LockClock lockAt={stage.lock_at} forcedLocked={!open} />
          ) : (
            <span className="text-mute">—</span>
          )}
        </span>
        <span className="min-w-0 max-lg:order-2">
          <span className={clsx('block truncate font-display text-[19px] leading-tight lg:text-[22px]', finished ? 'text-fog' : 'text-white')}>{t.name}</span>
          <span className="mt-1 block truncate text-[13px] text-mute">
            {[t.is_vip ? 'VIP · Major Legend' : null, finished ? dateShort(t.ends_at) : stage ? stageTabLabel(stage, bucketIndex) : null, t.location].filter(Boolean).join(' · ')}
          </span>
        </span>
        <span className="flex min-w-0 items-center gap-1 overflow-hidden max-lg:order-4 max-lg:col-span-2" aria-hidden>
          {roster.slice(0, 8).map((id) => (
            <TeamLogo key={id} team={teamMap.get(id)} size={26} />
          ))}
          {roster.length > 8 && (
            <span className="num ml-1 whitespace-nowrap text-[12px] text-mute">
              +{roster.length - 8} {plural(roster.length - 8, [tt('команда'), tt('команды'), tt('команд')])}
            </span>
          )}
        </span>
        <Sum k={tt('Банк турнира')} v={pool?.total_cents} className="max-lg:hidden" tone="text-white" />
        <Sum k={tt('Куш 0 ошибок')} v={pool?.grand_cents} className="max-lg:order-3" tone={finished ? 'text-fog' : 'text-gold'} />
      </Link>
    </li>
  );
}

function Sum({ k, v, tone, className }: { k: string; v?: number; tone: string; className?: string }) {
  return (
    <span className={clsx('text-right', className)}>
      <span className="block text-[12px] text-mute">{k}</span>
      <span className={clsx('num block text-[17px] font-bold leading-tight', tone)}>{v == null ? '—' : dollars(v)}</span>
    </span>
  );
}

// =============================================================================== лестница призов

/** Как делится банк: длина полосы — доля банка. Все суммы — из серверного get_tournament_pool */
function PrizeLadder({ t }: { t: Tournament }) {
  const { club } = useApp();
  const pool = useAsync<PoolInfo | null>(() => api.getPool(t.id), [t.id]);
  const p = pool.data;
  if (!p?.tiers?.length) return null;
  const max = Math.max(...p.tiers.map((x) => x.pct));
  return (
    <section className="mt-12 grid gap-6 lg:mt-20 lg:grid-cols-[minmax(300px,0.42fr)_minmax(0,1fr)] lg:gap-10 xl:gap-14">
      <div>
        <h2 className="font-display text-[22px] leading-tight text-white lg:text-[28px]">{tt('Чем меньше ошибок, тем больше приз')}</h2>
        <p className="mt-3 max-w-[46ch] text-[15px] leading-relaxed text-fog">
          {tr('Приз тира делится поровну между игроками. Если в тире никого нет, деньги не сгорают — уходят ниже или в куш следующего турнира. <0>«Защита от 1 ошибки»</0> (стаж 4+ мес.) поднимает на тир выше.', {}, [<b className="font-semibold text-sky" />])}
        </p>
        {!club?.club_active && (
          <p className="mt-4 text-[15px]">
            <Link to="/club" className="text-white underline decoration-gold decoration-2 underline-offset-[6px] hover:decoration-white">{tt('Приз — только с подпиской')}</Link>
          </p>
        )}
      </div>
      <table className="w-full self-start text-[14px] lg:text-[15px]">
        <caption className="sr-only">{tt('Банк · {name}', { name: t.name })}</caption>
        <tbody>
          {p.tiers.map((x) => (
            <tr key={x.errors} className="border-b border-line">
              <th scope="row" className="w-[92px] py-3 text-left font-semibold text-white lg:w-[120px]">{tierLabel(x.errors)}</th>
              <td className="py-3 pr-4">
                <span className="flex items-center gap-3">
                  <span className={clsx('h-2.5 rounded-[2px]', x.errors === 0 ? 'bg-gold' : 'bg-emerald')} style={{ width: `${(x.pct / max) * 78}%`, opacity: x.errors < 2 ? 1 : 1 - x.errors * 0.16 }} />
                  <span className="num text-[12px] text-mute">{num(x.pct)}%</span>
                </span>
              </td>
              <td className={clsx('num py-3 text-right font-bold', x.errors === 0 ? 'text-[20px] text-gold' : 'text-white')}>{p.total_cents > 0 ? dollars(x.total_cents) : ''}</td>
            </tr>
          ))}
          <tr>
            <th scope="row" className="py-3 text-left font-semibold text-white">{tierLabel(5)}</th>
            <td className="py-3 pr-4 text-[13px] text-mute">{tt('без денег · бонус в сезонный рейтинг × стаж')}</td>
            <td className="num whitespace-nowrap py-3 text-right font-bold text-sky">{tt('+{five_error_bonus_points} очк.', { five_error_bonus_points: num(p.five_error_bonus_points) })}</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}
