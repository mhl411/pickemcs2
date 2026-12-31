import clsx from 'clsx';
import { useState } from 'react';
import { Glyph } from '../../components/icons';
import { TeamLogo } from '../../components/TeamLogo';
import { Badge, Button, DateTimeField, Field, formOk, NumberField, Panel } from '../../components/ui';
import { rawApi as api } from '../../lib/api';
import { stageLabel } from '../../lib/constants';
import { ApiError, ERROR_TEXT } from '../../lib/errors';
import { ask, dateTime } from '../../lib/format';
import { PHASE_META, stagePhase } from '../../lib/stage-phase';
import type { Stage, StageStatus } from '../../lib/types';
import { t as tt, tr } from '../../i18n';
import { AdvancePanel } from './AdvancePanel';
import { hasMatchTime, hasResults, mergeRoster, moved, nextStage, passedIds, stageSize, stageTeamIds } from './logic';
import { PairsEditor } from './Playoffs';
import { ClashNote, Note, useDraft, useEdit, useRun, type StageProps } from './shared';
import { ClearResults, ReplaceTeam } from './StageTools';
import { SwissMatches } from './SwissMatches';

const SLOTS = ['team_count', 'slots_30', 'slots_adv', 'slots_03'] as const;

export function StageCard(p: StageProps) {
  const { stage, b, reload } = p;
  return (
    <Panel className="p-4">
      <StageSettings {...p} />
      {stage.kind === 'swiss' ? <Roster {...p} /> : <PairsEditor {...p} />}
      <ReplaceTeam {...p} />
      {stage.kind === 'swiss' && <SwissMatches stage={stage} b={b} teamMap={p.teamMap} reload={reload} />}
      <AdvancePanel {...p} />
    </Panel>
  );
}

// =========================================================================== название, дедлайн, статус, слоты
function StageSettings({ stage, b, reload }: StageProps) {
  const { busy, run } = useRun(reload);
  const settled = !!b.tournament.settled_at;
  const slotsOpen = !settled && stage.status === 'draft';
  // дедлайн и статус меняет и сервер (переход этапа, расписание) — карточка следует за ним, а не за выбором, сделанным до этого
  const { v: edit, clash, set, reset, sent, done } = useEdit<Stage>(`stage:${stage.id}`, stage, {
    drop: ['status', 'lock_at'],
    locked: [...(slotsOpen ? [] : SLOTS), ...(settled ? (['status', 'lock_at'] as const) : [])],
  });
  const f = { ...stage, ...edit };

  const phase = stagePhase(stage);
  const toOpen = f.status === 'open';
  // у закрытого этапа дедлайн уже наступил: сдвинуть его можно, только открывая приём заново
  const lockEditable = !settled && (toOpen || f.status === 'draft');
  const diff = { ...edit };
  if (!lockEditable) delete diff.lock_at;
  const { status, lock_at, ...rest } = diff;
  const stageMoves = status !== undefined || lock_at !== undefined;

  const out = f.team_count - f.slots_30 - f.slots_adv - f.slots_03;
  const next = nextStage(b, stage);
  const passes = f.slots_30 + f.slots_adv;
  const seats = next ? stageSize(b, next) : 0;

  const opens = stageMoves && toOpen;
  const teams = stageTeamIds(b, stage).length;
  const need = stageSize(b, stage);
  const results = hasResults(b, stage);
  const stop = !opens
    ? null
    : teams < need
      ? stage.kind === 'swiss'
        ? tt('Чтобы открыть приём, сохраните состав: сейчас {n} из {need} команд.', { n: teams, need })
        : tt('Чтобы открыть приём, задайте все пары: сейчас {n} из {need} команд.', { n: teams, need })
      : Date.parse(f.lock_at) <= Date.now()
        ? ERROR_TEXT.LOCK_IN_PAST
        : results && phase !== 'open'
          ? tt('У этапа уже есть результаты. Чтобы снова открыть приём, сначала очистите их.')
          : null;

  const question = () => {
    if (!stageMoves) return null;
    if (phase === 'open' && !toOpen)
      return f.status === 'draft' ? tt('Остановить приём прогнозов? Игроки не смогут их менять, пока этап не откроется снова.') : tt('Закрыть приём прогнозов сейчас? Игроки больше не смогут менять прогноз на этот этап.');
    if ((phase === 'locked' || phase === 'finished') && toOpen) return tt('Открыть приём снова? Игроки смогут менять прогноз до {v}, даже если матчи уже идут.', { v: dateTime(f.lock_at) });
    // отсюда приём открывается уже без вопроса, а призовые правила снова можно менять
    if ((phase === 'locked' || phase === 'finished') && f.status === 'draft')
      return tt('Вернуть этап в UPCOMING? Прогнозы и результаты останутся, но этап больше не будет закрытым. Приём можно будет открыть снова, если очистить результаты, а призовые правила — изменить, если нет других закрытых этапов.');
    return null;
  };

  const save = async () => {
    const q = question();
    if (q && !ask(q)) return;
    const ok = await run('meta', async () => {
      // статус и дедлайн уходят вместе: с вкладки, открытой раньше, вернулся бы прежний статус и закрытый приём открылся бы снова
      if (stageMoves) {
        const now = (await api.listBriefs([stage.tournament_id]))[stage.tournament_id].stages.find((s) => s.id === stage.id);
        // сам срок этап тоже закрывает: расписание в базе ставит LOCKED, и чужой правкой это не считается
        if (now && (moved(stage, now, ['lock_at']) || stagePhase(stage) !== stagePhase(now))) throw new ApiError('DATA_CHANGED');
      }
      sent(); // до записи: если пройдёт только первая половина, её результат не должен выглядеть чужой правкой
      if (Object.keys(rest).length) await api.admin.saveStage(stage.id, rest);
      // статус и дедлайн — через серверную проверку; нетронутый дедлайн не отправляем, чтобы не вернуть старый
      // досрочное закрытие: новая база ставит дедлайн «сейчас» сама, а старая оставит будущий — и турнир не рассчитать
      const early = !hasMatchTime(b) && f.status === 'locked' && Date.parse(stage.lock_at) > Date.now();
      if (stageMoves) await api.admin.setStage(stage.id, f.status, lock_at ?? (early ? new Date().toISOString() : null));
      return tt('Этап сохранён');
    });
    if (ok) done();
  };
  return (
    <div data-form>
      <div className="mb-3 flex flex-wrap gap-2">
        <Badge className="border-gold/40 bg-gold/10 text-gold">{stageLabel(b.stages, stage)}</Badge>
        <Badge className={PHASE_META[phase].tone}>{PHASE_META[phase].short}</Badge>
      </div>
      <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_220px_260px_auto]">
        <Field label={tt('Название')}>
          <input className="field" value={f.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label={tt('Lock (дедлайн)')} hint={lockEditable || settled ? undefined : tt('Меняется, только если снова открыть приём')}>
          <DateTimeField className="field" value={lockEditable ? f.lock_at : stage.lock_at} disabled={!lockEditable} onChange={(v) => set({ lock_at: v })} />
        </Field>
        <Field label={tt('Статус стейджа')}>
          <select className="field" value={f.status} disabled={settled} onChange={(e) => set({ status: e.target.value as StageStatus })}>
            <option value="draft">{tt('UPCOMING — ждёт состав')}</option>
            <option value="open">{tt('OPEN — приём до lock')}</option>
            <option value="locked">{tt('LOCKED — заморожен')}</option>
            <option value="settled" disabled={stage.status !== 'settled'}>
              {tt('FINISHED — итоги зафиксированы')}
            </option>
          </select>
        </Field>
        <div className="flex flex-wrap items-center gap-2 sm:mt-[22px] xl:max-w-40">
          <Button variant="outline" className="flex-1" loading={!!busy} disabled={!Object.keys(diff).length || !!stop || out < 0 || !f.name.trim()} onClick={(e) => formOk(e.currentTarget) && void save()}>
            {tt('Сохранить')}
          </Button>
          {Object.keys(edit).length > 0 && (
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={reset}>
              {tt('Отменить правки')}
            </Button>
          )}
        </div>
      </div>
      {clash && <ClashNote />}
      {stop && (
        <Note tone="warn" className="mt-3">
          {stop}
          {results && phase !== 'open' && teams >= need && (
            <div className="mt-2">
              <ClearResults stage={stage} b={b} reload={reload} />
            </div>
          )}
        </Note>
      )}
      {phase === 'open' && b.tournament.status === 'draft' && (
        <Note tone="warn" className="mt-3">{tt('Приём открыт, но турнир — черновик: игроки его не видят. Смените статус турнира во вкладке «Основное».')}</Note>
      )}

      {stage.kind === 'swiss' && (
        <div className="mt-3 rounded border border-line bg-ink/50 p-3">
          <div className="label mb-2">{tr('Корзины прогноза · {v}', { v: stage.variant === 'groups' ? tt('групповой этап: «кто пройдёт»') : tt('швейцарка до 3 побед / 3 поражений') })}</div>
          <div className="flex flex-wrap items-start gap-3">
            {(
              [
                ['team_count', tt('Команд'), 4, 32],
                ...(stage.variant === 'groups'
                  ? [['slots_adv', tt('Проходят'), 1, 32]]
                  : [['slots_30', tt('Слотов 3:0'), 0, 16], ['slots_adv', tt('Слотов 3:1 / 3:2'), 0, 32], ['slots_03', tt('Слотов 0:3'), 0, 16]]),
              ] as [(typeof SLOTS)[number], string, number, number][]
            ).map(([k, label, min, max]) => (
              <Field key={k} label={label} className="w-28">
                <NumberField className="field h-10 py-1" min={min} max={max} value={f[k]} disabled={!slotsOpen} onChange={(v) => set({ [k]: v })} />
              </Field>
            ))}
          </div>
          <div className={clsx('mt-2 text-xs', out < 0 ? 'text-red-300' : 'text-mute')}>
            {out < 0
              ? tt('Слотов прогноза больше, чем команд в этапе')
              : tr('Слотов в прогнозе: {v} · вылет без прогноза: {v2}', { v: <b className="num text-fog">{f.team_count - out}</b>, v2: <b className="num text-fog">{out}</b> })}
          </div>
          {!slotsOpen && !settled && <Note className="mt-2">{tt('Число команд и слотов меняется, пока этап в статусе UPCOMING и на него нет прогнозов.')}</Note>}
          {next && passes > seats && (
            <Note tone="warn" className="mt-2">{tt('Проходят {n} команд, а в следующем этапе мест {seats}: перейти дальше не получится. Измените число команд и слотов.', { n: passes, seats })}</Note>
          )}
        </div>
      )}
    </div>
  );
}

// =========================================================================== состав швейцарки и групп
function Roster({ stage, b, teams, teamMap, reload }: StageProps) {
  const { busy, run } = useRun(reload);
  const stored = stageTeamIds(b, stage);
  const settled = !!b.tournament.settled_at;
  const roster = useDraft(`roster:${stage.id}`, stored, { merge: mergeRoster, locked: settled });
  const [q, setQ] = useState('');
  const ids = roster.value;
  const cap = stage.team_count;
  // открытый этап с неполным составом сервер прогнозов не принимает
  const partial = stage.status !== 'draft' && ids.length !== cap;

  // состав закрытого этапа собран: справочник не нужен, пока не убрали команду
  const catalog = !settled && (stage.status === 'draft' || ids.length !== cap);

  // команды из предыдущего этапа, прошедшие дальше — для быстрого заполнения
  const prev = b.stages.find((s) => s.ord === stage.ord - 1);
  const passed = (prev ? passedIds(b, prev) : []).filter((id) => !ids.includes(id));
  const pool = teams.filter((t) => !ids.includes(t.id) && (!q || `${t.name} ${t.tag}`.toLowerCase().includes(q.trim().toLowerCase())));

  return (
    <div className={clsx('mt-5 grid gap-4', catalog && 'xl:grid-cols-2')}>
      <div className="min-w-0">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="label">{tt('Состав этапа (порядок = посев)')}</span>
          <span className={clsx('num text-sm font-bold', ids.length === cap ? 'text-emerald' : 'text-gold')}>
            {ids.length}/{cap}
          </span>
        </div>
        <div className={clsx('grid grid-cols-2 gap-1.5 sm:grid-cols-4', catalog && 'xl:grid-cols-2 2xl:grid-cols-4')}>
          {ids.map((id, i) => (
            <button
              key={id}
              type="button"
              disabled={settled}
              onClick={() => roster.set(ids.filter((x) => x !== id))}
              className="group flex min-h-10 min-w-0 items-center gap-2 rounded border border-line bg-ink px-2 py-1.5 text-left text-xs hover:border-ruby/60 disabled:pointer-events-none"
              title={tt('Убрать из этапа')}
            >
              <span className="num w-4 shrink-0 text-mute">{i + 1}</span>
              <TeamLogo team={teamMap.get(id)} size={22} />
              <span className="truncate font-semibold text-white">{teamMap.get(id)?.tag ?? '?'}</span>
              {!settled && <Glyph name="close" className="ml-auto h-3.5 w-3.5 shrink-0 text-mute group-hover:text-red-300" />}
            </button>
          ))}
        </div>
        {!settled && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              size="sm"
              loading={!!busy}
              disabled={!roster.dirty || ids.length > cap || partial}
              onClick={() =>
                run('roster', async () => {
                  await api.admin.setStageTeams(stage.id, ids, stored);
                  return tt('Состав сохранён');
                })
              }
            >
              {tt('Сохранить состав')}
            </Button>
            {passed.length > 0 && ids.length < cap && (
              <Button size="sm" variant="outline" onClick={() => roster.set([...ids, ...passed].slice(0, cap))}>
                {tt('+ Прошедшие из «{v}» ({n})', { v: stageLabel(b.stages, prev!), n: passed.length })}
              </Button>
            )}
            {roster.dirty && (
              <Button size="sm" variant="ghost" onClick={roster.reset}>
                {tt('Вернуть сохранённый')}
              </Button>
            )}
            {ids.length > 0 && stage.status === 'draft' && (
              <Button size="sm" variant="ghost" onClick={() => roster.set([])}>
                {tt('Очистить')}
              </Button>
            )}
          </div>
        )}
        {roster.clash && <ClashNote />}
        {roster.dirty && ids.length > cap && <Note tone="bad" className="mt-2">{tt('Команд больше, чем мест в этапе: уберите лишние.')}</Note>}
        {roster.dirty && partial && (
          <Note tone="warn" className="mt-2">{tt('Этап уже не в статусе UPCOMING, поэтому состав должен быть полным. Чтобы сменить одну команду, используйте «Заменить команду» ниже.')}</Note>
        )}
      </div>
      {catalog && (
        <div className="min-w-0">
          <div className="mb-2 flex items-center gap-2">
            <span className="label">{tt('Справочник — клик добавляет')}</span>
            <input className="field ml-auto h-10 w-44 py-1 text-sm" placeholder={tt('Поиск')} aria-label={tt('Поиск')} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="grid max-h-72 grid-cols-2 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-3">
            {pool.map((t) => (
              <button
                key={t.id}
                type="button"
                disabled={ids.length >= cap}
                onClick={() => roster.set([...ids, t.id])}
                className="flex min-h-10 min-w-0 items-center gap-2 rounded border border-line bg-carbon-2 px-2 py-1.5 text-left text-xs hover:border-gold/60 disabled:opacity-40"
              >
                <TeamLogo team={t} size={22} />
                <span className="truncate text-fog">{t.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
