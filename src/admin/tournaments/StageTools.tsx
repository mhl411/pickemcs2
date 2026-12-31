import { useState } from 'react';
import { Button, Field } from '../../components/ui';
import { rawApi as api } from '../../lib/api';
import { ask, plural } from '../../lib/format';
import type { ConfirmResult, Stage } from '../../lib/types';
import { t as tt } from '../../i18n';
import { firstRound, hasResults, stageTeamIds } from './logic';
import { Note, useRun, type StageProps } from './shared';

const players = (n: number) => `${n} ${plural(n, [tt('игрок'), tt('игрока'), tt('игроков')])}`;

/**
 * Правка, которая задевает чужие прогнозы: первый вызов только считает их (без прогнозов — сразу выполняет),
 * второй — после согласия. null — админ передумал.
 */
export async function confirmed(call: (confirm: boolean) => Promise<ConfirmResult>, question: string): Promise<ConfirmResult | null> {
  const r = await call(false);
  if (!r.needs_confirm) return r;
  return ask(tt('Уже сохранили прогноз на этот этап: {players}.', { players: players(r.entries) }) + '\n\n' + question) ? call(true) : null;
}
export const movedText = (r: ConfirmResult) =>
  r.entries ? ' ' + tt('Выборов перенесено: {moved}, снято: {cleared}.', { moved: r.moved ?? 0, cleared: r.cleared ?? 0 }) : '';

/** Замена команды: место в посеве, матчи и прогнозы переходят новой */
export function ReplaceTeam({ stage, b, teams, teamMap, reload }: StageProps) {
  const { busy, run } = useRun(reload);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const ids = stageTeamIds(b, stage);
  if (!ids.length || b.tournament.settled_at) return null;
  const name = (id: string) => teamMap.get(id)?.name ?? tt('? Неизвестно');
  const old = ids.includes(from) ? from : '';
  const next = ids.includes(to) ? '' : to;
  const played = stage.kind === 'playoffs' && firstRound(b, stage).some((m) => (m.team_a === old || m.team_b === old) && (m.winner || m.score_a != null || m.score_b != null));

  return (
    <div className="mt-4 rounded border border-line bg-ink/40 p-3">
      <div className="label mb-2">{tt('Заменить команду: место в посеве, матчи и прогнозы перейдут новой')}</div>
      <div className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
        <Field label={tt('Кто выбывает')}>
          <select className="field h-10 py-1" value={old} onChange={(e) => setFrom(e.target.value)}>
            <option value="">—</option>
            {ids.map((id) => (
              <option key={id} value={id}>
                {name(id)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={tt('Кто вместо неё')}>
          <select className="field h-10 py-1" value={next} onChange={(e) => setTo(e.target.value)}>
            <option value="">—</option>
            {teams
              .filter((t) => !ids.includes(t.id))
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
          </select>
        </Field>
        <Button
          size="sm"
          variant="outline"
          className="h-10"
          loading={!!busy}
          disabled={!old || !next}
          onClick={() =>
            run('replace', async () => {
              const r = await confirmed(
                (confirm) => api.admin.replaceStageTeam(stage.id, old, next, confirm),
                tt('Заменить {from} на {to}? Выборы игроков с этой командой перейдут новой.', { from: name(old), to: name(next) }),
              );
              if (!r) return;
              setFrom('');
              setTo('');
              return tt('{from} заменена на {to}.', { from: name(old), to: name(next) }) + movedText(r);
            })
          }
        >
          {tt('Заменить команду')}
        </Button>
      </div>
      {played && <Note className="mt-2">{tt('У матча этой команды уже есть результат: счёт и победитель сбросятся.')}</Note>}
    </div>
  );
}

/** Убрать все результаты этапа: например, чтобы открыть его заново */
export function ClearResults({ stage, b, reload, onDone }: Pick<StageProps, 'stage' | 'b' | 'reload'> & { onDone?: () => void }) {
  const { busy, run } = useRun(reload);
  if (!hasResults(b, stage) || b.tournament.settled_at) return null;
  return (
    <Button
      size="sm"
      variant="danger"
      loading={!!busy}
      onClick={() =>
        run('clear', async () => {
          if (!ask(clearText(stage))) return;
          await api.admin.clearStageResults(stage.id);
          onDone?.();
          return tt('Результаты этапа очищены');
        })
      }
    >
      {tt('Очистить результаты')}
    </Button>
  );
}
const clearText = (s: Stage) =>
  s.kind === 'swiss'
    ? tt('Очистить результаты этапа «{name}»? Сотрутся итоги команд и счёт всех матчей. Сами матчи и прогнозы игроков останутся.', { name: s.name })
    : tt('Очистить результаты этапа «{name}»? Сотрутся счёт и победители всех матчей. Пары первого раунда и прогнозы игроков останутся.', { name: s.name });
