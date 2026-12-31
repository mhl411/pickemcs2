import clsx from 'clsx';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { useApp } from '../../lib/app-context';
import { useAsync } from '../../hooks/useAsync';
import { useSeo } from '../../seo/useSeo';
import { track } from '../../analytics';
import { NotFoundPage } from '../../pages/NotFoundPage';
import type { ClubInfo, Coin, LiveScore, MyEntry, PoolInfo, ResultBucket, Season, Stage, Team, TournamentBundle } from '../../lib/types';
import { Badge, Button, Empty, LoadError, Loader, Modal } from '../../components/ui';
import { PrizePool } from '../../components/PrizePool';
import { LockClock } from '../../components/LockTimer';
import { TeamLogo } from '../../components/TeamLogo';
import { Glyph } from '../../components/icons';
import { poolLabel } from '../../lib/tiers';
import { isBlocked } from '../../lib/billing';
import { clockSynced, currentStage, phaseLabel, questionOpen, serverNow, shortCountdown, stageClosed, stagePhase, stageStarted, type StagePhase } from '../../lib/stage-phase';
import { TierBadge } from '../../components/club';
import { dateShort, dateTime, money, num, plural } from '../../lib/format';
import { rememberNext } from '../../lib/next';
import { roundLabel, stageLabel } from '../../lib/constants';
import { loadPool, useLockTick } from './clock';
import { noteText, type Note } from './draft';
import { SwissBoard } from './SwissBoard';
import { EventTable } from './EventTable';
import { LiveBoard, LiveCard } from './LiveBoard';
import { playoffLosers, playoffState, swissRecords, swissState, type PickState } from './live';
import { PlayoffBracket } from './PlayoffBracket';
import { ProToolsButton } from './ProTools';
import { BonusQuestions } from './BonusQuestions';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { filledCount, rosterIds, rosterReady, slotsToPayload, stageMatches, stageState, totalSlots, type PlayoffPicks, type StageState, type SwissSlots } from './model';
import { BONUS, useGame, usePrediction } from './usePrediction';
import { getLocale, t as tt, tr } from '../../i18n';

type TabKey = string; // 'table' | `stage-<ord>` | 'bonus' | 'live'

/** Опрос результатов, пока идут матчи и страница на экране */
const POLL_MS = 60_000;

/** Сервер отказал, потому что у нас устаревший турнир: сдвинули срок, сменили состав, закрыли приём */
const OUTDATED = /STAGE_LOCKED|STAGE_NOT_READY|TEAM_NOT_IN_STAGE|MATCH_NOT_IN_STAGE|INVALID_PICK|PLAYOFF_TEAMS_NOT_SET|TOURNAMENT_CLOSED|QUESTION_LOCKED/;

/** Крупные цифры верхней панели — без центов, чтобы читались на телефоне */
const dollars = (cents: number) => money(Math.floor(cents / 100) * 100);

export function TournamentPage() {
  const { slug = '' } = useParams();
  const { session, ready, authError, retryAuth, club, clubError, toast, fail } = useApp();
  const me = session?.userId ?? null;
  const { bundle, entry, refresh, forget } = useGame(slug, me);
  const teams = useAsync(() => api.listTeams(), []);
  const t = bundle.data?.tournament;
  const pool = useAsync(() => (t ? loadPool(t.id) : Promise.resolve(null)), [t?.id, me]);
  const seasons = useAsync(() => api.listSeasons(), []);
  // живой счёт и монета; null — на сервере ещё нет миграции 0022, тогда раздел не показывается
  const live = useAsync(() => (t ? api.liveScore(t.id) : Promise.resolve(undefined)), [t?.id, me]);
  const coin = useAsync(() => (t ? api.getCoin(t.id) : Promise.resolve(undefined)), [t?.id, me]);
  const [params] = useSearchParams();

  // SEO: название, статус, формат и участники турнира; несуществующий/удалённый — noindex
  const seoTeams = (() => {
    const b0 = bundle.data;
    if (!b0) return [] as string[];
    const names = new Map((teams.data ?? []).map((x) => [x.id, x.name]));
    const ids = new Set([...b0.stageTeams.map((x) => x.team_id), ...b0.matches.flatMap((m) => [m.team_a, m.team_b])].filter((x): x is string => !!x));
    return [...ids].map((id) => names.get(id)).filter((x): x is string => !!x).sort();
  })();
  useEffect(() => {
    if (t) track('view_tournament', { tournament_slug: t.slug, tournament_name: t.name, status: t.status, format: t.format });
  }, [t?.slug]); // eslint-disable-line react-hooks/exhaustive-deps
  useSeo(
    t
      ? {
          kind: 'tournament',
          t: {
            slug: t.slug, name: t.name, location: t.location, format: t.format, playoff_size: t.playoff_size,
            starts_at: t.starts_at, ends_at: t.ends_at, is_vip: t.is_vip, teams: seoTeams,
            status: t.settled_at ? 'settled' : t.status === 'upcoming' && bundle.data?.stages.some((s) => s.status === 'open') ? 'open' : t.status,
          },
        }
      : // «не найден» — только когда сервер так и ответил: при сбое связи страницу нельзя убирать из поиска
        bundle.data === null
        ? { kind: 'notfound' }
        : null,
  );

  const [tab, setTab] = useState<TabKey>(() => ['live', BONUS].find((x) => x === params.get('tab')) ?? '');
  const [showResults, setShowResults] = useState(true);
  const phone = useMediaQuery('(max-width: 1023px)');
  // ≥1280px справа от доски стоит колонка действия; уже — та же информация полосой под доской
  const wide = useMediaQuery('(min-width: 1280px)');
  const [infoOpen, setInfoOpen] = useState(false);

  const poll = useRef<(back: boolean) => void>(() => {});
  useEffect(() => {
    let last = Date.now();
    const run = (back: boolean) => {
      // модуль: часы устройства могли перевести назад
      if (document.visibilityState !== 'visible' || Math.abs(Date.now() - last) < (back ? 15_000 : POLL_MS - 1000)) return;
      last = Date.now();
      poll.current(back);
    };
    const onShow = () => run(true);
    const i = setInterval(() => run(false), POLL_MS);
    document.addEventListener('visibilitychange', onShow);
    return () => {
      clearInterval(i);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, []);

  const b = bundle.data;
  const teamMap = useMemo(() => new Map((teams.data ?? []).map((x) => [x.id, x])), [teams.data]);
  // в состав добавили команду, которой ещё не было, когда загружался список
  useEffect(() => {
    if (b && teams.data && [...b.stageTeams.map((x) => x.team_id), ...b.matches.flatMap((m) => [m.team_a, m.team_b])].some((id) => id && !teamMap.has(id))) void teams.reload();
  }, [b]); // eslint-disable-line react-hooks/exhaustive-deps

  // этап закрывается на глазах у игрока: экран меняется в ту же секунду
  useLockTick([...(b?.stages ?? []).filter((s) => stagePhase(s) === 'open'), ...(b?.questions ?? []).filter(questionOpen)].map((x) => x.lock_at));

  // Пока прогноз игрока не загружен, пустую доску показывать нельзя: её сохранение стёрло бы настоящий прогноз.
  // VIP-доступ тоже ждём: иначе доска успела бы принять выбор, а потом закрыться.
  const lost = !session && authError ? authError : session && !entry.data ? entry.error : null;
  // Часы устройства говорят, что срок вышел, а сервер своего времени ещё не назвал (оно приходит с призовым фондом): подождём его
  const doubt = !clockSynced() && !pool.data && !pool.error && !!b?.stages.some((s) => s.status === 'open' && stageStarted(s));
  const known = ready && !lost && !doubt && (!session || (!!entry.data && !(t?.is_vip && !club && !clubError)));
  const my = usePrediction(b, entry, me, known, forget);
  // Часы устройства перевели — сначала время сервера, потом прогноз: иначе открытый приём показался бы закрытым
  const recheck = async (clock = false) => {
    if (clock || !clockSynced()) await pool.reload();
    await refresh();
  };
  useEffect(() => {
    if (my.unsure) recheck().catch(() => {}); // нет связи — спросит следующий опрос
  }, [my.unsure]); // eslint-disable-line react-hooks/exhaustive-deps
  const board = useRef<HTMLDivElement>(null);

  // по умолчанию — первый открытый этап (или последний, если всё закрыто)
  useEffect(() => {
    if (!b || tab === 'table' || (tab === BONUS && b.questions.length) || (tab === 'live' && live.data !== null) || b.stages.some((s) => `stage-${s.ord}` === tab)) return;
    const st = currentStage(b.stages);
    if (st) setTab(`stage-${st.ord}`);
  }, [b, tab, live.data]);

  if (!b && bundle.error) return <LoadError title={tt('Турнир не загрузился')} error={bundle.error} retry={bundle.reload} />;
  if (b === undefined) return <Loader />;
  // несуществующий или удалённый турнир — тот же экран 404 (noindex), на хостинге адрес отдаёт статус 404
  if (!b || !t) return <NotFoundPage />;

  const stage = b.stages.find((s) => `stage-${s.ord}` === tab);
  const vipBlocked = t.is_vip && (!session || (!!club && !club.vip_access));
  const openQ = b.questions.filter(questionOpen);
  const firstStage = b.stages[0];
  const firstLock = pool.data?.first_lock_at ?? b.stages.map((s) => s.lock_at).sort()[0];

  const save = async (st?: Stage) => {
    try {
      await my.save(st);
      toast(st ? tt('{name}: прогноз сохранён', { name: stageLabel(b.stages, st) }) : tt('Ответы на бонусные вопросы сохранены'), 'success');
      // ключевая конверсия Google Ads / GA4
      if (st) track('submit_pickem', { tournament_slug: t.slug, tournament_name: t.name, stage: st.name, stage_kind: st.kind, vip: t.is_vip });
      refresh().catch(() => {}); // и турнир: в новом прогнозе может быть команда, которой в прежнем составе ещё нет
      void coin.reload();
      void pool.reload();
    } catch (e) {
      fail(e);
      // ответ мог потеряться уже после записи, а отказ — значит, что турнир изменился: в обоих случаях правду знает сервер
      refresh().catch(() => {});
      if (OUTDATED.test(e instanceof Error ? e.message : '')) void pool.reload();
    }
  };

  // Страница обновляется сама: до старта администратор мог сдвинуть срок или сменить команду, потом идут результаты, счёт и монета,
  // а прогноз игрок мог сохранить на другом устройстве или в соседнем окне
  poll.current = (back) => {
    if (t.settled_at || my.saving) return;
    const started = b.stages.some(stageStarted);
    recheck(back).catch(() => {});
    if (!started) return;
    if (live.data !== null) void live.reload();
    if (coin.data !== null) void coin.reload();
  };

  const hasLive = !!live.data || (!!live.error && live.data !== null);
  const isLive = tab === 'live';
  // «Таблица» и «Рейтинг» — на всю ширину, без колонки действия
  const isTable = tab === 'table' || isLive;
  const tabs: { key: TabKey; stage?: Stage }[] = [
    { key: 'table' },
    ...b.stages.map((s) => ({ key: `stage-${s.ord}` as TabKey, stage: s })),
    ...(b.questions.length ? [{ key: BONUS as TabKey }] : []),
    ...(hasLive ? [{ key: 'live' as TabKey }] : []),
  ];
  // «Результаты» меняет прогноз на итог этапа, поэтому переключатель появляется, когда внесены итоги всех команд швейцарки
  const stageSize = stage ? rosterIds(b, stage).size : 0;
  const hasResults = stage?.kind === 'swiss' && stageSize > 0 && b.swissResults.filter((r) => r.stage_id === stage.id).length >= stageSize;
  const reload = async () => {
    try {
      await Promise.all([refresh(), teams.reload(), pool.reload(), live.reload(), coin.reload()]);
      toast(tt('Данные обновлены'), 'info');
    } catch (e) {
      fail(e);
    }
  };

  /** Сколько заполнено: слоты этапа или ответы на открытые вопросы */
  const progressOf = (st?: Stage): [number, number] =>
    !st
      ? [openQ.filter((q) => my.choice.bonus[q.id]).length, openQ.length]
      : st.kind === 'swiss'
        ? [filledCount(my.choice.swiss[st.id]), totalSlots(st)]
        : [Object.keys(my.choice.playoff[st.id]).length, stageMatches(b, st).length];
  const dirtyTab = (st?: Stage) => known && (!st || !stageClosed(st)) && my.dirty(st);

  const state: StageState = stage ? stageState(b, stage) : openQ.length ? 'open' : 'locked';
  const phase: StagePhase = state === 'paused' ? 'open' : state;
  const canEdit = known && state === 'open' && !vipBlocked;
  const [done, total] = progressOf(stage);
  const dirty = canEdit && my.dirty(stage);
  const step = nextStep({
    state,
    first: stage === firstStage,
    ready: !!stage && rosterReady(b, stage),
    bonus: !stage,
    loggedIn: !!session,
    vipBlocked,
    left: Math.max(0, total - done),
    dirty,
  });

  const season = seasons.data?.find((x) => x.id === t.season_id) ?? null;
  const proTools = stage && known && phase !== 'upcoming' ? <ProToolsButton bundle={b} stage={stage} teamMap={teamMap} entry={entry.data ?? null} onChanged={reload} /> : null;
  const action: ActionProps = {
    // ближайший срок из тех вопросов, на которые ещё можно ответить
    lockAt: stage?.lock_at ?? (openQ.length ? openQ : b.questions).map((q) => q.lock_at).sort()[0] ?? t.starts_at,
    phase,
    step: known ? step : lost ? { text: tt('Прогноз не загрузился'), short: tt('Прогноз не загрузился'), tone: 'text-red-300' } : { text: tt('Загружаем прогноз…'), short: tt('Загружаем прогноз…'), tone: 'text-mute' },
    done,
    total,
    canEdit,
    dirty,
    saving: my.saving,
    loggedIn: !!session,
    loginBack: `/tournaments/${t.slug}${stage ? '' : `?tab=${BONUS}`}`,
    onSave: () => void save(stage),
    onReset: () => {
      my.reset(stage);
      board.current?.scrollTo({ top: 0 }); // там строка «Вернуть»
    },
    live: live.data ?? null,
    onLive: () => setTab('live'),
  };
  const stake = stakeOf({ pool: pool.data, club, entry: entry.data, begun: serverNow() >= Date.parse(firstLock ?? ''), settled: !!t.settled_at });
  const noteId = stage?.id ?? BONUS;
  const note = known && !isTable ? my.notes[noteId] : undefined;

  return (
    <div className="phone-fit gap-2 lg:gap-3">
      <header className="flex shrink-0 items-center gap-2 lg:gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="line-clamp-2 font-display text-[17px] leading-tight text-white lg:truncate lg:text-[26px] lg:leading-none">{t.name}</h1>
          <p className="mt-1.5 hidden items-center gap-2 truncate text-[13px] leading-none text-mute lg:flex">
            {t.is_vip && <Badge className="border-gold/50 text-gold">VIP · Major Legend</Badge>}
            {dateShort(t.starts_at)} — {dateShort(t.ends_at)}
            {t.location ? ` · ${t.location}` : ''}
          </p>
        </div>
        {!phone && (!wide || isTable) && <PrizeStrip pool={pool.data ?? null} onInfo={() => setInfoOpen(true)} />}
        <div className="flex shrink-0 gap-1.5">
          {!wide && proTools}
          <ShareButton name={t.name} slug={t.slug} />
          <IconButton label={tt('Обновить данные')} onClick={reload} glyph="refresh" className="hidden lg:grid" />
          {phone && <IconButton label={tt('Призовой фонд и правила')} onClick={() => setInfoOpen(true)} glyph="info" />}
        </div>
      </header>
      {phone && <PrizeStrip pool={pool.data ?? null} onInfo={() => setInfoOpen(true)} fill />}

      <div className={clsx('flex shrink-0 gap-x-4 border-b border-line', phone && 'flex-col sm:flex-row')}>
        <StageTabs bundle={b} tabs={tabs} active={tab} onSelect={setTab} progress={(st) => (known ? progressOf(st).join('/') : '')} dirty={dirtyTab} />
        {hasResults && (
          <div className={clsx('flex shrink-0 items-center gap-3', phone ? 'pb-2 pt-1.5 sm:ml-auto sm:pb-1.5 sm:pt-0' : 'ml-auto pb-1.5')}>
            <label className="ml-auto flex min-h-8 cursor-pointer items-center gap-2 whitespace-nowrap text-[13px] text-fog">
              {tr('{v}Результаты', { v: <input type="checkbox" className="h-4 w-4 accent-[#10B981]" checked={showResults} onChange={(e) => setShowResults(e.target.checked)} /> })}
            </label>
          </div>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2 xl:flex-row xl:gap-5">
        <div ref={board} className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
          {note && <NoteLine note={note} teamMap={teamMap} onTake={() => my.take(noteId)} onClose={() => my.dismiss(noteId)} />}
          {isLive ? (
            <LiveBoard bundle={b} live={live.data ?? null} coin={coin.data ?? null} error={live.error} onRetry={live.reload} wide={!phone} />
          ) : !teams.data && tab !== BONUS ? (
            teams.error ? <LoadError title={tt('Команды не загрузились')} error={teams.error} retry={teams.reload} /> : <Loader />
          ) : isTable ? (
            <EventTable bundle={b} teamMap={teamMap} phone={phone} />
          ) : lost ? (
            <LoadError title={tt('Не удалось загрузить прогноз')} error={lost} retry={session ? entry.reload : retryAuth} />
          ) : !known ? (
            <Loader />
          ) : stage ? (
            <StageView
              bundle={b}
              stage={stage}
              teamMap={teamMap}
              swiss={my.choice.swiss[stage.id]}
              showResults={showResults}
              setSwiss={(s) => my.setSwiss(stage, s)}
              playoff={my.choice.playoff[stage.id]}
              setPlayoff={(p) => my.setPlayoff(stage, p)}
              locked={!canEdit}
              // собирать нельзя не потому, что этап закрыт: он ещё не открыт, состав меняют или это VIP-турнир
              lockedNote={canEdit || state === 'locked' || state === 'finished' ? undefined : step.text}
              phone={phone}
            />
          ) : (
            <BonusQuestions
              questions={b.questions}
              answers={my.choice.bonus}
              onAnswer={my.setAnswer}
              readOnly={vipBlocked}
              weight={season ? season.bonus_multiplier * (t.is_vip ? season.vip_multiplier : 1) : 1}
            />
          )}
        </div>
        {isTable ? null : wide ? (
          <Rail
            action={action}
            pool={pool.data ?? null}
            score={entry.data?.score ?? null}
            coin={coin.data ?? null}
            vipBlocked={vipBlocked}
            stake={stake}
            onInfo={() => setInfoOpen(true)}
            proTools={proTools}
          />
        ) : (
          <ActionBar {...action} />
        )}
      </div>

      <Modal open={infoOpen} onClose={() => setInfoOpen(false)} title={tt('{name} · призы и правила', { name: t.name })} wide={!phone}>
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
          <div className="min-w-0 space-y-5">
            <ParticipationCard bundle={b} vipBlocked={vipBlocked} stake={stake} firstLock={firstLock} />
            {entry.data?.score && <ScoreSummary score={entry.data.score} />}
            <RulesCard season={season} bundle={b} />
          </div>
          <div className="min-w-0">
            {pool.data ? <PrizePool pool={pool.data} /> : !!pool.error && <LoadError title={tt('Призовой фонд не загрузился')} error={pool.error} retry={pool.reload} />}
          </div>
        </div>
      </Modal>
    </div>
  );
}

/** Что случилось с выбором игрока, пока его не было или пока менялся этап. Висит, пока не закроют или не сохранят */
function NoteLine({ note, teamMap, onTake, onClose }: { note: Note; teamMap: Map<string, Team>; onTake: () => void; onClose: () => void }) {
  return (
    <div role="status" className="mb-2 flex items-start gap-1 rounded-md border border-gold/40 bg-gold/10 py-1 pl-3 pr-1 text-[13px] leading-snug text-fog sm:mb-3">
      <p className="min-w-0 flex-1 self-center py-2">{noteText(note, (id) => teamMap.get(id)?.name ?? '—')}</p>
      {(note.kind === 'stale' || note.kind === 'more' || note.kind === 'reset') && (
        <button type="button" onClick={onTake} className="press h-10 shrink-0 rounded-sm px-3 font-semibold text-gold hover:text-white">
          {note.kind === 'reset' ? tt('Вернуть') : tt('Показать')}
        </button>
      )}
      <button type="button" onClick={onClose} aria-label={tt('Закрыть')} className="press grid h-10 w-10 shrink-0 place-items-center rounded-sm text-mute hover:text-white">
        <Glyph name="close" />
      </button>
    </div>
  );
}

function StageView({
  bundle,
  stage,
  teamMap,
  swiss,
  setSwiss,
  playoff,
  setPlayoff,
  locked,
  lockedNote,
  showResults,
  phone,
}: {
  bundle: TournamentBundle;
  stage: Stage;
  teamMap: Map<string, Team>;
  swiss: SwissSlots;
  setSwiss: (s: SwissSlots) => void;
  playoff: PlayoffPicks;
  setPlayoff: (p: PlayoffPicks) => void;
  locked: boolean;
  lockedNote?: string;
  showResults: boolean;
  phone: boolean;
}) {
  const { toast } = useApp();
  const phase = stagePhase(stage);
  const stageTeams = useMemo(
    () =>
      bundle.stageTeams
        .filter((s) => s.stage_id === stage.id)
        .sort((a, b) => (a.seed ?? 99) - (b.seed ?? 99))
        .map((s) => teamMap.get(s.team_id))
        .filter((x): x is Team => !!x),
    [bundle.stageTeams, stage.id, teamMap],
  );
  const results = useMemo(
    () => new Map<string, ResultBucket>(bundle.swissResults.filter((r) => r.stage_id === stage.id).map((r) => [r.team_id, r.bucket])),
    [bundle.swissResults, stage.id],
  );
  const started = stageStarted(stage);
  // сколько угадано, ещё в игре и мимо — после каждого внесённого матча
  const hits = useMemo(() => {
    if (!started) return null;
    let states: PickState[];
    let total: number;
    if (stage.kind === 'swiss') {
      const ms = bundle.swissMatches.filter((m) => m.stage_id === stage.id);
      if (!results.size && !ms.some((m) => m.winner)) return null;
      const rec = stage.variant === 'swiss' ? swissRecords(ms) : new Map();
      states = slotsToPayload(swiss).map((p) => swissState(p.bucket, results.get(p.team_id), rec.get(p.team_id)));
      total = totalSlots(stage);
    } else {
      const ms = bundle.matches.filter((m) => m.stage_id === stage.id);
      if (!ms.some((m) => m.winner)) return null;
      const losers = playoffLosers(ms);
      states = ms.filter((m) => playoff[m.id]).map((m) => playoffState(playoff[m.id], m, losers));
      total = ms.length;
    }
    const n = (s: PickState) => states.filter((x) => x === s).length;
    return { hit: n('hit'), alive: n('alive'), miss: n('miss'), total };
  }, [started, stage, results, swiss, bundle.matches, bundle.swissMatches, playoff]);

  // UPCOMING: состав ещё не сформирован (плей-офф показывает пустые пары в самой сетке)
  if (phase === 'upcoming' && stage.kind === 'swiss') return <UpcomingStage bundle={bundle} stage={stage} teams={stageTeams} />;

  const matches = bundle.swissMatches.filter((m) => m.stage_id === stage.id);
  return (
    <div className="flex min-h-full flex-col gap-2 sm:gap-3">
      {hits && (
        <p className="text-[13px] text-fog">
          {tr('Попаданий {v}<0> / {total}</0>{v2}', { v: <b className="num text-emerald">{hits.hit}</b>, total: hits.total, v2: (
            <>
              {hits.alive > 0 && tr(' · в игре {v}', { v: <b className="num text-white">{hits.alive}</b> })}
              {hits.miss > 0 && tr(' · промахов {v}', { v: <b className="num text-red-300">{hits.miss}</b> })}
            </>
          ) }, [<span className="text-mute" />])}
        </p>
      )}
      {stage.kind === 'playoffs' ? (
        <div className={clsx('board', phone ? 'p-2' : 'p-4')}>
          <PlayoffBracket
            matches={bundle.matches.filter((m) => m.stage_id === stage.id)}
            teams={teamMap}
            picks={playoff}
            onChange={setPlayoff}
            locked={locked}
            lockedNote={lockedNote}
            onReject={(m) => toast(m)}
            compact={phone}
          />
        </div>
      ) : !stageTeams.length ? (
        <Empty title={tt('Состав этапа ещё не определён')}>{tt('Команды появятся, когда администратор зафиксирует участников.')}</Empty>
      ) : (
        <SwissBoard
          stage={stage}
          teams={stageTeams}
          slots={swiss}
          onChange={setSwiss}
          locked={locked}
          lockedNote={lockedNote}
          results={results}
          matches={matches}
          showResults={showResults}
          onFull={(l) => toast(tt('Корзина «{l}» заполнена — уберите команду или бросьте на занятый слот для замены', { l }))}
        />
      )}
    </div>
  );
}

// =============================================================================== действие: таймер, заполнение, сохранение

interface ActionProps {
  lockAt: string;
  phase: StagePhase;
  step: Step;
  done: number;
  total: number;
  canEdit: boolean;
  dirty: boolean;
  saving: boolean;
  loggedIn: boolean;
  /** куда вернуть гостя после входа */
  loginBack: string;
  onSave: () => void;
  onReset: () => void;
  /** свой счёт по ходу турнира */
  live: LiveScore | null;
  onLive: () => void;
}

const planned = (iso: string) => new Date(iso).toLocaleString(getLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Заполнение сетки: по делению на слот, пока слотов немного */
function Progress({ done, total }: { done: number; total: number }) {
  if (!total) return null;
  return (
    <div className="flex h-1.5 gap-0.5" role="progressbar" aria-label={tt('Заполнение сетки')} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
      {total <= 16 ? (
        Array.from({ length: total }, (_, i) => <span key={i} className={clsx('flex-1 rounded-[1px] transition-colors duration-150', i < done ? 'bg-gold' : 'bg-line-2')} />)
      ) : (
        <span className="flex-1 overflow-hidden rounded-[1px] bg-line-2">
          <span className="block h-full bg-gold" style={{ width: `${(done / total) * 100}%` }} />
        </span>
      )}
    </div>
  );
}

function SaveButton({ canEdit, dirty, saving, loggedIn, loginBack, done, onSave, className }: ActionProps & { className?: string }) {
  if (!canEdit) return null;
  if (!loggedIn)
    return (
      <Link to="/login" onClick={() => rememberNext(loginBack)} className={clsx('press inline-flex items-center justify-center rounded-sm bg-gold px-5 font-display text-[15px] font-semibold uppercase tracking-[0.04em] text-ink hover:bg-amber-400', className)}>
        {tt('Войти')}
      </Link>
    );
  return (
    <Button onClick={onSave} disabled={!dirty} loading={saving} className={className}>
      {dirty || saving || !done ? tt('Зафиксировать') : tt('Сохранено')}
    </Button>
  );
}

/** Полоса под доской (телефон, планшет, узкий ноутбук): всегда под большим пальцем */
function ActionBar(a: ActionProps) {
  // этап закрыт — вместо кнопки сохранения место и очки
  const me = a.phase === 'locked' || a.phase === 'finished' ? a.live?.me : null;
  return (
    <section className="flex shrink-0 items-center gap-2 rounded-md border border-line-2 bg-carbon px-3 py-2 sm:gap-3" aria-label={tt('Прогноз')}>
      <div className="min-w-0 flex-1">
        {/* счётчик, которому не хватило места рядом с таймером, уходит на скрытую строку: он есть и на вкладке этапа */}
        <div className="flex h-5 flex-wrap items-baseline gap-x-2 overflow-hidden">
          {a.phase === 'upcoming' ? (
            <span className="num shrink-0 text-[13px] text-fog">{planned(a.lockAt)}</span>
          ) : (
            <LockClock lockAt={a.lockAt} forcedLocked={a.phase !== 'open'} className="shrink-0 text-[14px]" />
          )}
          {a.canEdit && <span className="num ml-auto shrink-0 text-[12px] text-fog">{a.done}/{a.total}</span>}
        </div>
        <p className={clsx('mb-1.5 truncate text-[12px] leading-snug', a.step.tone)}>{a.step.short}</p>
        {a.canEdit && <Progress done={a.done} total={a.total} />}
      </div>
      {/* на телефоне — с другого края от «Зафиксировать»: промах пальцем стоил бы всей сетки */}
      {a.canEdit && a.loggedIn && a.dirty && <IconButton label={tt('Сбросить')} onClick={a.onReset} glyph="close" className="grid max-sm:order-first" />}
      {me && (
        <button type="button" onClick={a.onLive} aria-label={tt('Рейтинг турнира: место {rank}, {points} очк.', { rank: me.rank, points: num(me.points, 1) })} className="press flex h-11 shrink-0 items-center gap-2.5 rounded-sm border border-line-2 px-3 hover:border-fog/50">
          <span className="num text-[17px] font-bold leading-none text-white">#{me.rank}</span>
          <span className="num text-[12px] leading-none text-fog">{tt('{points} очк.', { points: num(me.points, 1) })}</span>
          <Glyph name="arrow" className="h-4 w-4 text-mute" />
        </button>
      )}
      <SaveButton {...a} className="h-11 shrink-0 !px-4" />
    </section>
  );
}

/** Колонка справа (≥1280px): срок, заполнение, сохранение, затем приз и участие */
function Rail({
  action: a,
  pool,
  score,
  coin,
  vipBlocked,
  stake,
  onInfo,
  proTools,
}: {
  action: ActionProps;
  pool: PoolInfo | null;
  score: MyEntry['score'] | null;
  coin: Coin | null;
  vipBlocked: boolean;
  stake: Stake;
  onInfo: () => void;
  proTools: ReactNode;
}) {
  const { session, club } = useApp();
  return (
    <aside className="w-[288px] shrink-0 overflow-y-auto overscroll-contain" aria-label={tt('Прогноз')}>
      <div className="panel tac-corners p-4">
        {a.phase !== 'locked' && a.phase !== 'finished' && <div className="text-[13px] text-mute">{a.phase === 'upcoming' ? tt('Дедлайн этапа') : tt('Приём закроется через')}</div>}
        <div className="mt-1 text-[26px] leading-none">
          {a.phase === 'upcoming' ? <span className="num text-[18px] font-bold text-fog">{planned(a.lockAt)}</span> : <LockClock lockAt={a.lockAt} forcedLocked={a.phase !== 'open'} className={a.phase === 'open' ? undefined : '!text-[18px]'} />}
        </div>

        {a.canEdit && (
          <div className="mt-5">
            <div className="mb-2 flex items-baseline justify-between text-[13px] text-fog">
              <span>{tt('Выбрано')}</span>
              <span className="num font-bold text-white">
                {a.done}<span className="font-normal text-mute"> / {a.total}</span>
              </span>
            </div>
            <Progress done={a.done} total={a.total} />
          </div>
        )}
        <p className={clsx('text-[13px] leading-snug', a.canEdit ? 'mt-3 min-h-9' : 'mt-3', a.step.tone)} aria-live="polite">{a.step.text}</p>
        {a.canEdit && (
          <>
            <SaveButton {...a} className="mt-3 h-12 w-full" />
            {a.loggedIn && a.dirty && (
              <div className="mt-2 flex min-h-8 items-center justify-between text-[12px]">
                <span className="text-gold">{tt('Есть несохранённые изменения')}</span>
                <button type="button" onClick={a.onReset} className="press h-8 font-semibold text-mute underline-offset-2 hover:text-white hover:underline">{tt('Сбросить')}</button>
              </div>
            )}
          </>
        )}

        <LiveCard me={a.live?.me ?? null} players={a.live?.players ?? 0} coin={coin} settled={!!score} onOpen={a.onLive} />

        {score && (
          <div className="mt-4 border-t border-line pt-4">
            <ScoreSummary score={score} />
          </div>
        )}

        <div className="mt-4 border-t border-line pt-4">
          <div className="text-[13px] text-mute">{tt('Куш за 0 ошибок')}</div>
          <div className="num mt-1 text-[28px] font-bold leading-none text-gold">{pool ? dollars(pool.grand_cents) : '—'}</div>
          <dl className="mt-4 space-y-2 text-[13px]">
            <Row k={tt('За 1 ошибку')} v={pool ? dollars(pool.master_cents) : '—'} tone="text-emerald" />
            <Row k={tt('Призовой фонд')} v={pool ? dollars(pool.total_cents) : '—'} />
            <Row k={tt('Игроков в банке')} v={pool ? num(pool.vip_entrants) : '—'} />
          </dl>
          <p className="mt-2 text-[12px] leading-snug text-mute">{pool ? tt('{num}% взносов — в призы, поровну в тире', { num: num(pool.rtp_bps / 100) }) : tt('делится поровну')}</p>
          <button type="button" onClick={onInfo} className="press mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-sm border border-line-2 text-[13px] font-semibold text-fog hover:border-fog/50 hover:text-white">
            {tt('Призы и правила')}
          </button>
        </div>

        <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-4 text-[13px]">
          {!session ? (
            <span className="text-mute">{tt('Приз — только с подпиской')}</span>
          ) : isBlocked(club) ? (
            <span className="text-red-300">{tt('Аккаунт заблокирован')}</span>
          ) : vipBlocked ? (
            <span className="text-mute">{tt('только просмотр')}</span>
          ) : stake === 'prize' ? (
            <span className="flex items-center gap-2 text-emerald">
              <Glyph name="check" className="h-4 w-4" />
              {tt('Вы играете за приз')}
            </span>
          ) : stake === 'buy' ? (
            <Link to="/club" className="text-fog underline decoration-line-2 underline-offset-4 hover:text-white">{tt('Без подписки — без приза')}</Link>
          ) : (
            <span className="text-mute">
              {stake === 'late' || stake === 'missed'
                ? tt('Без приза: на старте не было подписки')
                : stake === 'played'
                  ? tt('Прогноз играл за приз')
                  : stake === 'ask' && tt('За приз — если подписка была на старте')}
            </span>
          )}
          {proTools}
        </div>
      </div>
    </aside>
  );
}

function Row({ k, v, tone }: { k: string; v: ReactNode; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-mute">{k}</dt>
      <dd className={clsx('num font-bold', tone ?? 'text-white')}>{v}</dd>
    </div>
  );
}

/** Приз одной строкой там, где нет правой колонки. Нажатие открывает условия */
function PrizeStrip({ pool, onInfo, fill }: { pool: PoolInfo | null; onInfo: () => void; fill?: boolean }) {
  const cells = [
    { k: tt('Куш 0 ошибок'), v: pool?.grand_cents, tone: 'text-gold' },
    { k: tt('За 1 ошибку'), v: pool?.master_cents, tone: 'text-emerald' },
    { k: tt('Призовой фонд'), v: pool?.total_cents, tone: 'text-white' },
  ];
  return (
    <button type="button" onClick={onInfo} aria-label={tt('Призовой фонд и правила')} className={clsx('press flex shrink-0 text-left', fill ? 'justify-between gap-3 sm:justify-start sm:gap-10' : 'gap-6')}>
      {cells.map((x) => (
        <span key={x.k} className="min-w-0">
          <span className="block truncate text-[11px] leading-tight text-mute">{x.k}</span>
          <span className={clsx('num block truncate font-bold leading-tight', fill ? 'text-[15px]' : 'text-[17px]', x.tone)}>{x.v == null ? '—' : dollars(x.v)}</span>
        </span>
      ))}
    </button>
  );
}

function IconButton({ label, onClick, glyph, className }: { label: string; onClick: () => void; glyph: 'refresh' | 'info' | 'close'; className?: string }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className={clsx('press h-10 w-10 shrink-0 place-items-center rounded-sm border border-line text-mute hover:border-line-2 hover:text-white', className ?? 'grid')}>
      <Glyph name={glyph} className="h-[18px] w-[18px]" />
    </button>
  );
}

/** Этапы турнира. Срок открытого этапа виден на вкладке; закрытый отмечен замком, рассчитанный — галочкой */
function StageTabs({
  bundle,
  tabs,
  active,
  onSelect,
  progress,
  dirty,
}: {
  bundle: TournamentBundle;
  tabs: { key: TabKey; stage?: Stage }[];
  active: TabKey;
  onSelect: (k: TabKey) => void;
  progress: (s: Stage) => string;
  /** есть несохранённое; без этапа — бонусные вопросы */
  dirty: (s?: Stage) => boolean;
}) {
  // на телефоне вкладки листаются вбок: выбранная всегда видна, в том числе при входе по ссылке
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = list.current;
    const on = box?.querySelector<HTMLElement>('[aria-selected=true]');
    if (box && on) box.scrollLeft = on.offsetLeft - box.offsetLeft - (box.clientWidth - on.offsetWidth) / 2;
  }, [active, tabs.length]);
  return (
    <div
      ref={list}
      className="no-scrollbar -mb-px flex min-w-0 overflow-x-auto"
      role="tablist"
      aria-label={tt('Стадии турнира')}
      onKeyDown={(e) => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!d) return;
        const i = tabs.findIndex((x) => x.key === active);
        const next = tabs[(i + d + tabs.length) % tabs.length];
        onSelect(next.key);
        (e.currentTarget.children[tabs.indexOf(next)] as HTMLElement | undefined)?.focus();
      }}
    >
      {tabs.map(({ key, stage: st }) => {
        const on = active === key;
        const ph = st ? stagePhase(st) : undefined;
        return (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onSelect(key)}
            title={ph ? `${stageLabel(bundle.stages, st!)} · ${phaseLabel(ph, st === bundle.stages[0])}` : undefined}
            className={clsx(
              'relative flex h-11 shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 transition-colors duration-150 first:pl-0.5 focus-visible:-outline-offset-2 lg:px-4',
              on ? 'border-gold text-white' : 'border-transparent text-mute hover:text-fog',
            )}
          >
            <span className="font-display text-[14px] font-medium lg:text-[15px]">{st ? stageLabel(bundle.stages, st) : key === 'table' ? tt('Таблица') : key === 'live' ? tt('Рейтинг') : tt('Бонусы')}</span>
            {ph === 'open' && <span className="num text-[12px] text-fog">{progress(st!)}</span>}
            {ph === 'open' && !on && <StageClock lockAt={st!.lock_at} />}
            {(ph === 'locked' || ph === 'finished') && (
              <span className={ph === 'locked' ? 'text-red-300' : 'text-mute'}>
                <Glyph name={ph === 'locked' ? 'lock' : 'check'} className="h-3.5 w-3.5" />
                <span className="sr-only">{phaseLabel(ph, false)}</span>
              </span>
            )}
            {(st || key === BONUS) && dirty(st) && <span className="h-1.5 w-1.5 rounded-full bg-gold" role="img" aria-label={tt('не сохранено')} />}
          </button>
        );
      })}
    </div>
  );
}

function StageClock({ lockAt }: { lockAt: string }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, []);
  return <span className="num text-[12px] text-emerald">{shortCountdown(lockAt)}</span>;
}

// =============================================================================== условия

/**
 * Играет ли прогноз за приз. Решает подписка на момент закрытия первого этапа, а не сегодняшняя:
 * купленная позже уже не поможет, а закончившаяся после старта не мешает.
 * buy — подписки нет, но ещё можно успеть; late — опоздал; ask — старая база этого не говорит; played, missed — турнир рассчитан.
 */
type Stake = 'prize' | 'buy' | 'late' | 'ask' | 'played' | 'missed' | null;

function stakeOf(o: { pool?: PoolInfo | null; club: ClubInfo | null; entry?: MyEntry | null; begun: boolean; settled: boolean }): Stake {
  if (o.entry?.score) return o.entry.score.is_club ? 'played' : 'missed';
  // турнир идёт или закончился, а прогноза нет — и говорить не о чем
  if (o.settled || (o.begun && o.entry && !o.entry.entry_id)) return null;
  const eligible = o.pool?.prize_eligible;
  if (eligible != null) return eligible ? 'prize' : o.begun ? 'late' : 'buy';
  if (!o.club) return null;
  return o.begun ? 'ask' : o.club.club_active ? 'prize' : 'buy';
}

function ParticipationCard({ bundle, vipBlocked, stake, firstLock }: { bundle: TournamentBundle; vipBlocked: boolean; stake: Stake; firstLock?: string }) {
  const { session, club } = useApp();
  const { is_vip, settled_at, status } = bundle.tournament;
  const over = !!settled_at || status === 'finished';
  const begun = !!firstLock && serverNow() >= Date.parse(firstLock);
  const blocked = isBlocked(club);
  if (over && !stake && !blocked) return null;
  let tone = 'border-line';
  let body: ReactNode = null;
  if (blocked) {
    tone = 'border-ruby/50';
    body = tr('Аккаунт заблокирован: оплата, игра за призы и вывод недоступны. <0>Напишите в поддержку</0>, если это ошибка.', {}, [<Link to="/support" className="text-white underline underline-offset-2" />]);
  } else if (vipBlocked) {
    tone = 'border-gold/60';
    body = (
      <>{tr('<0>Закрытый VIP-турнир.</0> Доступен рангу Major Legend: 7 оплаченных месяцев подряд. Смотреть сетку можно, участвовать — нет.', {}, [<b className="text-gold" />])}</>
    );
  } else if (!session) {
    const els = [<b className="text-white" />, <Link to="/login" onClick={() => rememberNext(`/tournaments/${bundle.tournament.slug}`)} className="text-gold underline-offset-2 hover:underline" />];
    body = begun
      ? tr('<0>Пробная сетка.</0> Собрать её можно без входа; чтобы прогноз засчитали — <1>войдите</1>.', {}, els)
      : tr('<0>Пробная сетка.</0> Собрать её можно без входа; чтобы прогноз засчитали и он боролся за приз — <1>войдите</1> и оформите подписку.', {}, els);
  } else if (stake === 'buy') {
    tone = 'border-gold/40';
    body = (
      <>{tr('Прогноз сохранится, но <0>в борьбу за приз и сезонный зачёт</0> идут только участники с активной <1>Клубной подпиской</1>.', {}, [<b className="text-white" />, <Link to="/club" className="text-gold underline-offset-2 hover:underline" />])}</>
    );
  } else if (stake === 'late') {
    tone = 'border-gold/40';
    body = tt('Турнир уже начался, а на старте подписки не было: прогноз сохранится, но за приз и сезонный зачёт не играет.');
  } else if (stake === 'missed') {
    body = tt('Прогноз не играл за приз и не пошёл в сезонный зачёт: на старте турнира не было подписки.');
  } else if (stake === 'played') {
    body = tt('Прогноз играл за приз и пошёл в сезонный зачёт.');
  } else if (stake === 'prize') {
    tone = 'border-emerald/40';
    body = (
      <span className="flex flex-wrap items-center gap-2">
        <Glyph name="check" className="h-4 w-4 text-emerald" />
        <b className="text-emerald">{tt('Вы играете за приз.')}</b>
        {club && <TierBadge tier={club.tier} />}
        {!!club && club.season_bonus_pct > 0 && <span className="text-mute">{tr('+{season_bonus_pct}% к сезонным очкам', { season_bonus_pct: num(club.season_bonus_pct) })}</span>}
        {!!club && club.shields_total > 0 && <span className="text-sky">{tt('· «Защита от 1 ошибки»: по рангу на момент последнего сохранения прогноза')}</span>}
        {is_vip && <span className="text-gold">{tt('· VIP-доступ')}</span>}
      </span>
    );
  }
  return (
    <div className={clsx('space-y-2 rounded-md border px-4 py-3 text-[14px] leading-relaxed text-fog', tone)}>
      {body && <div>{body}</div>}
      {!over && !blocked && firstLock && (
        <p className="text-[13px] text-mute">{tt('За приз и сезонный зачёт играет тот, у кого подписка активна в момент закрытия первого этапа: {date}. Купленная позже действует со следующего турнира.', { date: dateTime(firstLock) })}</p>
      )}
    </div>
  );
}

function ScoreSummary({ score }: { score: NonNullable<MyEntry['score']> }) {
  return (
    <section>
      <h3 className="text-[15px] font-semibold tracking-normal text-white">{tt('Итог турнира')}</h3>
      <dl className="mt-2 space-y-2 text-[13px]">
        <Row k={tt('Очки')} v={num(score.raw_points, 1)} />
        {!!score.tier_bonus_points && <Row k={tt('Бонус за 5 ошибок')} v={`+${num(score.tier_bonus_points)}`} />}
        {score.is_club ? (
          <Row k={tt('В сезон (×{multiplier})', { multiplier: num(score.multiplier, 2) })} v={num(score.season_points, 1)} tone="text-sky" />
        ) : (
          <Row k={tt('В сезон')} v={<span className="font-sans font-normal">{tt('без подписки не идёт')}</span>} tone="text-mute" />
        )}
        <Row
          k={tt('Ошибок')}
          v={
            <>
              {score.shield_used && <span className="mr-2 font-sans text-[12px] font-normal text-emerald">{tt('защита сработала')}</span>}
              {score.effective_mistakes}
            </>
          }
        />
        <Row k={score.pool ? `${tt('Приз')} · ${poolLabel(score.pool)}` : tt('Приз')} v={score.prize_cents ? money(score.prize_cents) : '—'} tone={score.prize_cents ? 'text-emerald' : 'text-mute'} />
      </dl>
    </section>
  );
}

/** Очки и множители именно этого турнира: только его этапы и раунды. Считает settle_tournament, здесь — те же правила */
function RulesCard({ season, bundle }: { season: Season | null; bundle: TournamentBundle }) {
  if (!season) return null;
  const { stages, tournament: t } = bundle;
  const points = (n: number | string) => tt('{n} очк.', { n });
  const cells: [string, string][] = [];
  if (stages.some((s) => s.kind === 'swiss' && s.variant !== 'groups'))
    cells.push(['3:0 / 0:3', points(`${season.pts_swiss_30} / ${season.pts_swiss_03}`)], ['3:1 / 3:2', points(season.pts_swiss_advance)]);
  if (stages.some((s) => s.variant === 'groups')) cells.push([tt('Выход из группы'), points(season.pts_swiss_advance)]);
  const rounds = Math.max(0, ...bundle.matches.map((m) => m.round));
  for (let r = 1; r <= rounds; r++)
    cells.push([r === rounds ? tt('Чемпион') : roundLabel(r, rounds), points(r === rounds ? season.pts_playoff_final : r === rounds - 1 ? season.pts_playoff_sf : season.pts_playoff_qf)]);
  for (const s of stages) {
    const m = season.stage_multipliers[s.kind === 'playoffs' ? 2 : Math.min(s.ord, 3) - 1] ?? 1;
    if (m !== 1) cells.push([tt('Множитель · {name}', { name: stageLabel(stages, s) }), `×${num(m, 2)}`]);
  }
  if (bundle.questions.length && season.bonus_multiplier !== 1) cells.push([tt('Множитель · {name}', { name: tt('Бонусы') }), `×${num(season.bonus_multiplier, 2)}`]);
  if (t.is_vip && season.vip_multiplier !== 1) cells.push([tt('VIP-турнир: все очки'), `×${num(season.vip_multiplier, 2)}`]);
  return (
    <section>
      <h3 className="text-[15px] font-semibold tracking-normal text-white [text-wrap:pretty]">{tt('Очки за угаданный слот · {name}', { name: season.name })}</h3>
      <dl className="mt-2 divide-y divide-line text-[13px]">
        {cells.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-4 py-2">
            <dt className="text-mute">{k}</dt>
            <dd className="num font-bold text-white">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-[13px] leading-relaxed text-mute">{tt('Ошибка — неверная или пустая команда в слоте. Меньше ошибок за турнир — больше приз; очки идут в сезонный рейтинг.')}</p>
    </section>
  );
}

// =============================================================================== этап без состава

/** Приём ещё не открыт: чего ждём и какие участники уже известны */
function UpcomingStage({ bundle, stage, teams }: { bundle: TournamentBundle; stage: Stage; teams: Team[] }) {
  const prev = [...bundle.stages].filter((s) => s.ord < stage.ord).sort((a, b) => b.ord - a.ord)[0];
  const ready = rosterReady(bundle, stage);
  return (
    <div className="board p-4 sm:p-6">
      <h2 className="font-display text-[18px] text-white sm:text-[22px]">{ready ? tt('Состав известен — приём скоро откроется') : phaseLabel('upcoming', !prev)}</h2>
      {!ready && (
        <p className="mt-2 max-w-[60ch] text-[14px] leading-relaxed text-fog">
          {prev
            ? tt('Состав сформируется после завершения «{prev}»: прошедшие команды + приглашённые на этап. Тогда приём откроется до своего дедлайна.', { prev: stageLabel(bundle.stages, prev) })
            : tt('Администратор ещё не опубликовал состав этапа.')}
        </p>
      )}
      <p className="num mt-3 text-[13px] text-mute">{tt('Дедлайн этапа (план): {toLocaleString}', { toLocaleString: planned(stage.lock_at) })}</p>
      <ul className="mt-6 grid grid-cols-8 gap-1 sm:gap-1.5" aria-label={`${tt('Участники')}: ${teams.length} ${plural(teams.length, [tt('команда'), tt('команды'), tt('команд')])}`}>
        {teams.map((team) => (
          <li key={team.id} title={team.name} className="grid h-12 place-items-center rounded-sm border border-line bg-carbon-2 sm:h-20">
            <TeamLogo team={team} size={30} />
            <span className="sr-only">{team.name}</span>
          </li>
        ))}
        {Array.from({ length: Math.max(0, Math.min(stage.team_count || 16, 16) - teams.length) }, (_, i) => (
          <li key={i} aria-hidden className="h-12 rounded-sm border border-dashed border-line-2 sm:h-20" />
        ))}
      </ul>
    </div>
  );
}

// =============================================================================== «что делать сейчас»

type Step = { text: string; short: string; tone: string };

function nextStep(o: { state: StageState; first: boolean; ready: boolean; bonus: boolean; loggedIn: boolean; vipBlocked: boolean; left: number; dirty: boolean }): Step {
  const teams = (n: number) => `${n} ${plural(n, [tt('команду'), tt('команды'), tt('команд')])}`;
  if (o.vipBlocked) return { text: tt('Турнир только для Major Legend (7 оплаченных месяцев подряд)'), short: tt('Только для Legend'), tone: 'text-gold' };
  if (o.bonus) {
    if (o.state !== 'open') return { text: tt('Приём ответов закрыт'), short: tt('Приём ответов закрыт'), tone: 'text-fog' };
    if (o.left) return { text: tt('Ответь на бонусные вопросы — осталось {left}', { left: o.left }), short: tt('Бонусы: осталось {left}', { left: o.left }), tone: 'text-emerald' };
    if (!o.loggedIn) return { text: tt('Ответы выбраны — войди, чтобы сохранить'), short: tt('Готово — войди и сохрани'), tone: 'text-gold' };
    if (o.dirty) return { text: tt('Ответы выбраны — нажми «Зафиксировать»'), short: tt('Готово — зафиксируй'), tone: 'text-gold' };
    return { text: tt('Бонусные вопросы отвечены'), short: tt('Бонусы готовы'), tone: 'text-emerald' };
  }
  switch (o.state) {
    case 'upcoming':
      if (o.ready) return { text: tt('Состав известен — приём скоро откроется'), short: tt('Приём скоро откроется'), tone: 'text-sky' };
      if (o.first) return { text: tt('Приём откроется, когда объявят состав'), short: tt('Ждём состав участников'), tone: 'text-sky' };
      return { text: tt('Этап откроется после итогов предыдущего'), short: tt('Откроется после итогов'), tone: 'text-sky' };
    case 'paused':
      return { text: tt('Состав этапа обновляется — приём скоро продолжится'), short: tt('Состав обновляется'), tone: 'text-sky' };
    case 'locked':
      return { text: tt('Этап закрыт — ждём итоги матчей'), short: tt('Этап закрыт — ждём итоги'), tone: 'text-red-300' };
    case 'finished':
      return { text: tt('Этап завершён — смотри, что угадал'), short: tt('Этап завершён'), tone: 'text-fog' };
  }
  if (o.left > 0)
    return { text: tt('Собери сетку этапа — осталось выбрать {left}', { left: teams(o.left) }), short: tt('Собери сетку · ещё {left}', { left: o.left }), tone: 'text-emerald' };
  if (!o.loggedIn) return { text: tt('Сетка готова — войди, чтобы сохранить'), short: tt('Готово — войди и сохрани'), tone: 'text-gold' };
  if (o.dirty) return { text: tt('Сетка готова — нажми «Зафиксировать»'), short: tt('Готово — зафиксируй'), tone: 'text-gold' };
  return { text: tt('Сетка сохранена — менять можно до заморозки'), short: tt('Сетка сохранена'), tone: 'text-emerald' };
}

/** «Поделиться прогнозом»: системное меню (Web Share) или копирование ссылки; событие share_pickem */
function ShareButton({ name, slug }: { name: string; slug: string }) {
  const { toast } = useApp();
  const share = async () => {
    const url = location.href.split('#')[0];
    const title = tt("{name} — мой прогноз CS2 Pick'Em", { name });
    try {
      if (navigator.share) {
        await navigator.share({ title, text: title, url });
        track('share_pickem', { method: 'web_share', tournament_slug: slug });
      } else {
        await navigator.clipboard.writeText(url);
        toast(tt('Ссылка на турнир скопирована'), 'success');
        track('share_pickem', { method: 'copy_link', tournament_slug: slug });
      }
    } catch {
      /* пользователь закрыл меню «Поделиться» */
    }
  };
  return (
    <button
      type="button"
      onClick={share}
      aria-label={tt('Поделиться прогнозом')}
      title={tt('Поделиться прогнозом')}
      className="press grid h-10 w-10 shrink-0 place-items-center rounded-sm border border-line text-mute hover:border-line-2 hover:text-white"
    >
      <Glyph name="share" className="h-[18px] w-[18px]" />
    </button>
  );
}
