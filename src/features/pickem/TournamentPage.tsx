import clsx from 'clsx';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { useApp } from '../../lib/app-context';
import { useAsync } from '../../hooks/useAsync';
import { useSeo } from '../../seo/useSeo';
import { track } from '../../analytics';
import { NotFoundPage } from '../../pages/NotFoundPage';
import type { BonusAnswer, Coin, LiveScore, MyEntry, PoolInfo, ResultBucket, Season, Stage, Team, TournamentBundle } from '../../lib/types';
import { Badge, Button, Empty, Loader, Modal } from '../../components/ui';
import { PrizePool } from '../../components/PrizePool';
import { LockClock } from '../../components/LockTimer';
import { Glyph } from '../../components/icons';
import { poolLabel } from '../../lib/tiers';
import { PHASE_META, shortCountdown, stageClosed, stagePhase, stageStarted, type StagePhase } from '../../lib/stage-phase';
import { TierBadge } from '../../components/club';
import { dateShort, money, num, plural } from '../../lib/format';
import { rememberNext } from '../../lib/next';
import { stageLabel } from '../../lib/constants';
import { clearDraft, readPlayoffDraft, readSwissDraft, writePlayoffDraft, writeSwissDraft } from './draft';
import { SwissBoard } from './SwissBoard';
import { EventTable } from './EventTable';
import { LiveBoard, LiveCard } from './LiveBoard';
import { playoffLosers, playoffState, swissRecords, swissState, type PickState } from './live';
import { PlayoffBracket } from './PlayoffBracket';
import { ProToolsButton } from './ProTools';
import { BonusQuestions } from './BonusQuestions';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import {
  emptySlots,
  filledCount,
  picksFromList,
  picksToPayload,
  slotsFromPicks,
  totalSlots,
  slotsToPayload,
  type PlayoffPicks,
  type SwissSlots,
} from './model';
import { getLocale, t as tt, tr } from '../../i18n';

type TabKey = string; // 'table' | `stage-<ord>` | 'bonus' | 'live'

/** Опрос результатов, пока идут матчи и страница на экране */
const POLL_MS = 60_000;

/** Крупные цифры верхней панели — без центов, чтобы читались на телефоне */
const dollars = (cents: number) => money(Math.floor(cents / 100) * 100);

// закрыт для правки всё, что не OPEN (UPCOMING / LOCKED / FINISHED) — сервер проверяет то же самое
const isLocked = stageClosed;

export function TournamentPage() {
  const { slug = '' } = useParams();
  const { session, club, toast, fail } = useApp();
  const bundle = useAsync(() => api.getBundle(slug), [slug]);
  const teams = useAsync(() => api.listTeams(), []);
  const t = bundle.data?.tournament;
  const pool = useAsync(() => (t ? api.getPool(t.id) : Promise.resolve(null)), [t?.id]);
  const entry = useAsync(() => (t ? api.getMyEntry(t.id) : Promise.resolve(null)), [t?.id, session?.userId]);
  const seasons = useAsync(() => api.listSeasons(), []);
  // живой счёт и монета; null — на сервере ещё нет миграции 0022, тогда раздел не показывается
  const live = useAsync(() => (t ? api.liveScore(t.id) : Promise.resolve(undefined)), [t?.id, session?.userId]);
  const coin = useAsync(() => (t ? api.getCoin(t.id) : Promise.resolve(undefined)), [t?.id, session?.userId]);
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
    bundle.loading && !bundle.data
      ? null
      : t
        ? {
            kind: 'tournament',
            t: {
              slug: t.slug, name: t.name, location: t.location, format: t.format, playoff_size: t.playoff_size,
              starts_at: t.starts_at, ends_at: t.ends_at, is_vip: t.is_vip, teams: seoTeams,
              status: t.settled_at ? 'settled' : t.status === 'upcoming' && bundle.data?.stages.some((s) => s.status === 'open') ? 'open' : t.status,
            },
          }
        : { kind: 'notfound' },
  );

  const [tab, setTab] = useState<TabKey>(params.get('tab') === 'live' ? 'live' : '');
  const [showResults, setShowResults] = useState(true);
  const [swiss, setSwiss] = useState<Record<string, SwissSlots>>({});
  const [playoff, setPlayoff] = useState<PlayoffPicks>({});
  const [saving, setSaving] = useState(false);
  const [, tick] = useState(0);
  const phone = useMediaQuery('(max-width: 1023px)');
  // ≥1280px справа от доски стоит колонка действия; уже — та же информация полосой под доской
  const wide = useMediaQuery('(min-width: 1280px)');
  const [infoOpen, setInfoOpen] = useState(false);

  // перерисовка раз в 30 с, чтобы статус lock на вкладках обновлялся сам
  useEffect(() => {
    const i = setInterval(() => tick((x) => x + 1), 30_000);
    return () => clearInterval(i);
  }, []);

  const poll = useRef<() => void>(() => {});
  useEffect(() => {
    let last = Date.now();
    const run = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < POLL_MS - 1000) return;
      last = Date.now();
      poll.current();
    };
    const i = setInterval(run, POLL_MS);
    document.addEventListener('visibilitychange', run);
    return () => {
      clearInterval(i);
      document.removeEventListener('visibilitychange', run);
    };
  }, []);

  // турнир рассчитали, пока страница открыта: подтягиваем итог игрока (очки, ошибки, приз)
  const wasSettled = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (t?.settled_at && wasSettled.current === null) void entry.reload();
    wasSettled.current = t ? (t.settled_at ?? null) : undefined;
  }, [t?.id, t?.settled_at]); // eslint-disable-line react-hooks/exhaustive-deps

  const b = bundle.data;
  const teamMap = useMemo(() => new Map((teams.data ?? []).map((x) => [x.id, x])), [teams.data]);

  // сохранённое состояние → черновик
  const saved = useMemo(() => {
    const s: Record<string, SwissSlots> = {};
    for (const st of b?.stages ?? []) if (st.kind === 'swiss') s[st.id] = slotsFromPicks((entry.data?.swiss ?? []).filter((p) => p.stage_id === st.id), st);
    return { swiss: s, playoff: picksFromList(entry.data?.playoffs ?? []) };
  }, [b, entry.data]);

  // сохранённое на сервере + черновики открытых этапов из этого браузера
  useEffect(() => {
    const s = { ...saved.swiss };
    const p = { ...saved.playoff };
    for (const st of b?.stages ?? []) {
      if (stagePhase(st) !== 'open') continue;
      if (st.kind === 'swiss') {
        const d = readSwissDraft(st, new Set((b?.stageTeams ?? []).filter((x) => x.stage_id === st.id).map((x) => x.team_id)));
        if (d) s[st.id] = d;
      } else {
        const ids = new Set((b?.matches ?? []).filter((m) => m.stage_id === st.id).map((m) => m.id));
        const d = readPlayoffDraft(st.id, ids);
        if (!d) continue;
        for (const id of ids) delete p[id];
        Object.assign(p, d);
      }
    }
    setSwiss(s);
    setPlayoff(p);
  }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps

  // по умолчанию — первый открытый этап (или последний, если всё закрыто)
  useEffect(() => {
    if (!b || (tab && (tab === 'bonus' || tab === 'table' || (tab === 'live' && live.data !== null) || b.stages.some((s) => `stage-${s.ord}` === tab)))) return;
    // текущий этап: открытый → последний с составом → первый
    const open =
      b.stages.find((s) => stagePhase(s) === 'open') ??
      [...b.stages].reverse().find((s) => stagePhase(s) !== 'upcoming') ??
      b.stages[0];
    if (open) setTab(`stage-${open.ord}`);
  }, [b, tab, live.data]);

  if (bundle.loading && !b) return <Loader />;
  // несуществующий или удалённый турнир — тот же экран 404 (noindex), на хостинге адрес отдаёт статус 404
  if (!b || !t) return <NotFoundPage />;

  const stage = b.stages.find((s) => `stage-${s.ord}` === tab);
  const vipBlocked = t.is_vip && !club?.vip_access;

  const dirtyOf = (st: Stage) =>
    st.kind === 'swiss'
      ? JSON.stringify(slotsToPayload(swiss[st.id] ?? emptySlots(st))) !== JSON.stringify(slotsToPayload(saved.swiss[st.id] ?? emptySlots(st)))
      : JSON.stringify(Object.entries(playoff).sort()) !== JSON.stringify(Object.entries(saved.playoff).sort());

  const save = async (st: Stage) => {
    if (!session) {
      toast(tt('Войдите, чтобы сохранить прогноз на сервере'), 'info');
      return;
    }
    setSaving(true);
    try {
      if (st.kind === 'swiss') await api.submitStage(st.id, slotsToPayload(swiss[st.id] ?? emptySlots(st)));
      else {
        const ids = new Set(b.matches.filter((m) => m.stage_id === st.id).map((m) => m.id));
        await api.submitStage(st.id, picksToPayload(Object.fromEntries(Object.entries(playoff).filter(([k]) => ids.has(k)))));
      }
      clearDraft(st.id);
      toast(tt('{name}: прогноз сохранён', { name: st.name }), 'success');
      // ключевая конверсия Google Ads / GA4
      track('submit_pickem', { tournament_slug: t.slug, tournament_name: t.name, stage: st.name, stage_kind: st.kind, vip: t.is_vip });
      await entry.reload();
      void coin.reload();
    } catch (e) {
      fail(e);
    } finally {
      setSaving(false);
    }
  };

  const saveBonus = async (a: BonusAnswer[]) => {
    if (!session) return toast(tt('Войдите, чтобы сохранить ответы'), 'info');
    if (!a.length) return;
    setSaving(true);
    try {
      await api.submitBonus(t.id, a);
      toast(tt('Ответы на бонусные вопросы сохранены'), 'success');
      await entry.reload();
    } catch (e) {
      fail(e);
    } finally {
      setSaving(false);
    }
  };

  // матчи идут: результаты, счёт и монета обновляются сами. Несохранённую сетку опрос не трогает
  poll.current = () => {
    if (t.settled_at || !b.stages.some(stageStarted)) return;
    if (!b.stages.some((s) => stagePhase(s) === 'open' && dirtyOf(s))) void bundle.reload();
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
    ...(b.questions.length ? [{ key: 'bonus' as TabKey }] : []),
    ...(hasLive ? [{ key: 'live' as TabKey }] : []),
  ];
  const playoffTotal = (st: Stage) => b.matches.filter((m) => m.stage_id === st.id).length;
  // «Результаты» меняет прогноз на итог этапа, поэтому переключатель появляется, когда внесены итоги всех команд швейцарки
  const stageSize = stage ? b.stageTeams.filter((x) => x.stage_id === stage.id).length : 0;
  const hasResults = stage?.kind === 'swiss' && stageSize > 0 && b.swissResults.filter((r) => r.stage_id === stage.id).length >= stageSize;
  const reload = async () => {
    await Promise.all([bundle.reload(), entry.reload(), pool.reload(), live.reload(), coin.reload()]);
    toast(tt('Данные обновлены'), 'info');
  };

  const progressOf = (st?: Stage) =>
    st?.kind === 'swiss'
      ? `${filledCount(swiss[st.id] ?? emptySlots(st))}/${totalSlots(st)}`
      : st?.kind === 'playoffs'
        ? `${Object.keys(playoff).filter((k) => b.matches.some((m) => m.id === k && m.stage_id === st.id)).length}/${playoffTotal(st)}`
        : `${entry.data?.bonus.length ?? 0}/${b.questions.length}`;
  const canEdit = !!stage && !isLocked(stage) && !vipBlocked;
  const dirty = stage ? dirtyOf(stage) : false;
  const matchIds = (st: Stage) => new Set(b.matches.filter((m) => m.stage_id === st.id).map((m) => m.id));
  const editSwiss = (st: Stage, s: SwissSlots) => {
    setSwiss((x) => ({ ...x, [st.id]: s }));
    writeSwissDraft(st.id, s);
  };
  const editPlayoff = (st: Stage, p: PlayoffPicks) => {
    setPlayoff(p);
    const ids = matchIds(st);
    writePlayoffDraft(st.id, Object.fromEntries(Object.entries(p).filter(([k]) => ids.has(k))));
  };
  const reset = () => {
    if (!stage) return;
    clearDraft(stage.id);
    if (stage.kind === 'swiss') setSwiss((x) => ({ ...x, [stage.id]: saved.swiss[stage.id] ?? emptySlots(stage) }));
    else setPlayoff(saved.playoff);
  };
  const lockAt = stage?.lock_at ?? b.questions[0]?.lock_at ?? t.starts_at;

  // «Что делать сейчас»: одна короткая фраза по фазе этапа и заполнению сетки
  const [doneN, totalN] = (progressOf(stage) || '0/0').split('/').map(Number);
  const step = nextStep({
    phase: stage ? stagePhase(stage) : undefined,
    bonus: !stage,
    loggedIn: !!session,
    vipBlocked,
    left: Math.max(0, (totalN || 0) - (doneN || 0)),
    dirty,
  });

  const phase = stage ? stagePhase(stage) : undefined;
  const season = seasons.data?.find((x) => x.id === t.season_id) ?? null;
  const proTools = stage && phase !== 'upcoming' ? <ProToolsButton bundle={b} stage={stage} teamMap={teamMap} entry={entry.data ?? null} onChanged={reload} /> : null;
  const action: ActionProps = {
    lockAt,
    forcedLocked: !!stage && (stage.status === 'locked' || stage.status === 'settled'),
    phase,
    step,
    done: doneN || 0,
    total: totalN || 0,
    canEdit,
    dirty,
    saving,
    loggedIn: !!session,
    onSave: () => stage && save(stage),
    onReset: reset,
    live: live.data ?? null,
    onLive: () => setTab('live'),
  };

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
        <StageTabs bundle={b} tabs={tabs} active={tab} onSelect={setTab} progress={progressOf} dirty={(st) => !!st && !isLocked(st) && dirtyOf(st)} />
        {hasResults && (
          <div className={clsx('flex shrink-0 items-center gap-3', phone ? 'pb-2 pt-1.5 sm:ml-auto sm:pb-1.5 sm:pt-0' : 'ml-auto pb-1.5')}>
            <label className="ml-auto flex min-h-8 cursor-pointer items-center gap-2 whitespace-nowrap text-[13px] text-fog">
              {tr('{v}Результаты', { v: <input type="checkbox" className="h-4 w-4 accent-[#10B981]" checked={showResults} onChange={(e) => setShowResults(e.target.checked)} /> })}
            </label>
          </div>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2 xl:flex-row xl:gap-5">
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
          {isLive ? (
            <LiveBoard bundle={b} live={live.data ?? null} coin={coin.data ?? null} error={!!live.error} onRetry={() => void live.reload()} wide={!phone} />
          ) : isTable ? (
            <EventTable bundle={b} teamMap={teamMap} phone={phone} />
          ) : stage ? (
            <StageView
              bundle={b}
              stage={stage}
              teamMap={teamMap}
              swiss={swiss[stage.id] ?? emptySlots(stage)}
              showResults={showResults}
              setSwiss={(s) => editSwiss(stage, s)}
              playoff={playoff}
              setPlayoff={(p) => editPlayoff(stage, p)}
              locked={isLocked(stage) || vipBlocked}
              phone={phone}
            />
          ) : (
            <BonusQuestions questions={b.questions} answers={entry.data?.bonus ?? []} onSave={saveBonus} saving={saving} canSave={!vipBlocked} />
          )}
        </div>
        {isTable ? null : wide ? (
          <Rail
            action={action}
            pool={pool.data ?? null}
            score={entry.data?.score ?? null}
            coin={coin.data ?? null}
            vipBlocked={vipBlocked}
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
            <ParticipationCard isVip={t.is_vip} vipBlocked={vipBlocked} />
            {entry.data?.score && <ScoreSummary score={entry.data.score} />}
            <RulesCard season={season} />
          </div>
          <div className="min-w-0">{pool.data && <PrizePool pool={pool.data} />}</div>
        </div>
      </Modal>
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
  // сколько угадано, ещё в игре и мимо — после каждого внесённого матча
  const hits = useMemo(() => {
    if (!stageStarted(stage)) return null;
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
  }, [stage, results, swiss, bundle.matches, bundle.swissMatches, playoff]);

  // UPCOMING: состав ещё не сформирован (плей-офф показывает пустые пары в самой сетке)
  if (phase === 'upcoming' && stage.kind === 'swiss') return <UpcomingStage bundle={bundle} stage={stage} />;

  const matches = bundle.swissMatches.filter((m) => m.stage_id === stage.id);
  // этап открыт, но игроку недоступен: закрытый VIP-турнир
  const lockedNote = locked && phase === 'open' ? tt('Турнир только для Major Legend (стаж 7+ мес.)') : undefined;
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
  forcedLocked: boolean;
  phase?: StagePhase;
  step: Step;
  done: number;
  total: number;
  canEdit: boolean;
  dirty: boolean;
  saving: boolean;
  loggedIn: boolean;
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

function SaveButton({ canEdit, dirty, saving, loggedIn, done, onSave, className }: ActionProps & { className?: string }) {
  const { slug } = useParams();
  if (!canEdit) return null;
  if (!loggedIn)
    return (
      <Link to="/login" onClick={() => slug && rememberNext(`/tournaments/${slug}`)} className={clsx('press inline-flex items-center justify-center rounded-sm bg-gold px-5 font-display text-[15px] font-semibold uppercase tracking-[0.04em] text-ink hover:bg-amber-400', className)}>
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
    <section className="flex shrink-0 items-center gap-3 rounded-md border border-line-2 bg-carbon px-3 py-2" aria-label={tt('Прогноз')}>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          {a.phase === 'upcoming' ? (
            <span className="num shrink-0 text-[13px] text-fog">{planned(a.lockAt)}</span>
          ) : (
            <LockClock lockAt={a.lockAt} forcedLocked={a.forcedLocked} className="shrink-0 text-[14px]" />
          )}
          {a.phase === 'open' && <span className="num ml-auto shrink-0 text-[12px] text-fog">{a.done}/{a.total}</span>}
        </div>
        <p className={clsx('mb-1.5 truncate text-[12px] leading-snug', a.step.tone)}>{a.step.short}</p>
        {a.canEdit && <Progress done={a.done} total={a.total} />}
      </div>
      {a.canEdit && a.loggedIn && a.dirty && <IconButton label={tt('Сбросить')} onClick={a.onReset} glyph="close" className="hidden sm:grid" />}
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
  onInfo,
  proTools,
}: {
  action: ActionProps;
  pool: PoolInfo | null;
  score: MyEntry['score'] | null;
  coin: Coin | null;
  vipBlocked: boolean;
  onInfo: () => void;
  proTools: ReactNode;
}) {
  const { club, session } = useApp();
  return (
    <aside className="w-[288px] shrink-0 overflow-y-auto overscroll-contain" aria-label={tt('Прогноз')}>
      <div className="panel tac-corners p-4">
        {a.phase !== 'locked' && a.phase !== 'finished' && <div className="text-[13px] text-mute">{a.phase === 'upcoming' ? tt('Дедлайн этапа') : tt('Приём закроется через')}</div>}
        <div className="mt-1 text-[26px] leading-none">
          {a.phase === 'upcoming' ? <span className="num text-[18px] font-bold text-fog">{planned(a.lockAt)}</span> : <LockClock lockAt={a.lockAt} forcedLocked={a.forcedLocked} className={a.phase === 'open' ? undefined : '!text-[18px]'} />}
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
            <Row k={tt('Банк турнира')} v={pool ? dollars(pool.total_cents) : '—'} />
            <Row k={tt('Игроков в банке')} v={pool ? num(pool.vip_entrants) : '—'} />
          </dl>
          <p className="mt-2 text-[12px] leading-snug text-mute">{pool ? `${tt('{num}% — игрокам', { num: num(pool.rtp_bps / 100) })}, ${tt('делится поровну')}` : tt('делится поровну')}</p>
          <button type="button" onClick={onInfo} className="press mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-sm border border-line-2 text-[13px] font-semibold text-fog hover:border-fog/50 hover:text-white">
            {tt('Призы и правила')}
          </button>
        </div>

        <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-4 text-[13px]">
          {!session ? (
            <span className="text-mute">{tt('Приз — только с подпиской')}</span>
          ) : vipBlocked ? (
            <span className="text-mute">{tt('только просмотр')}</span>
          ) : club?.club_active ? (
            <span className="flex items-center gap-2 text-emerald">
              <Glyph name="check" className="h-4 w-4" />
              {tt('Вы играете за приз')}
            </span>
          ) : (
            <Link to="/club" className="text-fog underline decoration-line-2 underline-offset-4 hover:text-white">{tt('Без подписки — без приза')}</Link>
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
    { k: tt('Банк турнира'), v: pool?.total_cents, tone: 'text-white' },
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
  progress: (s?: Stage) => string;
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
            title={ph ? `${st!.name} · ${PHASE_META[ph].label}` : undefined}
            className={clsx(
              'relative flex h-11 shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 transition-colors duration-150 first:pl-0.5 focus-visible:-outline-offset-2 lg:px-4',
              on ? 'border-gold text-white' : 'border-transparent text-mute hover:text-fog',
            )}
          >
            <span className="font-display text-[14px] font-medium lg:text-[15px]">{st ? stageLabel(bundle.stages, st) : key === 'table' ? tt('Таблица') : key === 'live' ? tt('Рейтинг') : tt('Бонусы')}</span>
            {ph === 'open' && <span className="num text-[12px] text-fog">{progress(st)}</span>}
            {ph === 'open' && !on && <StageClock lockAt={st!.lock_at} />}
            {(ph === 'locked' || ph === 'finished') && (
              <span className={ph === 'locked' ? 'text-red-300' : 'text-mute'}>
                <Glyph name={ph === 'locked' ? 'lock' : 'check'} className="h-3.5 w-3.5" />
                <span className="sr-only">{PHASE_META[ph].label}</span>
              </span>
            )}
            {dirty(st) && <span className="h-1.5 w-1.5 rounded-full bg-gold" role="img" aria-label={tt('не сохранено')} />}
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

function ParticipationCard({ isVip, vipBlocked }: { isVip: boolean; vipBlocked: boolean }) {
  const { session, club } = useApp();
  let tone = 'border-line';
  let body: ReactNode;
  if (!session) {
    body = (
      <>{tr('<0>Тестовая сборка.</0> Соберите сетку прямо сейчас; чтобы зафиксировать прогноз и бороться за призовой пул — <1>войдите</1> и оформите Клубную подписку.', {}, [<b className="text-white" />, <Link to="/login" className="text-gold underline-offset-2 hover:underline" />])}</>
    );
  } else if (vipBlocked) {
    tone = 'border-gold/60';
    body = (
      <>{tr('<0>Закрытый VIP-турнир.</0> Доступен рангу Major Legend (7+ месяцев непрерывной подписки). Смотреть сетку можно, участвовать — нет.', {}, [<b className="text-gold" />])}</>
    );
  } else if (!club?.club_active) {
    tone = 'border-gold/40';
    body = (
      <>{tr('Прогноз сохранится, но <0>в борьбу за приз и сезонный зачёт</0> идут только участники с активной <1>Клубной подпиской</1>.', {}, [<b className="text-white" />, <Link to="/club" className="text-gold underline-offset-2 hover:underline" />])}</>
    );
  } else {
    tone = 'border-emerald/40';
    body = (
      <span className="flex flex-wrap items-center gap-2">
        <Glyph name="check" className="h-4 w-4 text-emerald" />
        <b className="text-emerald">{tt('Вы играете за приз.')}</b>
        <TierBadge tier={club.tier} />
        {club.season_bonus_pct > 0 && <span className="text-mute">{tr('+{season_bonus_pct}% к сезонным очкам', { season_bonus_pct: num(club.season_bonus_pct) })}</span>}
        {club.shields_total > 0 && <span className="text-sky">{tt('· «Защита от 1 ошибки» включена')}</span>}
        {isVip && <span className="text-gold">{tt('· VIP-доступ')}</span>}
      </span>
    );
  }
  return <div className={clsx('rounded-md border px-4 py-3 text-[14px] leading-relaxed text-fog', tone)}>{body}</div>;
}

function ScoreSummary({ score }: { score: NonNullable<MyEntry['score']> }) {
  return (
    <section>
      <h3 className="text-[15px] font-semibold tracking-normal text-white">{tt('Итог турнира')}</h3>
      <dl className="mt-2 space-y-2 text-[13px]">
        <Row k={tt('Очки')} v={num(score.raw_points, 1)} />
        <Row k={tt('В сезон (×{multiplier})', { multiplier: num(score.multiplier, 2) })} v={num(score.season_points, 1)} tone="text-sky" />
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

function RulesCard({ season }: { season: Season | null }) {
  if (!season) return null;
  const m = season.stage_multipliers;
  const cells: [string, string][] = [
    ['3:0 / 0:3', tt('{pts_swiss_30} / {pts_swiss_03} очк.', { pts_swiss_30: season.pts_swiss_30, pts_swiss_03: season.pts_swiss_03 })],
    ['3:1 / 3:2', tt('{pts_swiss_advance} очк.', { pts_swiss_advance: season.pts_swiss_advance })],
    [tt('QF · SF · Чемпион'), `${season.pts_playoff_qf} · ${season.pts_playoff_sf} · ${season.pts_playoff_final}`],
    [tt('Множители этапов'), `×${m[0]} · ×${m[1]} · ×${m[2]}`],
  ];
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

/** Стейдж ещё не сформирован: чего ждём и когда откроется приём */
function UpcomingStage({ bundle, stage }: { bundle: TournamentBundle; stage: Stage }) {
  const prev = [...bundle.stages].filter((s) => s.ord < stage.ord).sort((a, b) => b.ord - a.ord)[0];
  return (
    <div className="board p-4 sm:p-6">
      <h2 className="font-display text-[18px] text-white sm:text-[22px]">{tt('Ожидает итогов предыдущего этапа')}</h2>
      <p className="mt-2 max-w-[60ch] text-[14px] leading-relaxed text-fog">
        {prev
          ? tt('Состав сформируется после завершения «{prev}»: прошедшие команды + приглашённые на этап. Тогда приём откроется до своего дедлайна.', { prev: stageLabel(bundle.stages, prev) })
          : tt('Администратор ещё не опубликовал состав этапа.')}
      </p>
      <p className="num mt-3 text-[13px] text-mute">{tt('Дедлайн этапа (план): {toLocaleString}', { toLocaleString: planned(stage.lock_at) })}</p>
      <div className="mt-6 grid grid-cols-8 gap-1 sm:gap-1.5" aria-hidden>
        {Array.from({ length: Math.min(stage.team_count || 16, 16) }, (_, i) => (
          <span key={i} className="h-12 rounded-sm border border-dashed border-line-2 sm:h-20" />
        ))}
      </div>
    </div>
  );
}

// =============================================================================== «что делать сейчас»

type Step = { text: string; short: string; tone: string };

function nextStep(o: { phase?: StagePhase; bonus: boolean; loggedIn: boolean; vipBlocked: boolean; left: number; dirty: boolean }): Step {
  const teams = (n: number) => `${n} ${plural(n, [tt('команду'), tt('команды'), tt('команд')])}`;
  if (o.vipBlocked) return { text: tt('Турнир только для Major Legend (стаж 7+ мес.)'), short: tt('Только для Legend'), tone: 'text-gold' };
  if (o.bonus)
    return o.left
      ? { text: tt('Ответь на бонусные вопросы — осталось {left}', { left: o.left }), short: tt('Бонусы: осталось {left}', { left: o.left }), tone: 'text-emerald' }
      : { text: tt('Бонусные вопросы отвечены'), short: tt('Бонусы готовы'), tone: 'text-emerald' };
  switch (o.phase) {
    case 'upcoming':
      return { text: tt('Этап откроется после итогов предыдущего'), short: tt('Откроется после итогов'), tone: 'text-sky' };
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
