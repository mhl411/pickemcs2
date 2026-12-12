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
import { ROUND_LABEL } from '../../lib/constants';
import { TeamLogo } from '../../components/TeamLogo';
import { matchTeams, setWinner, type PlayoffPicks } from './model';

const ROW = 54;
const GAP = 6;
const PAIR = ROW * 2 + GAP;
const HEIGHT = 4 * PAIR + 3 * 28;
const COL_W = 236;
const LINK_W = 44;

const collision: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length ? hits : rectIntersection(args);
};

/** Центр k-й (с 1) группы из n по высоте сетки */
const centerOf = (k: number, n: number) => ((2 * k - 1) / (2 * n)) * HEIGHT;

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

  const byRound = useMemo(() => {
    const r: Record<1 | 2 | 3, PlayoffMatch[]> = { 1: [], 2: [], 3: [] };
    for (const m of [...matches].sort((a, b) => a.slot - b.slot)) r[m.round].push(m);
    return r;
  }, [matches]);

  const final = byRound[3][0];
  const qfReady = byRound[1].every((m) => m.team_a && m.team_b);
  const resultsKnown = matches.some((m) => m.winner);

  const choose = (matchId: string, teamId: string) => {
    if (locked) return;
    onChange(setWinner(matches, picks, matchId, picks[matchId] === teamId ? null : teamId));
  };

  if (!final || byRound[1].length !== 4) return null;

  /** Строка команды внутри матча (кликабельна и перетаскиваема как победитель этого матча) */
  const row = (match: PlayoffMatch, teamId: string | null, slotKey: string, dropFor?: PlayoffMatch) => (
    <TeamRow
      key={slotKey}
      dropId={dropFor ? `win|${dropFor.id}` : undefined}
      match={match}
      team={teamId ? teams.get(teamId) ?? null : null}
      picked={!!teamId && picks[match.id] === teamId}
      eliminated={!!teamId && !!picks[match.id] && picks[match.id] !== teamId}
      actual={match.winner ? (match.winner === teamId ? 'win' : 'loss') : null}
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
        if (target !== d.matchId) {
          onReject('Победитель переносится только в слот своей пары');
          return;
        }
        onChange(setWinner(matches, picks, d.matchId, d.teamId));
      }}
    >
      {!qfReady && (
        <div className="mb-4 rounded-md border border-gold/30 bg-gold/5 px-4 py-3 text-sm text-amber-100">
          Пары четвертьфиналов определятся после Stage 2 — сетка откроется, когда администратор зафиксирует участников.
        </div>
      )}
      <div className="no-scrollbar -mx-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
        <div className="relative mx-auto flex w-fit" style={{ minWidth: COL_W * 4 + LINK_W * 3 }}>
          {/* QF */}
          <Column title={ROUND_LABEL[1]}>
            {byRound[1].map((m, i) => (
              <Pair key={m.id} top={centerOf(i + 1, 4)}>
                {row(m, m.team_a, 'a')}
                {row(m, m.team_b, 'b')}
              </Pair>
            ))}
          </Column>
          <Links from={4} to={2} active={byRound[1].map((m) => !!picks[m.id])} />

          {/* SF: строки = слоты победителей QF */}
          <Column title={ROUND_LABEL[2]}>
            {byRound[2].map((m, i) => {
              const [a, b] = matchTeams(matches, picks, m);
              const feeders = byRound[1].filter((q) => Math.ceil(q.slot / 2) === m.slot);
              return (
                <Pair key={m.id} top={centerOf(i + 1, 2)}>
                  {row(m, a, 'a', feeders[0])}
                  {row(m, b, 'b', feeders[1])}
                </Pair>
              );
            })}
          </Column>
          <Links from={2} to={1} active={byRound[2].map((m) => !!picks[m.id])} />

          {/* Финал: строки = слоты победителей SF */}
          <Column title={ROUND_LABEL[3]}>
            {(() => {
              const [a, b] = matchTeams(matches, picks, final);
              return (
                <Pair top={centerOf(1, 1)} grand>
                  {row(final, a, 'a', byRound[2][0])}
                  {row(final, b, 'b', byRound[2][1])}
                </Pair>
              );
            })()}
          </Column>
          <Links from={1} to={1} active={[!!picks[final.id]]} />

          {/* Чемпион */}
          <Column title="Major Champion">
            <Champion
              team={picks[final.id] ? teams.get(picks[final.id]) ?? null : null}
              dropId={`win|${final.id}`}
              locked={locked}
              actual={final.winner ? (final.winner === picks[final.id] ? 'win' : 'loss') : null}
              onClear={() => choose(final.id, picks[final.id])}
            />
          </Column>
        </div>
      </div>
      <p className="mt-3 text-xs text-mute">
        Перетащите команду в слот справа от её пары или нажмите на неё. Изменение раннего раунда автоматически сбрасывает зависящие от него
        выборы.
        {resultsKnown && ' Зелёным отмечены угаданные исходы, красным — ошибки.'}
      </p>

      <DragOverlay dropAnimation={{ duration: 160, easing: 'ease-out' }}>
        {drag && teams.get(drag.teamId) ? (
          <div className="flex w-56 rotate-2 items-center gap-2 rounded-md border border-gold bg-carbon-2 px-2.5 py-2 shadow-2xl shadow-black/70">
            <TeamLogo team={teams.get(drag.teamId)} size={32} />
            <span className="truncate text-sm font-bold text-white">{teams.get(drag.teamId)!.name}</span>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

function Column({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="shrink-0" style={{ width: COL_W }}>
      <div className="mb-3 whitespace-nowrap text-center font-display text-[13px] font-medium uppercase leading-4 tracking-[0.14em] text-mute">{title}</div>
      <div className="relative" style={{ height: HEIGHT }}>
        {children}
      </div>
    </div>
  );
}

function Pair({ top, children, grand }: { top: number; children: ReactNode; grand?: boolean }) {
  return (
    <div
      className={clsx('absolute inset-x-0 flex flex-col rounded-md', grand && 'rounded-lg p-1 ring-1 ring-gold/40')}
      style={{ top: top - PAIR / 2 - (grand ? 4 : 0), gap: GAP }}
    >
      {children}
    </div>
  );
}

function Links({ from, to, active }: { from: number; to: number; active: boolean[] }) {
  const paths: { d: string; on: boolean }[] = [];
  for (let k = 1; k <= from; k++) {
    const y1 = centerOf(k, from);
    let y2: number;
    if (from === to) y2 = centerOf(k, to);
    else {
      const pairCenter = centerOf(Math.ceil(k / 2), to);
      y2 = pairCenter + (k % 2 === 1 ? -1 : 1) * (ROW / 2 + GAP / 2);
    }
    const mid = LINK_W / 2;
    paths.push({ d: `M0 ${y1} H${mid} V${y2} H${LINK_W}`, on: active[k - 1] });
  }
  return (
    <svg className="shrink-0" width={LINK_W} height={HEIGHT + 28} aria-hidden style={{ marginTop: 0 }}>
      <g transform="translate(0 28)">
        {paths.map((p, i) => (
          <path
            key={i}
            d={p.d}
            fill="none"
            stroke={p.on ? '#F59E0B' : '#2A3446'}
            strokeWidth={p.on ? 2 : 1.5}
            style={{ transition: 'stroke .3s' }}
          />
        ))}
      </g>
    </svg>
  );
}

function TeamRow({
  match,
  team,
  picked,
  eliminated,
  actual,
  locked,
  dragging,
  dropId,
  onPick,
}: {
  match: PlayoffMatch;
  team: Team | null;
  picked: boolean;
  eliminated: boolean;
  actual: 'win' | 'loss' | null;
  locked: boolean;
  dragging: boolean;
  dropId?: string;
  onPick: () => void;
}) {
  const drop = useDroppable({ id: dropId ?? `none|${match.id}|${team?.id}`, disabled: !dropId || locked });
  const drag = useDraggable({
    id: `pteam|${match.id}|${team?.id ?? 'empty'}`,
    data: { teamId: team?.id, matchId: match.id },
    disabled: !team || locked,
  });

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
          layout
          initial={{ opacity: 0, x: -8 }}
          animate={{ opacity: dragging ? 0.3 : eliminated ? 0.4 : 1, x: 0 }}
          className={clsx(
            'flex h-full w-full touch-manipulation items-center gap-2 rounded border px-2.5 text-left transition-colors',
            !locked && 'cursor-grab active:cursor-grabbing',
            drop.isOver ? 'border-gold bg-gold/15' : picked ? 'border-gold/70 bg-gold/10' : 'border-line-2 bg-carbon-2 hover:border-fog/40',
            actual === 'win' && picked && 'border-emerald bg-emerald/10',
            actual === 'loss' && picked && 'border-ruby bg-ruby/10',
          )}
          aria-pressed={picked}
          aria-label={`${team.name}${picked ? ' — выбран победителем' : ''}`}
        >
          <span className="h-7 w-1 shrink-0 rounded-full" style={{ background: team.color }} />
          <TeamLogo team={team} size={30} />
          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-white">{team.name}</span>
          {picked && !actual && <span className="text-[10px] font-bold tracking-[0.1em] text-gold">PICK</span>}
          {picked && actual === 'win' && <span className="text-[10px] font-bold tracking-[0.1em] text-emerald">✓ HIT</span>}
          {picked && actual === 'loss' && <span className="text-[10px] font-bold tracking-[0.1em] text-ruby">✕ MISS</span>}
        </motion.button>
      ) : (
        <div
          className={clsx(
            'flex h-full items-center justify-center rounded-md border border-dashed font-mono text-[10px] uppercase tracking-widest',
            drop.isOver ? 'border-gold bg-gold/10 text-gold' : 'border-line text-mute/60',
          )}
        >
          {dropId ? 'Победитель пары' : 'TBD'}
        </div>
      )}
    </div>
  );
}

function Champion({
  team,
  dropId,
  locked,
  actual,
  onClear,
}: {
  team: Team | null;
  dropId: string;
  locked: boolean;
  actual: 'win' | 'loss' | null;
  onClear: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: dropId, disabled: locked });
  return (
    <div className="absolute inset-x-0" style={{ top: centerOf(1, 1) - 90 }}>
      <div
        ref={setNodeRef}
        className={clsx(
          'relative flex h-[180px] flex-col items-center justify-center gap-2 overflow-hidden rounded-lg border-2 text-center transition',
          isOver ? 'border-gold bg-gold/15' : team ? 'border-gold/70' : 'border-dashed border-gold/30',
          actual === 'win' && 'border-emerald',
          actual === 'loss' && 'border-ruby',
        )}
        style={team ? { background: `radial-gradient(circle at 50% 30%, ${team.color}33, transparent 70%)` } : undefined}
      >
        <svg viewBox="0 0 24 24" className="h-6 w-6 text-gold" fill="currentColor" aria-hidden>
          <path d="M6 3h12v3a6 6 0 0 1-4 5.7V14h2v2H8v-2h2v-2.3A6 6 0 0 1 6 6Zm-3 1h2v2a3 3 0 0 0 1 2.2A5 5 0 0 1 3 6Zm16 0h2v2a5 5 0 0 1-3 2.2A3 3 0 0 0 19 6ZM7 18h10v3H7Z" />
        </svg>
        {team ? (
          <motion.div key={team.id} initial={{ scale: 0.7, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', damping: 14 }}>
            <TeamLogo team={team} size={64} className="mx-auto" />
            <div className="mt-1 font-display text-xl font-semibold uppercase tracking-wide text-white">{team.name}</div>
            {!locked && (
              <button onClick={onClear} className="mt-1 text-[11px] text-mute underline-offset-2 hover:underline">
                сбросить
              </button>
            )}
          </motion.div>
        ) : (
          <div className="px-4 text-[11px] font-bold uppercase tracking-[0.12em] text-gold/70">Перетащите победителя Grand Final</div>
        )}
      </div>
    </div>
  );
}
