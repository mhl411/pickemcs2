import clsx from 'clsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useSeo } from '../seo/useSeo';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { useShieldMonths } from '../hooks/useShieldMonths';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { tierLabel } from '../lib/tiers';
import { clockSynced, currentStage, stageClosed, stagePhase, type StagePhase } from '../lib/stage-phase';
import { stageLabel } from '../lib/constants';
import { Button, Empty, LoadError, Loader } from '../components/ui';
import { TeamLogo } from '../components/TeamLogo';
import { LockClock } from '../components/LockTimer';
import { poolLine } from '../components/PrizePool';
import { loadPool, useLockTick } from '../features/pickem/clock';
import { SwissBoard } from '../features/pickem/SwissBoard';
import { noteText } from '../features/pickem/draft';
import { filledCount, rosterReady, stageMatches, totalSlots } from '../features/pickem/model';
import { usePrediction } from '../features/pickem/usePrediction';
import { dateShort, dateTime, money, num, plural } from '../lib/format';
import type { PoolInfo, Stage, Team, Tournament, TournamentBrief } from '../lib/types';
import { t as tt, tr } from '../i18n';

/*
 * Главная. Первый экран — сам продукт: ближайший турнир и его доска, где можно сразу расставить команды
 * (черновик подхватит страница турнира). Ниже — расписание остальных турниров и лестница призов.
 */

const dollars = (cents: number) => money(Math.floor(cents / 100) * 100);
const NO_RESULTS = new Map<string, never>();

const DONE_STEP = 10;
const NO_BRIEF: TournamentBrief = { stages: [], stageTeams: [], matches: [] };

export function TournamentsPage() {
  const { pathname } = useLocation();
  useSeo({ kind: /\/tournaments\/?$/.test(pathname) ? 'tournaments' : 'home' });
  const { club } = useApp();
  const [doneShown, setDoneShown] = useState(DONE_STEP);
  const list = useAsync(() => api.listTournaments(), []);
  const teams = useAsync(() => api.listTeams(), []);
  const teamMap = useMemo(() => new Map((teams.data ?? []).map((t) => [t.id, t])), [teams.data]);

  const items = (list.data ?? []).filter((t) => t.status !== 'draft');
  const live = items.filter((t) => t.status !== 'finished').sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const done = items.filter((t) => t.status === 'finished').sort((a, b) => b.ends_at.localeCompare(a.ends_at));
  const shown = [...live, ...done.slice(0, doneShown)];
  // этапы и составы всех видимых турниров — одним запросом
  const briefs = useAsync(() => (list.data ? api.listBriefs(shown.map((t) => t.id)) : Promise.resolve(null)), [], [shown.map((t) => t.id).join()]);
  const briefOf = (t: Tournament) => briefs.data?.[t.id];
  useLockTick(live.flatMap((t) => briefOf(t)?.stages ?? []).filter((s) => !stageClosed(s)).map((s) => s.lock_at));

  // Первый экран — турнир, в котором сейчас можно собрать прогноз; если таких нет — ближайший объявленный.
  // Выбор не меняется, пока страница открыта: иначе доска подменилась бы под рукой, когда закроется приём.
  // Закрепляем после ответа о призах: с ним приходит время сервера, а часы устройства могли ошибиться
  const pinned = useRef<string>(undefined);
  const phaseOf = (t: Tournament) => {
    const st = currentStage(briefOf(t)?.stages ?? []);
    return st && stagePhase(st);
  };
  const mine = (t: Tournament) => !t.is_vip || !!club?.vip_access;
  const featured = !briefs.data
    ? undefined
    : live.find((t) => t.id === pinned.current) ??
      live.find((t) => !t.is_vip && phaseOf(t) === 'open') ??
      live.find((t) => mine(t) && phaseOf(t) === 'open') ??
      live.find((t) => !t.is_vip && phaseOf(t) === 'upcoming') ??
      live.find((t) => !t.is_vip) ??
      live[0];
  const pool = useAsync(() => (featured ? loadPool(featured.id) : Promise.resolve(null)), [featured?.id]);
  if (featured && (pool.data || pool.error)) pinned.current = featured.id;

  if (list.error && !list.data) return <LoadError title={tt('Турниры не загрузились')} error={list.error} retry={list.reload} />;
  if (!list.data) return <Loader />;
  const waiting = live.length > 0 && !briefs.data && !briefs.error;
  const rest = shown.filter((t) => t !== featured);
  // единственный турнир уже на первом экране: раздел без строк не показываем, заголовок страницы остаётся для поиска и скринридера
  const onlyFeatured = !!featured && !rest.length;

  return (
    <div className="pb-12 lg:pt-2">
      {briefs.error && !briefs.data ? (
        <LoadError title={tt('Этапы турниров не загрузились')} error={briefs.error} retry={briefs.reload} />
      ) : teams.error && !teams.data ? (
        <LoadError title={tt('Команды не загрузились')} error={teams.error} retry={teams.reload} />
      ) : null}
      {waiting && <Loader />}
      {featured && <Featured key={featured.id} t={featured} brief={briefOf(featured) ?? NO_BRIEF} pool={pool.data ?? null} clockAsked={!!pool.data || !!pool.error} teamMap={teamMap} teamsReady={!!teams.data} />}

      {!waiting && (
        <section className={clsx((featured || !!briefs.error) && !onlyFeatured && 'mt-12 lg:mt-16')}>
          <h1 className={onlyFeatured ? 'sr-only' : 'font-display text-[22px] leading-tight text-white lg:text-[28px]'}>{tt("Турниры Counter-Strike 2 · Pick'Em")}</h1>
          {!items.length && (
            <div className="mt-4">
              <Empty title={tt('Пока нет турниров')}>{tt('Администратор скоро опубликует ближайший турнир.')}</Empty>
            </div>
          )}
          {rest.length > 0 && (
            <ul className="mt-3 divide-y divide-line border-y border-line lg:mt-5">
              {rest.map((t) => (
                <TournamentRow key={t.id} t={t} brief={briefOf(t)} teamMap={teamMap} />
              ))}
            </ul>
          )}
          {done.length > doneShown && (
            <Button variant="outline" className="mt-4" loading={briefs.loading} onClick={() => setDoneShown((n) => n + DONE_STEP)}>
              {tt('Показать ещё')}
            </Button>
          )}
        </section>
      )}

      {featured && pool.data && <PrizeLadder t={featured} pool={pool.data} />}
    </div>
  );
}

/** Участники турнира: состав первого этапа (или пары первого раунда плей-офф) */
function rosterOf(b: TournamentBrief | undefined): string[] {
  if (!b) return [];
  const first = [...b.stages].sort((x, y) => x.ord - y.ord).find((s) => s.kind === 'swiss');
  if (first) return b.stageTeams.filter((x) => x.stage_id === first.id).map((x) => x.team_id);
  return b.matches.flatMap((m) => [m.team_a, m.team_b]).filter((x): x is string => !!x);
}

function hookLine(t: Tournament, current: Stage | undefined, phase: StagePhase | undefined, ready: boolean): string {
  if (t.status === 'finished' || t.settled_at) return tt('Итоги подведены — смотри, кто угадал');
  if (!current || phase === 'upcoming') return ready ? tt('Состав известен — приём скоро откроется') : tt('Приём ещё не открыт — ждём состав участников');
  if (phase !== 'open') return tt('Приём закрыт — следи за своей сеткой по ходу матчей');
  if (current.kind === 'playoffs') return tt('Угадай чемпиона и всех победителей плей-офф');
  if (current.variant === 'groups')
    return tt('Угадай {teams}, которые выйдут из групп', { teams: `${current.slots_adv} ${plural(current.slots_adv, [tt('команду'), tt('команды'), tt('команд')])}` });
  return tt('Угадай, кто пройдёт этап — 3:0, 3:1/3:2 и 0:3');
}

// =============================================================================== первый экран

/** clockAsked — сервер уже ответил, который час (или не ответил вовсе): до этого о закрытом приёме судить рано */
function Featured({ t, brief: b, pool: p, clockAsked, teamMap, teamsReady }: { t: Tournament; brief: TournamentBrief; pool: PoolInfo | null; clockAsked: boolean; teamMap: Map<string, Team>; teamsReady: boolean }) {
  const { session, ready, authError, retryAuth, club, toast } = useApp();
  const me = session?.userId ?? null;
  const entry = useAsync(() => api.getMyEntry(t.id), [t.id, me]);
  const phone = useMediaQuery('(max-width: 1023px)');
  const stage = currentStage(b.stages);
  const phase = stage && stagePhase(stage);
  const open = phase === 'open';
  const complete = !!stage && rosterReady(b, stage);
  // состав неполный — администратор меняет команду, и сервер прогнозы не примет; VIP-турнир собирает только Legend
  const board = open && complete && stage?.kind === 'swiss' && (!t.is_vip || club?.vip_access) ? stage : null;
  // группам нужны матчи: по ним команды разложены по группам
  const groups = useAsync(() => (board?.variant === 'groups' ? api.getBundle(t.slug) : Promise.resolve(null)), [t.slug, board?.variant]);
  const stageTeams = useMemo(
    () =>
      board
        ? b.stageTeams
            .filter((s) => s.stage_id === board.id)
            .sort((x, y) => (x.seed ?? 99) - (y.seed ?? 99))
            .map((s) => teamMap.get(s.team_id))
            .filter((x): x is Team => !!x)
        : [],
    [b, board, teamMap],
  );

  // пока свой прогноз не загружен, доску не показываем: пустая выдала бы себя за настоящую
  const lost = !session && authError ? authError : session && !entry.data ? entry.error : null;
  const known = ready && !lost && (clockSynced() || clockAsked) && (!session || !!entry.data);
  // правки — по тем же правилам, что на странице турнира: она и подхватит этот черновик
  const game = useMemo(() => (stage?.kind === 'swiss' ? { tournament: t, stages: [stage], stageTeams: b.stageTeams, matches: [], questions: [] } : null), [t, b, stage]);
  const my = usePrediction(game, entry, me, known);
  // кто собирает сетку прямо сейчас; undefined — доску ещё не трогали
  const [hand, setHand] = useState<string | null>();
  const touched = hand === me;
  // Срок вышел на глазах у игрока: сетку он мог уже сохранить в соседнем окне
  useEffect(() => {
    if (touched && !open) void entry.reload();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  // Пока сетку собирают, строка занята счётом. «Не сохранено» говорим только тому, у кого срок вышел на глазах: удалить черновик
  // может лишь страница турнира (здесь этап не перечитывают, а срок могли сдвинуть), и строка повторялась бы при каждом заходе
  const note = stage && touched !== open ? my.notes[stage.id] : undefined;

  const slots = known && board ? (my.choice.swiss[board.id] ?? null) : null;
  // сетки плей-офф на главной нет, но сохранённый прогноз виден: в сводке — пары первого раунда, всего матчей 2n − 1
  const bracket = open && stage?.kind === 'playoffs' ? stageMatches(b, stage) : [];
  const pairs = bracket.length;
  const picked = slots ? filledCount(slots) : pairs ? (entry.data?.playoffs.length ?? 0) : 0;
  const total = board ? totalSlots(board) : 2 * pairs - 1;
  const kept = !slots || !my.dirty(board!);
  // приём плей-офф: в игре только эти пары, остальные команды турнира уже выбыли
  const wall = rosterOf(pairs ? { ...b, stages: [], matches: bracket } : b);
  const href = `/tournaments/${t.slug}`;
  // банк собирается из взносов: пока участников нет, вместо нулей показываем доли (они ниже, в «Чем меньше ошибок…»)
  const emptyPool = !!p && p.jackpot_cents <= 0;

  return (
    <section className="grid gap-6 lg:grid-cols-[minmax(300px,0.42fr)_minmax(0,1fr)] lg:gap-10 xl:gap-14">
      <div className="flex min-w-0 flex-col">
        <h2 className="font-display text-[40px] leading-[0.98] text-white sm:text-[52px] min-[85rem]:text-[68px]">{t.name}</h2>
        <p className="mt-4 max-w-[36ch] text-[16px] leading-snug text-fog [text-wrap:balance] lg:text-[18px]">{hookLine(t, stage, phase, complete)}</p>

        <div className="mt-6 grid grid-cols-2 gap-x-6 gap-y-5 lg:mt-8 lg:grid-cols-1">
          {!emptyPool && (
            <div>
              <div className="text-[13px] text-mute">{tt('Куш за 0 ошибок')}</div>
              <div className="num mt-1 text-[28px] font-bold leading-none text-gold lg:text-[44px]">{p ? dollars(p.jackpot_cents) : '—'}</div>
            </div>
          )}
          {stage && (
            <div>
              <div className="text-[13px] text-mute">{open ? tt('Приём закроется через') : phase === 'upcoming' ? tt('Дедлайн этапа') : stageLabel(b.stages, stage)}</div>
              <div className="mt-1 text-[20px] leading-[28px] lg:text-[26px] lg:leading-tight">
                {phase === 'upcoming' ? <span className="num font-bold text-fog">{dateTime(stage.lock_at)}</span> : <LockClock lockAt={stage.lock_at} forcedLocked={!open} />}
              </div>
            </div>
          )}
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3 lg:mt-8">
          <Link to={href} className="press flex h-[52px] w-full items-center justify-center rounded-sm bg-gold px-8 font-display text-[17px] font-semibold uppercase tracking-[0.03em] text-ink hover:bg-amber-400 sm:w-auto">
            {!stage || phase === 'upcoming' ? tt('Открыть турнир') : !open || picked ? tt('Открыть сетку') : tt('Собрать сетку')}
          </Link>
          <Link to="/guide" className="flex min-h-11 items-center text-[15px] font-medium text-fog underline decoration-line-2 underline-offset-[6px] hover:text-white">
            {tt('Как играть')}
          </Link>
        </div>
        <p className={clsx('mt-3 min-h-[2.6em] text-[13px] leading-snug lg:mt-4', note ? 'text-gold' : 'text-mute')} role="status">
          {note
            ? noteText(note, (id) => teamMap.get(id)?.name ?? '—')
            : picked && kept
              ? tt('Прогноз сохранён · {n}/{total}. Менять можно до закрытия приёма.', { n: picked, total })
              : picked
                ? tt('Выбрано {n} из {total}. Прогноз засчитывается, когда нажмёшь «Зафиксировать» на странице турнира.', { n: picked, total })
                : p && poolLine(p)}
        </p>
      </div>

      <div className="min-w-0">
        {board && lost ? (
          <LoadError title={tt('Не удалось загрузить прогноз')} error={lost} retry={session ? entry.reload : retryAuth} />
        ) : board && slots && stageTeams.length ? (
          <SwissBoard
            stage={board}
            teams={stageTeams}
            slots={slots}
            onChange={(s) => {
              setHand(me);
              my.setSwiss(board, s);
            }}
            locked={false}
            results={NO_RESULTS}
            matches={(groups.data?.swissMatches ?? []).filter((m) => m.stage_id === board.id)}
            showResults={false}
            onFull={(l) => toast(tt('Корзина «{l}» заполнена — уберите команду или бросьте на занятый слот для замены', { l }))}
          />
        ) : teamsReady && !board ? (
          <TeamWall ids={wall} teamMap={teamMap} count={stage?.team_count ?? 16} size={phone ? 30 : 48} />
        ) : (
          <BoardSkeleton />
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
    <ul className="grid grid-cols-4 gap-1 sm:grid-cols-8 sm:gap-1.5 lg:grid-cols-4 xl:grid-cols-8" aria-label={`${tt('Участники')}: ${ids.length} ${plural(ids.length, [tt('команда'), tt('команды'), tt('команд')])}`}>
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

function TournamentRow({ t, brief, teamMap }: { t: Tournament; brief?: TournamentBrief; teamMap: Map<string, Team> }) {
  const pool = useAsync(() => api.getPool(t.id), [t.id]).data;
  const stage = currentStage(brief?.stages ?? []);
  const phase = stage && stagePhase(stage);
  const roster = rosterOf(brief);
  const finished = t.status === 'finished' || !!t.settled_at;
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
          ) : phase === 'upcoming' ? (
            <span className="text-fog">{tt('Приём ещё не открыт')}</span>
          ) : stage ? (
            <LockClock lockAt={stage.lock_at} forcedLocked={phase !== 'open'} />
          ) : (
            <span className="text-mute">—</span>
          )}
        </span>
        <span className="min-w-0 max-lg:order-2">
          <span className={clsx('block truncate font-display text-[19px] leading-tight lg:text-[22px]', finished ? 'text-fog' : 'text-white')}>{t.name}</span>
          <span className="mt-1 block truncate text-[13px] text-mute">
            {[t.is_vip ? 'VIP · Major Legend' : null, finished ? dateShort(t.ends_at) : stage ? stageLabel(brief!.stages, stage) : null, t.location].filter(Boolean).join(' · ')}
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
        <Sum k={tt('Призовой фонд')} v={pool?.total_cents} className="max-lg:hidden" tone="text-white" />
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

/** Как делится фонд: длина полосы — доля фонда. Все суммы — из серверного get_tournament_pool */
function PrizeLadder({ t, pool: p }: { t: Tournament; pool: PoolInfo }) {
  const { session, club } = useApp();
  const shieldFrom = useShieldMonths();
  if (!p.tiers?.length) return null;
  const max = Math.max(...p.tiers.map((x) => x.pct));
  return (
    // relative — ради подписи таблицы (sr-only): без него она растягивала бы весь документ и страница уезжала под шапкой
    <section className="relative mt-12 grid gap-6 lg:mt-20 lg:grid-cols-[minmax(300px,0.42fr)_minmax(0,1fr)] lg:gap-10 xl:gap-14">
      <div>
        <h2 className="font-display text-[22px] leading-tight text-white lg:text-[28px]">{tt('Чем меньше ошибок, тем больше приз')}</h2>
        <p className="mt-3 max-w-[46ch] text-[15px] leading-relaxed text-fog">
          {p.carryover_enabled !== false
            ? tr('Приз тира делится поровну между игроками. Если в тире никого нет, деньги не сгорают — уходят ниже или в куш следующего турнира. <0>«Защита от 1 ошибки»</0> (стаж {n}+ мес.; по рангу на момент последнего сохранения прогноза) поднимает на тир выше.', { n: shieldFrom }, [<b className="font-semibold text-sky" />])
            : tr('Приз тира делится поровну между игроками. Если в тире никого нет, деньги не сгорают — уходят ниже или в сезонный фонд. <0>«Защита от 1 ошибки»</0> (стаж {n}+ мес.; по рангу на момент последнего сохранения прогноза) поднимает на тир выше.', { n: shieldFrom }, [<b className="font-semibold text-sky" />])}
        </p>
        {(!session || (club && !club.club_active)) && (
          <p className="mt-4 text-[15px]">
            <Link to="/club" className="text-white underline decoration-gold decoration-2 underline-offset-[6px] hover:decoration-white">{tt('Приз — только с подпиской')}</Link>
          </p>
        )}
      </div>
      <table className="w-full self-start text-[14px] lg:text-[15px]">
        <caption className="sr-only">{tt('Призовой фонд · {name}', { name: t.name })}</caption>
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
            <td className="py-3 pr-4 text-[13px] text-mute">{tt('без денег · бонус в сезонный рейтинг × стаж, если заполнены все слоты')}</td>
            <td className="num whitespace-nowrap py-3 text-right font-bold text-sky">{tt('+{five_error_bonus_points} очк.', { five_error_bonus_points: num(p.five_error_bonus_points) })}</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}
