import clsx from 'clsx';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { useApp } from '../../lib/app-context';
import { useAsync } from '../../hooks/useAsync';
import { useSeo } from '../../seo/useSeo';
import { track } from '../../analytics';
import { NotFoundPage } from '../../pages/NotFoundPage';
import type { BonusAnswer, ResultBucket, Stage, Team, TournamentBundle } from '../../lib/types';
import { Badge, Button, Empty, Loader, Panel } from '../../components/ui';
import { PrizePool } from '../../components/PrizePool';
import { LockTimer } from '../../components/LockTimer';
import { useCountdown } from '../../hooks/useCountdown';
import { poolLabel } from '../../lib/tiers';
import { PHASE_META, shortCountdown, stageClosed, stagePhase } from '../../lib/stage-phase';
import { TierBadge } from '../../components/club';
import { dateShort, money, num, plural } from '../../lib/format';
import { FORMAT_LABEL, stageTabLabel } from '../../lib/constants';
import { SwissBoard } from './SwissBoard';
import { PlayoffBracket } from './PlayoffBracket';
import { ProToolsButton } from './ProTools';
import { BonusQuestions } from './BonusQuestions';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { Modal } from '../../components/ui';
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

type TabKey = string; // `stage-<ord>` | 'bonus'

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

  const [tab, setTab] = useState<TabKey>('');
  const [showResults, setShowResults] = useState(true);
  const [swiss, setSwiss] = useState<Record<string, SwissSlots>>({});
  const [playoff, setPlayoff] = useState<PlayoffPicks>({});
  const [saving, setSaving] = useState(false);
  const [, tick] = useState(0);
  // телефон: экран вкладки без скролла страницы — своя компоновка
  const phone = useMediaQuery('(max-width: 1023px)');
  const [swissView, setSwissView] = useState<'picks' | 'tree'>('picks');
  const [infoOpen, setInfoOpen] = useState(false);

  // перерисовка раз в 30 с, чтобы статус lock на вкладках обновлялся сам
  useEffect(() => {
    const i = setInterval(() => tick((x) => x + 1), 30_000);
    return () => clearInterval(i);
  }, []);

  const b = bundle.data;
  const teamMap = useMemo(() => new Map((teams.data ?? []).map((x) => [x.id, x])), [teams.data]);

  // сохранённое состояние → черновик
  const saved = useMemo(() => {
    const s: Record<string, SwissSlots> = {};
    for (const st of b?.stages ?? []) if (st.kind === 'swiss') s[st.id] = slotsFromPicks((entry.data?.swiss ?? []).filter((p) => p.stage_id === st.id), st);
    return { swiss: s, playoff: picksFromList(entry.data?.playoffs ?? []) };
  }, [b, entry.data]);

  useEffect(() => {
    setSwiss(saved.swiss);
    setPlayoff(saved.playoff);
  }, [saved]);

  // по умолчанию — первый открытый этап (или последний, если всё закрыто)
  useEffect(() => {
    if (!b || (tab && (tab === 'bonus' || b.stages.some((s) => `stage-${s.ord}` === tab)))) return;
    // текущий этап: открытый → последний с составом → первый
    const open =
      b.stages.find((s) => stagePhase(s) === 'open') ??
      [...b.stages].reverse().find((s) => stagePhase(s) !== 'upcoming') ??
      b.stages[0];
    if (open) setTab(`stage-${open.ord}`);
  }, [b, tab]);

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
      toast(tt('{name}: прогноз сохранён', { name: st.name }), 'success');
      // ключевая конверсия Google Ads / GA4
      track('submit_pickem', { tournament_slug: t.slug, tournament_name: t.name, stage: st.name, stage_kind: st.kind, vip: t.is_vip });
      await entry.reload();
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

  const tabs: { key: TabKey; stage?: Stage }[] = [
    ...b.stages.map((s) => ({ key: `stage-${s.ord}` as TabKey, stage: s })),
    ...(b.questions.length ? [{ key: 'bonus' as TabKey }] : []),
  ];
  const playoffTotal = (st: Stage) => b.matches.filter((m) => m.stage_id === st.id).length;
  const hasResults = !!stage && (stage.kind === 'swiss' ? b.swissResults.some((r) => r.stage_id === stage.id) : b.matches.some((m) => m.stage_id === stage.id && m.winner));
  const reload = async () => {
    await Promise.all([bundle.reload(), entry.reload(), pool.reload()]);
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
  const reset = () =>
    stage && (stage.kind === 'swiss' ? setSwiss((x) => ({ ...x, [stage.id]: saved.swiss[stage.id] ?? emptySlots(stage) })) : setPlayoff(saved.playoff));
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

  if (phone) {
    const season = seasons.data?.find((x) => x.id === t.season_id) ?? null;
    return (
      <div className="phone-fit gap-1.5">
        <PhoneHead
          bundle={b}
          pool={pool.data ?? null}
          lockAt={lockAt}
          forcedLocked={!!stage && (stage.status === 'locked' || stage.status === 'settled')}
          stageLocked={stage ? isLocked(stage) : false}
          phase={stage ? stagePhase(stage) : undefined}
          step={step}
          vipBlocked={vipBlocked}
          onInfo={() => setInfoOpen(true)}
          proTools={
            stage && stagePhase(stage) !== 'upcoming' ? (
              <ProToolsButton bundle={b} stage={stage} teamMap={teamMap} entry={entry.data ?? null} onChanged={reload} compact />
            ) : null
          }
        />
        <PhoneTabs
          bundle={b}
          tabs={tabs}
          active={tab}
          onSelect={setTab}
          progress={progressOf}
          dirty={(st) => !!st && !isLocked(st) && dirtyOf(st)}
          onReload={reload}
          action={
            canEdit && stage ? (
              session ? (
                <button
                  onClick={() => save(stage)}
                  disabled={!dirty || saving}
                  className={clsx(
                    'h-8 whitespace-nowrap rounded-sm px-2.5 font-display text-[12px] font-semibold uppercase tracking-[0.05em] transition',
                    dirty ? 'bg-gold text-ink' : 'border border-line text-mute',
                  )}
                >
                  {saving ? '…' : dirty ? tt('Зафиксировать') : tt('✓ Сохранено')}
                </button>
              ) : (
                <Link to="/login" className="flex h-8 items-center rounded-sm bg-gold px-2.5 font-display text-[12px] font-semibold uppercase text-ink">{tt('Войти')}</Link>
              )
            ) : null
          }
        />
        {stage?.kind === 'swiss' && stagePhase(stage) !== 'upcoming' && (stage.variant !== 'groups' || hasResults) && (
          <div className="flex shrink-0 items-center gap-1 text-[11px]">
            {stage.variant !== 'groups' &&
              (['picks', 'tree'] as const).map((v) => (
                <button
                  key={v}
                  onClick={() => setSwissView(v)}
                  className={clsx(
                    'h-7 whitespace-nowrap rounded-sm border px-2.5 font-semibold transition',
                    swissView === v ? 'border-gold/60 bg-gold/10 text-gold' : 'border-line text-mute',
                  )}
                >
                  {v === 'picks' ? tt('Прогноз') : tt('Сетка раундов')}
                </button>
              ))}
            {hasResults && (
              <label className="ml-auto flex items-center gap-1.5 whitespace-nowrap text-fog">{tr('{v}Результаты', { v: <input type="checkbox" className="h-4 w-4 accent-[#10B981]" checked={showResults} onChange={(e) => setShowResults(e.target.checked)} /> })}</label>
            )}
          </div>
        )}
        <div className={clsx('min-h-0 flex-1', stage ? 'overflow-hidden' : 'phone-scroll')}>
          {stage ? (
            <StageView
              bundle={b}
              stage={stage}
              teamMap={teamMap}
              swiss={swiss[stage.id] ?? emptySlots(stage)}
              showResults={showResults}
              setSwiss={(s) => setSwiss((x) => ({ ...x, [stage.id]: s }))}
              playoff={playoff}
              setPlayoff={setPlayoff}
              locked={isLocked(stage) || vipBlocked}
              phoneView={swissView}
            />
          ) : (
            <BonusQuestions questions={b.questions} answers={entry.data?.bonus ?? []} onSave={saveBonus} saving={saving} canSave={!vipBlocked} />
          )}
        </div>
        <Modal open={infoOpen} onClose={() => setInfoOpen(false)} title={tt('{name} · фонд и правила', { name: t.name })}>
          <div className="space-y-3">
            <ParticipationCard isVip={t.is_vip} vipBlocked={vipBlocked} />
            {entry.data?.score && <ScoreCard score={entry.data.score} />}
            {pool.data && <PrizePool pool={pool.data} />}
            <RulesCard season={season} always />
          </div>
        </Modal>
      </div>
    );
  }

  return (
    <div className="phone-fit gap-2">
      <TopBar
        onInfo={() => setInfoOpen(true)}
        bundle={b}
        pool={pool.data ?? null}
        tabs={tabs}
        active={tab}
        onSelect={setTab}
        progress={progressOf}
        dirty={(st) => !!st && !isLocked(st) && dirtyOf(st)}
        lockAt={lockAt}
        forcedLocked={!!stage && (stage.status === 'locked' || stage.status === 'settled')}
        vipBlocked={vipBlocked}
        stageLocked={stage ? isLocked(stage) : false}
        phase={stage ? stagePhase(stage) : undefined}
        step={step}
        onReload={reload}
        resultsToggle={hasResults ? { value: showResults, set: setShowResults } : null}
        actions={
          <>
            <ShareButton name={t.name} slug={t.slug} />
            {stage && stagePhase(stage) !== 'upcoming' && (
              <ProToolsButton bundle={b} stage={stage} teamMap={teamMap} entry={entry.data ?? null} onChanged={reload} />
            )}
            {canEdit && stage && <SaveControls dirty={dirty} saving={saving} loggedIn={!!session} onReset={reset} onSave={() => save(stage)} />}
          </>
        }
      />

      {/* ---- Рабочая зона этапа: занимает остаток экрана, длинные сетки листаются внутри ---- */}
      <AnimatePresence mode="wait">
        <motion.div
          key={tab}
          className="min-h-0 flex-1 overflow-auto overscroll-contain"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
        >
          {stage ? (
            <StageView
              bundle={b}
              stage={stage}
              teamMap={teamMap}
              swiss={swiss[stage.id] ?? emptySlots(stage)}
              showResults={showResults}
              setSwiss={(s) => setSwiss((x) => ({ ...x, [stage.id]: s }))}
              playoff={playoff}
              setPlayoff={setPlayoff}
              locked={isLocked(stage) || vipBlocked}
            />
          ) : (
            <BonusQuestions questions={b.questions} answers={entry.data?.bonus ?? []} onSave={saveBonus} saving={saving} canSave={!vipBlocked} />
          )}
        </motion.div>
      </AnimatePresence>

      {/* ---- Детали: участие, ваш итог, банк по тирам и очки — в окне «Призы и правила» ---- */}
      <Modal open={infoOpen} onClose={() => setInfoOpen(false)} title={tt('{name} · призы и правила', { name: t.name })} wide>
        <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_400px]">
          <div className="min-w-0 space-y-3">
            <ParticipationCard isVip={t.is_vip} vipBlocked={vipBlocked} />
            {entry.data?.score && <ScoreCard score={entry.data.score} />}
            <RulesCard season={seasons.data?.find((x) => x.id === t.season_id) ?? null} always />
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
  phoneView,
}: {
  phoneView?: 'picks' | 'tree';
  bundle: TournamentBundle;
  stage: Stage;
  teamMap: Map<string, Team>;
  swiss: SwissSlots;
  setSwiss: (s: SwissSlots) => void;
  playoff: PlayoffPicks;
  setPlayoff: (p: PlayoffPicks) => void;
  locked: boolean;
  showResults: boolean;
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
  // наглядная статистика попаданий после ввода результатов
  const hits = useMemo(() => {
    if (stage.kind === 'swiss') {
      if (!results.size) return null;
      const picks = slotsToPayload(swiss);
      const hit = picks.filter((p) => results.get(p.team_id) === p.bucket).length;
      return { hit, miss: picks.length - hit, total: totalSlots(stage) };
    }
    const ms = bundle.matches.filter((m) => m.stage_id === stage.id && m.winner);
    if (!ms.length) return null;
    const hit = ms.filter((m) => playoff[m.id] === m.winner).length;
    return { hit, miss: ms.filter((m) => playoff[m.id] && playoff[m.id] !== m.winner).length, total: bundle.matches.filter((m) => m.stage_id === stage.id).length };
  }, [stage, results, swiss, bundle.matches, playoff]);

  // UPCOMING: состав ещё не сформирован — слоты ожидания (плей-офф показывает «? Неизвестно» в самой сетке)
  if (phase === 'upcoming' && stage.kind === 'swiss') return <UpcomingStage bundle={bundle} stage={stage} compact={!!phoneView} />;

  return (
    <div className={clsx('warm-board rounded border border-[#3d2c1f] p-2 sm:p-3', phoneView && 'flex h-full min-h-0 flex-col p-1.5')}>
      {hits && (
        <div className={clsx('mb-2 flex flex-wrap items-center gap-3 text-xs', phoneView && 'mb-1.5 shrink-0 gap-2 text-[11px]')}>
          <span className="rounded-sm border border-[#5a4330] bg-black/20 px-2 py-0.5">{tr('Попаданий {v}<0> / {total}</0>{v2}', { v: <b className="num text-emerald">{hits.hit}</b>, total: hits.total, v2: hits.miss > 0 && (
              <>{tr(' · промахов {v}', { v: <b className="num text-ruby">{hits.miss}</b> })}</>
            ) }, [<span className="text-mute" />])}</span>
          <span className={clsx('text-[#b89a7a]', phoneView && 'hidden')}>{tt('Зелёный — угадано, красный — ошибка')}</span>
        </div>
      )}
      {stage.kind === 'swiss' ? (
        stageTeams.length ? (
          <SwissBoard
            stage={stage}
            teams={stageTeams}
            slots={swiss}
            onChange={setSwiss}
            locked={locked}
            results={results}
            matches={bundle.swissMatches.filter((m) => m.stage_id === stage.id)}
            showResults={showResults}
            phoneView={phoneView}
            onFull={(l) => toast(tt('Корзина «{l}» заполнена — уберите команду или бросьте на занятый слот для замены', { l }))}
          />
        ) : (
          <Empty title={tt('Состав этапа ещё не определён')}>{tt('Команды появятся, когда администратор зафиксирует участников.')}</Empty>
        )
      ) : (
        <div className={clsx(phoneView && 'min-h-0 flex-1')}>
          <PlayoffBracket
            matches={bundle.matches.filter((m) => m.stage_id === stage.id)}
            teams={teamMap}
            picks={playoff}
            onChange={setPlayoff}
            locked={locked}
            onReject={(m) => toast(m)}
            compact={!!phoneView || bundle.matches.filter((m) => m.stage_id === stage.id && m.round === 1).length >= 8}
          />
        </div>
      )}
    </div>
  );
}

function SaveControls({ dirty, saving, loggedIn, onReset, onSave }: { dirty: boolean; saving: boolean; loggedIn: boolean; onReset: () => void; onSave: () => void }) {
  if (!loggedIn) {
    return (
      <Link to="/login">
        <Button size="sm">{tt('Войти')}</Button>
      </Link>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <span className={clsx('hidden whitespace-nowrap text-xs md:inline', dirty ? 'text-gold' : 'text-mute')}>{dirty ? tt('● не сохранено') : tt('✓ сохранено')}</span>
      {dirty && (
        <Button variant="ghost" size="sm" className="hidden md:inline-flex" onClick={onReset}>{tt('Сбросить')}</Button>
      )}
      <Button size="sm" onClick={onSave} disabled={!dirty} loading={saving}>{tt('Зафиксировать')}</Button>
    </div>
  );
}

/** Компактная панель турнира: название, пул, выплаты за 100% / 1 ошибку, lock-таймер и вкладки стадий — в две строки */
function TopBar({
  bundle,
  pool,
  tabs,
  active,
  onSelect,
  progress,
  dirty,
  lockAt,
  forcedLocked,
  vipBlocked,
  stageLocked,
  phase,
  step,
  onInfo,
  onReload,
  resultsToggle,
  actions,
}: {
  bundle: TournamentBundle;
  pool: import('../../lib/types').PoolInfo | null;
  tabs: { key: TabKey; stage?: Stage }[];
  active: TabKey;
  onSelect: (k: TabKey) => void;
  progress: (s?: Stage) => string;
  dirty: (s?: Stage) => boolean;
  lockAt: string;
  forcedLocked: boolean;
  vipBlocked: boolean;
  stageLocked: boolean;
  phase?: import('../../lib/stage-phase').StagePhase;
  step?: Step;
  onInfo?: () => void;
  onReload: () => void;
  resultsToggle: { value: boolean; set: (v: boolean) => void } | null;
  actions: ReactNode;
}) {
  const t = bundle.tournament;
  const { club, session } = useApp();
  const statusLabel = { draft: tt('Черновик'), upcoming: tt('Скоро старт'), live: 'Live', finished: tt('Завершён') }[t.status];
  const payout = (cents: number, winners: number) =>
    pool?.settled && winners > 0
      ? { value: dollars(Math.floor(cents / winners)), sub: tt('на сетку · {winners} побед.', { winners }) }
      : { value: dollars(cents), sub: tt('делится поровну') };
  const perfect = pool ? payout(pool.grand_cents, pool.grand_winners) : null;
  const one = pool ? payout(pool.master_cents, pool.master_winners) : null;

  const figures: { label: string; value: ReactNode; sub?: string; tone: string }[] = [
    { label: tt('Игроков в банке'), value: pool ? num(pool.vip_entrants) : '—', sub: tt('с подпиской'), tone: 'text-fog' },
    { label: tt('Банк турнира'), value: pool ? dollars(pool.total_cents) : '—', sub: pool ? tt('{num}% — игрокам', { num: num(pool.rtp_bps / 100) }) : undefined, tone: 'text-white' },
    { label: tt('Куш за 0 ошибок'), value: perfect?.value ?? '—', sub: pool?.carryover_cents ? tt('+ перенос {carryover_cents}', { carryover_cents: dollars(pool.carryover_cents) }) : perfect?.sub, tone: 'text-gold' },
    { label: tt('За 1 ошибку'), value: one?.value ?? '—', sub: one?.sub, tone: 'text-emerald' },
  ];

  return (
    <section className="panel tac-corners" aria-label={tt('Турнир')}>
      {/* строка 1 */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-3 py-2.5 sm:px-4 sm:py-3">
        <div className="min-w-0 flex-1 basis-40">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-gold">{t.format === 'major' ? 'CS2 Major · Pick’Em' : 'CS2 · Pick’Em'}</span>
            <Badge className={t.status === 'live' ? 'border-ruby/50 bg-ruby/10 text-red-300' : undefined}>
              {t.status === 'live' && <span className="h-1.5 w-1.5 rounded-full bg-ruby" />}
              {statusLabel}
            </Badge>
            {t.is_vip && <Badge className="border-gold bg-gold text-ink">VIP · Major Legend</Badge>}
            {session && (
              <span className={clsx('text-[11px]', club?.club_active ? 'text-emerald' : 'text-mute')}>
                {vipBlocked ? tt('только просмотр') : club?.club_active ? tt('● играете за приз') : tt('○ без подписки — вне пула')}
              </span>
            )}
            {session && club?.tier && (
              <Link to="/club" className="flex items-center gap-1.5" title={tt('Стаж подписки')}>
                <TierBadge tier={club.tier} />
                <span className="num text-[11px] text-mute">{tr('{streak_months} мес.', { streak_months: club.streak_months })}</span>
              </Link>
            )}
          </div>
          <h1 className="mt-1 line-clamp-2 font-display text-xl leading-none text-white sm:truncate sm:text-[32px]">{t.name}</h1>
          <div className="mt-1 hidden truncate text-xs text-mute sm:block">
            {dateShort(t.starts_at)} — {dateShort(t.ends_at)}
            {t.location ? ` · ${t.location}` : ''} · {bundle.stages.map((st) => (st.kind === 'swiss' ? st.team_count : t.playoff_size)).join(' → ')}
          </div>
        </div>

        <dl className="order-last grid w-full grid-cols-2 gap-px overflow-hidden rounded border border-line bg-line sm:grid-cols-4 md:order-none md:w-auto">
          {figures.map((f) => (
            <div key={f.label} className="min-w-0 bg-ink/70 px-2.5 py-1.5 sm:min-w-[132px] sm:px-3 sm:py-2">
              <dt className="truncate text-[10px] font-semibold uppercase tracking-[0.08em] text-mute">{f.label}</dt>
              <dd className={clsx('num truncate text-base font-bold leading-tight sm:text-xl', f.tone)}>{f.value}</dd>
              {f.sub && <dd className="hidden truncate text-[10px] text-mute sm:block">{f.sub}</dd>}
            </div>
          ))}
        </dl>

        <div className="shrink-0">
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-mute">{tt('Lock этапа')}</div>
          <LockTimer lockAt={lockAt} forcedLocked={forcedLocked} compact />
        </div>
      </div>

      {/* строка 2: стадии + фиксация */}
      <div className="flex items-stretch border-t border-line">
        <div className="no-scrollbar flex min-w-0 flex-1 overflow-x-auto" role="tablist" aria-label={tt('Стадии турнира')}>
          {tabs.map(({ key, stage: st }, i) => {
            const bucketIndex = st ? bundle.stages.filter((x) => x.kind === 'swiss' && x.ord < st.ord).length : 0;
            const on = active === key;
            const locked = st ? isLocked(st) : false;
            return (
              <button
                key={key}
                role="tab"
                aria-selected={on}
                onClick={() => onSelect(key)}
                className={clsx(
                  'relative flex shrink-0 items-center gap-2 whitespace-nowrap px-3 py-2 text-left transition sm:px-4 sm:py-2.5',
                  i > 0 && 'border-l border-line',
                  on ? 'bg-carbon-2' : 'hover:bg-white/[0.02]',
                )}
              >
                {on && <motion.span layoutId="stage-active" className="absolute inset-x-0 bottom-0 h-0.5 bg-gold" />}
                <span className={clsx('font-display text-sm', on ? 'text-white' : 'text-mute')} title={st?.name}>
                  {st ? stageTabLabel(st, bucketIndex) : tt('Бонусы')}
                </span>
                {st && stagePhase(st) !== 'upcoming' && (
                  <span className={clsx('num text-[11px] font-bold', locked ? 'text-mute' : on ? 'text-gold' : 'text-fog')}>{progress(st)}</span>
                )}
                {st && <PhaseChip stage={st} />}
                {dirty(st) && <span className="h-1.5 w-1.5 rounded-full bg-gold" aria-label={tt('не сохранено')} />}
              </button>
            );
          })}
        </div>
        <button onClick={onReload} className="shrink-0 border-l border-line px-3 text-lg text-mute hover:text-white" title={tt('Обновить')} aria-label={tt('Обновить данные')}>
          ↻
        </button>
        {actions && <div className="flex shrink-0 items-center border-l border-line px-2 sm:px-3">{actions}</div>}
      </div>

      {/* строка 3: статус приёма прогнозов и режим отображения */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-3 py-1.5 text-xs sm:px-4">
        <span className={clsx('flex items-center gap-1.5 font-semibold', step ? step.tone : phase === 'upcoming' ? 'text-sky' : stageLocked ? 'text-red-300' : 'text-emerald')}>
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden>
            <rect x="4" y="11" width="16" height="10" rx="2" />
            <path d={stageLocked ? 'M8 11V7a4 4 0 0 1 8 0v4' : 'M8 11V7a4 4 0 0 1 7.5-2'} />
          </svg>
          {step ? step.text : phase ? PHASE_META[phase].label : stageLocked ? tt('Прогнозы закрыты') : tt('Прогнозы открыты')}
        </span>
        <span className="text-mute">{FORMAT_LABEL[bundle.tournament.format]}</span>
        {onInfo && (
          <button onClick={onInfo} className="ml-auto flex items-center gap-1.5 rounded-sm border border-line px-2 py-0.5 font-semibold text-fog hover:border-gold/60 hover:text-white">{tr('<0>i</0>Призы и правила', {}, [<span className="grid h-4 w-4 place-items-center rounded-full border border-current text-[10px]" />])}</button>
        )}
        {resultsToggle && (
          <label className={clsx('flex cursor-pointer items-center gap-2 text-fog', !onInfo && 'ml-auto')}>{tr('{v}Показать результаты', { v: <input type="checkbox" className="h-4 w-4 accent-[#10B981]" checked={resultsToggle.value} onChange={(e) => resultsToggle.set(e.target.checked)} /> })}</label>
        )}
      </div>
    </section>
  );
}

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
        <span className="h-2 w-2 rounded-full bg-emerald" />
        <b className="text-emerald">{tt('Вы играете за приз.')}</b>
        <TierBadge tier={club.tier} />
        {club.season_bonus_pct > 0 && <span className="text-mute">{tr('+{season_bonus_pct}% к сезонным очкам', { season_bonus_pct: num(club.season_bonus_pct) })}</span>}
        {club.shields_total > 0 && <span className="text-sky">{tt('· «Защита от 1 ошибки» включена')}</span>}
        {isVip && <span className="text-gold">{tt('· VIP-доступ')}</span>}
      </span>
    );
  }
  return <div className={clsx('rounded-lg border bg-carbon px-4 py-3.5 text-sm leading-relaxed text-fog', tone)}>{body}</div>;
}

function ScoreCard({ score }: { score: NonNullable<import('../../lib/types').MyEntry['score']> }) {
  return (
    <Panel className="p-4" corners>
      <div className="label text-gold">{tt('Итог турнира')}</div>
      <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div>
          <div className="label">{tt('Очки')}</div>
          <div className="num font-bold text-2xl text-white">{num(score.raw_points, 1)}</div>
        </div>
        <div>
          <div className="label">{tr('В сезон (×{multiplier})', { multiplier: num(score.multiplier, 2) })}</div>
          <div className="num font-bold text-2xl text-sky">{num(score.season_points, 1)}</div>
        </div>
        <div>
          <div className="label">{tt('Ошибок')}</div>
          <div className="font-display text-2xl text-white">
            {score.effective_mistakes}
            {score.shield_used && <span className="ml-2 align-middle text-xs text-emerald">{tt('защита ✓')}</span>}
          </div>
        </div>
        <div>
          <div className="label">{tt('Приз')}</div>
          <div className={clsx('font-display text-2xl', score.prize_cents ? 'text-emerald' : 'text-mute')}>
            {score.prize_cents ? money(score.prize_cents) : '—'}
          </div>
          {score.pool && <div className="text-[11px] text-mute">{poolLabel(score.pool)}</div>}
        </div>
      </div>
    </Panel>
  );
}

function RulesCard({ season, always }: { season: import('../../lib/types').Season | null; always?: boolean }) {
  if (!season) return null;
  const m = season.stage_multipliers;
  const cells: [string, string][] = [
    ['3-0 / 0-3', tt('{pts_swiss_30} / {pts_swiss_03} очк.', { pts_swiss_30: season.pts_swiss_30, pts_swiss_03: season.pts_swiss_03 })],
    ['3-1 / 3-2', tt('{pts_swiss_advance} очк.', { pts_swiss_advance: season.pts_swiss_advance })],
    [tt('QF · SF · Чемпион'), `${season.pts_playoff_qf} · ${season.pts_playoff_sf} · ${season.pts_playoff_final}`],
    [tt('Множители этапов'), `×${m[0]} · ×${m[1]} · ×${m[2]}`],
  ];
  return (
    <div className={clsx('rounded-lg border border-line bg-carbon p-4', !always && 'hidden sm:block')}>
      <div className="label mb-3">{tr('Очки за угаданный слот · {name}', { name: season.name })}</div>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {cells.map(([k, v]) => (
          <div key={k} className="rounded-lg border border-line/70 bg-ink/60 px-3 py-2">
            <div className="text-[11px] text-mute">{k}</div>
            <div className="font-display text-sm text-white">{v}</div>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs leading-relaxed text-mute">{tt('Ошибка — неверная или пустая команда в слоте. Меньше ошибок за турнир — больше приз; очки идут в сезонный рейтинг.')}</p>
    </div>
  );
}

// =============================================================================== телефон

/** Шапка турнира на телефоне: название, статус приёма, таймер и три ключевые суммы — ~90px высоты */
function PhoneHead({
  bundle,
  pool,
  lockAt,
  forcedLocked,
  stageLocked,
  vipBlocked,
  onInfo,
  phase,
  step,
  proTools,
}: {
  proTools?: React.ReactNode;
  step?: Step;
  phase?: import('../../lib/stage-phase').StagePhase;
  bundle: TournamentBundle;
  pool: import('../../lib/types').PoolInfo | null;
  lockAt: string;
  forcedLocked: boolean;
  stageLocked: boolean;
  vipBlocked: boolean;
  onInfo: () => void;
}) {
  const t = bundle.tournament;
  const { club, session } = useApp();
  const figures = [
    { k: tt('Банк турнира'), v: pool ? dollars(pool.total_cents) : '—', c: 'text-white' },
    { k: tt('Куш 0 ошибок'), v: pool ? dollars(pool.grand_cents) : '—', c: 'text-gold' },
    { k: tt('За 1 ошибку'), v: pool ? dollars(pool.master_cents) : '—', c: 'text-emerald' },
  ];
  return (
    <section className="panel shrink-0 overflow-hidden" aria-label={tt('Турнир')}>
      <div className="flex items-center gap-2 px-2.5 pt-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em]">
            <span className={clsx('flex min-w-0 items-center gap-1 truncate whitespace-nowrap', step ? step.tone : phase === 'upcoming' ? 'text-sky' : stageLocked ? 'text-red-300' : 'text-emerald')}>
              <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2.6" aria-hidden>
                <rect x="4" y="11" width="16" height="10" rx="2" />
                <path d={stageLocked ? 'M8 11V7a4 4 0 0 1 8 0v4' : 'M8 11V7a4 4 0 0 1 7.5-2'} />
              </svg>
              {step ? step.short : phase === 'upcoming' ? tt('Ждёт итогов этапа') : phase === 'finished' ? tt('Этап завершён') : stageLocked ? tt('Прогнозы закрыты') : tt('Прогнозы открыты')}
            </span>
            {t.is_vip && <span className="rounded-sm bg-gold px-1 text-ink">VIP</span>}
            {session && !vipBlocked && (
              <span
                className={clsx('h-1.5 w-1.5 shrink-0 rounded-full', club?.club_active ? 'bg-emerald' : 'bg-mute')}
                title={club?.club_active ? tt('Вы играете за приз') : tt('Без подписки — без приза')}
                aria-label={club?.club_active ? tt('играете за приз') : tt('без приза')}
              />
            )}
          </div>
          <h1 className="truncate font-display text-[15px] font-semibold uppercase leading-tight tracking-[0.03em] text-white">{t.name}</h1>
        </div>
        <PhoneTimer lockAt={lockAt} forcedLocked={forcedLocked} planned={phase === 'upcoming'} />
        {proTools}
        <ShareButton name={t.name} slug={t.slug} compact />
        <button onClick={onInfo} className="grid h-8 w-8 shrink-0 place-items-center rounded-sm border border-line text-[13px] font-bold text-fog" aria-label={tt('Призовой фонд и правила')}>
          i
        </button>
      </div>
      <dl className="mt-1.5 grid grid-cols-3 border-t border-line">
        {figures.map((f, i) => (
          <div key={f.k} className={clsx('min-w-0 px-2 py-1', i > 0 && 'border-l border-line')}>
            <dt className="truncate text-[10px] uppercase tracking-[0.06em] text-mute">{f.k}</dt>
            <dd className={clsx('num truncate text-[13px] font-bold leading-tight', f.c)}>{f.v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function PhoneTimer({ lockAt, forcedLocked, planned }: { lockAt: string; forcedLocked: boolean; planned?: boolean }) {
  const c = useCountdown(lockAt);
  const locked = forcedLocked || c.done;
  const urgent = !locked && c.total < 3_600_000;
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    <div className={clsx('shrink-0 rounded-sm border px-1.5 py-0.5 text-right', locked ? 'border-ruby/40 bg-ruby/10 text-red-300' : urgent ? 'border-ruby/50 bg-ruby/10 text-red-200' : 'border-gold/40 bg-gold/10 text-amber-100')}>
      <div className="text-[9px] font-bold uppercase tracking-[0.1em] opacity-70">{locked ? tt('этап') : planned ? tt('lock (план)') : tt('lock через')}</div>
      <div className="num text-[12px] font-bold leading-tight">
        {locked ? 'LOCKED' : `${c.days > 0 ? tt('{days}д ', { days: c.days }) : ''}${pad(c.hours)}:${pad(c.minutes)}:${pad(c.seconds)}`}
      </div>
    </div>
  );
}

function PhoneTabs({
  bundle,
  tabs,
  active,
  onSelect,
  progress,
  dirty,
  onReload,
  action,
}: {
  bundle: TournamentBundle;
  tabs: { key: TabKey; stage?: Stage }[];
  active: TabKey;
  onSelect: (k: TabKey) => void;
  progress: (s?: Stage) => string;
  dirty: (s?: Stage) => boolean;
  onReload: () => void;
  action: ReactNode;
}) {
  return (
    <div className="flex shrink-0 items-center gap-1">
      <div className="no-scrollbar flex min-w-0 flex-1 overflow-x-auto rounded-sm border border-line bg-carbon" role="tablist" aria-label={tt('Стадии турнира')}>
        {tabs.map(({ key, stage: st }, i) => {
          const bucketIndex = st ? bundle.stages.filter((x) => x.kind === 'swiss' && x.ord < st.ord).length : 0;
          const on = active === key;
          const locked = st ? isLocked(st) : false;
          return (
            <button
              key={key}
              role="tab"
              aria-selected={on}
              onClick={() => onSelect(key)}
              className={clsx('relative flex h-8 shrink-0 items-center gap-1 whitespace-nowrap px-2', i > 0 && 'border-l border-line', on && 'bg-carbon-2')}
            >
              {on && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-gold" />}
              <span className={clsx('font-display text-[12px] uppercase', on ? 'text-white' : 'text-mute')}>{st ? stageTabLabel(st, bucketIndex) : tt('Бонусы')}</span>
              {st && stagePhase(st) === 'open' && (
                <span className={clsx('num text-[10px] font-bold', locked ? 'text-mute' : on ? 'text-gold' : 'text-fog')}>{progress(st)}</span>
              )}
              {st && <PhaseChip stage={st} compact />}
              {dirty(st) && <span className="h-1.5 w-1.5 rounded-full bg-gold" aria-label={tt('не сохранено')} />}
            </button>
          );
        })}
      </div>
      <button onClick={onReload} className="grid h-8 w-8 shrink-0 place-items-center rounded-sm border border-line text-mute" aria-label={tt('Обновить данные')}>
        ↻
      </button>
      {action}
    </div>
  );
}

// =============================================================================== статус стейджа

/** Индикатор стейджа на табе: OPEN с живым таймером до lock_at, LOCKED, FINISHED, SOON */
function PhaseChip({ stage, compact }: { stage: Stage; compact?: boolean }) {
  const phase = stagePhase(stage);
  const [, tick] = useState(0);
  useEffect(() => {
    if (phase !== 'open') return;
    const id = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, [phase]);
  const m = PHASE_META[phase];
  return (
    <span
      className={clsx('num inline-flex items-center gap-1 whitespace-nowrap rounded-sm border font-bold uppercase', compact ? 'px-1 text-[9px] leading-[14px]' : 'px-1.5 py-px text-[10px] tracking-[0.06em]', m.tone)}
      title={m.label}
    >
      {phase === 'open' && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald" aria-hidden />}
      {phase === 'open' ? shortCountdown(stage.lock_at) : m.short}
    </span>
  );
}

/** Стейдж ещё не сформирован: слоты ожидания вместо сетки */
function UpcomingStage({ bundle, stage, compact }: { bundle: TournamentBundle; stage: Stage; compact?: boolean }) {
  const prev = [...bundle.stages].filter((s) => s.ord < stage.ord).sort((a, b) => b.ord - a.ord)[0];
  const bucketIndex = (st: Stage) => bundle.stages.filter((x) => x.kind === 'swiss' && x.ord < st.ord).length;
  const slots = stage.kind === 'swiss' ? stage.team_count : bundle.matches.filter((m) => m.stage_id === stage.id && m.round === 1).length * 2;
  return (
    <div className={clsx('warm-board flex flex-col items-center justify-center rounded border border-[#3d2c1f] text-center', compact ? 'h-full gap-3 p-3' : 'gap-4 p-6 sm:p-10')}>
      <span className="rounded-sm border border-sky/40 bg-sky/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-sky">SOON</span>
      <div>
        <div className={clsx('font-display uppercase tracking-[0.04em] text-[#f3e6d2]', compact ? 'text-[15px]' : 'text-xl')}>{tt('Ожидает итогов предыдущего этапа')}</div>
        <p className={clsx('mx-auto mt-1 max-w-md text-[#b89a7a]', compact ? 'text-[12px]' : 'text-sm')}>
          {prev ? (
            <>{tr('Состав сформируется после завершения «{prev}»: прошедшие команды + приглашённые на этап. Тогда приём откроется до своего дедлайна.', { prev: stageTabLabel(prev, bucketIndex(prev)) })}</>
          ) : (
            tt('Администратор ещё не опубликовал состав этапа.')
          )}
        </p>
      </div>
      <div className={clsx('grid gap-1.5', slots > 8 ? 'grid-cols-8' : 'grid-cols-4')} aria-hidden>
        {Array.from({ length: Math.min(slots || 8, 16) }).map((_, i) => (
          <span key={i} className={clsx('grid place-items-center rounded border border-dashed border-[#6b5236] font-display text-[#c9a36b]', compact ? 'h-8 w-8 text-sm' : 'h-10 w-10 text-base')}>
            ?
          </span>
        ))}
      </div>
      <div className="num text-[11px] text-[#9c8064]">{tr('Дедлайн этапа (план): {toLocaleString}', { toLocaleString: new Date(stage.lock_at).toLocaleString(getLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) })}</div>
    </div>
  );
}

// =============================================================================== «что делать сейчас»

type Step = { text: string; short: string; tone: string };

function nextStep(o: { phase?: import('../../lib/stage-phase').StagePhase; bonus: boolean; loggedIn: boolean; vipBlocked: boolean; left: number; dirty: boolean }): Step {
  const teams = (n: number) => `${n} ${plural(n, [tt('команду'), tt('команды'), tt('команд')])}`;
  if (o.vipBlocked) return { text: tt('Турнир только для Major Legend (стаж 7+ мес.)'), short: tt('Только для Legend'), tone: 'text-gold' };
  if (o.bonus)
    return o.left
      ? { text: tt('Ответь на бонусные вопросы — осталось {left}', { left: o.left }), short: tt('Бонусы: осталось {left}', { left: o.left }), tone: 'text-emerald' }
      : { text: tt('Бонусные вопросы отвечены ✓'), short: tt('Бонусы готовы ✓'), tone: 'text-emerald' };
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
  return { text: tt('Сетка сохранена ✓ — менять можно до заморозки'), short: tt('Сетка сохранена ✓'), tone: 'text-emerald' };
}

/** «Поделиться прогнозом»: системное меню (Web Share) или копирование ссылки; событие share_pickem */
function ShareButton({ name, slug, compact }: { name: string; slug: string; compact?: boolean }) {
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
      className={clsx(
        'grid shrink-0 place-items-center rounded-sm border border-line text-fog hover:border-gold/60 hover:text-white',
        compact ? 'h-8 w-8' : 'mr-2 h-8 w-8',
      )}
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <circle cx="18" cy="5" r="2.5" />
        <circle cx="6" cy="12" r="2.5" />
        <circle cx="18" cy="19" r="2.5" />
        <path d="m8.2 10.8 7.6-4.4M8.2 13.2l7.6 4.4" />
      </svg>
    </button>
  );
}
