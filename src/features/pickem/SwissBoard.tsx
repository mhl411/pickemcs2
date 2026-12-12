import clsx from 'clsx';
import { AnimatePresence, motion } from 'framer-motion';
import { useMemo, useState } from 'react';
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
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { SWISS_BUCKETS } from '../../lib/constants';
import type { ResultBucket, SwissBucket, Team } from '../../lib/types';
import { TeamLogo } from '../../components/TeamLogo';
import { bucketOfSlotId, findTeam, placeTeam, removeTeam, type SwissSlots } from './model';

const collision: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length ? hits : rectIntersection(args);
};

const TONE = {
  gold: { text: 'text-gold', border: 'border-gold', glow: 'ring-1 ring-gold/60', bg: 'bg-gold/10', hex: '#F59E0B' },
  emerald: { text: 'text-emerald', border: 'border-emerald', glow: 'ring-1 ring-emerald/60', bg: 'bg-emerald/10', hex: '#10B981' },
  ruby: { text: 'text-ruby', border: 'border-ruby', glow: 'ring-1 ring-ruby/60', bg: 'bg-ruby/10', hex: '#EF4444' },
} as const;

export function SwissBoard({
  teams,
  slots,
  onChange,
  locked,
  results,
  onFull,
}: {
  teams: Team[];
  slots: SwissSlots;
  onChange: (s: SwissSlots) => void;
  locked: boolean;
  results: Map<string, ResultBucket>;
  onFull: (label: string) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [overBucket, setOverBucket] = useState<SwissBucket | 'pool' | null>(null);
  const byId = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );

  const place = (teamId: string, bucket: SwissBucket, index?: number) => {
    const next = placeTeam(slots, teamId, bucket, index);
    if (!next) {
      onFull(SWISS_BUCKETS.find((b) => b.key === bucket)!.label);
      return false;
    }
    onChange(next);
    return true;
  };

  const onDragStart = (e: DragStartEvent) => {
    setDragging(String(e.active.data.current?.teamId));
    setSelected(null);
  };
  const onDragEnd = (e: DragEndEvent) => {
    const teamId = e.active.data.current?.teamId as string | undefined;
    setDragging(null);
    setOverBucket(null);
    if (!teamId || !e.over) return;
    const overId = String(e.over.id);
    if (overId === 'pool') {
      onChange(removeTeam(slots, teamId));
      return;
    }
    const ref = bucketOfSlotId(overId);
    if (ref) place(teamId, ref.bucket, ref.index);
  };

  const tapSlot = (bucket: SwissBucket, index: number, occupant: string | null) => {
    if (locked) return;
    if (selected) {
      if (place(selected, bucket, index)) setSelected(null);
    } else if (occupant) {
      setSelected(occupant);
    }
  };

  const selectedAt = selected ? findTeam(slots, selected) : null;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collision}
      onDragStart={onDragStart}
      onDragOver={(e) => {
        const id = e.over ? String(e.over.id) : null;
        setOverBucket(id === 'pool' ? 'pool' : id ? (bucketOfSlotId(id)?.bucket ?? null) : null);
      }}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        setDragging(null);
        setOverBucket(null);
      }}
    >
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] xl:gap-6">
        {/* ----- Витрина 16 команд ----- */}
        <TeamPool
          teams={teams}
          slots={slots}
          locked={locked}
          selected={selected}
          dragging={dragging}
          isOver={overBucket === 'pool'}
          results={results}
          onSelect={(id) => setSelected((s) => (s === id ? null : id))}
        />

        {/* ----- Секции прогноза ----- */}
        <div className="space-y-3">
          {SWISS_BUCKETS.map((b) => {
            const tone = TONE[b.tone];
            const filled = slots[b.key].filter(Boolean).length;
            const hot = overBucket === b.key;
            return (
              <section
                key={b.key}
                className={clsx(
                  'relative rounded-md border border-l-2 bg-carbon p-3 transition-shadow duration-200 sm:p-4',
                  hot ? `${tone.border} ${tone.glow}` : 'border-line',
                )}
                style={{ borderLeftColor: tone.hex }}
                aria-label={`${b.label} — ${b.hint}`}
              >
                <header className="mb-3 flex items-center gap-3">
                  <div className={clsx('num grid h-10 min-w-16 place-items-center rounded-sm px-2 text-xl font-bold', tone.bg, tone.text)}>{b.label}</div>
                  <div className="min-w-0">
                    <div className="truncate font-display text-base font-medium uppercase tracking-wide text-white">{b.hint}</div>
                    <div className="text-xs text-mute">
                      {b.key === '3-0' && 'Пройдут этап со счётом 3-0'}
                      {b.key === 'advance' && 'Выйдут дальше с 1–2 поражениями'}
                      {b.key === '0-3' && 'Вылетят без единой победы'}
                    </div>
                  </div>
                  <div className={clsx('num ml-auto text-sm font-bold', filled === b.slots ? tone.text : 'text-mute')}>
                    {filled}/{b.slots}
                  </div>
                </header>
                <div className={clsx('grid gap-2', b.slots === 2 ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-3 2xl:grid-cols-4')}>
                  {slots[b.key].map((teamId, i) => (
                    <Slot
                      key={i}
                      id={`slot|${b.key}|${i}`}
                      team={teamId ? byId.get(teamId) ?? null : null}
                      tone={b.tone}
                      locked={locked}
                      selected={!!teamId && teamId === selected}
                      armed={!!selected && !locked}
                      result={teamId ? results.get(teamId) : undefined}
                      bucket={b.key}
                      hidden={teamId === dragging}
                      onTap={() => tapSlot(b.key, i, teamId)}
                      onRemove={() => teamId && onChange(removeTeam(slots, teamId))}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      <DragOverlay dropAnimation={{ duration: 180, easing: 'cubic-bezier(.2,.8,.2,1)' }}>
        {dragging && byId.get(dragging) ? <Ghost team={byId.get(dragging)!} /> : null}
      </DragOverlay>

      {/* ----- Панель быстрого выбора (тап) ----- */}
      <AnimatePresence>
        {selected && !locked && byId.get(selected) && (
          <motion.div
            initial={{ y: 80, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 80, opacity: 0 }}
            transition={{ type: 'spring', damping: 26, stiffness: 340 }}
            className="fixed inset-x-0 bottom-0 z-50 border-t border-gold/40 bg-carbon/98 safe-bottom shadow-2xl shadow-black"
          >
            <div className="safe-x mx-auto flex max-w-[1500px] flex-wrap items-center gap-2 pt-3">
              <div className="flex min-w-0 items-center gap-2 pr-2">
                <TeamLogo team={byId.get(selected)} size={32} />
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-white">{byId.get(selected)!.name}</div>
                  <div className="label">Куда поставить?</div>
                </div>
              </div>
              <div className="ml-auto flex flex-wrap gap-2">
                {SWISS_BUCKETS.map((b) => {
                  const full = !slots[b.key].includes(null) && selectedAt?.bucket !== b.key;
                  return (
                    <button
                      key={b.key}
                      disabled={full}
                      onClick={() => place(selected, b.key) && setSelected(null)}
                      className={clsx(
                        'h-11 whitespace-nowrap rounded-md border px-3.5 font-display text-sm transition disabled:opacity-30',
                        TONE[b.tone].border,
                        TONE[b.tone].text,
                        selectedAt?.bucket === b.key ? TONE[b.tone].bg : 'bg-ink',
                      )}
                    >
                      {b.label}
                    </button>
                  );
                })}
                {selectedAt && (
                  <button
                    onClick={() => {
                      onChange(removeTeam(slots, selected));
                      setSelected(null);
                    }}
                    className="h-11 whitespace-nowrap rounded-md border border-line bg-ink px-3 text-xs font-bold uppercase tracking-wider text-fog"
                  >
                    Убрать
                  </button>
                )}
                <button onClick={() => setSelected(null)} className="h-11 w-11 rounded-md border border-line bg-ink text-mute" aria-label="Отменить выбор">
                  ✕
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </DndContext>
  );
}

// ---------------------------------------------------------------------------

function TeamPool({
  teams,
  slots,
  locked,
  selected,
  dragging,
  isOver,
  results,
  onSelect,
}: {
  teams: Team[];
  slots: SwissSlots;
  locked: boolean;
  selected: string | null;
  dragging: string | null;
  isOver: boolean;
  results: Map<string, ResultBucket>;
  onSelect: (id: string) => void;
}) {
  const { setNodeRef } = useDroppable({ id: 'pool', disabled: locked });
  return (
    <section
      ref={setNodeRef}
      className={clsx('panel h-fit p-3 transition sm:p-4 xl:sticky xl:top-28', isOver && 'border-fog/50')}
      aria-label="Команды этапа"
    >
      <div className="mb-3 flex items-center justify-between">
        <div>
          <div className="label text-gold">Команды этапа</div>
          <div className="font-display text-lg font-medium uppercase tracking-wide text-white">{teams.length} участников</div>
        </div>
        <div className="hidden text-right text-[11px] text-mute sm:block">
          Перетащите карточку в секцию
          <br />
          или нажмите на неё для выбора
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4">
        {teams.map((t) => (
          <PoolCard
            key={t.id}
            team={t}
            at={findTeam(slots, t.id)?.bucket ?? null}
            locked={locked}
            selected={selected === t.id}
            hidden={dragging === t.id}
            result={results.get(t.id)}
            onSelect={() => onSelect(t.id)}
          />
        ))}
      </div>
    </section>
  );
}

function PoolCard({
  team,
  at,
  locked,
  selected,
  hidden,
  result,
  onSelect,
}: {
  team: Team;
  at: SwissBucket | null;
  locked: boolean;
  selected: boolean;
  hidden: boolean;
  result?: ResultBucket;
  onSelect: () => void;
}) {
  const { setNodeRef, listeners, attributes } = useDraggable({ id: `team|${team.id}|pool`, data: { teamId: team.id }, disabled: locked });
  const tone = at ? TONE[SWISS_BUCKETS.find((b) => b.key === at)!.tone] : null;
  return (
    <button
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      type="button"
      onClick={locked ? undefined : onSelect}
      aria-pressed={selected}
      aria-label={`${team.name}${at ? `, в секции ${at}` : ''}`}
      className={clsx(
        'group relative flex touch-manipulation select-none items-center gap-2.5 overflow-hidden rounded border bg-ink p-2.5 text-left transition',
        locked ? 'cursor-default' : 'cursor-grab active:cursor-grabbing',
        selected ? 'border-gold ring-1 ring-gold' : 'border-line-2 hover:border-fog/40',
        at && !selected && 'opacity-45',
        hidden && 'opacity-20',
      )}
    >
      <span className="absolute inset-y-0 left-0 w-0.5" style={{ background: team.color }} aria-hidden />
      <TeamLogo team={team} size={38} />
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-bold leading-tight text-white">{team.name}</span>
        <span className="mt-0.5 block font-mono text-[10px] font-bold tracking-widest text-mute">
          {team.tag} · {team.region}
        </span>
      </span>
      {at && tone && (
        <span className={clsx('absolute right-1.5 top-1.5 rounded px-1 font-mono text-[9px] font-bold', tone.bg, tone.text)}>
          {SWISS_BUCKETS.find((b) => b.key === at)!.label}
        </span>
      )}
      {result && !at && (
        <span className="absolute right-1.5 top-1.5 rounded bg-white/5 px-1 font-mono text-[9px] text-mute">{result === 'advance' ? '3-1/3-2' : result === 'eliminated' ? 'OUT' : result}</span>
      )}
    </button>
  );
}

function Slot({
  id,
  team,
  tone,
  locked,
  selected,
  armed,
  result,
  bucket,
  hidden,
  onTap,
  onRemove,
}: {
  id: string;
  team: Team | null;
  tone: keyof typeof TONE;
  locked: boolean;
  selected: boolean;
  armed: boolean;
  result?: ResultBucket;
  bucket: SwissBucket;
  hidden: boolean;
  onTap: () => void;
  onRemove: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled: locked });
  const t = TONE[tone];
  const verdict = team && result ? (result === bucket ? 'hit' : 'miss') : null;

  return (
    <div
      ref={setNodeRef}
      className={clsx(
        'relative h-[60px] rounded border transition',
        isOver
          ? `${t.border} ${t.bg}`
          : verdict === 'hit'
            ? 'border-emerald/70 bg-emerald/10'
            : verdict === 'miss'
              ? 'border-ruby/70 bg-ruby/10'
              : team
                ? 'border-line-2 bg-carbon-2'
                : armed
                  ? 'border-dashed border-fog/40 bg-ink/50'
                  : 'border-dashed border-line bg-ink/50',
      )}
    >
      {team && !hidden ? (
        <SlotChip
          team={team}
          locked={locked}
          selected={selected}
          toneHex={t.hex}
          verdict={verdict}
          onTap={onTap}
          onRemove={onRemove}
        />
      ) : (
        <button
          type="button"
          onClick={onTap}
          disabled={locked}
          className="flex h-full w-full items-center justify-center gap-2 rounded-md font-mono text-[11px] font-bold uppercase tracking-widest text-mute/70"
          aria-label="Пустой слот"
        >
          {locked ? '—' : <span className={clsx('text-lg leading-none', armed ? t.text : '')}>+</span>}
        </button>
      )}
    </div>
  );
}

function SlotChip({
  team,
  locked,
  selected,
  toneHex,
  verdict,
  onTap,
  onRemove,
}: {
  team: Team;
  locked: boolean;
  selected: boolean;
  toneHex: string;
  verdict: 'hit' | 'miss' | null;
  onTap: () => void;
  onRemove: () => void;
}) {
  const { setNodeRef, listeners, attributes } = useDraggable({ id: `team|${team.id}|slot`, data: { teamId: team.id }, disabled: locked });
  return (
    <motion.div
      ref={setNodeRef}
      initial={{ scale: 0.86, opacity: 0 }}
      animate={{ scale: 1, opacity: 1, boxShadow: [`0 0 0 2px ${toneHex}`, `0 0 0 0px ${toneHex}00`] }}
      transition={{ type: 'spring', damping: 18, stiffness: 380, boxShadow: { duration: 0.6 } }}
      className={clsx(
        'flex h-full items-center gap-2 rounded-md px-2',
        !locked && 'cursor-grab touch-manipulation active:cursor-grabbing',
        selected && 'ring-2 ring-gold',
      )}
      style={verdict ? undefined : { background: `linear-gradient(90deg, ${team.color}1c, transparent 60%)` }}
      {...listeners}
      {...attributes}
      onClick={onTap}
    >
      <TeamLogo team={team} size={34} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-bold leading-tight text-white">{team.name}</div>
        <div className="font-mono text-[10px] tracking-widest text-mute">{team.tag}</div>
      </div>
      {verdict === 'hit' && <span className="font-bold text-emerald" aria-label="Угадано">✓</span>}
      {verdict === 'miss' && <span className="font-bold text-ruby" aria-label="Ошибка">✕</span>}
      {!locked && !verdict && (
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-mute hover:bg-white/10 hover:text-white"
          aria-label={`Убрать ${team.name}`}
        >
          ×
        </button>
      )}
    </motion.div>
  );
}

function Ghost({ team }: { team: Team }) {
  return (
    <div className="flex w-56 rotate-2 items-center gap-2.5 rounded-md border border-gold bg-carbon-2 p-2.5 shadow-2xl shadow-black/70">
      <TeamLogo team={team} size={38} />
      <div className="min-w-0">
        <div className="truncate text-sm font-bold text-white">{team.name}</div>
        <div className="font-mono text-[10px] tracking-widest text-gold">{team.tag}</div>
      </div>
    </div>
  );
}
