import clsx from 'clsx';
import { Button, Panel } from '../../components/ui';
import { rawApi as api } from '../../lib/api';
import { RESULT_LABEL } from '../../lib/constants';
import type { ResultBucket } from '../../lib/types';
import { t as tt, tr } from '../../i18n';
import { mergeMarks, mismatches, RESULT_KEYS, resultLimits, resultsAllowed, stageTeamIds } from './logic';
import { ClashNote, Note, TeamName, useDraft, useRun, type StageProps } from './shared';
import { ClearResults } from './StageTools';

const TONE: Record<ResultBucket, string> = {
  '3-0': 'border-gold bg-gold/15 text-gold',
  advance: 'border-emerald bg-emerald/15 text-emerald',
  '0-3': 'border-ruby bg-ruby/15 text-red-300',
  eliminated: 'border-fog/50 bg-white/10 text-fog',
};

/** Фактические итоги швейцарки или групп: корзина каждой команды */
export function SwissResults({ stage, b, teamMap, reload }: Omit<StageProps, 'teams'>) {
  const { busy, run } = useRun(reload);
  const roster = stageTeamIds(b, stage);
  const seen = b.swissResults.filter((r) => r.stage_id === stage.id).map(({ team_id, bucket }) => ({ team_id, bucket }));
  const stored = new Map(seen.map((r) => [r.team_id, r.bucket]));
  const settled = !!b.tournament.settled_at;
  const closed = resultsAllowed(stage);
  type Marks = Record<string, ResultBucket>;
  const inRoster = (v: Marks): Marks => Object.fromEntries(roster.flatMap((id) => (v[id] ? [[id, v[id]]] : [])));
  const server = inRoster(Object.fromEntries(stored));
  const d = useDraft(`results:${stage.id}`, server, { merge: mergeMarks(roster), locked: settled || !closed });
  // команду могли заменить уже после отметки: на экране её нет, а сервер из-за неё отказал бы
  const res = inRoster(d.value);
  const dirty = JSON.stringify(res) !== JSON.stringify(server);

  const groups = stage.variant === 'groups';
  const limit = resultLimits(stage);
  const keys = RESULT_KEYS.filter((k) => limit[k] > 0);
  const count = (k: ResultBucket) => Object.values(res).filter((v) => v === k).length;
  const complete = keys.every((k) => count(k) === limit[k]);
  const over = keys.some((k) => count(k) > limit[k]);
  const label = (k: ResultBucket) => (groups ? (k === 'advance' ? tt('ПРОШЁЛ') : tt('вылет')) : k === 'advance' ? '3-1/3-2' : k === 'eliminated' ? '1-3/2-3' : k);

  const list = Object.entries(res).map(([team_id, bucket]) => ({ team_id, bucket }));
  const wrong = new Map(mismatches(stage, list, b.swissMatches).map((x) => [x.team_id, x.actual]));

  const pick = (id: string, k: ResultBucket) => {
    const { [id]: was, ...rest } = res;
    // порядок ключей — как в составе: иначе «ничего не изменилось» выглядело бы правкой
    d.set(Object.fromEntries(roster.flatMap((x) => (x === id ? (was === k ? [] : [[x, k]]) : rest[x] ? [[x, rest[x]]] : []))));
  };

  return (
    <Panel className="p-4">
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="label text-gold">{tr('{name}: фактические итоги', { name: stage.name })}</div>
        <div className="num flex flex-wrap gap-2 text-xs sm:ml-auto">
          {keys.map((k) => (
            <span key={k} className={clsx('rounded border px-1.5 py-0.5', count(k) === limit[k] ? 'border-emerald/40 text-emerald' : count(k) > limit[k] ? 'border-ruby/50 text-red-300' : 'border-line text-mute')}>
              {groups ? label(k) : RESULT_LABEL[k]} {count(k)}/{limit[k]}
            </span>
          ))}
        </div>
      </div>
      {!closed && !settled && <Note className="mb-3">{tt('Итоги можно внести после дедлайна этапа: пока приём открыт, по ним был бы виден правильный прогноз.')}</Note>}
      {!roster.length ? (
        <div className="text-sm text-mute">{tt('Сначала задайте состав этапа.')}</div>
      ) : (
        <div className="grid gap-1.5 xl:grid-cols-2">
          {roster.map((id) => (
            <div key={id} className={clsx('flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded border bg-ink px-2 py-1.5', wrong.has(id) ? 'border-ruby/60' : 'border-line')}>
              <TeamName team={teamMap.get(id)} size={24} className="min-w-[120px] flex-1 text-sm font-semibold text-white" />
              <div className="flex gap-1">
                {keys.map((k) => (
                  <button
                    key={k}
                    type="button"
                    disabled={settled || !closed}
                    aria-pressed={res[id] === k}
                    onClick={() => pick(id, k)}
                    className={clsx('num min-h-10 whitespace-nowrap rounded border px-2 text-[11px] font-bold uppercase', res[id] === k ? TONE[k] : 'border-line text-mute enabled:hover:text-fog disabled:opacity-60')}
                  >
                    {label(k)}
                  </button>
                ))}
              </div>
              {wrong.has(id) && <div className="w-full text-xs text-red-300">{tt('По матчам — {v}', { v: label(wrong.get(id)!) })}</div>}
            </div>
          ))}
        </div>
      )}
      {d.clash && dirty && <ClashNote />}
      {wrong.size > 0 && (
        <Note tone="bad" className="mt-3">{tt('Итоги расходятся с матчами. Исправьте счёт матча или нажмите «Корзины по матчам» во вкладке «Этапы и команды»: иначе этап не завершить и турнир не рассчитать.')}</Note>
      )}
      {stage.status === 'settled' && !settled && <Note className="mt-3">{tt('Этап уже завершён. Если поменяете итоги, проверьте состав следующего этапа во вкладке «Этапы и команды».')}</Note>}
      {!settled && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button
            size="sm"
            disabled={!closed || !dirty || over}
            loading={!!busy}
            onClick={() =>
              run('save', async () => {
                await api.admin.setSwissResults(stage.id, list, seen);
                return complete ? tt('Итоги этапа зафиксированы') : tt('Итоги сохранены (неполные)');
              })
            }
          >
            {tt('Зафиксировать итоги')}
          </Button>
          {dirty && (
            <Button size="sm" variant="ghost" onClick={d.reset}>
              {tt('Отменить правки')}
            </Button>
          )}
          <ClearResults stage={stage} b={b} reload={reload} onDone={d.reset} />
          {!complete && !!roster.length && <span className="text-xs text-mute">{tt('Для расчёта нужно ровно: {v}.', { v: keys.map((k) => `${label(k).toLowerCase()} — ${limit[k]}`).join(', ') })}</span>}
        </div>
      )}
    </Panel>
  );
}
