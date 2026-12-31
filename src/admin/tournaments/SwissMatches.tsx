import clsx from 'clsx';
import { Glyph } from '../../components/icons';
import { TeamLogo } from '../../components/TeamLogo';
import { Button, DateTimeField, Field, formOk, NumberField } from '../../components/ui';
import { swissRecords } from '../../features/pickem/live';
import { rawApi as api } from '../../lib/api';
import { ERROR_TEXT } from '../../lib/errors';
import { ask, dateTime, plural } from '../../lib/format';
import type { SwissMatch } from '../../lib/types';
import { t as tt } from '../../i18n';
import { badScore, bucketOf, changes, hasMatchTime, matchDoubts, mismatches, resultsAllowed, seriesWinner, stageTeamIds, type BestOf } from './logic';
import { ClashNote, Note, ScoreInput, useKept, useRun, type StageProps } from './shared';

const SWISS_POOLS = ['0:0', '1:0', '0:1', '2:0', '1:1', '0:2', '2:1', '1:2', '2:2'];
const roundOf = (pool: string) => pool.split(':').reduce((n, x) => n + Number(x), 0) + 1;

const blank = {
  id: '',
  /** матч, каким он был, когда его открыли: сохраняем только отличия */
  orig: null as SwissMatch | null,
  team_a: '',
  team_b: '',
  score_a: null as number | null,
  score_b: null as number | null,
  rounds_a: null as number | null,
  rounds_b: null as number | null,
  starts_at: null as string | null,
  /** победа не по счёту: неявка или техническое поражение */
  tech: '' as '' | 'a' | 'b',
  /** матч изменили, пока он был открыт в форме */
  clash: false,
};
/** Результат матча: счёт одной команды без другой ничего не значит, поэтому свой и чужой не смешиваем */
const SCORE = ['score_a', 'score_b', 'rounds_a', 'rounds_b', 'tech'] as const;
const pickScore = <T extends Pick<typeof blank, (typeof SCORE)[number]>>(x: T) => Object.fromEntries(SCORE.map((k) => [k, x[k]])) as Pick<T, (typeof SCORE)[number]>;
const formOf = (m: SwissMatch) => {
  const won = m.winner ? (m.winner === m.team_a ? 'a' : 'b') : '';
  return {
    id: m.id,
    pool: m.pool,
    team_a: m.team_a,
    team_b: m.team_b,
    score_a: m.score_a,
    score_b: m.score_b,
    rounds_a: m.rounds_a ?? null,
    rounds_b: m.rounds_b ?? null,
    starts_at: m.starts_at ?? null,
    best_of: m.best_of,
    tech: won === (seriesWinner(m.score_a, m.score_b, m.best_of) ?? '') ? ('' as const) : (won as typeof blank.tech),
  };
};

/** Матчи швейцарки и групп: список по пулам и форма одного матча */
export function SwissMatches({ stage, b, teamMap, reload }: Omit<StageProps, 'teams'>) {
  const { busy, run } = useRun(reload);
  const groups = stage.variant === 'groups';
  const list = b.swissMatches.filter((m) => m.stage_id === stage.id);
  const closed = resultsAllowed(stage);
  const [form, setF, put] = useKept(`match:${stage.id}`, { ...blank, pool: groups ? 'A' : '0:0', best_of: 3 as BestOf });
  const set = (x: Partial<typeof f>) => setF((v) => ({ ...v, ...x }));
  let f = form;
  // открытый в форме матч изменили в другом месте: нетронутые поля следуют за базой, свои правки ложатся поверх. Удалили — править больше нечего
  const now = list.find((m) => m.id === f.id);
  if (f.orig && now !== f.orig) {
    if (now) {
      const { orig, clash, ...fields } = f;
      const was = formOf(orig!);
      const mine = changes(was, fields);
      f = { ...formOf(now), ...mine, ...(SCORE.some((k) => k in mine) ? pickScore(f) : {}), orig: now, clash: clash || Object.keys(changes(was, formOf(now))).length > 0 };
    } else f = { ...f, ...blank };
    put(f);
  }
  // приём открыли снова: набранный до этого счёт сервер не примет
  if (!closed) f = { ...f, ...pickScore(f.orig ? formOf(f.orig) : blank) };
  const roster = stageTeamIds(b, stage);
  const settled = !!b.tournament.settled_at;
  const timed = hasMatchTime(b);
  const name = (id: string) => teamMap.get(id)?.name ?? '?';
  const names = (ids: string[]) => ids.map(name).join(', ');
  const pools = groups ? [...new Set(['A', 'B', 'C', 'D', ...list.map((m) => m.pool)])].sort() : SWISS_POOLS;

  const round = groups ? 1 : roundOf(f.pool);
  const ready = !!f.team_a && !!f.team_b && f.team_a !== f.team_b;
  const doubts = ready ? matchDoubts(stage, list, { id: f.id, round, pool: f.pool, team_a: f.team_a, team_b: f.team_b }) : null;
  const bad = badScore(f.score_a, f.score_b, f.best_of);
  const half = (f.score_a == null) !== (f.score_b == null);
  const side = f.tech || seriesWinner(f.score_a, f.score_b, f.best_of);
  const unsure = doubts
    ? [
        doubts.repeat && tt('Пара {a} — {b} на этом этапе уже есть.', { a: name(f.team_a), b: name(f.team_b) }),
        ...doubts.pool.map((x) => tt('{team} по прошлым раундам идёт {record}, а не {pool}.', { team: name(x.team_id), record: x.record, pool: f.pool })),
      ].filter((x): x is string => !!x)
    : [];
  const stop = f.team_a && f.team_a === f.team_b ? tt('Выберите две разные команды') : doubts?.busy.length ? `${ERROR_TEXT.TEAM_ALREADY_IN_ROUND}: ${names(doubts.busy)}` : bad ? ERROR_TEXT.BAD_SCORE : null;

  const save = () =>
    run('save', async () => {
      if (unsure.length && !ask(`${unsure.join('\n')}\n\n${tt('Всё равно сохранить матч?')}`)) return;
      // раунды хранятся с миграции 0020: пока база их не знает, пустые значения не отправляем
      const filled = f.best_of !== 1 && f.rounds_a != null && f.rounds_b != null;
      const known = list.some((m) => m.rounds_a !== undefined);
      const rounds = filled ? { rounds_a: f.rounds_a, rounds_b: f.rounds_b } : known ? { rounds_a: null, rounds_b: null } : {};
      const result = { team_a: f.team_a, team_b: f.team_b, score_a: f.score_a, score_b: f.score_b, best_of: f.best_of, winner: side ? (side === 'a' ? f.team_a : f.team_b) : null };
      const row: Partial<SwissMatch> = { stage_id: stage.id, round, pool: f.pool, ...result, ...rounds, ...(timed ? { starts_at: f.starts_at } : {}) };
      if (f.orig) {
        // меняли время, а счёт тем временем внесли с другого устройства — он остаётся. Сам результат отправляется целиком
        const diff = changes<Partial<SwissMatch>>(f.orig, row);
        if (Object.keys(result).some((k) => k in diff)) Object.assign(diff, result);
        if (!Object.keys(diff).length) return set(blank); // менять нечего: форма закрывается, «сохранён» не говорим
        await api.admin.saveSwissMatch({ id: f.id, ...diff });
      } else await api.admin.saveSwissMatch({ ord: Math.max(-1, ...list.filter((m) => m.pool === f.pool).map((m) => m.ord)) + 1, ...row });
      set(blank);
      return tt('Матч сохранён');
    });

  const remove = (m: SwissMatch) =>
    run(m.id, async () => {
      if (!ask(tt('Удалить матч {a} — {b}?', { a: name(m.team_a), b: name(m.team_b) }))) return;
      await api.admin.deleteSwissMatch(m.id);
      if (f.id === m.id) set(blank);
      return tt('Матч удалён');
    });

  const derive = () =>
    run('derive', async () => {
      const stored = b.swissResults.filter((r) => r.stage_id === stage.id);
      const rec = swissRecords(list);
      const fixed = mismatches(stage, stored, list).map((x) => x.team_id);
      // до миграции 0025 сервер стирал итоги команд, чья судьба по матчам не решена
      const lost = timed ? [] : stored.filter((r) => !bucketOf(rec.get(r.team_id))).map((r) => r.team_id);
      const warn = [fixed.length > 0 && tt('По матчам изменятся внесённые итоги: {names}.', { names: names(fixed) }), lost.length > 0 && tt('Сотрутся итоги команд без 3 побед или 3 поражений: {names}.', { names: names(lost) })].filter(Boolean);
      if (warn.length && !ask(`${warn.join('\n')}\n\n${tt('Продолжить?')}`)) return;
      const r = await api.admin.deriveSwissResults(stage.id);
      const head = tt('Корзины пересчитаны: {n} {teams}{v}', { n: r.count, teams: plural(r.count, [tt('команда'), tt('команды'), tt('команд')]), v: r.complete ? tt(' — все определены') : '' });
      return r.derived == null ? head : `${head}. ${tt('По матчам: {derived}, исправлено: {changed}, внесено вручную: {manual}.', { derived: r.derived, changed: r.changed ?? 0, manual: r.count - r.derived })}`;
    });

  const untimed = timed && !groups && !settled ? list.filter((m) => !m.winner && !m.starts_at).length : 0;

  return (
    <div className="mt-4 rounded border border-line bg-ink/40 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="label">
          {groups ? tt('Матчи групп') : tt('Матчи швейцарки · пулы 0:0 → 2:2')} · {list.length}
        </span>
        {!groups && (
          <Button size="sm" variant="outline" className="ml-auto" loading={busy === 'derive'} disabled={settled || !closed || !!busy || !list.some((m) => m.winner)} onClick={() => void derive()}>
            {tt('Корзины по матчам')}
          </Button>
        )}
      </div>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {pools
          .filter((p) => list.some((m) => m.pool === p))
          .map((p) => (
            <div key={p} className="min-w-0 rounded border border-line bg-carbon p-2">
              <div className="num mb-1 text-[11px] font-bold text-gold">{groups ? tt('Группа {p}', { p }) : p}</div>
              {list
                .filter((m) => m.pool === p)
                .sort((x, y) => x.ord - y.ord)
                .map((m) => (
                  <div key={m.id} className={clsx('py-0.5 text-xs', f.id === m.id && 'bg-gold/10')}>
                    <div className="flex items-center gap-1.5">
                      <TeamLogo team={teamMap.get(m.team_a)} size={18} />
                      <span title={name(m.team_a)} className={clsx('w-11 truncate', m.winner === m.team_a ? 'font-semibold text-white' : 'text-mute')}>
                        {teamMap.get(m.team_a)?.tag ?? '?'}
                      </span>
                      <span className="num font-bold text-fog">
                        {m.score_a ?? '–'}:{m.score_b ?? '–'}
                      </span>
                      <span title={name(m.team_b)} className={clsx('w-11 truncate text-right', m.winner === m.team_b ? 'font-semibold text-white' : 'text-mute')}>
                        {teamMap.get(m.team_b)?.tag ?? '?'}
                      </span>
                      <TeamLogo team={teamMap.get(m.team_b)} size={18} />
                      {!settled && (
                        <>
                          <button type="button" className="ml-auto grid h-9 w-9 place-items-center rounded text-mute hover:bg-white/5 hover:text-white" aria-label={tt('Изменить матч {a} — {b}', { a: name(m.team_a), b: name(m.team_b) })} onClick={() => setF({ ...formOf(m), orig: m, clash: false })}>
                            <Glyph name="edit" className="h-4 w-4" />
                          </button>
                          <button type="button" disabled={!!busy} className="grid h-9 w-9 place-items-center rounded text-mute hover:bg-white/5 hover:text-red-300" aria-label={tt('Удалить матч {a} — {b}', { a: name(m.team_a), b: name(m.team_b) })} onClick={() => void remove(m)}>
                            <Glyph name="close" className="h-4 w-4" />
                          </button>
                        </>
                      )}
                    </div>
                    {timed && !m.winner && <div className={clsx('pb-1 text-[11px]', m.starts_at ? 'text-mute' : 'text-amber-200')}>{m.starts_at ? dateTime(m.starts_at) : tt('без времени начала')}</div>}
                  </div>
                ))}
            </div>
          ))}
      </div>
      {untimed > 0 && <Note className="mt-2">{tt('Матчей без времени начала: {n}. Страховка пика работает, только когда время указано, и до начала матча.', { n: untimed })}</Note>}
      {!settled && (
        <div className="mt-3" data-form>
          <fieldset disabled={busy === 'save'} className="flex min-w-0 flex-wrap items-start gap-2">
            <Field label={groups ? tt('Группа') : tt('Пул')}>
              {groups ? (
                <input className="field h-10 w-20 py-1" value={f.pool} maxLength={8} onChange={(e) => set({ pool: e.target.value.toUpperCase().trim() })} />
              ) : (
                <select className="field h-10 w-24 py-1" value={f.pool} onChange={(e) => set({ pool: e.target.value })}>
                  {SWISS_POOLS.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              )}
            </Field>
            {(['team_a', 'team_b'] as const).map((k, i) => (
              <Field key={k} label={i ? tt('Команда B') : tt('Команда A')} className="w-[calc(50%-4px)] sm:w-44">
                <select className="field h-10 py-1" value={f[k]} onChange={(e) => set({ [k]: e.target.value })}>
                  <option value="">—</option>
                  {roster.map((id) => (
                    <option key={id} value={id}>
                      {name(id)}
                    </option>
                  ))}
                </select>
              </Field>
            ))}
            <Field label={tt('Формат')}>
              <select className="field h-10 w-20 py-1" value={f.best_of} onChange={(e) => set({ best_of: Number(e.target.value) as BestOf })}>
                <option value={1}>Bo1</option>
                <option value={3}>Bo3</option>
                <option value={5}>Bo5</option>
              </select>
            </Field>
            <div>
              <span className="label mb-1.5 block">{tt('Счёт')}</span>
              <div className="flex items-center gap-1">
                <ScoreInput digits={2} bad={bad} disabled={!closed} value={f.score_a} onChange={(score_a) => set({ score_a, tech: '' })} aria-label={tt('Счёт команды A')} />
                <span className="text-mute">:</span>
                <ScoreInput digits={2} bad={bad} disabled={!closed} value={f.score_b} onChange={(score_b) => set({ score_b, tech: '' })} aria-label={tt('Счёт команды B')} />
              </div>
            </div>
            {f.best_of !== 1 && (
              <div>
                <span className="label mb-1.5 block">{tt('Раунды за серию')}</span>
                <div className="flex items-start gap-1">
                  <NumberField className="field num h-10 w-14 px-1 py-0 text-center" optional max={999} disabled={!closed} value={f.rounds_a} onChange={(rounds_a) => set({ rounds_a })} aria-label={tt('Раунды команды A')} />
                  <span className="pt-2 text-mute">:</span>
                  <NumberField className="field num h-10 w-14 px-1 py-0 text-center" optional max={999} disabled={!closed} value={f.rounds_b} onChange={(rounds_b) => set({ rounds_b })} aria-label={tt('Раунды команды B')} />
                </div>
              </div>
            )}
            <Field label={tt('Победитель')} className="w-[calc(50%-4px)] sm:w-44">
              <select className="field h-10 py-1" value={f.tech} disabled={!closed || !ready} onChange={(e) => set({ tech: e.target.value as typeof f.tech })}>
                <option value="">{side && !f.tech ? tt('по счёту: {team}', { team: name(side === 'a' ? f.team_a : f.team_b) }) : tt('по счёту')}</option>
                {ready && <option value="a">{tt('{team} (технически)', { team: name(f.team_a) })}</option>}
                {ready && <option value="b">{tt('{team} (технически)', { team: name(f.team_b) })}</option>}
              </select>
            </Field>
            {timed && (
              <Field label={tt('Начало матча')} className="w-full sm:w-56">
                <DateTimeField className="field h-10 py-1" optional value={f.starts_at} onChange={(starts_at) => set({ starts_at })} />
              </Field>
            )}
            <div className="flex gap-2 sm:mt-[22px]">
              <Button size="sm" className="h-10" loading={busy === 'save'} disabled={!ready || !f.pool || !!stop || half || !!busy} onClick={(e) => formOk(e.currentTarget) && void save()}>
                {f.id ? tt('Сохранить матч') : tt('+ Матч')}
              </Button>
              {f.id && (
                <Button size="sm" variant="ghost" className="h-10" onClick={() => set(blank)}>
                  {tt('Отмена')}
                </Button>
              )}
            </div>
          </fieldset>
          {f.clash && <ClashNote />}
          {stop && <Note tone="bad" className="mt-2">{stop}</Note>}
          {!stop && unsure.length > 0 && <Note tone="warn" className="mt-2">{unsure.join(' ')}</Note>}
          {!stop && !side && f.score_a != null && f.score_b != null && <Note className="mt-2">{tt('По такому счёту серия не закончена: победителя пока не будет.')}</Note>}
          {!closed && <Note className="mt-2">{tt('Счёт и победителей можно внести после дедлайна этапа. Пары и время — уже сейчас.')}</Note>}
        </div>
      )}
    </div>
  );
}
