import clsx from 'clsx';
import { AnimatePresence, motion } from 'framer-motion';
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
  type DragEndEvent,
} from '@dnd-kit/core';
import type { ResultBucket, Stage, SwissBucket, SwissMatch, Team } from '../../lib/types';
import { TeamLogo } from '../../components/TeamLogo';
import { bucketOfSlotId, findTeam, placeTeam, removeTeam, type SwissSlots } from './model';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { t as tt, tr } from '../../i18n';

/*
 * Доска этапа с корзинами в стиле турнирного хаба:
 *   слева — пул команд этапа;
 *   по центру — сетка пулов счёта 0:0 → 1:0/0:1 → 2:0/1:1/0:2 → 2:1/1:2 → 2:2 с матчами и счётом;
 *   корзины 3:0 · 3:1 3:2 · 0:3 — цели прогноза (drag & drop или тап), 2:3 и 1:3 — итоги для справки.
 * Вариант «groups» — групповой этап: матчи по группам и одна корзина «Проходят дальше».
 */

const collision: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length ? hits : rectIntersection(args);
};

/** Ожидаемое число матчей в пуле швейцарки на 16 команд — для заглушек «?» до жеребьёвки */
const POOL_SIZE: Record<string, number> = { '0:0': 8, '1:0': 4, '0:1': 4, '2:0': 2, '1:1': 4, '0:2': 2, '2:1': 3, '1:2': 3, '2:2': 3 };

type Box = { kind: 'pool'; pool: string } | { kind: 'bucket'; bucket: SwissBucket } | { kind: 'out'; record: '2:3' | '1:3' };

/** Раскладка как на турнирных хабах: колонка = раунд, корзины встроены рядом с последними пулами */
const SWISS_COLUMNS: Box[][] = [
  [{ kind: 'pool', pool: '0:0' }],
  [{ kind: 'pool', pool: '1:0' }, { kind: 'pool', pool: '0:1' }],
  [{ kind: 'pool', pool: '2:0' }, { kind: 'pool', pool: '1:1' }, { kind: 'pool', pool: '0:2' }],
  [{ kind: 'bucket', bucket: '3-0' }, { kind: 'pool', pool: '2:1' }, { kind: 'pool', pool: '1:2' }, { kind: 'bucket', bucket: '0-3' }],
  [{ kind: 'bucket', bucket: 'advance' }, { kind: 'pool', pool: '2:2' }, { kind: 'out', record: '2:3' }, { kind: 'out', record: '1:3' }],
];

export const BUCKET_TITLE: Record<SwissBucket, string> = { get '3-0'() { return tt('3:0 — прошли'); }, get advance() { return tt('3:1 3:2 — прошли'); }, get '0-3'() { return tt('0:3 — выбыли'); } };

export function SwissBoard({
  stage,
  teams,
  slots,
  onChange,
  locked,
  results,
  matches,
  showResults,
  onFull,
  phoneView,
}: {
  /** телефон: 'picks' — пул команд и корзины на одном экране, 'tree' — сетка раундов во внутренней прокрутке */
  phoneView?: 'picks' | 'tree';
  stage: Stage;
  teams: Team[];
  slots: SwissSlots;
  onChange: (s: SwissSlots) => void;
  locked: boolean;
  results: Map<string, ResultBucket>;
  matches: SwissMatch[];
  showResults: boolean;
  onFull: (label: string) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [overBucket, setOverBucket] = useState<SwissBucket | 'pool' | null>(null);
  const byId = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const groups = stage.variant === 'groups';
  // на телефоне корзины прогноза выносятся над сеткой, чтобы были видны без горизонтальной прокрутки
  const wide = useMediaQuery('(min-width: 1024px)') || phoneView === 'tree';

  // итоговые записи команд по сыгранным матчам (для 2:3 / 1:3)
  const records = useMemo(() => {
    const r = new Map<string, { w: number; l: number }>();
    for (const m of matches) {
      if (!m.winner) continue;
      const loser = m.winner === m.team_a ? m.team_b : m.team_a;
      const w = r.get(m.winner) ?? { w: 0, l: 0 };
      const l = r.get(loser) ?? { w: 0, l: 0 };
      w.w++;
      l.l++;
      r.set(m.winner, w);
      r.set(loser, l);
    }
    return r;
  }, [matches]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );

  const bucketsInUse = (['3-0', 'advance', '0-3'] as SwissBucket[]).filter((b) => slots[b].length > 0);

  const place = (teamId: string, bucket: SwissBucket, index?: number) => {
    const next = placeTeam(slots, teamId, bucket, index);
    if (!next) {
      onFull(BUCKET_TITLE[bucket]);
      return false;
    }
    onChange(next);
    return true;
  };

  const onDragEnd = (e: DragEndEvent) => {
    const teamId = e.active.data.current?.teamId as string | undefined;
    setDragging(null);
    setOverBucket(null);
    if (!teamId || !e.over) return;
    const overId = String(e.over.id);
    if (overId === 'pool') return onChange(removeTeam(slots, teamId));
    const ref = bucketOfSlotId(overId);
    if (ref) place(teamId, ref.bucket, ref.index);
  };

  const tapSlot = (bucket: SwissBucket, index: number, occupant: string | null) => {
    if (locked) return;
    if (selected) {
      if (place(selected, bucket, index)) setSelected(null);
    } else if (occupant) setSelected(occupant);
  };

  const actualIn = (bucket: SwissBucket) => teams.filter((t) => results.get(t.id) === bucket).map((t) => t.id);

  const renderBucket = (bucket: SwissBucket) => (
    <BucketBox
      key={bucket}
      title={groups ? tt('Проходят дальше') : BUCKET_TITLE[bucket]}
      count={`${slots[bucket].filter(Boolean).length}/${slots[bucket].length}`}
      tone={bucket === '0-3' ? 'out' : 'in'}
      hot={overBucket === bucket}
    >
      {showResults && results.size > 0
        ? actualIn(bucket).map((id) => <Emblem key={id} team={byId.get(id)} mark={slots[bucket].includes(id) ? 'hit' : undefined} />)
        : slots[bucket].map((id, i) => (
            <PickSlot
              key={i}
              id={`slot|${bucket}|${i}`}
              team={id ? byId.get(id) ?? null : null}
              locked={locked}
              armed={!!selected && !locked}
              selected={!!id && id === selected}
              hidden={id === dragging}
              verdict={id && results.size ? (results.get(id) === bucket ? 'hit' : results.has(id) ? 'miss' : undefined) : undefined}
              onTap={() => tapSlot(bucket, i, id)}
              onRemove={() => id && onChange(removeTeam(slots, id))}
            />
          ))}
    </BucketBox>
  );

  const renderBox = (b: Box, i: number): ReactNode => {
    if (b.kind === 'bucket') return wide && slots[b.bucket].length ? renderBucket(b.bucket) : null;
    if (b.kind === 'out') {
      const [w] = b.record.split(':').map(Number);
      const ids = teams.filter((t) => records.get(t.id)?.l === 3 && records.get(t.id)?.w === w).map((t) => t.id);
      return (
        <BucketBox key={`out-${b.record}`} title={tt('{record} — выбыли', { record: b.record })} tone="out" muted>
          {ids.length ? ids.map((id) => <Emblem key={id} team={byId.get(id)} />) : <span className="px-1 text-[11px] text-[#b89a7a]">—</span>}
        </BucketBox>
      );
    }
    const list = matches.filter((m) => m.pool === b.pool).sort((x, y) => x.ord - y.ord);
    return <PoolBox key={`${b.pool}-${i}`} label={b.pool} matches={list} expected={POOL_SIZE[b.pool] ?? list.length} byId={byId} />;
  };

  const groupNames = [...new Set(matches.map((m) => m.pool))].sort();
  const selectedAt = selected ? findTeam(slots, selected) : null;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collision}
      onDragStart={(e) => {
        setDragging(String(e.active.data.current?.teamId));
        setSelected(null);
      }}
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
      {phoneView ? (
        <div className="flex h-full min-h-0 flex-col gap-1.5">
          {(phoneView === 'picks' || groups) && (
            <>
              <TeamPool teams={teams} slots={slots} locked={locked} selected={selected} dragging={dragging} isOver={overBucket === 'pool'} onSelect={(id) => setSelected((s) => (s === id ? null : id))} compact />
              {groups ? (
                <div className="shrink-0">{renderBucket('advance')}</div>
              ) : (
                <div className="grid shrink-0 grid-cols-2 gap-1.5">
                  {bucketsInUse.includes('3-0') && renderBucket('3-0')}
                  {bucketsInUse.includes('0-3') && renderBucket('0-3')}
                  {bucketsInUse.includes('advance') && <div className="col-span-2">{renderBucket('advance')}</div>}
                </div>
              )}
              {!groups && (
                <p className="shrink-0 px-1 text-[11px] leading-snug text-[#b89a7a]">
                  {locked ? tt('Этап закрыт — сетка только для просмотра.') : tt('Тапни команду, затем корзину — или перетащи эмблему в слот.')}
                </p>
              )}
            </>
          )}
          {groups && (
            <div className="phone-scroll grid grid-cols-2 content-start gap-1.5">
              {groupNames.length ? (
                groupNames.map((g) => <PoolBox key={g} label={g} matches={matches.filter((m) => m.pool === g)} expected={0} byId={byId} />)
              ) : (
                <div className="col-span-2 rounded border border-[#4a3628] bg-[#2a1e16] px-3 py-4 text-center text-[11px] text-[#b89a7a]">{tt('Матчи групп появятся после жеребьёвки')}</div>
              )}
            </div>
          )}
          {phoneView === 'tree' && !groups && (
            <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
              <div className="flex w-max items-center gap-2.5 p-1">
                {SWISS_COLUMNS.map((col, ci) => (
                  <div key={ci} className="flex w-[138px] flex-col justify-center gap-1.5">
                    {col.map(renderBox)}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
      <div className="grid gap-3 lg:grid-cols-[176px_minmax(0,1fr)]">
        <TeamPool teams={teams} slots={slots} locked={locked} selected={selected} dragging={dragging} isOver={overBucket === 'pool'} onSelect={(id) => setSelected((s) => (s === id ? null : id))} />

        {!wide && !groups && (
          <div className="grid grid-cols-2 gap-2">
            {bucketsInUse.includes('3-0') && renderBucket('3-0')}
            {bucketsInUse.includes('0-3') && renderBucket('0-3')}
            {bucketsInUse.includes('advance') && <div className="col-span-2">{renderBucket('advance')}</div>}
          </div>
        )}

        <div className="no-scrollbar -mx-1 overflow-x-auto px-1 pb-1">
          {groups ? (
            <div className="mx-auto flex w-max items-start gap-3">
              <div className="grid grid-cols-2 gap-2">
                {groupNames.length ? (
                  groupNames.map((g) => <PoolBox key={g} label={g} matches={matches.filter((m) => m.pool === g)} expected={0} byId={byId} />)
                ) : (
                  <div className="col-span-2 w-72 rounded border border-[#4a3628] bg-[#2a1e16] px-3 py-6 text-center text-xs text-[#b89a7a]">{tt('Матчи групп появятся после жеребьёвки')}</div>
                )}
              </div>
              <div className="flex w-[300px] flex-col gap-2">
                {renderBucket('advance')}
                <BucketBox title={tt('Выбыли')} tone="out" muted>
                  {teams.filter((t) => results.get(t.id) === 'eliminated').map((t) => (
                    <Emblem key={t.id} team={t} />
                  ))}
                  {!results.size && <span className="px-1 text-[11px] text-[#b89a7a]">—</span>}
                </BucketBox>
              </div>
            </div>
          ) : (
            <div className="mx-auto flex w-max items-center gap-3 xl:gap-5">
              {SWISS_COLUMNS.map((col, ci) => (
                <div key={ci} className="flex w-[152px] flex-col justify-center gap-2 xl:w-[168px]">
                  {col.map(renderBox)}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      )}

      <DragOverlay dropAnimation={{ duration: 160, easing: 'ease-out' }}>
        {dragging && byId.get(dragging) ? (
          <div className="grid h-12 w-12 place-items-center rounded border border-gold bg-[#3a2a1f] shadow-2xl shadow-black/70">
            <TeamLogo team={byId.get(dragging)} size={36} />
          </div>
        ) : null}
      </DragOverlay>

      <AnimatePresence>
        {selected && !locked && byId.get(selected) && (
          <motion.div
            initial={{ y: 80, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 80, opacity: 0 }}
            transition={{ type: 'spring', damping: 26, stiffness: 340 }}
            className="fixed inset-x-0 bottom-0 z-50 border-t border-gold/40 bg-[#14100c] pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl shadow-black"
          >
            <div className="safe-x mx-auto flex max-w-[1640px] flex-wrap items-center gap-2 pt-3">
              <div className="flex min-w-0 items-center gap-2 pr-2">
                <TeamLogo team={byId.get(selected)} size={32} />
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-white">{byId.get(selected)!.name}</div>
                  <div className="text-[11px] text-mute">{tt('Куда поставить?')}</div>
                </div>
              </div>
              <div className="ml-auto flex flex-wrap gap-2">
                {bucketsInUse.map((b) => {
                  const full = !slots[b].includes(null) && selectedAt?.bucket !== b;
                  return (
                    <button
                      key={b}
                      disabled={full}
                      onClick={() => place(selected, b) && setSelected(null)}
                      className={clsx(
                        'h-11 whitespace-nowrap rounded border px-3 font-display text-sm transition disabled:opacity-30',
                        b === '0-3' ? 'border-ruby/60 text-red-300' : 'border-emerald/60 text-emerald',
                        selectedAt?.bucket === b && 'bg-white/10',
                      )}
                    >
                      {groups ? tt('Проходит') : b === 'advance' ? '3:1 3:2' : b.replace('-', ':')}
                    </button>
                  );
                })}
                {selectedAt && (
                  <button
                    onClick={() => {
                      onChange(removeTeam(slots, selected));
                      setSelected(null);
                    }}
                    className="h-11 whitespace-nowrap rounded border border-line px-3 text-xs font-bold uppercase tracking-wider text-fog"
                  >{tt('Убрать')}</button>
                )}
                <button onClick={() => setSelected(null)} className="h-11 w-11 rounded border border-line text-mute" aria-label={tt('Отменить выбор')}>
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

// ---------------------------------------------------------------------------- части

function TeamPool({
  teams,
  slots,
  locked,
  selected,
  dragging,
  isOver,
  onSelect,
  compact,
}: {
  teams: Team[];
  slots: SwissSlots;
  locked: boolean;
  selected: string | null;
  dragging: string | null;
  isOver: boolean;
  onSelect: (id: string) => void;
  compact?: boolean;
}) {
  const { setNodeRef } = useDroppable({ id: 'pool', disabled: locked });
  return (
    <section ref={setNodeRef} className={clsx('h-fit shrink-0 rounded border bg-[#1f1610] transition', compact ? 'p-1.5' : 'p-2', isOver ? 'border-[#c9a36b]' : 'border-[#3d2c1f]')} aria-label={tt('Команды этапа')}>
      <div className={clsx('flex items-center justify-between px-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#c9a36b]', compact ? 'mb-1' : 'mb-2')}>
        <span>{tr('Команды · {length}', { length: teams.length })}</span>
        <span className="font-normal normal-case tracking-normal text-[#9c8064]">{tt('тащите в корзину')}</span>
      </div>
      <div className="grid grid-cols-8 gap-1 lg:grid-cols-2 lg:gap-1.5">
        {teams.map((t) => (
          <PoolItem key={t.id} team={t} at={findTeam(slots, t.id)?.bucket ?? null} locked={locked} selected={selected === t.id} hidden={dragging === t.id} onSelect={() => onSelect(t.id)} />
        ))}
      </div>
    </section>
  );
}

function PoolItem({ team, at, locked, selected, hidden, onSelect }: { team: Team; at: SwissBucket | null; locked: boolean; selected: boolean; hidden: boolean; onSelect: () => void }) {
  const { setNodeRef, listeners, attributes } = useDraggable({ id: `team|${team.id}|pool`, data: { teamId: team.id }, disabled: locked });
  return (
    <button
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      type="button"
      onClick={locked ? undefined : onSelect}
      aria-pressed={selected}
      title={team.name}
      aria-label={`${team.name}${at ? tt(', уже в прогнозе') : ''}`}
      className={clsx(
        'relative flex touch-manipulation select-none flex-col items-center gap-0.5 rounded border py-1 transition lg:flex-row lg:gap-1.5 lg:px-1.5',
        locked ? 'cursor-default' : 'cursor-grab active:cursor-grabbing',
        selected ? 'border-gold bg-gold/15' : 'border-transparent hover:border-[#5a4330] hover:bg-[#2a1e16]',
        at && !selected && 'opacity-35',
        hidden && 'opacity-15',
      )}
    >
      <TeamLogo team={team} size={30} className="shrink-0" />
      <span className="max-w-full truncate font-mono text-[9px] font-bold text-[#d9c4a5] lg:text-[11px]">{team.tag}</span>
      {at && <span className={clsx('absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full', at === '0-3' ? 'bg-ruby' : 'bg-emerald')} />}
    </button>
  );
}

function PoolBox({ label, matches, expected, byId }: { label: string; matches: SwissMatch[]; expected: number; byId: Map<string, Team> }) {
  const rows = Math.max(matches.length, expected);
  return (
    <div className="relative rounded border border-[#4a3628] bg-[#3a2a1f] px-1.5 pb-1.5 pt-4">
      <span className="absolute right-1.5 top-0.5 font-mono text-[10px] font-bold italic text-[#d9c4a5]">{label}</span>
      <div className="space-y-0.5">
        {Array.from({ length: rows }).map((_, i) => {
          const m = matches[i];
          if (!m) {
            return (
              <div key={i} className="flex h-7 items-center justify-between rounded bg-black/15 px-1.5 text-[11px] text-[#9c8064]">
                <span>?</span>
                <span className="font-mono">– : –</span>
                <span>?</span>
              </div>
            );
          }
          const aWin = m.winner === m.team_a;
          const bWin = m.winner === m.team_b;
          return (
            <div key={m.id} className="flex h-7 items-center justify-between gap-1 rounded px-1" title={`${byId.get(m.team_a)?.name ?? ''} — ${byId.get(m.team_b)?.name ?? ''}`}>
              <span className={clsx(!aWin && m.winner && 'opacity-40')}>
                <TeamLogo team={byId.get(m.team_a)} size={22} />
              </span>
              <span className="num whitespace-nowrap text-[12px] font-bold">
                <span className={aWin ? 'text-white' : 'text-[#b89a7a]'}>{m.score_a ?? '–'}</span>
                <span className="mx-0.5 text-[#9c8064]">:</span>
                <span className={bWin ? 'text-white' : 'text-[#b89a7a]'}>{m.score_b ?? '–'}</span>
              </span>
              <span className={clsx(!bWin && m.winner && 'opacity-40')}>
                <TeamLogo team={byId.get(m.team_b)} size={22} />
              </span>
            </div>
          );
        })}
      </div>
      {/* стрелки веток: победители — вверх, проигравшие — вниз */}
      <svg className="absolute -right-2.5 top-1/4 h-3 w-3" viewBox="0 0 12 12" aria-hidden>
        <path d="M1 9 L9 3 M5 3 H9 V7" stroke="#4ade80" strokeWidth="2" fill="none" />
      </svg>
      <svg className="absolute -right-2.5 bottom-1/4 h-3 w-3" viewBox="0 0 12 12" aria-hidden>
        <path d="M1 3 L9 9 M5 9 H9 V5" stroke="#f87171" strokeWidth="2" fill="none" />
      </svg>
    </div>
  );
}

function BucketBox({ title, tone, hot, muted, count, children }: { title: string; tone: 'in' | 'out'; hot?: boolean; muted?: boolean; count?: string; children: ReactNode }) {
  return (
    <div
      className={clsx(
        'rounded border px-1.5 pb-1.5 pt-1 transition sm:px-2 sm:pb-2 sm:pt-1.5',
        tone === 'in' ? 'border-[#2f7a4c] bg-[#1f4a31]' : 'border-[#7a2a38] bg-[#4d1a24]',
        muted && 'opacity-80',
        hot && 'ring-2 ring-gold',
      )}
    >
      <div className={clsx('mb-1 text-center text-[10px] font-bold uppercase tracking-[0.1em] sm:mb-1.5', tone === 'in' ? 'text-[#b8f0c8]' : 'text-[#f5c2c9]')}>
        {title}
        {count && <span className="num ml-1.5 font-normal opacity-70">{count}</span>}
      </div>
      <div className="flex flex-wrap justify-center gap-1.5">{children}</div>
    </div>
  );
}

function Emblem({ team, mark }: { team?: Team; mark?: 'hit' }) {
  return (
    <span className={clsx('relative grid h-10 w-10 place-items-center rounded bg-black/20', mark === 'hit' && 'ring-2 ring-emerald')} title={team?.name}>
      <TeamLogo team={team} size={30} />
      {mark === 'hit' && <span className="absolute -right-1 -top-1 grid h-3.5 w-3.5 place-items-center rounded-full bg-emerald text-[8px] font-bold text-ink">✓</span>}
    </span>
  );
}

function PickSlot({
  id,
  team,
  locked,
  armed,
  selected,
  hidden,
  verdict,
  onTap,
  onRemove,
}: {
  id: string;
  team: Team | null;
  locked: boolean;
  armed: boolean;
  selected: boolean;
  hidden: boolean;
  verdict?: 'hit' | 'miss';
  onTap: () => void;
  onRemove: () => void;
}) {
  const drop = useDroppable({ id, disabled: locked });
  const drag = useDraggable({ id: `team|${team?.id ?? id}|slot`, data: { teamId: team?.id }, disabled: !team || locked });
  return (
    <div ref={drop.setNodeRef} className="relative">
      {team && !hidden ? (
        <motion.button
          ref={drag.setNodeRef}
          {...drag.listeners}
          {...drag.attributes}
          type="button"
          initial={{ scale: 0.7, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', damping: 16, stiffness: 380 }}
          onClick={onTap}
          onDoubleClick={() => !locked && onRemove()}
          title={`${team.name}${locked ? '' : tt(' — двойной клик, чтобы убрать')}`}
          className={clsx(
            'grid h-10 w-10 touch-manipulation place-items-center rounded bg-black/25',
            !locked && 'cursor-grab active:cursor-grabbing',
            selected && 'ring-2 ring-gold',
            verdict === 'hit' && 'ring-2 ring-emerald',
            verdict === 'miss' && 'ring-2 ring-ruby',
            drop.isOver && 'ring-2 ring-gold',
          )}
        >
          <TeamLogo team={team} size={30} />
        </motion.button>
      ) : (
        <button
          type="button"
          disabled={locked}
          onClick={onTap}
          aria-label={tt('Пустой слот')}
          className={clsx(
            'grid h-10 w-10 place-items-center rounded border border-dashed text-lg leading-none',
            drop.isOver ? 'border-gold bg-gold/20 text-gold' : armed ? 'border-white/60 text-white/80' : 'border-white/25 text-white/40',
          )}
        >
          {locked ? '' : '+'}
        </button>
      )}
      {verdict === 'miss' && <span className="absolute -right-1 -top-1 grid h-3.5 w-3.5 place-items-center rounded-full bg-ruby text-[8px] font-bold text-white">✕</span>}
      {verdict === 'hit' && <span className="absolute -right-1 -top-1 grid h-3.5 w-3.5 place-items-center rounded-full bg-emerald text-[8px] font-bold text-ink">✓</span>}
    </div>
  );
}
