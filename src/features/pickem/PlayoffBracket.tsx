import clsx from 'clsx';
import { motion } from 'framer-motion';
import { useMemo, useState, type ReactNode } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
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
import { roundLabel } from '../../lib/constants';
import { TeamLogo } from '../../components/TeamLogo';
import { matchTeams, setWinner, type PlayoffPicks } from './model';

/*
 * Олимпийская сетка любой глубины (4 / 8 / 16 команд): пары слева, победители переносятся вправо до чемпиона.
 * Карточки показывают счёт серии; неопределившиеся участники — «? Неизвестно».
 * Строки следующего раунда — это слоты победителей пар предыдущего.
 */

const ROW = 40;
const GAP = 4;
const PAIR = ROW * 2 + GAP;
const PAIR_GAP = 14;
const COL_W = 210;
const LINK_W = 34;
const HEAD = 26;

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
  onReject,
}: {
  matches: PlayoffMatch[];
  teams: Map<string, Team>;
  picks: PlayoffPicks;
  onChange: (p: PlayoffPicks) => void;
  locked: boolean;
  onReject: (msg: string) => void;
}) {
  const [drag, setDrag] = useState<{ teamId: string; matchId: string } | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );

  const rounds = useMemo(() => {
    const total = Math.max(0, ...matches.map((m) => m.round));
    return Array.from({ length: total }, (_, i) => matches.filter((m) => m.round === i + 1).sort((a, b) => a.slot - b.slot));
  }, [matches]);
  const total = rounds.length;
  const firstPairs = rounds[0]?.length ?? 0;
  const height = firstPairs * PAIR + Math.max(0, firstPairs - 1) * PAIR_GAP;
  const centerOf = (k: number, n: number) => ((2 * k - 1) / (2 * n)) * height;

  if (!total) return null;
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
      actual={match.winner && teamId && picks[match.id] === teamId ? (match.winner === teamId ? 'win' : 'loss') : null}
      realWinner={!!match.winner && match.winner === teamId}
      locked={locked}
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
        if (target !== d.matchId) return onReject('Победитель переносится только в слот своей пары');
        onChange(setWinner(matches, picks, d.matchId, d.teamId));
      }}
    >
      {!firstReady && (
        <div className="mb-3 rounded border border-[#6b5236] bg-[#2a1e16] px-3 py-2 text-xs text-[#e8d5b5]">
          Пары первого раунда определятся после предыдущего этапа — пока участники отмечены как «? Неизвестно».
        </div>
      )}
      <div className="no-scrollbar -mx-3 overflow-x-auto px-3 pb-1">
        <div className="relative mx-auto flex w-fit" style={{ minWidth: COL_W * (total + 1) + LINK_W * total }}>
          {rounds.map((list, ri) => (
            <div key={ri} className="flex">
              <Column title={roundLabel(ri + 1, total)} height={height}>
                {list.map((m, i) => {
                  const [a, b] = matchTeams(matches, picks, m);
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
          <Column title="Чемпион" height={height}>
            <Champion
              top={centerOf(1, 1)}
              team={picks[final.id] ? teams.get(picks[final.id]) ?? null : null}
              dropId={`win|${final.id}`}
              locked={locked}
              actual={final.winner ? (final.winner === picks[final.id] ? 'win' : 'loss') : null}
              onClear={() => choose(final.id, picks[final.id])}
            />
          </Column>
        </div>
      </div>
      <p className="mt-2 truncate text-[11px] text-mute">Перетащите команду в слот справа от пары или нажмите на неё · смена раннего раунда сбрасывает зависимые выборы</p>

      <DragOverlay dropAnimation={{ duration: 160, easing: 'ease-out' }}>
        {drag && teams.get(drag.teamId) ? (
          <div className="flex w-52 items-center gap-2 rounded border border-gold bg-[#3a2a1f] px-2.5 py-2 shadow-2xl shadow-black/70">
            <TeamLogo team={teams.get(drag.teamId)} size={26} />
            <span className="truncate text-sm font-bold text-white">{teams.get(drag.teamId)!.name}</span>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

function Column({ title, height, children }: { title: string; height: number; children: ReactNode }) {
  return (
    <div className="shrink-0" style={{ width: COL_W }}>
      <div className="whitespace-nowrap text-center font-display text-[12px] leading-4 text-[#c9a36b]" style={{ height: HEAD - 10, marginBottom: 10 }}>
        {title}
      </div>
      <div className="relative" style={{ height }}>
        {children}
      </div>
    </div>
  );
}

function Pair({ top, children, final }: { top: number; children: ReactNode; final?: boolean }) {
  return (
    <div className={clsx('absolute inset-x-0 flex flex-col', final && 'rounded ring-1 ring-gold/40')} style={{ top: top - PAIR / 2, gap: GAP }}>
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
          <path key={i} d={p.d} fill="none" stroke={p.on ? '#F59E0B' : '#5a4330'} strokeWidth={p.on ? 2 : 1.5} style={{ transition: 'stroke .3s' }} />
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
  dragging: boolean;
  dropId?: string;
  onPick: () => void;
}) {
  const drop = useDroppable({ id: dropId ?? `none|${match.id}|${team?.id}`, disabled: !dropId || locked });
  const drag = useDraggable({ id: `pteam|${match.id}|${team?.id ?? 'empty'}`, data: { teamId: team?.id, matchId: match.id }, disabled: !team || locked });

  return (
    <div ref={drop.setNodeRef} style={{ height: ROW }} className="relative">
      {team ? (
        <motion.button
          ref={drag.setNodeRef}
          {...drag.listeners}
          {...drag.attributes}
          type="button"
          onClick={onPick}
          disabled={locked}
          initial={{ opacity: 0, x: -6 }}
          animate={{ opacity: dragging ? 0.3 : eliminated ? 0.45 : 1, x: 0 }}
          className={clsx(
            'flex h-full w-full touch-manipulation items-center gap-2 rounded border border-dashed px-2 text-left transition-colors',
            !locked && 'cursor-grab active:cursor-grabbing',
            drop.isOver ? 'border-solid border-gold bg-gold/15' : picked ? 'border-solid border-gold/80 bg-gold/10' : 'border-[#6b5236] bg-[#2a1e16] hover:border-[#c9a36b]',
            actual === 'win' && 'border-solid border-emerald bg-emerald/10',
            actual === 'loss' && 'border-solid border-ruby bg-ruby/10',
          )}
          aria-pressed={picked}
          aria-label={`${team.name}${picked ? ' — ваш выбор' : ''}`}
        >
          <TeamLogo team={team} size={24} />
          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-white">{team.name}</span>
          {actual === 'win' && <span className="text-[10px] font-bold text-emerald">✓</span>}
          {actual === 'loss' && <span className="text-[10px] font-bold text-ruby">✕</span>}
          {picked && !actual && <span className="text-[9px] font-bold tracking-[0.1em] text-gold">PICK</span>}
          {score != null && <span className={clsx('num w-4 text-right text-sm font-bold', realWinner ? 'text-emerald' : 'text-ruby')}>{score}</span>}
        </motion.button>
      ) : (
        <div className={clsx('flex h-full items-center gap-2 rounded border border-dashed px-2 text-[13px]', drop.isOver ? 'border-gold bg-gold/10 text-gold' : 'border-[#6b5236] text-[#b89a7a]')}>
          <span className="grid h-6 w-6 place-items-center font-display text-base">?</span>
          Неизвестно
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
  return (
    <div className="absolute inset-x-0" style={{ top: top - 60 }}>
      <div
        ref={setNodeRef}
        className={clsx(
          'flex h-[120px] flex-col items-center justify-center gap-1 rounded border-2 border-dashed text-center transition',
          isOver ? 'border-gold bg-gold/15' : team ? 'border-solid border-gold/80 bg-[#2a1e16]' : 'border-[#6b5236]',
          actual === 'win' && 'border-emerald',
          actual === 'loss' && 'border-ruby',
        )}
      >
        {team ? (
          <motion.div key={team.id} initial={{ scale: 0.7, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', damping: 14 }}>
            <TeamLogo team={team} size={46} className="mx-auto" />
            <div className="mt-1 font-display text-base text-white">{team.name}</div>
            {!locked && (
              <button onClick={onClear} className="text-[11px] text-mute underline-offset-2 hover:underline">
                сбросить
              </button>
            )}
          </motion.div>
        ) : (
          <>
            <span className="font-display text-2xl text-[#c9a36b]">?</span>
            <span className="px-3 text-[11px] text-[#b89a7a]">Неизвестно — перетащите победителя финала</span>
          </>
        )}
      </div>
    </div>
  );
}
