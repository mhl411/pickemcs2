import clsx from 'clsx';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
} from '@dnd-kit/core';
import type { PlayoffMatch, Team } from '../../lib/types';
import { roundLabel, shortRound } from '../../lib/constants';
import { TeamLogo } from '../../components/TeamLogo';
import { Glyph } from '../../components/icons';
import { matchTeams, setWinner, type PlayoffPicks } from './model';
import { playoffLosers, playoffState } from './live';
import { t as tt } from '../../i18n';

/*
 * Олимпийская сетка любой глубины (4 / 8 / 16 команд): пары слева, победители переносятся вправо до чемпиона.
 * Карточки показывают счёт серии; неопределившиеся участники — «Неизвестно».
 * Строки следующего раунда — это слоты победителей пар предыдущего.
 */

type Metrics = { ROW: number; GAP: number; PAIR: number; PAIR_GAP: number; COL_W: number; LINK_W: number; HEAD: number; compact: boolean; logo: boolean };

const DESKTOP: Metrics = { ROW: 40, GAP: 4, PAIR: 84, PAIR_GAP: 14, COL_W: 210, LINK_W: 34, HEAD: 26, compact: false, logo: true };

/** ПК: колонки делят ширину доски; на 8 и более пар первого раунда строки ниже, чтобы сетка умещалась по высоте */
function deskMetrics(width: number, rounds: number, firstPairs: number): Metrics {
  const LINK_W = 28;
  const ROW = firstPairs >= 8 ? 29 : 44;
  const GAP = 3;
  const COL_W = Math.min(260, Math.max(132, Math.floor((width - LINK_W * rounds) / (rounds + 1))));
  return { ...DESKTOP, ROW, GAP, PAIR: ROW * 2 + GAP, PAIR_GAP: firstPairs >= 8 ? 6 : 20, COL_W, LINK_W };
}

/** Телефон: колонки QF → SF → Финал → Чемпион делят ширину экрана без горизонтального скролла */
function phoneMetrics(width: number, rounds: number): Metrics {
  const LINK_W = 8;
  const COL_W = Math.max(54, Math.floor((width - LINK_W * rounds) / (rounds + 1)));
  const ROW = 28;
  const GAP = 3;
  return { ROW, GAP, PAIR: ROW * 2 + GAP, PAIR_GAP: 6, COL_W, LINK_W, HEAD: 18, compact: true, logo: COL_W >= 72 };
}

const MCtx = createContext<Metrics>(DESKTOP);
const useM = () => useContext(MCtx);

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

const collision: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length ? hits : rectIntersection(args);
};

export function PlayoffBracket({
  matches,
  teams,
  picks,
  onChange,
  locked,
  lockedNote,
  onReject,
  compact,
  results,
}: {
  /** турнирная таблица: вместо прогноза показываем настоящих победителей, без подсказок по выбору */
  results?: boolean;
  /** телефон: сетка ужимается по ширине экрана */
  compact?: boolean;
  matches: PlayoffMatch[];
  teams: Map<string, Team>;
  picks: PlayoffPicks;
  onChange: (p: PlayoffPicks) => void;
  locked: boolean;
  lockedNote?: string;
  onReject: (msg: string) => void;
}) {
  const [drag, setDrag] = useState<{ teamId: string; matchId: string } | null>(null);
  const [boxRef, boxW] = useWidth<HTMLDivElement>();
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
  );

  const rounds = useMemo(() => {
    const total = Math.max(0, ...matches.map((m) => m.round));
    return Array.from({ length: total }, (_, i) => matches.filter((m) => m.round === i + 1).sort((a, b) => a.slot - b.slot));
  }, [matches]);
  const losers = useMemo(() => playoffLosers(matches), [matches]);
  const actualOf = (m: PlayoffMatch): 'win' | 'loss' | null => {
    const pick = picks[m.id];
    const s = pick && locked ? playoffState(pick, m, losers) : null;
    return s === 'hit' ? 'win' : s === 'miss' ? 'loss' : null;
  };
  const total = rounds.length;
  const firstPairs = rounds[0]?.length ?? 0;
  const M = compact ? phoneMetrics(boxW || 330, total) : deskMetrics(boxW || 960, total, firstPairs);
  const { PAIR, PAIR_GAP, COL_W, LINK_W } = M;
  const height = firstPairs * PAIR + Math.max(0, firstPairs - 1) * PAIR_GAP;
  const centerOf = (k: number, n: number) => ((2 * k - 1) / (2 * n)) * height;

  if (!total) return <div ref={boxRef} />;
  const final = rounds[total - 1][0];
  const firstReady = rounds[0].every((m) => m.team_a && m.team_b);

  const choose = (matchId: string, teamId: string) => {
    if (locked) return;
    onChange(setWinner(matches, picks, matchId, picks[matchId] === teamId ? null : teamId));
  };

  const row = (match: PlayoffMatch, teamId: string | null, side: 'a' | 'b', dropFor?: PlayoffMatch) => (
    <TeamRow
      key={side}
      dropId={dropFor ? `win|${dropFor.id}` : undefined}
      match={match}
      team={teamId ? teams.get(teamId) ?? null : null}
      score={match.team_a && match.team_b && (teamId === match.team_a || teamId === match.team_b) ? (teamId === match.team_a ? match.score_a : match.score_b) : null}
      picked={!!teamId && picks[match.id] === teamId}
      eliminated={!!teamId && !!picks[match.id] && picks[match.id] !== teamId}
      actual={teamId && picks[match.id] === teamId ? actualOf(match) : null}
      realWinner={!!match.winner && match.winner === teamId}
      locked={locked}
      results={results}
      dragging={drag?.teamId === teamId && drag?.matchId === match.id}
      onPick={() => teamId && choose(match.id, teamId)}
    />
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collision}
      onDragStart={(e) => setDrag({ teamId: e.active.data.current?.teamId, matchId: e.active.data.current?.matchId })}
      onDragCancel={() => setDrag(null)}
      onDragEnd={(e) => {
        const d = drag;
        setDrag(null);
        if (!d || !e.over) return;
        const [kind, target] = String(e.over.id).split('|');
        if (kind !== 'win') return;
        if (target !== d.matchId) return onReject(tt('Победитель переносится только в слот своей пары'));
        onChange(setWinner(matches, picks, d.matchId, d.teamId));
      }}
    >
      <MCtx.Provider value={M}>
      <div className={clsx(compact && 'flex h-full min-h-0 flex-col')}>
      {!firstReady && (
        <div className={clsx('text-sky', compact ? 'mb-2 shrink-0 text-[12px] leading-snug' : 'mb-4 text-[13px]')}>{(locked && lockedNote) || tt('Пары плей-офф ещё не определены')}</div>
      )}
      <div ref={boxRef} className={clsx(compact ? 'min-h-0 flex-1 overflow-y-auto overscroll-contain' : 'no-scrollbar overflow-x-auto pb-1')}>
        <div className="relative mx-auto flex w-fit" style={{ minWidth: COL_W * (total + 1) + LINK_W * total }}>
          {rounds.map((list, ri) => (
            <div key={ri} className="flex">
              <Column title={compact ? shortRound(ri + 1, total) : roundLabel(ri + 1, total)} height={height}>
                {list.map((m, i) => {
                  let [a, b] = matchTeams(matches, picks, m);
                  // страховка меняет один матч закрытой сетки: новой команды может не быть среди своих победителей прошлого раунда
                  const pick = locked ? picks[m.id] : undefined;
                  if (pick && pick !== a && pick !== b) {
                    if (pick === m.team_b) b = pick;
                    else a = pick;
                  }
                  const feeders = ri > 0 ? rounds[ri - 1].filter((q) => Math.ceil(q.slot / 2) === m.slot) : [];
                  return (
                    <Pair key={m.id} top={centerOf(i + 1, list.length)} final={ri === total - 1}>
                      {row(m, a, 'a', feeders[0])}
                      {row(m, b, 'b', feeders[1])}
                    </Pair>
                  );
                })}
              </Column>
              <Links n={list.length} next={ri === total - 1 ? 1 : list.length / 2} height={height} centerOf={centerOf} active={list.map((m) => !!picks[m.id])} toChampion={ri === total - 1} />
            </div>
          ))}
          <Column title={tt('Чемпион')} height={height}>
            <Champion
              top={centerOf(1, 1)}
              team={picks[final.id] ? teams.get(picks[final.id]) ?? null : null}
              dropId={`win|${final.id}`}
              locked={locked}
              actual={actualOf(final)}
              onClear={() => choose(final.id, picks[final.id])}
            />
          </Column>
        </div>
      </div>
      {!results && (firstReady || !locked) && <p className={clsx('text-mute', compact ? 'mt-1.5 shrink-0 truncate text-[12px]' : 'mt-4 text-[13px]')}>
        {locked && lockedNote ? lockedNote : compact ? (locked ? tt('Этап закрыт · рамка: зелёная — угадано, красная — мимо') : tt('Тап по команде — она проходит дальше')) : locked ? tt('Этап закрыт — сетка только для просмотра.') : tt('Нажми на победителя пары или перетащи его вправо. Смена раннего раунда сбрасывает зависимые выборы.')}
      </p>}
      </div>
      </MCtx.Provider>

      <DragOverlay dropAnimation={{ duration: 160, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }}>
        {drag && teams.get(drag.teamId) ? (
          <div className="flex w-52 items-center gap-2 rounded-sm border border-gold bg-carbon-2 px-2.5 py-2 shadow-lg shadow-black/60">
            <TeamLogo team={teams.get(drag.teamId)} size={26} />
            <span className="truncate text-sm font-bold text-white">{teams.get(drag.teamId)!.name}</span>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

function Column({ title, height, children }: { title: string; height: number; children: ReactNode }) {
  const { COL_W, HEAD, compact } = useM();
  return (
    <div className="shrink-0" style={{ width: COL_W }}>
      <div className={clsx('whitespace-nowrap text-center font-display font-medium leading-4 text-fog', compact ? 'text-[11px]' : 'text-[13px]')} style={{ height: HEAD - (compact ? 4 : 10), marginBottom: compact ? 4 : 10 }}>
        {title}
      </div>
      <div className="relative" style={{ height }}>
        {children}
      </div>
    </div>
  );
}

function Pair({ top, children, final }: { top: number; children: ReactNode; final?: boolean }) {
  const { PAIR, GAP } = useM();
  return (
    <div className={clsx('absolute inset-x-0 flex flex-col', final && 'rounded-sm ring-1 ring-gold/40 ring-offset-2 ring-offset-carbon')} style={{ top: top - PAIR / 2, gap: GAP }}>
      {children}
    </div>
  );
}

function Links({
  n,
  next,
  height,
  centerOf,
  active,
  toChampion,
}: {
  n: number;
  next: number;
  height: number;
  centerOf: (k: number, n: number) => number;
  active: boolean[];
  toChampion: boolean;
}) {
  const { LINK_W, ROW, GAP, HEAD } = useM();
  const mid = LINK_W / 2;
  const paths = Array.from({ length: n }, (_, i) => {
    const k = i + 1;
    const y1 = centerOf(k, n);
    const y2 = toChampion ? centerOf(1, 1) : centerOf(Math.ceil(k / 2), next) + (k % 2 === 1 ? -1 : 1) * (ROW / 2 + GAP / 2);
    return { d: `M0 ${y1} H${mid} V${y2} H${LINK_W}`, on: active[i] };
  });
  return (
    <svg className="shrink-0" width={LINK_W} height={height + HEAD} aria-hidden>
      <g transform={`translate(0 ${HEAD})`}>
        {paths.map((p, i) => (
          <path key={i} d={p.d} fill="none" stroke={p.on ? 'var(--color-gold)' : 'var(--color-line-2)'} strokeWidth={p.on ? 2 : 1.5} style={{ transition: 'stroke 150ms ease' }} />
        ))}
      </g>
    </svg>
  );
}

function TeamRow({
  match,
  team,
  score,
  picked,
  eliminated,
  actual,
  realWinner,
  locked,
  results,
  dragging,
  dropId,
  onPick,
}: {
  match: PlayoffMatch;
  team: Team | null;
  score: number | null;
  picked: boolean;
  eliminated: boolean;
  actual: 'win' | 'loss' | null;
  realWinner: boolean;
  locked: boolean;
  results?: boolean;
  dragging: boolean;
  dropId?: string;
  onPick: () => void;
}) {
  const { ROW, compact, logo } = useM();
  const drop = useDroppable({ id: dropId ?? `none|${match.id}|${team?.id}`, disabled: !dropId || locked });
  const drag = useDraggable({ id: `pteam|${match.id}|${team?.id ?? 'empty'}`, data: { teamId: team?.id, matchId: match.id }, disabled: !team || locked });

  return (
    <div ref={drop.setNodeRef} style={{ height: ROW }} className="relative">
      {team ? (
        <button
          ref={drag.setNodeRef}
          {...drag.listeners}
          type="button"
          onClick={onPick}
          aria-disabled={locked}
          className={clsx(
            'press flex h-full w-full touch-manipulation select-none items-center rounded-sm border text-left',
            compact ? 'gap-1 px-1' : 'gap-2 px-2',
            locked ? 'cursor-default' : 'cursor-grab active:cursor-grabbing',
            dragging ? 'opacity-30' : eliminated && !actual && 'opacity-55',
            drop.isOver ? 'border-gold bg-gold/15' : picked ? 'border-gold/80 bg-gold/10' : clsx('border-line bg-carbon-2', !locked && 'hover:border-line-2 hover:bg-steel'),
            actual === 'win' && '!border-emerald !bg-emerald/10',
            actual === 'loss' && '!border-ruby !bg-ruby/10',
          )}
          tabIndex={results ? -1 : undefined}
          aria-pressed={results ? undefined : picked}
          aria-label={`${team.name}${picked && !results ? tt(' — ваш выбор') : ''}`}
        >
          {logo && <TeamLogo team={team} size={compact ? 18 : 24} />}
          {compact ? (
            <span className={clsx('min-w-0 flex-1 truncate font-mono text-[11px] font-bold', picked ? 'text-gold' : 'text-white')}>{team.tag}</span>
          ) : (
            <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-white">{team.name}</span>
          )}
          {!compact && (actual || picked) && (
            <Glyph name={actual === 'loss' ? 'close' : 'check'} className={clsx('h-3.5 w-3.5 shrink-0', actual === 'win' ? 'text-emerald' : actual === 'loss' ? 'text-ruby' : 'text-gold')} />
          )}
          {score != null && <span className={clsx('num text-right font-bold', compact ? 'w-3 text-[11px]' : 'w-4 text-sm', realWinner ? 'text-white' : 'text-mute')}>{score}</span>}
        </button>
      ) : (
        <div
          className={clsx(
            'flex h-full items-center rounded-sm border border-dashed transition-colors duration-150',
            compact ? 'gap-1 px-1.5 text-[11px]' : 'gap-2 px-2.5 text-[13px]',
            drop.isOver ? 'border-solid border-gold bg-gold/10 text-gold' : 'border-line-2 text-mute',
          )}
        >
          <span className="truncate">{match.round === 1 ? (compact ? tt('неизв.') : tt('Неизвестно')) : compact ? '' : tt('Победитель')}</span>
        </div>
      )}
    </div>
  );
}

function Champion({
  top,
  team,
  dropId,
  locked,
  actual,
  onClear,
}: {
  top: number;
  team: Team | null;
  dropId: string;
  locked: boolean;
  actual: 'win' | 'loss' | null;
  onClear: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: dropId, disabled: locked });
  const { compact } = useM();
  const h = compact ? 72 : 120;
  return (
    <div className="absolute inset-x-0" style={{ top: top - h / 2 }}>
      <div
        ref={setNodeRef}
        style={{ height: h }}
        className={clsx(
          'flex flex-col items-center justify-center gap-1 rounded-md border text-center transition-colors duration-150',
          isOver ? 'border-gold bg-gold/15' : team ? 'border-gold bg-gold/[0.08]' : 'border-dashed border-line-2',
          actual === 'win' && '!border-emerald !bg-emerald/10',
          actual === 'loss' && '!border-ruby !bg-ruby/10',
        )}
      >
        {team ? (
          <div key={team.id} className="slot-in min-w-0 max-w-full">
            <TeamLogo team={team} size={compact ? 28 : 46} className="mx-auto" />
            <div className={clsx('mt-1 font-display text-white', compact ? 'truncate px-1 text-[12px]' : 'text-base')}>{compact ? team.tag : team.name}</div>
            {!locked && (
              <button onClick={onClear} className="text-[11px] text-mute underline-offset-2 hover:underline">{tt('сбросить')}</button>
            )}
          </div>
        ) : (
          <>
            <Trophy className={clsx('text-mute', compact ? 'h-6 w-6' : 'h-9 w-9')} />
            {!compact && <span className="px-3 text-[12px] leading-snug text-mute">{tt('Победитель финала')}</span>}
          </>
        )}
      </div>
    </div>
  );
}

function Trophy({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
      <path d="M7 4h10v5a5 5 0 0 1-10 0V4ZM7 6H4v1.5A3.5 3.5 0 0 0 7.5 11M17 6h3v1.5A3.5 3.5 0 0 1 16.5 11M12 14v3M8.5 20h7M10 17h4l.5 3h-5z" />
    </svg>
  );
}
