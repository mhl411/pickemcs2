import clsx from 'clsx';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { useApp } from '../../lib/app-context';
import { useAsync } from '../../hooks/useAsync';
import type { BonusAnswer, ResultBucket, Stage, Team, TournamentBundle } from '../../lib/types';
import { Badge, Button, Empty, Loader, Panel } from '../../components/ui';
import { PrizePool } from '../../components/PrizePool';
import { LockTimer } from '../../components/LockTimer';
import { TierBadge } from '../../components/club';
import { dateShort, dateTime, money, num } from '../../lib/format';
import { SwissBoard } from './SwissBoard';
import { PlayoffBracket } from './PlayoffBracket';
import { BonusQuestions } from './BonusQuestions';
import {
  emptySlots,
  filledCount,
  picksFromList,
  picksToPayload,
  slotsFromPicks,
  slotsToPayload,
  type PlayoffPicks,
  type SwissSlots,
} from './model';

type TabKey = 'stage-1' | 'stage-2' | 'stage-3' | 'bonus';

const isLocked = (s: Stage) => s.status === 'locked' || s.status === 'settled' || Date.now() >= Date.parse(s.lock_at);

export function TournamentPage() {
  const { slug = '' } = useParams();
  const { session, club, toast, fail } = useApp();
  const bundle = useAsync(() => api.getBundle(slug), [slug]);
  const teams = useAsync(() => api.listTeams(), []);
  const t = bundle.data?.tournament;
  const pool = useAsync(() => (t ? api.getPool(t.id) : Promise.resolve(null)), [t?.id]);
  const entry = useAsync(() => (t ? api.getMyEntry(t.id) : Promise.resolve(null)), [t?.id, session?.userId]);
  const seasons = useAsync(() => api.listSeasons(), []);

  const [tab, setTab] = useState<TabKey>('stage-1');
  const [swiss, setSwiss] = useState<Record<string, SwissSlots>>({});
  const [playoff, setPlayoff] = useState<PlayoffPicks>({});
  const [saving, setSaving] = useState(false);
  const [, tick] = useState(0);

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
    for (const st of b?.stages ?? []) if (st.kind === 'swiss') s[st.id] = slotsFromPicks((entry.data?.swiss ?? []).filter((p) => p.stage_id === st.id));
    return { swiss: s, playoff: picksFromList(entry.data?.playoffs ?? []) };
  }, [b, entry.data]);

  useEffect(() => {
    setSwiss(saved.swiss);
    setPlayoff(saved.playoff);
  }, [saved]);

  if (bundle.loading && !b) return <Loader />;
  if (!b || !t) return <Empty title="Турнир не найден">Проверьте ссылку или вернитесь к <Link className="text-gold" to="/tournaments">списку турниров</Link>.</Empty>;

  const stage = b.stages.find((s) => `stage-${s.ord}` === tab);
  const vipBlocked = t.is_vip && !club?.vip_access;

  const dirtyOf = (st: Stage) =>
    st.kind === 'swiss'
      ? JSON.stringify(slotsToPayload(swiss[st.id] ?? emptySlots())) !== JSON.stringify(slotsToPayload(saved.swiss[st.id] ?? emptySlots()))
      : JSON.stringify(Object.entries(playoff).sort()) !== JSON.stringify(Object.entries(saved.playoff).sort());

  const save = async (st: Stage) => {
    if (!session) {
      toast('Войдите, чтобы сохранить прогноз на сервере', 'info');
      return;
    }
    setSaving(true);
    try {
      if (st.kind === 'swiss') await api.submitStage(st.id, slotsToPayload(swiss[st.id] ?? emptySlots()));
      else {
        const ids = new Set(b.matches.filter((m) => m.stage_id === st.id).map((m) => m.id));
        await api.submitStage(st.id, picksToPayload(Object.fromEntries(Object.entries(playoff).filter(([k]) => ids.has(k)))));
      }
      toast(`${st.name}: прогноз сохранён`, 'success');
      await entry.reload();
    } catch (e) {
      fail(e);
    } finally {
      setSaving(false);
    }
  };

  const saveBonus = async (a: BonusAnswer[]) => {
    if (!session) return toast('Войдите, чтобы сохранить ответы', 'info');
    if (!a.length) return;
    setSaving(true);
    try {
      await api.submitBonus(t.id, a);
      toast('Ответы на бонусные вопросы сохранены', 'success');
      await entry.reload();
    } catch (e) {
      fail(e);
    } finally {
      setSaving(false);
    }
  };

  const tabs: { key: TabKey; stage?: Stage }[] = [
    ...b.stages.map((s) => ({ key: `stage-${s.ord}` as TabKey, stage: s })),
    { key: 'bonus' },
  ];

  return (
    <div className="space-y-5 pb-24">
      <Hero bundle={b} poolCents={pool.data?.total_cents ?? null} />

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_440px]">
        <div className="order-2 min-w-0 space-y-4 xl:order-1">
          <ParticipationCard isVip={t.is_vip} vipBlocked={vipBlocked} />
          {entry.data?.score && <ScoreCard score={entry.data.score} />}
          <RulesCard season={seasons.data?.find((x) => x.id === t.season_id) ?? null} />
          <StageStrip
            tabs={tabs}
            active={tab}
            onSelect={setTab}
            progress={(st) =>
              st?.kind === 'swiss'
                ? `${filledCount(swiss[st.id] ?? emptySlots())}/11`
                : st?.kind === 'playoffs'
                  ? `${Object.keys(playoff).length}/7`
                  : `${entry.data?.bonus.length ?? 0}/${b.questions.length}`
            }
            dirty={(st) => !!st && !isLocked(st) && dirtyOf(st)}
          />
        </div>
        <div className="order-1 min-w-0 xl:order-2">{pool.data && <PrizePool pool={pool.data} />}</div>
      </div>

      {/* ---- Доска этапа ---- */}
      <AnimatePresence mode="wait">
        <motion.div key={tab} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2 }}>
          {stage ? (
            <StageView
              bundle={b}
              stage={stage}
              teamMap={teamMap}
              swiss={swiss[stage.id] ?? emptySlots()}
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

      {/* ---- Панель сохранения ---- */}
      {stage && !isLocked(stage) && !vipBlocked && (
        <SaveBar
          stage={stage}
          dirty={dirtyOf(stage)}
          saving={saving}
          loggedIn={!!session}
          filled={stage.kind === 'swiss' ? filledCount(swiss[stage.id] ?? emptySlots()) : Object.keys(playoff).length}
          total={stage.kind === 'swiss' ? 11 : 7}
          onReset={() => (stage.kind === 'swiss' ? setSwiss((x) => ({ ...x, [stage.id]: saved.swiss[stage.id] ?? emptySlots() })) : setPlayoff(saved.playoff))}
          onSave={() => save(stage)}
        />
      )}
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
}: {
  bundle: TournamentBundle;
  stage: Stage;
  teamMap: Map<string, Team>;
  swiss: SwissSlots;
  setSwiss: (s: SwissSlots) => void;
  playoff: PlayoffPicks;
  setPlayoff: (p: PlayoffPicks) => void;
  locked: boolean;
}) {
  const { toast } = useApp();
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
      return { hit, miss: picks.length - hit, total: 11 };
    }
    const ms = bundle.matches.filter((m) => m.stage_id === stage.id && m.winner);
    if (!ms.length) return null;
    const hit = ms.filter((m) => playoff[m.id] === m.winner).length;
    return { hit, miss: ms.filter((m) => playoff[m.id] && playoff[m.id] !== m.winner).length, total: 7 };
  }, [stage, results, swiss, bundle.matches, playoff]);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="font-display text-2xl font-semibold uppercase leading-none tracking-wide text-white sm:text-3xl">{stage.name}</h2>
        <span className="text-sm text-mute">{stage.kind === 'swiss' ? 'Swiss · Bo1/Bo3 · 16 команд' : 'Single Elimination · Bo3 · 8 команд'}</span>
        {hits && (
          <span className="rounded-sm border border-line-2 px-2 py-0.5 text-xs">
            Попаданий <b className="num text-emerald">{hits.hit}</b>
            <span className="text-mute"> / {hits.total}</span>
            {hits.miss > 0 && (
              <>
                {' · '}промахов <b className="num text-ruby">{hits.miss}</b>
              </>
            )}
          </span>
        )}
        <div className="ml-auto">
          <LockTimer lockAt={stage.lock_at} forcedLocked={stage.status === 'locked' || stage.status === 'settled'} />
        </div>
      </div>
      {stage.kind === 'swiss' ? (
        stageTeams.length ? (
          <SwissBoard teams={stageTeams} slots={swiss} onChange={setSwiss} locked={locked} results={results} onFull={(l) => toast(`Секция ${l} заполнена — уберите команду или перетащите на занятый слот для замены`)} />
        ) : (
          <Empty title="Состав этапа ещё не определён">Команды появятся, когда администратор зафиксирует участников.</Empty>
        )
      ) : (
        <Panel className="p-4 sm:p-5">
          <PlayoffBracket
            matches={bundle.matches.filter((m) => m.stage_id === stage.id)}
            teams={teamMap}
            picks={playoff}
            onChange={setPlayoff}
            locked={locked}
            onReject={(m) => toast(m)}
          />
        </Panel>
      )}
    </div>
  );
}

function SaveBar({
  stage,
  dirty,
  saving,
  loggedIn,
  filled,
  total,
  onReset,
  onSave,
}: {
  stage: Stage;
  dirty: boolean;
  saving: boolean;
  loggedIn: boolean;
  filled: number;
  total: number;
  onReset: () => void;
  onSave: () => void;
}) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-ink/95 safe-bottom">
      <div className="safe-x mx-auto flex max-w-[1500px] items-center gap-3 pt-3">
        <div className="min-w-0">
          <div className="truncate text-sm font-bold text-white">{stage.name}</div>
          <div className="flex items-center gap-2 text-xs">
            <span className="font-mono tabular-nums text-gold">
              {filled}/{total}
            </span>
            <span className={dirty ? 'text-amber-300' : 'text-mute'}>
              {!loggedIn ? 'Тестовая сборка — войдите для сохранения' : dirty ? 'Есть несохранённые изменения' : 'Сохранено на сервере'}
            </span>
          </div>
        </div>
        <div className="ml-auto flex gap-2">
          {dirty && (
            <Button variant="ghost" size="sm" onClick={onReset}>
              Сбросить
            </Button>
          )}
          {loggedIn ? (
            <Button onClick={onSave} disabled={!dirty} loading={saving}>
              Зафиксировать
            </Button>
          ) : (
            <Link to="/login">
              <Button>Войти</Button>
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

function Hero({ bundle, poolCents }: { bundle: TournamentBundle; poolCents: number | null }) {
  const t = bundle.tournament;
  const statusLabel = { draft: 'Черновик', upcoming: 'Скоро старт', live: 'Live', finished: 'Завершён' }[t.status];
  const next = bundle.stages.find((s) => !isLocked(s));
  return (
    <section className="panel tac-corners grid-glow overflow-hidden">
      <div className="flex flex-wrap items-stretch">
        <div className="flex min-w-0 flex-1 items-center gap-5 p-5 sm:p-7">
          <div className="hidden h-20 w-20 shrink-0 place-items-center rounded border border-line-2 bg-ink sm:grid">
            {t.logo_url ? (
              <img src={t.logo_url} alt="" className="h-12 w-12 object-contain sm:h-14 sm:w-14" />
            ) : (
              <TrophyIcon className="h-9 w-9 text-gold sm:h-11 sm:w-11" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-[0.2em] text-gold">CS2 Major · Pick’Em</span>
              <Badge className={t.status === 'live' ? 'border-ruby/50 bg-ruby/10 text-red-300' : undefined}>
                {t.status === 'live' && <span className="h-1.5 w-1.5 rounded-full bg-ruby" />}
                {statusLabel}
              </Badge>
              {t.is_vip && <Badge className="border-gold bg-gold text-ink">VIP · Legend</Badge>}
            </div>
            <h1 className="mt-2 font-display text-4xl font-semibold uppercase leading-[0.95] tracking-wide text-white sm:text-6xl">{t.name}</h1>
            <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-mute">
              <div>
                <dt className="sr-only">Даты</dt>
                <dd>
                  {dateShort(t.starts_at)} — {dateShort(t.ends_at)}
                </dd>
              </div>
              {t.location && (
                <div>
                  <dt className="sr-only">Формат</dt>
                  <dd>{t.location}</dd>
                </div>
              )}
              <div>
                <dt className="sr-only">Команды</dt>
                <dd>16 → 16 → 8 команд</dd>
              </div>
              {poolCents != null && (
                <div>
                  <dt className="sr-only">Пул</dt>
                  <dd>
                    Пул <span className="num font-bold text-gold">{money(poolCents)}</span>
                  </dd>
                </div>
              )}
            </dl>
          </div>
        </div>
        {next && (
          <div className="flex w-full flex-col justify-center gap-2 border-t border-line bg-ink/50 p-5 sm:w-auto sm:border-l sm:border-t-0 sm:p-7">
            <div className="label">Ближайший lock · {next.name.replace(/^Stage \d: /, '')}</div>
            <LockTimer lockAt={next.lock_at} />
          </div>
        )}
      </div>
    </section>
  );
}

function TrophyIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M6 3h12v3a6 6 0 0 1-4 5.7V14h2v2H8v-2h2v-2.3A6 6 0 0 1 6 6Zm-3 1h2v2a3 3 0 0 0 1 2.2A5 5 0 0 1 3 6Zm16 0h2v2a5 5 0 0 1-3 2.2A3 3 0 0 0 19 6ZM7 18h10v3H7Z" />
    </svg>
  );
}

/** Полоса стадий как в Major-хабах: Stage 1 → Stage 2 → Stage 3 → Бонус */
function StageStrip({
  tabs,
  active,
  onSelect,
  progress,
  dirty,
}: {
  tabs: { key: TabKey; stage?: Stage }[];
  active: TabKey;
  onSelect: (k: TabKey) => void;
  progress: (s?: Stage) => string;
  dirty: (s?: Stage) => boolean;
}) {
  return (
    <div className="panel no-scrollbar overflow-x-auto" role="tablist" aria-label="Стадии турнира">
      <div className="grid min-w-[720px] grid-cols-4">
        {tabs.map(({ key, stage: st }, i) => {
          const on = active === key;
          const locked = st ? isLocked(st) : false;
          const settled = st?.status === 'settled';
          return (
            <button
              key={key}
              role="tab"
              aria-selected={on}
              onClick={() => onSelect(key)}
              className={clsx(
                'relative flex flex-col items-start gap-1.5 px-4 py-3.5 text-left transition',
                i > 0 && 'border-l border-line',
                on ? 'bg-carbon-2' : 'hover:bg-white/[0.02]',
              )}
            >
              {on && <motion.span layoutId="stage-active" className="absolute inset-x-0 top-0 h-0.5 bg-gold" />}
              <span className="flex w-full items-center gap-2">
                <span className={clsx('text-[11px] font-bold uppercase tracking-[0.14em]', on ? 'text-gold' : 'text-mute')}>
                  {st ? `Stage ${st.ord}` : 'Bonus'}
                </span>
                <span
                  className={clsx(
                    'ml-auto rounded-sm border px-1.5 py-px text-[9px] font-bold uppercase tracking-[0.1em]',
                    settled
                      ? 'border-emerald/40 text-emerald'
                      : locked
                        ? 'border-ruby/40 text-red-300'
                        : 'border-gold/40 text-gold',
                  )}
                >
                  {settled ? 'Итоги' : locked ? 'Locked' : 'Open'}
                </span>
              </span>
              <span className="whitespace-nowrap font-display text-lg font-medium uppercase leading-none tracking-wide text-white">
                {st ? st.name.replace(/^Stage \d: /, '') : 'Бонусные вопросы'}
              </span>
              <span className="flex flex-wrap items-center gap-x-2 text-[11px]">
                <span className={clsx('num font-bold', locked ? 'text-mute' : 'text-fog')}>{progress(st)}</span>
                {dirty(st) ? (
                  <span className="whitespace-nowrap text-gold">● не сохранено</span>
                ) : (
                  st && <span className="whitespace-nowrap text-mute">lock {dateTime(st.lock_at)}</span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ParticipationCard({ isVip, vipBlocked }: { isVip: boolean; vipBlocked: boolean }) {
  const { session, club } = useApp();
  let tone = 'border-line';
  let body: ReactNode;
  if (!session) {
    body = (
      <>
        <b className="text-white">Тестовая сборка.</b> Соберите сетку прямо сейчас; чтобы зафиксировать прогноз и бороться за призовой пул —{' '}
        <Link to="/login" className="text-gold underline-offset-2 hover:underline">
          войдите
        </Link>{' '}
        и оформите Клубную подписку.
      </>
    );
  } else if (vipBlocked) {
    tone = 'border-gold/60';
    body = (
      <>
        <b className="text-gold">Закрытый VIP-турнир.</b> Доступен рангу Legend (7+ месяцев непрерывной подписки). Смотреть сетку можно, участвовать —
        нет.
      </>
    );
  } else if (!club?.club_active) {
    tone = 'border-gold/40';
    body = (
      <>
        Прогноз сохранится, но <b className="text-white">в призовой пул и сезонный зачёт</b> идут только участники с активной{' '}
        <Link to="/club" className="text-gold underline-offset-2 hover:underline">
          Клубной подпиской
        </Link>
        .
      </>
    );
  } else {
    tone = 'border-emerald/40';
    body = (
      <span className="flex flex-wrap items-center gap-2">
        <span className="h-2 w-2 rounded-full bg-emerald" />
        <b className="text-emerald">Участвуете в призовом пуле.</b>
        <TierBadge tier={club.tier} />
        {club.season_bonus_pct > 0 && <span className="text-mute">+{num(club.season_bonus_pct)}% к сезонным очкам</span>}
        {club.shields_total > 0 && (
          <span className="text-mute">
            · Щит от ошибки: {club.shields_total - club.shields_used}/{club.shields_total}
          </span>
        )}
        {isVip && <span className="text-gold">· VIP-доступ</span>}
      </span>
    );
  }
  return <div className={clsx('rounded-lg border bg-carbon px-4 py-3.5 text-sm leading-relaxed text-fog', tone)}>{body}</div>;
}

function ScoreCard({ score }: { score: NonNullable<import('../../lib/types').MyEntry['score']> }) {
  return (
    <Panel className="p-4" corners>
      <div className="label text-gold">Итог турнира</div>
      <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div>
          <div className="label">Очки</div>
          <div className="num font-bold text-2xl text-white">{num(score.raw_points, 1)}</div>
        </div>
        <div>
          <div className="label">В сезон (×{num(score.multiplier, 2)})</div>
          <div className="num font-bold text-2xl text-sky">{num(score.season_points, 1)}</div>
        </div>
        <div>
          <div className="label">Ошибок</div>
          <div className="font-display text-2xl text-white">
            {score.effective_mistakes}
            {score.shield_used && <span className="ml-2 align-middle text-xs text-emerald">щит ✓</span>}
          </div>
        </div>
        <div>
          <div className="label">Приз</div>
          <div className={clsx('font-display text-2xl', score.prize_cents ? 'text-emerald' : 'text-mute')}>
            {score.prize_cents ? money(score.prize_cents) : '—'}
          </div>
          {score.pool && <div className="text-[11px] text-mute">{score.pool === 'grand' ? 'Grand Pick’Em Pool' : 'Master Pool'}</div>}
        </div>
      </div>
    </Panel>
  );
}

function RulesCard({ season }: { season: import('../../lib/types').Season | null }) {
  if (!season) return null;
  const m = season.stage_multipliers;
  const cells: [string, string][] = [
    ['3-0 / 0-3', `${season.pts_swiss_30} / ${season.pts_swiss_03} очк.`],
    ['3-1 / 3-2', `${season.pts_swiss_advance} очк.`],
    ['QF · SF · Чемпион', `${season.pts_playoff_qf} · ${season.pts_playoff_sf} · ${season.pts_playoff_final}`],
    ['Множители этапов', `×${m[0]} · ×${m[1]} · ×${m[2]}`],
  ];
  return (
    <div className="hidden rounded-lg border border-line bg-carbon p-4 sm:block">
      <div className="label mb-3">Как считаются очки · {season.name}</div>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {cells.map(([k, v]) => (
          <div key={k} className="rounded-lg border border-line/70 bg-ink/60 px-3 py-2">
            <div className="text-[11px] text-mute">{k}</div>
            <div className="font-display text-sm text-white">{v}</div>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs leading-relaxed text-mute">
        В сетке 29 слотов (11 + 11 + 7). <b className="text-gold">0 ошибок</b> — доля Grand Pick’Em Pool, <b className="text-emerald">1 ошибка</b> — доля Master
        Pool. Очки всех турниров суммируются в сезонный рейтинг с бонусом выслуги.
      </p>
    </div>
  );
}
