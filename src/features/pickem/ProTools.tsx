import clsx from 'clsx';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { useApp } from '../../lib/app-context';
import { useSubscription } from '../../hooks/useSubscription';
import { stagePhase } from '../../lib/stage-phase';
import { Button, Loader, Modal, Tabs } from '../../components/ui';
import { TeamLogo } from '../../components/TeamLogo';
import { ProBadge, ProLock } from '../../components/pro';
import { dateShort } from '../../lib/format';
import type { MyEntry, PickDistribution, Stage, SwissBucket, Team, TeamForm, TournamentBundle } from '../../lib/types';
import { t as tt } from '../../i18n';

const BUCKETS: { key: Exclude<SwissBucket, 'eliminated'>; label: string }[] = [
  { key: '3-0', label: '3-0' },
  { key: 'advance', label: '3-1/3-2' },
  { key: '0-3', label: '0-3' },
];

/**
 * Точка подключения внешней статистики карт (HLTV / собственный парсер).
 * Пока источника нет — возвращает null, и блок карт не показывается (без выдуманных цифр).
 */
export async function fetchMapStats(_teamId: string): Promise<{ map: string; winrate: number }[] | null> {
  return null;
}

/** Кнопка «Pro» в шапке турнира: аналитика этапа и страховка пика */
export function ProToolsButton(props: { bundle: TournamentBundle; stage: Stage; teamMap: Map<string, Team>; entry: MyEntry | null; onChanged: () => void; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const { hasProAccess } = useSubscription();
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={clsx(
          'inline-flex shrink-0 items-center gap-1.5 rounded-sm border font-display font-semibold uppercase tracking-[0.06em] transition-colors',
          'border-[#10B981]/50 text-[#10B981] hover:bg-[#10B981]/10',
          props.compact ? 'h-8 px-2 text-[11px]' : 'h-9 px-2.5 text-[12px]',
        )}
        aria-label={tt('Инструменты Pro')}
      >
        {!hasProAccess && (
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
            <rect x="5" y="11" width="14" height="9" rx="1.5" />
            <path d="M8 11V8a4 4 0 0 1 8 0v3" />
          </svg>
        )}
        Pro
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={tt('{stage} · инструменты Pro', { stage: props.stage.name })} wide>
        <ProToolsBody {...props} />
      </Modal>
    </>
  );
}

function ProToolsBody({ bundle, stage, teamMap, entry, onChanged }: { bundle: TournamentBundle; stage: Stage; teamMap: Map<string, Team>; entry: MyEntry | null; onChanged: () => void }) {
  const [tab, setTab] = useState<'analytics' | 'insurance'>('analytics');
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

function Analytics({ bundle, stage, teamMap }: { bundle: TournamentBundle; stage: Stage; teamMap: Map<string, Team> }) {
  const { canViewProAnalytics } = useSubscription();
  const { fail } = useApp();
  const ids = useMemo(() => stageTeamIds(bundle, stage), [bundle, stage]);
  const [form, setForm] = useState<Record<string, TeamForm> | null>(null);
  const [dist, setDist] = useState<PickDistribution | null>(null);

  useEffect(() => {
    if (!canViewProAnalytics || !ids.length) return;
    let alive = true;
    Promise.all([api.teamForm(ids), api.pickDistribution(stage.id)]).then(
      ([f, d]) => {
        if (!alive) return;
        setForm(f);
        setDist(d);
      },
      (e) => fail(e),
    );
    return () => {
      alive = false;
    };
  }, [canViewProAnalytics, ids, stage.id, fail]);

  const header = (
    <div className="grid grid-cols-[minmax(0,1fr)_92px_minmax(0,1.4fr)] gap-2 px-1 text-[10px] font-bold uppercase tracking-[0.12em] text-mute">
      <span>{tt('Команда')}</span>
      <span>{tt('Форма')}</span>
      <span>{tt('Пики: комьюнити / топ-100')}</span>
    </div>
  );

  if (!ids.length) return <p className="text-sm text-mute">{tt('Состав этапа ещё не сформирован.')}</p>;

  if (!canViewProAnalytics) {
    // превью: реальные заголовки и команды, размытые цифры — без настоящих данных
    return (
      <ProLock title={tt('Аналитика Pro')} text={tt('Форма команд по последним матчам и распределение пиков: всё комьюнити против топ-100 сезонного рейтинга.')}>
        <div className="space-y-1.5">
          {header}
          <div className="pointer-events-none select-none space-y-1 blur-[3px]" aria-hidden>
            {ids.slice(0, 4).map((id, i) => (
              <div key={id} className="grid grid-cols-[minmax(0,1fr)_92px_minmax(0,1.4fr)] items-center gap-2 rounded border border-line bg-[#121824] px-2 py-1.5">
                <span className="truncate text-[13px] text-white">{teamMap.get(id)?.name ?? '—'}</span>
                <span className="num text-[12px] text-fog">W W L W L</span>
                <span className="h-2 rounded-sm bg-[#10B981]/40" style={{ width: `${40 + ((i * 17) % 50)}%` }} />
              </div>
            ))}
          </div>
        </div>
      </ProLock>
    );
  }

  if (!form || !dist) return <Loader />;

  return (
    <div className="space-y-2">
      <p className="text-[12px] leading-snug text-[#9CA3AF]">
        {tt('Форма — последние 5 матчей команды на платформе. Пики — доля игроков, поставивших команду в корзину: всё комьюнити ({n}) и топ-100 сезона ({top}).', {
          n: dist.community_n,
          top: dist.top_n,
        })}
      </p>
      {header}
      <div className="max-h-[55vh] space-y-1 overflow-y-auto pe-1">
        {ids.map((id) => {
          const f = form[id];
          return (
            <div key={id} className="grid grid-cols-[minmax(0,1fr)_92px_minmax(0,1.4fr)] items-center gap-2 rounded border border-line bg-[#121824] px-2 py-1.5">
              <span className="flex min-w-0 items-center gap-2">
                <TeamLogo team={teamMap.get(id)} size={22} />
                <span className="truncate text-[13px] text-white">{teamMap.get(id)?.name ?? '—'}</span>
              </span>
              <span className="min-w-0">
                <span className="flex gap-0.5">
                  {(f?.last ?? []).map((r, i) => (
                    <span key={i} className={clsx('grid h-4 w-4 place-items-center rounded-[2px] text-[9px] font-bold', r === 'W' ? 'bg-[#10B981]/20 text-[#10B981]' : 'bg-ruby/15 text-red-300')}>
                      {r}
                    </span>
                  ))}
                  {!f?.last && <span className="text-[11px] text-mute">{tt('нет матчей')}</span>}
                </span>
                {f?.winrate != null && <span className="num text-[11px] text-mute">{tt('{w}% побед · {n} матч.', { w: f.winrate, n: f.played })}</span>}
              </span>
              <span className="min-w-0">
                {dist.kind === 'swiss' ? (
                  <SwissBars d={dist.teams[id]} />
                ) : (
                  <PlayoffBars dist={dist} teamId={id} />
                )}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Bar({ label, c, t }: { label: string; c: number | null; t: number | null }) {
  return (
    <div className="grid grid-cols-[52px_minmax(0,1fr)_64px] items-center gap-1.5 text-[11px]">
      <span className="num text-mute">{label}</span>
      <span className="relative h-2 overflow-hidden rounded-sm bg-white/[0.05]">
        <span className="absolute inset-y-0 start-0 bg-fog/50" style={{ width: `${c ?? 0}%` }} />
        <span className="absolute inset-y-0 start-0 h-0.5 translate-y-[3px] bg-[#10B981]" style={{ width: `${t ?? 0}%` }} />
      </span>
      <span className="num text-end text-fog">
        {c ?? 0}% <span className="text-[#10B981]">/ {t ?? 0}%</span>
      </span>
    </div>
  );
}

function SwissBars({ d }: { d?: { community: Record<string, number | null>; top: Record<string, number | null> } }) {
  if (!d) return <span className="text-[11px] text-mute">{tt('ещё нет прогнозов')}</span>;
  return (
    <div className="space-y-0.5">
      {BUCKETS.map((b) => (
        <Bar key={b.key} label={b.label} c={d.community[b.key] ?? 0} t={d.top[b.key] ?? 0} />
      ))}
    </div>
  );
}

function PlayoffBars({ dist, teamId }: { dist: Extract<PickDistribution, { kind: 'playoffs' }>; teamId: string }) {
  const rows = Object.values(dist.matches).filter((m) => m[teamId]);
  if (!rows.length) return <span className="text-[11px] text-mute">{tt('ещё нет прогнозов')}</span>;
  return (
    <div className="space-y-0.5">
      {rows.map((m, i) => (
        <Bar key={i} label={tt('победа')} c={m[teamId].community} t={m[teamId].top} />
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ страховка

function Insurance({ bundle, stage, teamMap, entry, onChanged }: { bundle: TournamentBundle; stage: Stage; teamMap: Map<string, Team>; entry: MyEntry | null; onChanged: () => void }) {
  const sub = useSubscription();
  const { toast, fail } = useApp();
  const phase = stagePhase(stage);
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [matchId, setMatchId] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const name = (id?: string | null) => (id ? teamMap.get(id)?.name ?? '—' : '—');

  const log = sub.state?.insurance_log ?? [];
  const usedHere = log.find((x) => x.stage === stage.name && x.tournament === bundle.tournament.name);

  if (!sub.hasProAccess) {
    return <ProLock title={tt('Страховка пика')} text={tt('Доступно в Pro — 1 замена неудачного пика за сезон, пока команда ещё не решила свою судьбу.')} />;
  }

  const status = (
    <div className="flex flex-wrap items-center gap-2 rounded border border-line bg-[#121824] px-3 py-2 text-[13px]">
      <ProBadge />
      <span className="text-fog">{tt('Страховок в сезоне:')}</span>
      <span className="num font-bold text-white">
        {Math.max(0, sub.insuranceLimit - sub.insuranceUsedCount)} / {sub.insuranceLimit}
      </span>
      {log[0] && <span className="text-[12px] text-[#10B981]">{tt('Страховка применена: {t} · {s}, {d}', { t: log[0].tournament, s: log[0].stage, d: dateShort(log[0].used_at) })}</span>}
    </div>
  );

  if (usedHere) {
    return (
      <div className="space-y-2">
        {status}
        <p className="text-sm text-[#10B981]">{tt('Страховка применена на этом этапе.')}</p>
      </div>
    );
  }
  if (phase === 'open') {
    return (
      <div className="space-y-2">
        {status}
        <p className="text-sm text-fog">{tt('Пока приём прогнозов открыт, пик меняется бесплатно. Страховка понадобится после закрытия этапа (lock).')}</p>
      </div>
    );
  }
  if (phase !== 'locked') {
    return (
      <div className="space-y-2">
        {status}
        <p className="text-sm text-mute">{phase === 'finished' ? tt('Этап завершён — страховка больше недоступна.') : tt('Этап ещё не начался.')}</p>
      </div>
    );
  }
  if (!sub.canUseInsurance) {
    return (
      <div className="space-y-2">
        {status}
        <p className="text-sm text-mute">{tt('Страховка этого сезона уже использована. Новая появится в следующем сезоне.')}</p>
      </div>
    );
  }

  // команды, чья судьба уже решена (≥3 побед или поражений, итог этапа) — менять нельзя
  const decided = (id: string) => {
    if (bundle.swissResults.some((r) => r.stage_id === stage.id && r.team_id === id)) return true;
    const ms = bundle.swissMatches.filter((m) => m.stage_id === stage.id && m.winner && (m.team_a === id || m.team_b === id));
    const w = ms.filter((m) => m.winner === id).length;
    return w >= 3 || ms.length - w >= 3;
  };
  const myPicks = (entry?.swiss ?? []).filter((p) => p.stage_id === stage.id && !decided(p.team_id));
  const bucketOf = (id: string) => myPicks.find((p) => p.team_id === id)?.bucket;
  const label = (k?: SwissBucket) => BUCKETS.find((x) => x.key === k)?.label ?? '';

  const playable = bundle.matches.filter((m) => m.stage_id === stage.id && !m.winner && m.team_a && m.team_b);
  const myPlayoff = (entry?.playoffs ?? []).filter((p) => playable.some((m) => m.id === p.match_id));
  const pickedMatch = playable.find((m) => m.id === matchId);
  const myTeam = myPlayoff.find((p) => p.match_id === matchId)?.team_id;
  const otherTeam = pickedMatch ? (pickedMatch.team_a === myTeam ? pickedMatch.team_b : pickedMatch.team_a) : null;

  const ready = stage.kind === 'swiss' ? !!a && !!b && bucketOf(a) !== bucketOf(b) : !!pickedMatch && !!otherTeam;

  const apply = async () => {
    setBusy(true);
    try {
      if (stage.kind === 'swiss') await sub.applyTacticalInsurance({ kind: 'swiss', stageId: stage.id, teamA: a, teamB: b });
      else await sub.applyTacticalInsurance({ kind: 'playoffs', matchId, teamId: otherTeam! });
      toast(tt('Страховка применена'), 'success');
      setConfirm(false);
      onChanged();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2.5">
      {status}
      {stage.kind === 'swiss' ? (
        myPicks.length < 2 ? (
          <p className="text-sm text-mute">{tt('Нет команд, которые ещё можно поменять: у остальных судьба уже решена.')}</p>
        ) : (
          <>
            <p className="text-[12px] leading-snug text-[#9CA3AF]">{tt('Поменяйте местами корзины двух команд своего прогноза. Обе команды ещё не должны решить свою судьбу.')}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {[{ v: a, set: setA, other: b }, { v: b, set: setB, other: a }].map((x, i) => (
                <select key={i} className="field h-11" value={x.v} onChange={(e) => x.set(e.target.value)} aria-label={i ? tt('Вторая команда') : tt('Первая команда')}>
                  <option value="">{i ? tt('Вторая команда') : tt('Первая команда')}</option>
                  {myPicks
                    .filter((p) => p.team_id !== x.other && (!x.other || p.bucket !== bucketOf(x.other)))
                    .map((p) => (
                      <option key={p.team_id} value={p.team_id}>
                        {name(p.team_id)} · {label(p.bucket)}
                      </option>
                    ))}
                </select>
              ))}
            </div>
            {a && b && (
              <p className="num text-[13px] text-fog">
                {name(a)}: {label(bucketOf(a))} → <b className="text-white">{label(bucketOf(b))}</b> · {name(b)}: {label(bucketOf(b))} → <b className="text-white">{label(bucketOf(a))}</b>
              </p>
            )}
          </>
        )
      ) : myPlayoff.length === 0 ? (
        <p className="text-sm text-mute">{tt('Нет несыгранных матчей с вашим пиком.')}</p>
      ) : (
        <>
          <p className="text-[12px] leading-snug text-[#9CA3AF]">{tt('Смените победителя матча, который ещё не сыгран.')}</p>
          <select className="field h-11" value={matchId} onChange={(e) => setMatchId(e.target.value)} aria-label={tt('Матч')}>
            <option value="">{tt('Матч')}</option>
            {myPlayoff.map((p) => {
              const m = playable.find((x) => x.id === p.match_id)!;
              return (
                <option key={m.id} value={m.id}>
                  {name(m.team_a)} vs {name(m.team_b)} · {tt('ваш пик: {t}', { t: name(p.team_id) })}
                </option>
              );
            })}
          </select>
          {otherTeam && <p className="text-[13px] text-fog">{tt('Новый пик: {t}', { t: name(otherTeam) })}</p>}
        </>
      )}
      {(stage.kind === 'swiss' ? myPicks.length >= 2 : myPlayoff.length > 0) && (
        <Button disabled={!ready} onClick={() => setConfirm(true)}>
          {tt('Использовать страховку')}
        </Button>
      )}

      <Modal open={confirm} onClose={() => setConfirm(false)} title={tt('Использовать страховку?')}>
        <p className="text-sm leading-relaxed text-fog">
          {tt('Использовать {n} из {limit} страховку сезона? После этого замена будет недоступна до следующего сезона.', {
            n: sub.insuranceUsedCount + 1,
            limit: sub.insuranceLimit,
          })}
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
