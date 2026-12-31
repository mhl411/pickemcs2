import clsx from 'clsx';
import { useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { useApp } from '../../lib/app-context';
import { useAsync } from '../../hooks/useAsync';
import { useSubscription } from '../../hooks/useSubscription';
import { shortRound, stageLabel } from '../../lib/constants';
import { insuranceRule } from '../../lib/plans';
import { serverNow, stagePhase } from '../../lib/stage-phase';
import { Button, Loaded, LoadError, Modal, Tabs } from '../../components/ui';
import { TeamLogo } from '../../components/TeamLogo';
import { LockIcon, ProBadge, ProLock, usePlanPending } from '../../components/pro';
import { dateShort, dateTime, plural } from '../../lib/format';
import type { MyEntry, PickDistribution, PlayoffMatch, Stage, SwissBucket, Team, TeamForm, TournamentBundle } from '../../lib/types';
import { swissRecords } from './live';
import { t as tt } from '../../i18n';

const BUCKETS: { key: Exclude<SwissBucket, 'eliminated'>; label: string }[] = [
  { key: '3-0', label: '3-0' },
  { key: 'advance', label: '3-1/3-2' },
  { key: '0-3', label: '0-3' },
];

/**
 * Точка подключения внешней статистики карт (официальный API с правом на показ).
 * Пока источника нет — возвращает null, и блок карт не показывается (без выдуманных цифр).
 */
export async function fetchMapStats(_teamId: string): Promise<{ map: string; winrate: number }[] | null> {
  return null;
}

/** Кнопка «Pro» в шапке турнира: аналитика этапа и страховка пика */
export function ProToolsButton(props: { bundle: TournamentBundle; stage: Stage; teamMap: Map<string, Team>; entry: MyEntry | null; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const { hasProAccess } = useSubscription();
  const stage = stageLabel(props.bundle.stages, props.stage);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={clsx(
          'press inline-flex h-10 shrink-0 items-center gap-1.5 rounded-sm border border-line px-3 font-display text-[13px] font-semibold text-fog hover:border-line-2 hover:text-white',
        )}
        aria-label={tt('Инструменты Pro')}
      >
        {!hasProAccess && <LockIcon className="h-3.5 w-3.5" />}
        Pro
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={tt('{stage} · инструменты Pro', { stage })} wide>
        <ProToolsBody {...props} />
      </Modal>
    </>
  );
}

function ProToolsBody({ bundle, stage, teamMap, entry, onChanged }: { bundle: TournamentBundle; stage: Stage; teamMap: Map<string, Team>; entry: MyEntry | null; onChanged: () => void }) {
  const [tab, setTab] = useState<'analytics' | 'insurance'>('analytics');
  const pending = usePlanPending();
  if (pending) return <>{pending}</>;
  return (
    <div className="space-y-3">
      <Tabs
        items={[
          { key: 'analytics', label: tt('Аналитика Pro') },
          { key: 'insurance', label: tt('Страховка пика') },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'analytics' ? <Analytics bundle={bundle} stage={stage} teamMap={teamMap} /> : <Insurance bundle={bundle} stage={stage} teamMap={teamMap} entry={entry} onChanged={onChanged} />}
    </div>
  );
}

// ------------------------------------------------------------------ аналитика

function stageTeamIds(bundle: TournamentBundle, stage: Stage): string[] {
  if (stage.kind === 'swiss') return bundle.stageTeams.filter((x) => x.stage_id === stage.id).map((x) => x.team_id);
  return [...new Set(bundle.matches.filter((m) => m.stage_id === stage.id).flatMap((m) => [m.team_a, m.team_b]).filter((x): x is string => !!x))];
}

/** Мало прогнозов, пока приём открыт, — это чужие прогнозы. На базе без миграции 0025 порог не приходит, держим его сами */
const minShown = (d: PickDistribution, stage: Stage) => d.min_n ?? (stagePhase(stage) === 'open' ? 5 : 1);
const picksWord = (n: number) => `${n} ${plural(n, [tt('прогноз'), tt('прогноза'), tt('прогнозов')])}`;

function Analytics({ bundle, stage, teamMap }: { bundle: TournamentBundle; stage: Stage; teamMap: Map<string, Team> }) {
  const { canViewProAnalytics } = useSubscription();
  const ids = useMemo(() => stageTeamIds(bundle, stage), [bundle, stage]);
  const data = useAsync<{ form: Record<string, TeamForm>; dist: PickDistribution } | null>(
    async () => {
      if (!canViewProAnalytics || !ids.length) return null;
      const [form, dist] = await Promise.all([api.teamForm(ids), api.pickDistribution(stage.id)]);
      return { form, dist };
    },
    [canViewProAnalytics, stage.id],
    [ids.join()],
  );

  if (!ids.length) return <p className="text-sm text-mute">{tt('Состав этапа ещё не сформирован.')}</p>;

  if (!canViewProAnalytics) {
    // превью: реальные заголовки и команды, размытые цифры — без настоящих данных
    return (
      <ProLock title={tt('Аналитика Pro')} text={tt('Форма команд по последним матчам и распределение пиков: всё комьюнити против топ-100 сезонного рейтинга.')}>
        <div className="space-y-1.5">
          <Header>{tt('Пики: комьюнити / топ-100')}</Header>
          <div className="pointer-events-none select-none space-y-1 blur-[3px]" aria-hidden>
            {ids.slice(0, 4).map((id, i) => (
              <div key={id} className="grid grid-cols-[minmax(0,1fr)_92px_minmax(0,1.4fr)] items-center gap-2 rounded border border-line bg-carbon-2 px-2 py-1.5">
                <span className="truncate text-[13px] text-white">{teamMap.get(id)?.name ?? '—'}</span>
                <span className="num text-[12px] text-fog">W W L W L</span>
                <span className="h-2 rounded-sm bg-emerald/40" style={{ width: `${40 + ((i * 17) % 50)}%` }} />
              </div>
            ))}
          </div>
        </div>
      </ProLock>
    );
  }

  return (
    <Loaded of={data} title={tt('Аналитика не загрузилась')}>
      {(d) => d && <AnalyticsTable ids={ids} form={d.form} dist={d.dist} min={minShown(d.dist, stage)} matches={bundle.matches.filter((m) => m.stage_id === stage.id)} teamMap={teamMap} />}
    </Loaded>
  );
}

/** Шапка трёх колонок; без children — двух: проценты ещё не показываем */
function Header({ children }: { children?: string }) {
  return (
    <div className={clsx('grid gap-2 px-1 text-[12px] text-mute', children ? 'grid-cols-[minmax(0,1.2fr)_88px_minmax(0,1fr)] sm:grid-cols-[minmax(0,1fr)_92px_minmax(0,1.4fr)]' : 'grid-cols-[minmax(0,1fr)_minmax(92px,1fr)]')}>
      <span>{tt('Команда')}</span>
      <span>{tt('Форма')}</span>
      {children && <span>{children}</span>}
    </div>
  );
}

function AnalyticsTable({ ids, form, dist, min, matches, teamMap }: { ids: string[]; form: Record<string, TeamForm>; dist: PickDistribution; min: number; matches: PlayoffMatch[]; teamMap: Map<string, Team> }) {
  const shares = dist.community_n > 0 && dist.community_n >= min;
  const top = dist.top_n > 0 && dist.top_n >= min;
  return (
    <div className="space-y-2">
      <p className="text-[12px] leading-snug text-fog">
        {tt('Форма — последние 5 матчей команды на платформе.')}{' '}
        {!shares
          ? dist.community_n
            ? tt('Прогнозов пока мало — {n}: проценты появятся, когда наберётся {min}.', { n: dist.community_n, min })
            : tt('Прогнозов на этот этап пока нет.')
          : dist.kind === 'swiss'
            ? tt('Пики — доля игроков, поставивших команду в корзину: всё комьюнити, {n}.', { n: picksWord(dist.community_n) })
            : tt('Пики — доля игроков, выбравших команду победителем матча: всё комьюнити, {n}.', { n: picksWord(dist.community_n) })}{' '}
        {shares &&
          (top
            ? tt('Второе число и зелёная линия — топ-100 сезона, {n}.', { n: picksWord(dist.top_n) })
            : dist.top_n
              ? tt('Прогнозов из топ-100 пока мало: их доля появится, когда наберётся {min}.', { min })
              : tt('Доли топ-100 нет: никто из него не сделал здесь прогноз либо турниры сезона ещё не рассчитаны.'))}
      </p>
      <Header>{shares ? (top ? tt('Пики: комьюнити / топ-100') : tt('Пики: комьюнити')) : undefined}</Header>
      <div className="max-h-[55vh] space-y-1 overflow-y-auto pe-1">
        {ids.map((id) => {
          const f = form[id];
          return (
            <div key={id} className={clsx('grid items-center gap-2 rounded border border-line bg-carbon-2 px-2 py-1.5', shares ? 'grid-cols-[minmax(0,1.2fr)_88px_minmax(0,1fr)] sm:grid-cols-[minmax(0,1fr)_92px_minmax(0,1.4fr)]' : 'grid-cols-[minmax(0,1fr)_minmax(92px,1fr)]')}>
              <span className="flex min-w-0 items-center gap-2">
                <TeamLogo team={teamMap.get(id)} size={22} />
                <span className="min-w-0 break-words text-[13px] leading-tight text-white">{teamMap.get(id)?.name ?? '—'}</span>
              </span>
              <span className="min-w-0">
                <span className="flex gap-0.5">
                  {(f?.last ?? []).map((r, i) => (
                    <span key={i} className={clsx('grid h-4 w-4 place-items-center rounded-[2px] text-[11px] font-bold leading-none', r === 'W' ? 'bg-emerald/20 text-emerald' : 'bg-ruby/15 text-red-300')}>
                      {r}
                    </span>
                  ))}
                  {!f?.last && <span className="text-[11px] text-mute">{tt('нет матчей')}</span>}
                </span>
                {f?.winrate != null && (
                  <span className="num mt-0.5 block text-[11px] leading-[1.35] text-mute">
                    {tt('{w}% побед', { w: f.winrate })}
                    <br />
                    {f.played} {plural(f.played, [tt('матч'), tt('матча'), tt('матчей')])}
                  </span>
                )}
              </span>
              {shares && <span className="min-w-0">{dist.kind === 'swiss' ? <SwissBars d={dist.teams[id]} top={top} /> : <PlayoffBars dist={dist} matches={matches} teamId={id} top={top} />}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** c — доля комьюнити; t — доля топ-100, null — её нет */
function Bar({ label, c, t }: { label: string; c: number; t: number | null }) {
  return (
    <div className={clsx('grid items-center gap-1.5 text-[11px]', t != null ? 'grid-cols-[52px_minmax(0,1fr)_64px]' : 'grid-cols-[52px_minmax(0,1fr)_30px]')}>
      <span className="num text-mute">{label}</span>
      <span className="relative h-2 overflow-hidden rounded-sm bg-white/[0.05]">
        <span className="absolute inset-y-0 start-0 bg-fog/50" style={{ width: `${c}%` }} />
        {t != null && <span className="absolute inset-y-0 start-0 h-0.5 translate-y-[3px] bg-emerald" style={{ width: `${t}%` }} />}
      </span>
      <span className="num text-end text-fog">
        {c}%{t != null && <span className="text-emerald"> / {t}%</span>}
      </span>
    </div>
  );
}

/** Команды нет в ответе — её никто не выбрал: это 0%, а не «нет данных» */
function SwissBars({ d, top }: { d?: Extract<PickDistribution, { kind: 'swiss' }>['teams'][string]; top: boolean }) {
  return (
    <div className="space-y-0.5">
      {BUCKETS.map((b) => (
        <Bar key={b.key} label={b.label} c={d?.community[b.key] ?? 0} t={top ? (d?.top?.[b.key] ?? 0) : null} />
      ))}
    </div>
  );
}

/** Матчи, где команду выбирали или где она уже стоит в паре, — от первого раунда к финалу */
function PlayoffBars({ dist, matches, teamId, top }: { dist: Extract<PickDistribution, { kind: 'playoffs' }>; matches: PlayoffMatch[]; teamId: string; top: boolean }) {
  const rounds = Math.max(...matches.map((m) => m.round));
  const rows = matches
    .filter((m) => dist.matches[m.id] && (dist.matches[m.id][teamId] || m.team_a === teamId || m.team_b === teamId))
    .sort((a, b) => a.round - b.round || a.slot - b.slot);
  if (!rows.length) return <span className="text-[11px] text-mute">{tt('ещё нет прогнозов')}</span>;
  return (
    <div className="space-y-0.5">
      {rows.map((m) => {
        const x = dist.matches[m.id][teamId];
        return <Bar key={m.id} label={shortRound(m.round, rounds)} c={x?.community ?? 0} t={top ? (x?.top ?? 0) : null} />;
      })}
    </div>
  );
}

// ------------------------------------------------------------------ страховка

/** Матч команды или пары: до его начала действует страховка. undefined в starts_at — база без миграции 0025, там времени нет вообще */
interface Gate {
  at: string | null;
  why: 'time' | 'started' | 'decided' | null;
}

/** Можно ли ещё поменять — зеркало _insurance_time и use_insurance_swiss (миграция 0025) */
function gateOf(ms: { starts_at?: string | null }[], timed: boolean): Gate {
  if (!timed) return { at: null, why: null };
  const times = ms.map((m) => m.starts_at).filter((x): x is string => !!x).sort((a, b) => Date.parse(a) - Date.parse(b));
  if (times[0] && Date.parse(times[0]) <= serverNow()) return { at: times[0], why: 'started' };
  if (!ms.length || times.length < ms.length) return { at: null, why: 'time' };
  return { at: times[0], why: null };
}

function Insurance({ bundle, stage, teamMap, entry, onChanged }: { bundle: TournamentBundle; stage: Stage; teamMap: Map<string, Team>; entry: MyEntry | null; onChanged: () => void }) {
  const sub = useSubscription();
  const { toast, fail } = useApp();
  const phase = stagePhase(stage);
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [matchId, setMatchId] = useState('');
  const [side, setSide] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const name = (id?: string | null) => (id ? teamMap.get(id)?.name ?? '—' : '—');

  if (!sub.hasProAccess) return <ProLock title={tt('Страховка пика')} text={insuranceRule()} />;

  const log = sub.state?.insurance_log ?? [];
  const here = (x: (typeof log)[number]) => x.tournament === bundle.tournament.name;
  const logStage = (x: (typeof log)[number]) => {
    const st = here(x) ? bundle.stages.find((s) => s.name === x.stage) : undefined;
    return st ? stageLabel(bundle.stages, st) : x.kind === 'playoffs' ? tt('Плей-офф') : tt('Швейцарка');
  };
  const usedHere = log.some((x) => here(x) && x.stage === stage.name);
  // счёт страховок приходит за текущий сезон, а сервер списывает их по сезону турнира
  const thisSeason = (sub.state?.season_id ?? null) === bundle.tournament.season_id;
  const left = Math.max(0, sub.insuranceLimit - sub.insuranceUsedCount);

  const status = (
    <div className="flex flex-wrap items-center gap-2 rounded border border-line bg-carbon-2 px-3 py-2 text-[13px]">
      <ProBadge />
      {thisSeason ? (
        <>
          <span className="text-fog">{tt('Страховок в сезоне:')}</span>
          <span className="num font-bold text-white">
            {left} / {sub.insuranceLimit}
          </span>
          {log[0] && <span className="text-[12px] text-emerald">{tt('Страховка применена: {t} · {s}, {d}', { t: log[0].tournament, s: logStage(log[0]), d: dateShort(log[0].used_at) })}</span>}
        </>
      ) : (
        <span className="text-fog">{tt('Турнир из другого сезона: его страховки считаются отдельно, остаток проверит сервер.')}</span>
      )}
    </div>
  );
  const only = (text: string, tone = 'text-mute') => (
    <div className="space-y-2">
      {status}
      <p className={clsx('text-sm', tone)}>{text}</p>
    </div>
  );

  if (stage.variant === 'groups') return only(tt('В групповом этапе страховка не действует: там все команды в одной корзине и менять их местами нечего. Она работает в швейцарке и плей-офф.'));
  if (phase === 'open') return only(tt('Пока приём прогнозов открыт, пик меняется бесплатно. Страховка понадобится после закрытия этапа (lock).'), 'text-fog');
  if (phase === 'finished') return only(tt('Этап завершён — страховка больше недоступна.'));
  if (phase === 'upcoming') return only(tt('Этап ещё не начался.'));
  if (thisSeason && !left) return only(usedHere ? tt('Страховка применена на этом этапе.') : tt('Страховка этого сезона уже использована. Новая появится в следующем сезоне.'), usedHere ? 'text-emerald' : undefined);
  if (!entry) return <LoadError title={tt('Прогноз не загрузился')} retry={onChanged} />;

  // pro_until появляется вместе с новыми миграциями: по нему видно, что времени нет в матче, а не в базе
  const timed = [...bundle.swissMatches, ...bundle.matches].some((m) => m.starts_at !== undefined) || sub.state?.pro_until !== undefined;

  // --- швейцарка: команды своего прогноза и что мешает поменять каждую
  const games = bundle.swissMatches.filter((m) => m.stage_id === stage.id);
  const records = swissRecords(games);
  const swiss = entry.swiss
    .filter((p) => p.stage_id === stage.id)
    .map((p) => {
      const r = records.get(p.team_id);
      const decided = (r && (r.w >= 3 || r.l >= 3)) || bundle.swissResults.some((x) => x.stage_id === stage.id && x.team_id === p.team_id);
      const gate: Gate = decided ? { at: null, why: 'decided' } : gateOf(games.filter((m) => !m.winner && (m.team_a === p.team_id || m.team_b === p.team_id)), timed);
      return { id: p.team_id, bucket: p.bucket, gate };
    });
  const free = swiss.filter((x) => !x.gate.why);
  const team = (id: string) => free.find((x) => x.id === id);
  const label = (k?: SwissBucket) => BUCKETS.find((x) => x.key === k)?.label ?? '';

  // --- плей-офф: несыгранные пары, на которые есть прогноз. Его команда могла уже вылететь и не дойти до этой пары
  const pairs = bundle.matches
    .filter((m) => m.stage_id === stage.id && !m.winner && m.team_a && m.team_b)
    .sort((x, y) => x.round - y.round || x.slot - y.slot)
    .flatMap((m) => {
      const mine = entry.playoffs.find((p) => p.match_id === m.id)?.team_id;
      return mine ? [{ id: m.id, m, mine, sides: [m.team_a!, m.team_b!].filter((x) => x !== mine), gate: gateOf([m], timed) }] : [];
    });
  const freePairs = pairs.filter((x) => !x.gate.why);
  const pair = freePairs.find((x) => x.id === matchId);
  const pick = pair ? (pair.sides.length === 1 ? pair.sides[0] : pair.sides.find((x) => x === side)) : undefined;

  const isSwiss = stage.kind === 'swiss';
  const [ta, tb] = [team(a), team(b)];
  const ready = isSwiss ? !!ta && !!tb && ta.bucket !== tb.bucket : !!pick;
  const can = isSwiss ? new Set(free.map((x) => x.bucket)).size > 1 : freePairs.length > 0;
  const blocked = isSwiss ? swiss.filter((x) => x.gate.why).map((x) => ({ name: name(x.id), ...x.gate })) : pairs.filter((x) => x.gate.why).map((x) => ({ name: `${name(x.m.team_a)} – ${name(x.m.team_b)}`, ...x.gate }));
  const none = isSwiss ? !swiss.length : !entry.playoffs.some((p) => bundle.matches.some((m) => m.stage_id === stage.id && m.id === p.match_id));
  if (none) return only(tt('На этот этап у вас нет прогноза.'));

  const swap = isSwiss ? (
    ta && tb && (
      <>
        {name(a)}: {label(ta.bucket)} → <b className="text-white">{label(tb.bucket)}</b> · {name(b)}: {label(tb.bucket)} → <b className="text-white">{label(ta.bucket)}</b>
      </>
    )
  ) : (
    pair && pick && (
      <>
        {name(pair.m.team_a)} – {name(pair.m.team_b)}: {name(pair.mine)} → <b className="text-white">{name(pick)}</b>
      </>
    )
  );
  // страховка закрывается с началом ближайшего из этих матчей
  const deadline = (isSwiss ? [ta?.gate.at, tb?.gate.at] : [pair?.gate.at]).filter((x): x is string => !!x).sort((x, y) => Date.parse(x) - Date.parse(y))[0];

  const apply = async () => {
    setBusy(true);
    try {
      const r = isSwiss ? await sub.applyTacticalInsurance({ kind: 'swiss', stageId: stage.id, teamA: a, teamB: b }) : await sub.applyTacticalInsurance({ kind: 'playoffs', matchId, teamId: pick! });
      toast(r.limit > r.used ? tt('Страховка применена. Осталось в сезоне: {n}', { n: r.limit - r.used }) : tt('Страховка применена'), 'success');
      setA('');
      setB('');
      setMatchId('');
      setSide('');
      onChanged();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  return (
    <div className="space-y-2.5">
      {status}
      {usedHere && <p className="text-[13px] text-emerald">{tt('Страховка применена на этом этапе.')}</p>}
      {can && isSwiss && (
        <>
          <p className="text-[12px] leading-snug text-fog">{tt('Поменяйте местами корзины двух команд своего прогноза — пока ни одна из них не начала следующий матч.')}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {[{ v: ta ? a : '', set: setA, other: tb }, { v: tb ? b : '', set: setB, other: ta }].map((x, i) => (
              <select key={i} className="field h-11" value={x.v} onChange={(e) => x.set(e.target.value)} aria-label={i ? tt('Вторая команда') : tt('Первая команда')}>
                <option value="">{i ? tt('Вторая команда') : tt('Первая команда')}</option>
                {free
                  .filter((p) => !x.other || p.bucket !== x.other.bucket)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {name(p.id)} · {label(p.bucket)}{p.gate.at && ` · ${dateTime(p.gate.at)}`}
                    </option>
                  ))}
              </select>
            ))}
          </div>
        </>
      )}
      {can && !isSwiss && (
        <>
          <p className="text-[12px] leading-snug text-fog">{tt('Смените победителя пары, матч которой ещё не начался. Ваш выбор в следующих раундах не изменится.')}</p>
          <div className={clsx('grid gap-2', pair && pair.sides.length > 1 && 'sm:grid-cols-2')}>
            <select className="field h-11" value={pair ? matchId : ''} onChange={(e) => (setMatchId(e.target.value), setSide(''))} aria-label={tt('Матч')}>
              <option value="">{tt('Матч')}</option>
              {freePairs.map((x) => (
                <option key={x.id} value={x.id}>
                  {name(x.m.team_a)} – {name(x.m.team_b)} · {tt('ваш пик: {t}', { t: name(x.mine) })}{x.gate.at && ` · ${dateTime(x.gate.at)}`}
                </option>
              ))}
            </select>
            {pair && pair.sides.length > 1 && (
              <select className="field h-11" value={pick ?? ''} onChange={(e) => setSide(e.target.value)} aria-label={tt('Новый победитель')}>
                <option value="">{tt('Новый победитель')}</option>
                {pair.sides.map((id) => (
                  <option key={id} value={id}>
                    {name(id)}
                  </option>
                ))}
              </select>
            )}
          </div>
        </>
      )}
      {!can && <p className="text-sm text-fog">{isSwiss ? tt('Сейчас менять нечего: нужны две команды из разных корзин, чьи матчи ещё не начались.') : tt('Сейчас менять нечего: нужна пара с вашим пиком, матч которой ещё не начался.')}</p>}
      {ready && (
        <p className="text-[13px] leading-snug text-fog">
          <span className="num">{swap}</span>
          {deadline && <span className="block">{tt('Успейте до начала матча: {d}', { d: dateTime(deadline) })}</span>}
        </p>
      )}
      <Blocked list={blocked} />
      {can && (
        <Button disabled={!ready} onClick={() => setConfirm(true)}>
          {tt('Использовать страховку')}
        </Button>
      )}

      <Modal open={confirm && ready} onClose={() => setConfirm(false)} title={tt('Использовать страховку?')}>
        <p className="num text-sm leading-relaxed text-fog">{swap}</p>
        <p className="mt-3 text-sm leading-relaxed text-fog">
          {!isSwiss && <>{tt('В следующих раундах ваш выбор останется прежним.')} </>}
          {tt('Вернуть прежний пик нельзя.')}
          {thisSeason && <> {left > 1 ? tt('После этого в сезоне останется страховок: {n}.', { n: left - 1 }) : tt('Это последняя страховка сезона.')}</>}
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirm(false)}>
            {tt('Отмена')}
          </Button>
          <Button loading={busy} onClick={apply}>
            {tt('Применить')}
          </Button>
        </div>
      </Modal>
    </div>
  );
}

/** Что застраховать нельзя и почему; матчи без времени — отдельной строкой: их время внесёт админ */
function Blocked({ list }: { list: ({ name: string } & Gate)[] }) {
  if (!list.length) return null;
  const of = (why: Gate['why']) => list.filter((x) => x.why === why);
  const names = (xs: typeof list) => xs.map((x) => (x.at ? `${x.name} (${dateTime(x.at)})` : x.name)).join(', ');
  const rows: [string, typeof list][] = [
    [tt('Матч уже начался:'), of('started')],
    [tt('Время матча ещё не указано, страховка откроется, когда его внесут:'), of('time')],
    [tt('Судьба уже решена:'), of('decided')],
  ];
  return (
    <ul className="space-y-1 text-[12px] leading-snug text-mute">
      {rows.map(([why, xs]) => !!xs.length && <li key={why}>{why} <span className="text-fog">{names(xs)}</span></li>)}
    </ul>
  );
}
