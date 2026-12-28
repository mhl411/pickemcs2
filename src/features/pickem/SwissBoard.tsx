import clsx from 'clsx';
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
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
  type DragEndEvent,
} from '@dnd-kit/core';
import type { ResultBucket, Stage, SwissBucket, SwissMatch, Team } from '../../lib/types';
import { TeamLogo } from '../../components/TeamLogo';
import { Glyph } from '../../components/icons';
import { bucketOfSlotId, findTeam, placeTeam, removeTeam, type SwissSlots } from './model';
import { swissRecords, swissState } from './live';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { t as tt, tr } from '../../i18n';

/*
 * Доска этапа. Сверху — все команды, под ними — прогноз одной линией: 3:0 → 3:1/3:2 → 0:3.
 * Корзины — главная зона экрана, поэтому матчи по раундам вынесены в отдельный вид (RoundsTree).
 * Ввод: перетаскивание мышью и пальцем, нажатие «команда → корзина», клавиатура (Enter на команде, затем 1/2/3).
 * Вариант «groups» — групповой этап: одна корзина «Проходят дальше» и матчи по группам.
 */

const collision: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length ? hits : rectIntersection(args);
};

const ORDER: SwissBucket[] = ['3-0', 'advance', '0-3'];
const SCORE: Record<SwissBucket, string> = { '3-0': '3:0', advance: '3:1 / 3:2', '0-3': '0:3' };

export const BUCKET_TITLE: Record<SwissBucket, string> = { get '3-0'() { return tt('3:0 — прошли'); }, get advance() { return tt('3:1 3:2 — прошли'); }, get '0-3'() { return tt('0:3 — выбыли'); } };
const bucketHint = (b: SwissBucket) => (b === '3-0' ? tt('Без поражений') : b === 'advance' ? tt('Проход дальше') : tt('Вылет без побед'));

type Verdict = 'hit' | 'miss' | undefined;

export function SwissBoard({
  stage,
  teams,
  slots,
  onChange,
  locked,
  lockedNote,
  results,
  matches,
  showResults,
  onFull,
}: {
  stage: Stage;
  teams: Team[];
  slots: SwissSlots;
  onChange: (s: SwissSlots) => void;
  locked: boolean;
  lockedNote?: string;
  results: Map<string, ResultBucket>;
  matches: SwissMatch[];
  showResults: boolean;
  onFull: (label: string) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<SwissBucket | 'pool' | null>(null);
  // постановка с клавиатуры не анимируется
  const [quiet, setQuiet] = useState(false);
  const roomy = useMediaQuery('(min-width: 640px)');
  const large = useMediaQuery('(min-width: 1280px)');
  const logo = large ? 54 : roomy ? 42 : 0;
  const byId = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const groups = stage.variant === 'groups';
  const buckets = ORDER.filter((b) => slots[b].length > 0);
  const titleOf = (b: SwissBucket) => (groups ? tt('Проходят дальше') : BUCKET_TITLE[b]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
  );

  const place = (teamId: string, bucket: SwissBucket, index?: number, viaKeyboard = false) => {
    const next = placeTeam(slots, teamId, bucket, index);
    if (!next) {
      onFull(titleOf(bucket));
      return false;
    }
    setQuiet(viaKeyboard);
    onChange(next);
    setSelected(null);
    return true;
  };
  const remove = (teamId: string) => {
    onChange(removeTeam(slots, teamId));
    setSelected(null);
  };

  const onDragEnd = (e: DragEndEvent) => {
    const teamId = e.active.data.current?.teamId as string | undefined;
    setDragging(null);
    setOver(null);
    if (!teamId || !e.over) return;
    const overId = String(e.over.id);
    if (overId === 'pool') return remove(teamId);
    const ref = bucketOfSlotId(overId);
    if (ref) place(teamId, ref.bucket, ref.index);
  };

  // выбранная команда: 1/2/3 — корзина, Delete — убрать, Esc — отменить выбор
  useEffect(() => {
    if (!selected || locked) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement | null)?.closest?.('input, textarea, select, [role="dialog"]')) return;
      const n = Number(e.key);
      if (n >= 1 && n <= buckets.length) {
        e.preventDefault();
        place(selected, buckets[n - 1], undefined, true);
      } else if (e.key === 'Escape') setSelected(null);
      else if ((e.key === 'Delete' || e.key === 'Backspace') && findTeam(slots, selected)) {
        e.preventDefault();
        remove(selected);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // отметка ставится, как только исход ясен: 3:0 закрывает первое поражение, 0:3 — первая победа
  const records = useMemo(() => (groups ? new Map() : swissRecords(matches)), [groups, matches]);
  const verdictOf = (id: string | null, bucket: SwissBucket): Verdict => {
    if (!id || !locked) return undefined;
    const s = swissState(bucket, results.get(id), records.get(id));
    return s === 'hit' || s === 'miss' ? s : undefined;
  };
  const recordOf = (id: string | null) => {
    const r = id && locked ? records.get(id) : undefined;
    return r ? `${r.w}:${r.l}` : undefined;
  };
  // пока этап не доигран, на доске остаётся свой прогноз с отметками
  const showActual = showResults && results.size > 0 && results.size >= teams.length;
  const armed = !locked && !!(selected || dragging);
  const selectedTeam = selected ? byId.get(selected) : undefined;
  const selectedAt = selected ? findTeam(slots, selected) : null;
  const groupNames = groups ? [...new Set(matches.map((m) => m.pool))].sort() : [];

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
        setOver(id === 'pool' ? 'pool' : id ? (bucketOfSlotId(id)?.bucket ?? null) : null);
      }}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        setDragging(null);
        setOver(null);
      }}
    >
      <div className="flex flex-col gap-2 sm:gap-3">
        <TeamPool isOver={over === 'pool' && !!dragging && !!findTeam(slots, dragging)} locked={locked}>
          {teams.map((t) => (
            <PoolTile
              key={t.id}
              team={t}
              at={findTeam(slots, t.id)?.bucket ?? null}
              groups={groups}
              size={logo || 30}
              locked={locked}
              selected={selected === t.id}
              lifted={dragging === t.id}
              onSelect={() => setSelected((s) => (s === t.id ? null : t.id))}
            />
          ))}
        </TeamPool>

        {/* строка подсказки: постоянная высота, чтобы корзины не прыгали при выборе команды */}
        <div className="flex min-h-9 items-center gap-2 text-[12px] leading-snug text-fog sm:text-[13px]" aria-live="polite">
          {locked ? (
            <span className="flex items-center gap-2 text-mute">
              <Glyph name="lock" className="h-4 w-4 shrink-0" />
              {lockedNote ?? tt('Этап закрыт — сетка только для просмотра.')}
            </span>
          ) : selectedTeam ? (
            <>
              <span className="min-w-0 truncate">{tr('Куда поставить <0>{team}</0>?', { team: selectedTeam.name }, [<b className="text-gold" />])}</span>
              {buckets.length > 1 && (
                <span className="hidden items-center gap-3 text-mute lg:flex" aria-hidden>
                  {buckets.map((b, i) => (
                    <span key={b} className="flex items-center gap-1.5">
                      <kbd className="num grid h-5 min-w-5 place-items-center rounded-sm border border-line-2 bg-carbon-2 text-[11px] text-fog">{i + 1}</kbd>
                      {SCORE[b]}
                    </span>
                  ))}
                </span>
              )}
              <span className="ml-auto flex shrink-0 gap-1.5">
                {selectedAt && (
                  <button type="button" onClick={() => remove(selectedTeam.id)} className="press h-9 rounded-sm border border-line-2 px-3 font-semibold text-fog hover:border-ruby/60 hover:text-red-300">
                    {tt('Убрать')}
                  </button>
                )}
                <button type="button" onClick={() => setSelected(null)} className="press grid h-9 w-9 place-items-center rounded-sm border border-line-2 text-mute hover:text-white" aria-label={tt('Отменить выбор')}>
                  <Glyph name="close" />
                </button>
              </span>
            </>
          ) : (
            <span className="text-mute">{tt('Выбери команду и корзину — или перетащи эмблему в слот.')}</span>
          )}
        </div>

        <div
          className={clsx('grid gap-2 sm:gap-3', groups ? 'grid-cols-1' : 'grid-cols-2 sm:[grid-template-columns:var(--line)]')}
          style={{ '--line': buckets.map((b) => `minmax(0,${slots[b].length}fr)`).join(' ') } as CSSProperties}
        >
          {buckets.map((bucket) => {
            const list = slots[bucket];
            const actual = showActual ? teams.filter((t) => results.get(t.id) === bucket) : null;
            const free = list.includes(null);
            return (
              <Bucket
                key={bucket}
                bucket={bucket}
                title={titleOf(bucket)}
                score={groups ? tt('Проходят дальше') : SCORE[bucket]}
                hint={groups ? undefined : bucketHint(bucket)}
                count={`${list.filter(Boolean).length}/${list.length}`}
                armed={armed && free}
                hot={over === bucket}
                className={clsx(!groups && bucket === 'advance' && 'order-last col-span-2 sm:order-none sm:col-span-1')}
                cols={list.length > 8 ? Math.ceil(list.length / 2) : list.length}
                onArea={selected && free ? () => place(selected, bucket) : undefined}
              >
                {actual
                  ? actual.map((t) => <ActualTile key={t.id} team={t} size={logo || 28} hit={list.includes(t.id)} />)
                  : list.map((id, i) => (
                      <PickSlot
                        key={i}
                        id={`slot|${bucket}|${i}`}
                        label={tt('{bucket}: слот {n}', { bucket: titleOf(bucket), n: i + 1 })}
                        team={id ? (byId.get(id) ?? null) : null}
                        tone={bucket === '0-3' ? 'out' : 'in'}
                        size={logo || 28}
                        locked={locked}
                        armed={armed}
                        quiet={quiet}
                        selected={!!id && id === selected}
                        lifted={!!id && id === dragging}
                        verdict={verdictOf(id, bucket)}
                        record={recordOf(id)}
                        onTap={() => {
                          if (locked) return;
                          if (selected && selected !== id) place(selected, bucket, i);
                          else setSelected(id && id !== selected ? id : null);
                        }}
                        onRemove={() => id && remove(id)}
                      />
                    ))}
              </Bucket>
            );
          })}
        </div>

        {groups && (
          <section aria-label={tt('Матчи групп')}>
            {groupNames.length ? (
              <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
                {groupNames.map((g) => (
                  <MatchPool key={g} label={g} matches={matches.filter((m) => m.pool === g)} byId={byId} />
                ))}
              </div>
            ) : (
              <p className="py-2 text-[13px] text-mute">{tt('Матчи групп появятся после жеребьёвки')}</p>
            )}
          </section>
        )}
      </div>

      <DragOverlay dropAnimation={{ duration: 160, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }}>
        {dragging && byId.get(dragging) ? (
          <div className="mx-auto grid h-16 w-16 cursor-grabbing place-items-center rounded-sm border border-gold bg-carbon-2 shadow-lg shadow-black/60">
            <TeamLogo team={byId.get(dragging)} size={44} />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

// ---------------------------------------------------------------------------- команды

function TeamPool({ children, isOver, locked }: { children: ReactNode; isOver: boolean; locked: boolean }) {
  const { setNodeRef } = useDroppable({ id: 'pool', disabled: locked });
  return (
    <section ref={setNodeRef} className={clsx('grid grid-cols-8 gap-1 rounded-md transition-colors sm:gap-1.5', isOver && 'bg-white/[0.04]')} aria-label={tt('Команды этапа')}>
      {children}
    </section>
  );
}

function PoolTile({ team, at, groups, size, locked, selected, lifted, onSelect }: { team: Team; at: SwissBucket | null; groups: boolean; size: number; locked: boolean; selected: boolean; lifted: boolean; onSelect: () => void }) {
  const { setNodeRef, listeners } = useDraggable({ id: `team|${team.id}|pool`, data: { teamId: team.id }, disabled: locked });
  return (
    <button
      ref={setNodeRef}
      {...listeners}
      type="button"
      onClick={locked ? undefined : onSelect}
      aria-pressed={selected}
      aria-disabled={locked}
      title={team.name}
      aria-label={at ? tt('{team}: в корзине {bucket}', { team: team.name, bucket: groups ? tt('Проходят дальше') : SCORE[at] }) : team.name}
      className={clsx(
        'press relative flex h-[56px] min-w-0 touch-manipulation select-none flex-col items-center justify-center gap-1 rounded-sm border sm:h-[clamp(76px,13.5vh,148px)] sm:gap-2',
        locked ? 'cursor-default' : 'cursor-grab active:cursor-grabbing',
        selected ? 'border-gold bg-gold/10' : at ? 'border-transparent bg-transparent' : 'border-line bg-carbon-2 hover:border-line-2 hover:bg-steel',
        lifted && 'opacity-30',
      )}
    >
      <span className={clsx('grid transition-opacity duration-150', at && !selected && 'opacity-35')}>
        <TeamLogo team={team} size={size} />
      </span>
      <span className={clsx('max-w-full truncate px-0.5 text-[11px] font-semibold leading-none sm:hidden', at && !selected ? 'text-mute' : 'text-fog')}>{team.tag}</span>
      <span className={clsx('hidden max-w-full px-1 text-center text-[12px] font-semibold leading-tight sm:line-clamp-2 xl:text-[13px]', at && !selected ? 'text-mute' : 'text-fog')}>{team.name}</span>
      {at && (
        <span className={clsx('num absolute right-1 top-1 hidden text-[11px] font-bold leading-none sm:block', at === '0-3' ? 'text-red-300' : 'text-emerald')} aria-hidden>
          {groups ? <Glyph name="check" className="h-3.5 w-3.5" /> : at === 'advance' ? '3:1/2' : SCORE[at]}
        </span>
      )}
      {at && <span className={clsx('absolute right-1 top-1 h-1.5 w-1.5 rounded-full sm:hidden', at === '0-3' ? 'bg-ruby' : 'bg-emerald')} aria-hidden />}
    </button>
  );
}

// ---------------------------------------------------------------------------- корзины

const SLOT_H = 'h-[56px] sm:h-[clamp(84px,16.5vh,168px)]';

function Bucket({
  bucket,
  title,
  score,
  hint,
  count,
  cols,
  armed,
  hot,
  className,
  onArea,
  children,
}: {
  bucket: SwissBucket;
  title: string;
  score: string;
  hint?: string;
  count: string;
  cols: number;
  armed: boolean;
  hot: boolean;
  className?: string;
  /** нажатие в любое место корзины — в первый свободный слот */
  onArea?: () => void;
  children: ReactNode;
}) {
  const out = bucket === '0-3';
  return (
    <section
      aria-label={title}
      onClick={onArea}
      className={clsx(
        '@container min-w-0 rounded-md border p-2 transition-colors duration-150 sm:p-3',
        out ? 'bg-ruby/[0.07]' : 'bg-emerald/[0.07]',
        hot ? 'border-gold' : armed ? (out ? 'border-ruby/80' : 'border-emerald/80') : out ? 'border-ruby/30' : 'border-emerald/30',
        onArea && 'cursor-pointer',
        className,
      )}
    >
      <header className="mb-2 flex items-baseline gap-1.5 whitespace-nowrap sm:mb-3">
        <span className={clsx('font-display text-[16px] leading-none sm:text-[22px]', out ? 'text-red-300' : 'text-emerald')}>{score}</span>
        {hint && <span className="min-w-0 truncate text-[12px] leading-tight text-fog sm:hidden sm:@min-[168px]:inline">{hint}</span>}
        <span className="num ml-auto text-[12px] leading-none text-fog">{count}</span>
      </header>
      <div className="grid gap-1 sm:gap-1.5" style={{ gridTemplateColumns: `repeat(${Math.max(1, cols)}, minmax(0, 1fr))` }}>
        {children}
      </div>
    </section>
  );
}

function TileFace({ team, size }: { team: Team; size: number }) {
  return (
    <>
      <TeamLogo team={team} size={size} />
      <span className="max-w-full truncate px-0.5 text-[11px] font-semibold leading-none text-fog lg:hidden">{team.tag}</span>
      <span className="hidden max-w-full px-1 text-center text-[12px] font-semibold leading-tight text-white lg:line-clamp-2">{team.name}</span>
    </>
  );
}

function VerdictMark({ verdict }: { verdict: Verdict }) {
  if (!verdict) return null;
  return (
    <span className={clsx('absolute right-1 top-1 grid h-4 w-4 place-items-center rounded-full text-ink', verdict === 'hit' ? 'bg-emerald' : 'bg-ruby')}>
      <Glyph name={verdict === 'hit' ? 'check' : 'close'} className="h-2.5 w-2.5" />
      <span className="sr-only">{verdict === 'hit' ? tt('угадано') : tt('ошибка')}</span>
    </span>
  );
}

function ActualTile({ team, size, hit }: { team: Team; size: number; hit: boolean }) {
  return (
    <span className={clsx('relative flex min-w-0 flex-col items-center justify-center gap-1 rounded-sm border bg-ink/50 sm:gap-2', SLOT_H, hit ? 'border-emerald' : 'border-line')} title={team.name}>
      <TileFace team={team} size={size} />
      {hit && <VerdictMark verdict="hit" />}
    </span>
  );
}

function PickSlot({
  id,
  label,
  team,
  tone,
  size,
  locked,
  armed,
  quiet,
  selected,
  lifted,
  verdict,
  record,
  onTap,
  onRemove,
}: {
  id: string;
  label: string;
  team: Team | null;
  tone: 'in' | 'out';
  size: number;
  locked: boolean;
  armed: boolean;
  quiet: boolean;
  selected: boolean;
  lifted: boolean;
  verdict: Verdict;
  /** победы и поражения команды на закрытом этапе */
  record?: string;
  onTap: () => void;
  onRemove: () => void;
}) {
  const drop = useDroppable({ id, disabled: locked });
  const drag = useDraggable({ id: `team|${team?.id ?? id}|slot`, data: { teamId: team?.id }, disabled: !team || locked });
  const tap = (e: React.MouseEvent) => {
    e.stopPropagation();
    onTap();
  };
  return (
    <div ref={drop.setNodeRef} className="group relative min-w-0">
      {team && !lifted ? (
        <>
          <button
            ref={drag.setNodeRef}
            {...drag.listeners}
            key={team.id}
            type="button"
            onClick={tap}
            onDoubleClick={() => !locked && onRemove()}
            aria-pressed={selected}
            aria-disabled={locked}
            aria-label={`${label}: ${team.name}${record ? `, ${record}` : ''}`}
            title={team.name}
            className={clsx(
              'press flex w-full min-w-0 touch-manipulation select-none flex-col items-center justify-center gap-1 rounded-sm border bg-ink/60 sm:gap-2',
              SLOT_H,
              !quiet && 'slot-in',
              locked ? 'cursor-default' : 'cursor-grab active:cursor-grabbing',
              drop.isOver || selected ? 'border-gold bg-gold/10' : verdict === 'hit' ? 'border-emerald' : verdict === 'miss' ? 'border-ruby' : 'border-line-2 hover:border-fog/40',
            )}
          >
            <TileFace team={team} size={size} />
          </button>
          <VerdictMark verdict={verdict} />
          {record && <span className="num pointer-events-none absolute left-1.5 top-1.5 hidden text-[11px] font-bold leading-none text-fog sm:block" aria-hidden>{record}</span>}
          {!locked && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRemove();
              }}
              aria-label={tt('Убрать {team} из сетки', { team: team.name })}
              className="absolute right-0.5 top-0.5 hidden h-7 w-7 place-items-center rounded-sm text-mute opacity-0 transition-opacity duration-150 hover:text-white focus-visible:opacity-100 group-hover:opacity-100 lg:grid"
            >
              <Glyph name="close" className="h-3.5 w-3.5" />
            </button>
          )}
        </>
      ) : (
        <button
          type="button"
          disabled={locked}
          onClick={tap}
          aria-label={label}
          className={clsx(
            'grid w-full place-items-center rounded-sm border border-dashed transition-colors duration-150',
            SLOT_H,
            drop.isOver ? 'border-solid border-gold bg-gold/15 text-gold' : armed ? 'border-fog/60 text-fog' : tone === 'in' ? 'border-emerald/40 text-emerald/60' : 'border-ruby/40 text-red-300/60',
          )}
        >
          {!locked && (
            <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
              <path d="M8 2.5v11M2.5 8h11" />
            </svg>
          )}
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------- матчи по раундам

/** Ожидаемое число матчей в пуле швейцарки на 16 команд — до жеребьёвки */
const POOL_SIZE: Record<string, number> = { '0:0': 8, '1:0': 4, '0:1': 4, '2:0': 2, '1:1': 4, '0:2': 2, '2:1': 3, '1:2': 3, '2:2': 3 };

type Box = { pool: string } | { out: string[]; tone: 'in' | 'out' };

/** Сколько команд из 16 заканчивает швейцарку с этим счётом */
const OUT_SIZE: Record<string, number> = { '3:0': 2, '3:1': 3, '3:2': 3, '2:3': 3, '1:3': 3, '0:3': 2 };

/** Колонка = раунд; итог команды (три победы или три поражения) стоит рядом с последним её матчем */
const COLUMNS: Box[][] = [
  [{ pool: '0:0' }],
  [{ pool: '1:0' }, { pool: '0:1' }],
  [{ pool: '2:0' }, { pool: '1:1' }, { pool: '0:2' }],
  [{ out: ['3:0'], tone: 'in' }, { pool: '2:1' }, { pool: '1:2' }, { out: ['0:3'], tone: 'out' }],
  [{ out: ['3:1', '3:2'], tone: 'in' }, { pool: '2:2' }, { out: ['1:3', '2:3'], tone: 'out' }],
];

/** Матчи швейцарки: 0:0 → 1:0/0:1 → … → прошли или выбыли. Только просмотр. */
export function RoundsTree({ teams, matches }: { teams: Team[]; matches: SwissMatch[] }) {
  const byId = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);
  const records = useMemo(() => {
    const r = new Map<string, { w: number; l: number }>();
    const add = (id: string, k: 'w' | 'l') => {
      const x = r.get(id) ?? { w: 0, l: 0 };
      x[k]++;
      r.set(id, x);
    };
    for (const m of matches) {
      if (!m.winner) continue;
      add(m.winner, 'w');
      add(m.winner === m.team_a ? m.team_b : m.team_a, 'l');
    }
    return r;
  }, [matches]);

  return (
    <div className="flex w-max min-w-full items-center gap-2 sm:gap-3 lg:grid lg:w-full lg:grid-cols-5">
      {COLUMNS.map((col, ci) => (
        <div key={ci} className="flex w-[148px] min-w-0 flex-col gap-2 sm:w-[168px] lg:w-auto">
          {col.map((b) => {
            if ('pool' in b)
              return <MatchPool key={b.pool} label={b.pool} matches={matches.filter((m) => m.pool === b.pool).sort((x, y) => x.ord - y.ord)} expected={POOL_SIZE[b.pool]} byId={byId} />;
            return (
              <div key={b.out[0]} className={clsx('grid gap-x-3 rounded-sm border px-2 py-2', b.out.length > 1 && 'grid-cols-2', b.tone === 'in' ? 'border-emerald/30 bg-emerald/[0.07]' : 'border-ruby/30 bg-ruby/[0.07]')}>
                {b.out.map((score, i) => {
                  const done = teams.filter((t) => {
                    const r = records.get(t.id);
                    return !!r && `${r.w}:${r.l}` === score;
                  });
                  return (
                    <div key={score} className="min-w-0">
                      <div className="flex items-baseline justify-between gap-2 text-[12px]">
                        <span className={clsx('font-display text-[14px] leading-none', b.tone === 'in' ? 'text-emerald' : 'text-red-300')}>{score}</span>
                        {i === b.out.length - 1 && b.out.length === 1 && <span className="text-mute">{b.tone === 'in' ? tt('прошли') : tt('выбыли')}</span>}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {done.map((t) => (
                          <TeamLogo key={t.id} team={t} size={28} />
                        ))}
                        {Array.from({ length: Math.max(0, OUT_SIZE[score] - done.length) }, (_, k) => (
                          <span key={k} aria-hidden className={clsx('h-7 w-7 rounded-sm border border-dashed', b.tone === 'in' ? 'border-emerald/35' : 'border-ruby/35')} />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function MatchPool({ label, matches, expected, byId }: { label: string; matches: SwissMatch[]; expected?: number; byId: Map<string, Team> }) {
  const empty = Math.max(0, (expected ?? 0) - matches.length);
  return (
    <div className="min-w-0 overflow-hidden rounded-sm border border-line bg-carbon-2/60">
      <div className="flex items-baseline justify-between gap-2 px-2 py-1.5 text-[12px]">
        <span className="num font-bold text-white">{label}</span>
      </div>
      {(matches.length > 0 || empty > 0) && (
        <ul className="divide-y divide-line/60 border-t border-line">
          {matches.map((m) => {
            const a = byId.get(m.team_a);
            const b = byId.get(m.team_b);
            const lost = (id: string) => !!m.winner && m.winner !== id;
            return (
              <li key={m.id} className="flex h-8 items-center gap-1.5 px-2" title={`${a?.name ?? ''} — ${b?.name ?? ''}`}>
                <Side team={a} dim={lost(m.team_a)} />
                <span className="num whitespace-nowrap text-[12px] font-bold">
                  <span className={lost(m.team_a) ? 'text-mute' : 'text-white'}>{m.score_a ?? '–'}</span>
                  <span className="mx-0.5 text-mute">:</span>
                  <span className={lost(m.team_b) ? 'text-mute' : 'text-white'}>{m.score_b ?? '–'}</span>
                </span>
                <Side team={b} dim={lost(m.team_b)} right />
              </li>
            );
          })}
          {/* пары ещё не определены: место под них видно сразу, как на схеме швейцарки */}
          {Array.from({ length: empty }, (_, i) => (
            <li key={`empty-${i}`} aria-hidden className="flex h-8 items-center justify-between px-2">
              <span className="h-[22px] w-[22px] rounded-sm border border-dashed border-line-2" />
              <span className="num text-[12px] text-mute">–:–</span>
              <span className="h-[22px] w-[22px] rounded-sm border border-dashed border-line-2" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Side({ team, dim, right }: { team?: Team; dim: boolean; right?: boolean }) {
  return (
    <span className={clsx('flex min-w-0 flex-1 items-center gap-1.5', right && 'flex-row-reverse', dim && 'opacity-50')}>
      <TeamLogo team={team} size={22} />
      <span className="hidden min-w-0 truncate text-[12px] font-semibold text-fog lg:inline">{team?.tag}</span>
    </span>
  );
}
