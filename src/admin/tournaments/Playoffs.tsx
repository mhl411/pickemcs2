import clsx from 'clsx';
import { useState, type FocusEvent, type KeyboardEvent } from 'react';
import { Glyph } from '../../components/icons';
import { Button, DateTimeField, Panel } from '../../components/ui';
import { thirdPlaceTeams } from '../../features/pickem/EventTable';
import { rawApi as api } from '../../lib/api';
import { roundLabel } from '../../lib/constants';
import { ApiError, ERROR_TEXT } from '../../lib/errors';
import { ask, plural } from '../../lib/format';
import { stagePhase } from '../../lib/stage-phase';
import type { PlayoffMatch, Team, TournamentBundle } from '../../lib/types';
import { t as tt, tr } from '../../i18n';
import { badScore, finalBestOf, firstRound, hasMatchTime, laterResults, mergePairs, passedIds, putTeam, resultsAllowed, seriesWinner, type BestOf } from './logic';
import { ClashNote, Note, ScoreInput, TeamName, useDraft, useRun, type StageProps } from './shared';
import { ClearResults, confirmed, movedText } from './StageTools';

const roundsOf = (matches: PlayoffMatch[]) => Math.max(0, ...matches.map((m) => m.round));

// =========================================================================== пары первого раунда
export function PairsEditor({ stage, b, teams, reload }: StageProps) {
  const { busy, run } = useRun(reload);
  const rows = firstRound(b, stage);
  const pairsOf = (ms: Pick<PlayoffMatch, 'team_a' | 'team_b'>[]) => ms.map((m) => [m.team_a ?? '', m.team_b ?? '']);
  const settled = !!b.tournament.settled_at;
  const d = useDraft(`pairs:${stage.id}`, pairsOf(rows), { merge: mergePairs, locked: settled });
  const used = d.value.flat().filter(Boolean);
  const full = used.length === rows.length * 2;
  const open = stagePhase(stage) === 'open';

  const prev = b.stages.filter((s) => s.ord < stage.ord).sort((x, y) => y.ord - x.ord)[0];
  const passed = new Set(prev ? passedIds(b, prev) : []);
  const first = teams.filter((t) => passed.has(t.id));
  const others = teams.filter((t) => !passed.has(t.id));
  const resets = rows.some((m, i) => d.dirty && (m.winner || m.score_a != null || m.score_b != null) && (d.value[i][0] !== (m.team_a ?? '') || d.value[i][1] !== (m.team_b ?? '')));

  const option = (t: Team, own: string) => {
    const at = own === t.id ? -1 : d.value.findIndex((p) => p.includes(t.id));
    return (
      <option key={t.id} value={t.id}>
        {t.name}
        {at >= 0 && ` · #${rows[at].slot}`}
      </option>
    );
  };

  return (
    <div className="mt-5">
      <div className="label mb-2">{tr('Пары первого раунда · {roundLabel}', { roundLabel: roundLabel(1, roundsOf(b.matches.filter((m) => m.stage_id === stage.id))) })}</div>
      {stage.status === 'draft' && prev?.status === 'settled' && (
        <Note tone="warn" className="mb-2">
          {full && !d.dirty
            ? tt('Пары расставлены по местам. Сверьте их с сеткой события, при необходимости поправьте и откройте приём: статус OPEN.')
            : tt('Расставьте пары по сетке события: по данным этапа не понять, кто с кем играет. Затем откройте приём: статус OPEN.')}
        </Note>
      )}
      <div className="grid gap-2 xl:grid-cols-2">
        {rows.map((m, i) => (
          <div key={m.id} className="flex flex-wrap items-center gap-2 rounded border border-line bg-ink p-2 sm:flex-nowrap">
            <span className="num w-full text-xs text-mute sm:w-7">#{m.slot}</span>
            {[0, 1].map((side) => {
              const own = d.value[i][side];
              return (
                <select
                  key={side}
                  className="field h-10 min-w-0 flex-1 py-1 text-sm"
                  value={own}
                  disabled={settled}
                  onChange={(e) => d.set(putTeam(d.value, i, side, e.target.value))}
                  aria-label={tt('Пара {slot}, команда {v}', { slot: m.slot, v: side + 1 })}
                >
                  <option value="">{tt('— не выбрана —')}</option>
                  {first.length > 0 ? (
                    <>
                      <optgroup label={tt('Прошли предыдущий этап')}>{first.map((t) => option(t, own))}</optgroup>
                      <optgroup label={tt('Остальные')}>{others.map((t) => option(t, own))}</optgroup>
                    </>
                  ) : (
                    others.map((t) => option(t, own))
                  )}
                </select>
              );
            })}
          </div>
        ))}
      </div>
      {!settled && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            loading={!!busy}
            disabled={!d.dirty || (open && !full)}
            onClick={() =>
              run('pairs', async () => {
                // база без миграции 0025 сохранит пары сразу и прогнозы не перенесёт
                if (!hasMatchTime(b) && stage.status !== 'draft' && !ask(tt('Сохранить новые пары? Прогнозы, которые игроки уже сделали на эти матчи, не изменятся: выборы убранных команд не засчитаются.'))) return;
                // сервер пары не сверяет: сами смотрим, не расставили ли их тем временем с другого устройства
                const { matches: now } = (await api.listBriefs([b.tournament.id]))[b.tournament.id];
                if (rows.some((m) => now.some((x) => x.id === m.id && (x.team_a !== m.team_a || x.team_b !== m.team_b)))) throw new ApiError('DATA_CHANGED');
                const pairs = rows.map((m, i) => ({ slot: m.slot, team_a: d.value[i][0] || null, team_b: d.value[i][1] || null }));
                const r = await confirmed(
                  (confirm) => api.admin.setPlayoffPairs(stage.id, pairs, confirm),
                  [tt('Сохранить новые пары? Выборы заменённой команды перейдут новой, а те, что стали невозможны, снимутся.'), resultsAllowed(stage) && tt('Приём уже закрыт: выбрать заново игроки не смогут.')].filter(Boolean).join('\n\n'),
                );
                return r ? `${tt('Пары плей-офф сохранены')}.${movedText(r)}` : undefined;
              })
            }
          >
            {tt('Сохранить пары')}
          </Button>
          {d.dirty && (
            <Button size="sm" variant="ghost" onClick={d.reset}>
              {tt('Вернуть сохранённые')}
            </Button>
          )}
        </div>
      )}
      {d.clash && <ClashNote />}
      {d.dirty && open && !full && <Note tone="warn" className="mt-2">{tt('Приём открыт: в каждой паре должны быть обе команды.')}</Note>}
      {resets && <Note className="mt-2">{tt('У изменённых пар уже есть результат: счёт и победитель сбросятся.')}</Note>}
    </div>
  );
}

// =========================================================================== счёт и победители
/**
 * Формат финала база не хранит, поэтому выбор помнит браузер: телефон во время матча выгружает вкладку,
 * и со счёта 2:0 в Bo5 страница сделала бы чемпиона раньше времени
 */
const boKey = (id: string | undefined) => `pickem.admin.bo.${id}`;
function readBo(id: string | undefined): BestOf | null {
  try {
    return ({ 3: 3, 5: 5 } as const)[localStorage.getItem(boKey(id)) ?? ''] ?? null;
  } catch {
    return null;
  }
}
export function PlayoffResults({ stage, b, teamMap, reload }: Omit<StageProps, 'teams'>) {
  const matches = b.matches.filter((m) => m.stage_id === stage.id);
  const total = roundsOf(matches);
  const final = matches.find((m) => m.round === total);
  const [picked, setPicked] = useState(() => readBo(final?.id));
  const finalBo = finalBestOf(b.tournament, final, picked);
  const pickBo = (bo: BestOf) => {
    setPicked(bo);
    try {
      localStorage.setItem(boKey(final?.id), String(bo));
    } catch {
      /* приватный режим: выбор живёт до перезагрузки */
    }
  };
  const settled = !!b.tournament.settled_at;
  const closed = resultsAllowed(stage);
  const timed = hasMatchTime(b);
  const unknown = !matches.some((m) => m.team_a || m.team_b);
  const untimed = timed && !settled ? matches.filter((m) => m.team_a && m.team_b && !m.winner && !m.starts_at).length : 0;

  return (
    <Panel className="p-4">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="label text-gold">{tr('{name}: победители матчей', { name: stage.name })}</div>
        <label className="label flex items-center gap-2 sm:ml-auto">
          {tt('Формат финала')}
          <select className="field h-10 w-auto py-1 text-sm" value={finalBo} disabled={settled} onChange={(e) => pickBo(Number(e.target.value) as BestOf)}>
            <option value={3}>Bo3</option>
            <option value={5}>Bo5</option>
          </select>
        </label>
      </div>
      {unknown && <div className="text-sm text-mute">{tt('Пары первого раунда ещё не заданы.')}</div>}
      {!unknown && !closed && !settled && <Note className="mb-3">{timed ? tt('Счёт и победителей можно внести после дедлайна этапа. Время матчей — уже сейчас.') : tt('Счёт и победителей можно внести после дедлайна этапа.')}</Note>}
      <div className={clsx('space-y-4 md:gap-3 md:space-y-0 md:overflow-x-auto md:pb-1', unknown ? 'hidden' : 'md:grid')} style={{ gridTemplateColumns: `repeat(${total}, minmax(215px, 1fr))` }}>
        {Array.from({ length: total }, (_, i) => i + 1).map((round) => (
          <div key={round} className="min-w-0 space-y-2">
            <div className="label">{roundLabel(round, total)}</div>
            {matches
              .filter((m) => m.round === round)
              .sort((x, y) => x.slot - y.slot)
              .map((m) => (
                <ResultRow key={m.id} m={m} b={b} bo={round === total ? finalBo : 3} semi={round === total - 1} teamMap={teamMap} disabled={settled || !closed} timed={timed && !settled} reload={reload} />
              ))}
          </div>
        ))}
      </div>
      {!unknown && <Note className="mt-3">{tt('Внесите счёт по картам: победитель отметится сам, когда серия закончена, и пройдёт в следующий раунд. Без счёта (неявка) нажмите на команду.')}</Note>}
      {untimed > 0 && <Note className="mt-2">{tt('Матчей без времени начала: {n}. Страховка пика работает, только когда время указано, и до начала матча.', { n: untimed })}</Note>}
      {!settled && (
        <div className="mt-3">
          <ClearResults stage={stage} b={b} reload={reload} />
        </div>
      )}
      {b.tournament.third_place && <ThirdPlace b={b} matches={matches} teamMap={teamMap} reload={reload} />}
    </Panel>
  );
}

type Score = [number | null, number | null];
/** Ушёл ли фокус из строки: пара чисел сохраняется один раз, а не после первого поля */
const left = (e: FocusEvent<HTMLElement>) => !e.currentTarget.contains(e.relatedTarget);
const onEnter = (e: KeyboardEvent<HTMLElement>, save: () => void) => {
  if (e.key === 'Enter' && e.target instanceof HTMLInputElement) save();
};

function ResultRow({
  m,
  b,
  bo,
  semi,
  teamMap,
  disabled,
  timed,
  reload,
}: {
  m: PlayoffMatch;
  b: TournamentBundle;
  bo: BestOf;
  semi: boolean;
  teamMap: Map<string, Team>;
  disabled: boolean;
  timed: boolean;
  reload: () => Promise<unknown>;
}) {
  const { busy, run } = useRun(reload);
  // время сохраняется отдельно: пока оно в пути, счёт того же матча вводится и сохраняется
  const clock = useRun(reload);
  const d = useDraft<Score>(`score:${m.id}`, [m.score_a, m.score_b], { salt: `${m.team_a}|${m.team_b}`, locked: disabled });
  const time = useDraft<string | null>(`time:${m.id}`, m.starts_at ?? null);
  /** счёт, который сервер не принял: матч успели внести с другого устройства */
  const [missed, setMissed] = useState<Score | null>(null);
  const [sa, sb] = d.value;
  const bad = badScore(sa, sb, bo);
  const half = (sa == null) !== (sb == null);
  const known = !!m.team_a && !!m.team_b;
  const winnerOf = (x: number | null, y: number | null) => {
    const side = seriesWinner(x, y, bo);
    return side && (side === 'a' ? m.team_a : m.team_b);
  };

  const apply = async (score: Score, winner: string | null) => {
    if (m.winner && winner !== m.winner) {
      const later = laterResults(b.matches, m).length;
      const third = semi && b.tournament.third_place && (b.tournament.third_score_a != null || b.tournament.third_score_b != null);
      const text = [
        winner ? tt('Сменить победителя матча на {team}?', { team: teamMap.get(winner)?.name ?? '?' }) : tt('Убрать победителя матча?'),
        later > 0 && tt('Дальше по сетке сбросятся результаты: {n} {matches}.', { n: later, matches: plural(later, [tt('матч'), tt('матча'), tt('матчей')]) }),
        third && tt('Счёт матча за 3-е место тоже сбросится.'),
      ];
      if (!ask(text.filter(Boolean).join('\n\n'))) return d.reset();
    }
    setMissed(null);
    const ok = await run('result', async () => {
      // победитель — первым и даже без изменений: сервер сверяет его с тем, что видел админ, и чужой счёт не перезапишется
      await api.admin.setMatchWinner(m.id, winner, m.winner);
      if (score[0] !== m.score_a || score[1] !== m.score_b) await api.admin.setMatchScore(m.id, score[0], score[1]);
    });
    if (!ok) setMissed(score);
  };

  const commit = () => {
    if (!d.touched || bad || half || busy) return;
    const done = winnerOf(sa, sb);
    // ничья и пустой счёт снимают победителя; неоконченная серия — только если он был отмечен по прежнему счёту, а не вручную
    const winner = done ?? (d.dirty && (sa === sb || winnerOf(m.score_a, m.score_b) === m.winner) ? null : m.winner);
    if (!d.dirty && winner === m.winner) return d.reset();
    void apply([sa, sb], winner);
  };

  const pick = (id: string) => {
    if (busy) return;
    const score: Score = bad || half ? [m.score_a, m.score_b] : [sa, sb];
    const byScore = winnerOf(score[0], score[1]);
    const winner = m.winner === id && !d.dirty ? null : id;
    // счёт, по которому выиграла другая команда, больше неверен
    void apply(byScore && byScore !== winner ? [null, null] : score, winner);
  };

  const saveTime = () => {
    if (time.dirty && !clock.busy) void clock.run('time', () => api.admin.setMatchTime(m.id, time.value));
  };

  return (
    <div className="rounded border border-line bg-ink p-1.5">
      <div data-row onBlur={(e) => left(e) && commit()} onKeyDown={(e) => onEnter(e, commit)}>
        {([m.team_a, m.team_b] as const).map((id, i) => (
          <div key={i} className="flex items-center gap-1.5 py-0.5">
            <button
              type="button"
              disabled={!known || disabled || !!busy}
              aria-pressed={!!id && m.winner === id}
              // иначе фокус уйдёт из поля счёта этой пары и набранный счёт сохранится раньше нажатия; счёт другой пары сохранить пора
              onMouseDown={(e) => e.currentTarget.closest('[data-row]')?.contains(document.activeElement) && e.preventDefault()}
              onClick={() => id && pick(id)}
              className={clsx('flex h-10 min-w-0 flex-1 items-center gap-2 rounded px-1.5 text-left text-sm transition', id && m.winner === id ? 'bg-emerald/15 text-emerald' : 'text-fog enabled:hover:bg-white/5')}
            >
              <TeamName team={id ? teamMap.get(id) : null} />
              {id && m.winner === id && <Glyph name="check" className="ml-auto h-4 w-4 shrink-0" />}
            </button>
            <ScoreInput className="w-10" value={d.value[i]} bad={bad} disabled={!known || disabled || !!busy} onChange={(v) => d.set(i ? [sa, v] : [v, sb])} aria-label={tt('Счёт: {team}', { team: (id && teamMap.get(id)?.name) || '?' })} />
          </div>
        ))}
      </div>
      {bad ? (
        <div className="px-1.5 pb-1 text-xs text-red-300">{ERROR_TEXT.BAD_SCORE}</div>
      ) : half ? (
        <div className="px-1.5 pb-1 text-xs text-amber-200">{tt('Введите счёт обеих команд: пока не сохранён.')}</div>
      ) : d.dirty ? (
        !disabled && <div className="px-1.5 pb-1 text-xs text-amber-200">{tt('Счёт ещё не сохранён: нажмите Enter или на свободное место.')}</div>
      ) : (
        !m.winner && !disabled && sa != null && <div className="px-1.5 pb-1 text-xs text-mute">{winnerOf(sa, sb) ? tt('Победитель не отмечен: нажмите на команду.') : tt('Серия не закончена.')}</div>
      )}
      {missed && !d.dirty && missed[0] != null && (missed[0] !== m.score_a || missed[1] !== m.score_b) && (
        <div className="px-1.5 pb-1 text-xs text-amber-200">{tt('Ваш счёт {a}:{b} не сохранён: у матча уже другой результат.', { a: missed[0], b: missed[1] ?? '–' })}</div>
      )}
      {timed && (!m.winner || m.starts_at) && (
        <label className="flex items-center gap-2 px-1.5 pb-1 pt-1 text-xs text-mute" onBlur={(e) => left(e) && saveTime()} onKeyDown={(e) => onEnter(e, saveTime)}>
          {tt('Начало')}
          <span className="min-w-0 flex-1">
            <DateTimeField className="field h-9 px-2 py-0 text-xs" optional disabled={!!clock.busy} value={time.value} onChange={time.set} aria-label={tt('Начало матча')} />
          </span>
        </label>
      )}
    </div>
  );
}

/** Счёт матча за 3-е место: команды — проигравшие полуфиналов, на расчёт призов не влияет */
function ThirdPlace({ b, matches, teamMap, reload }: Omit<StageProps, 'teams' | 'stage'> & { matches: PlayoffMatch[] }) {
  const { busy, run } = useRun(reload);
  const t = b.tournament;
  const ids = thirdPlaceTeams(matches);
  const d = useDraft<Score>(`third:${t.id}`, [t.third_score_a ?? null, t.third_score_b ?? null], { salt: ids.join('|') });
  const [sa, sb] = d.value;
  const half = (sa == null) !== (sb == null);
  const commit = () => {
    if (!d.dirty || half || busy) return;
    void run('third', async () => {
      await api.admin.saveTournament({ id: t.id, third_score_a: sa, third_score_b: sb });
    });
  };
  return (
    <div className="mt-4 max-w-xs">
      <div className="label mb-2">{tt('Матч за 3-е место')}</div>
      <div className="rounded border border-line bg-ink p-1.5" onBlur={(e) => left(e) && commit()} onKeyDown={(e) => onEnter(e, commit)}>
        {ids.map((id, i) => (
          <div key={i} className="flex items-center gap-2 py-0.5 pl-1.5 text-sm text-fog">
            <TeamName team={id ? teamMap.get(id) : null} className="flex-1" />
            <ScoreInput className="w-10" value={d.value[i]} disabled={!ids[0] || !ids[1] || !!busy} onChange={(v) => d.set(i ? [sa, v] : [v, sb])} aria-label={tt('Счёт: {team}', { team: (id && teamMap.get(id)?.name) || '?' })} />
          </div>
        ))}
        {half && <div className="px-1.5 pb-1 text-xs text-amber-200">{tt('Введите счёт обеих команд: пока не сохранён.')}</div>}
      </div>
      <Note className="mt-2">{tt('На призы и очки этот матч не влияет.')}</Note>
    </div>
  );
}
