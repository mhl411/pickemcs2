import clsx from 'clsx';
import { useState } from 'react';
import { Glyph } from '../../components/icons';
import { TeamLogo } from '../../components/TeamLogo';
import { Button, DateTimeField, Field, formOk } from '../../components/ui';
import { rawApi as api } from '../../lib/api';
import { stageLabel } from '../../lib/constants';
import { ERROR_TEXT } from '../../lib/errors';
import { ask, dateTime } from '../../lib/format';
import { PHASE_META, stagePhase } from '../../lib/stage-phase';
import { t as tt, tr } from '../../i18n';
import { advanceDiff, byRank, hasMatchTime, mergeRoster, mismatches, nextStage, pairsPending, passedIds, resultsAllowed, stageComplete, stageSize, stageTeamIds } from './logic';
import { ClashNote, Note, useDraft, useKept, useRun, type StageProps } from './shared';

/**
 * Завершить этап и собрать следующий: прошедшие + приглашённые (RPC advance_tournament_stage).
 * Переход можно повторить, пока на следующий этап нет прогнозов, — например, если итоги исправили позже.
 */
export function AdvancePanel({ stage, b, teams, teamMap, reload }: StageProps) {
  const { busy, run } = useRun(reload);
  const [openNext, setOpenNext] = useKept(`advance:${stage.id}:open`, true);
  const [q, setQ] = useState('');

  const next = nextStage(b, stage);
  const phase = stagePhase(stage);
  const nextPhase = next && stagePhase(next);
  const names = (ids: string[]) => ids.map((id) => teamMap.get(id)?.name ?? '?').join(', ');

  const diff = next && advanceDiff(b, stage, next);
  // переход сделан, пусть и с другого устройства, — выбранное до него больше не нужно
  const salt = String(phase === 'finished');
  // приглашённых могли заранее вписать в состав следующего этапа
  const picked = useDraft(`advance:${stage.id}:teams`, diff?.invited ?? [], { salt, merge: mergeRoster });
  const lock = useDraft(`advance:${stage.id}:lock`, next?.lock_at ?? '', { salt });
  const noPairs = !!next && !!diff && pairsPending(next, diff);
  const stale = phase === 'finished' && !!diff && !noPairs && (diff.missing.length > 0 || diff.extra.length > 0 || !diff.full);
  const repeat = stale && (nextPhase === 'upcoming' || nextPhase === 'open');
  const differences = stale && (
    <Note tone="warn">
      <div className="font-semibold">{tt('Состав следующего этапа не совпадает с итогами этого')}</div>
      {diff.missing.length > 0 && <div>{tt('Прошли, но в следующем этапе их нет: {names}', { names: names(diff.missing) })}</div>}
      {diff.extra.length > 0 && <div>{tt('Не прошли, но стоят в следующем этапе: {names}', { names: names(diff.extra) })}</div>}
      <div className="mt-1">
        {repeat
          ? tt('Перейдите ещё раз: состав соберётся заново. Если на следующий этап уже есть прогнозы, сервер откажет — тогда замените команды по одной.')
          : tt('Следующий этап уже закрыт: замените команды по одной кнопкой «Заменить команду».')}
      </div>
    </Note>
  );

  if (b.tournament.settled_at || (phase === 'finished' && !repeat)) {
    return (
      <div className="mt-4 space-y-2">
        <div className="rounded border border-line bg-ink/50 px-3 py-2 text-xs text-mute">
          {tr('Этап завершён (FINISHED){v}.', { v: next ? tt(' · следующий: {next} — {short}', { next: stageLabel(b.stages, next), short: PHASE_META[nextPhase!].short }) : '' })}
        </div>
        {!b.tournament.settled_at && noPairs && <Note tone="warn">{tt('Пары плей-офф ещё не расставлены: задайте их в карточке плей-офф ниже.')}</Note>}
        {!b.tournament.settled_at && differences}
      </div>
    );
  }

  const title = next ? tt('Завершить и протолкнуть в «{next}»', { next: stageLabel(b.stages, next) }) : tt('Завершить последний этап');
  if (!resultsAllowed(stage)) {
    return (
      <div className="mt-4 rounded border border-line bg-ink/50 p-3">
        <div className="label">{title}</div>
        <Note className="mt-1.5">{phase === 'open' ? tt('Сначала дождитесь lock этапа') : tt('Сначала откройте этап и дождитесь дедлайна')}</Note>
      </div>
    );
  }

  const passed = passedIds(b, stage);
  // приглашаются команды, не игравшие этот этап
  const played = new Set(stageTeamIds(b, stage));
  const invited = byRank(picked.value.filter((id) => !played.has(id)), teamMap);
  const need = next ? stageSize(b, next) : 0;
  const have = passed.length + invited.length;
  const free = teams.filter((t) => !played.has(t.id) && !invited.includes(t.id));
  const pool = byRank(free.filter((t) => !q || `${t.name} ${t.tag}`.toLowerCase().includes(q.trim().toLowerCase())).map((t) => t.id), teamMap);

  const lockAt = lock.value;
  // плей-офф открывается руками: сначала надо сверить пары
  const opens = !!next && next.kind === 'swiss' && openNext;
  const wrong = mismatches(stage, b.swissResults.filter((r) => r.stage_id === stage.id), b.swissMatches);
  const stop = !stageComplete(b, stage)
    ? tt('Внесите итоги этапа (вкладка «Результаты и расчёт»)')
    : wrong.length
      ? `${ERROR_TEXT.SWISS_RESULTS_MISMATCH}: ${names(wrong.map((x) => x.team_id))}`
      : !next
        ? null
        : have > need
          ? tt('Команд {have}, а в следующем этапе мест {need}. Уберите приглашённых или измените число команд и слотов этапа.', { have, need })
          : have < need
            ? tt('Не хватает команд: {n}. Пригласите их.', { n: need - have })
            : opens && !(Date.parse(lockAt) > Date.now())
              ? ERROR_TEXT.LOCK_IN_PAST
              : null;

  const go = () =>
    run('go', async () => {
      if (!next) {
        if (!ask(tt('Завершить этап «{stage}»? После этого можно рассчитать турнир.', { stage: stage.name }))) return;
        await api.admin.setStage(stage.id, 'settled');
        return tt('Этап завершён — можно запускать расчёт турнира');
      }
      const label = stageLabel(b.stages, next);
      const question = [
        tt('Завершить «{stage}» и собрать состав «{next}»?', { stage: stageLabel(b.stages, stage), next: label }),
        tt('Прошли: {n}. Приглашены: {v}.', { n: passed.length, v: invited.length }),
        next.kind === 'playoffs' && stageTeamIds(b, next).length > 0 && tt('Пары, расставленные вручную, могут сброситься.'),
        opens ? tt('Приём прогнозов откроется сразу, дедлайн — {v}.', { v: dateTime(lockAt) }) : nextPhase === 'open' ? tt('Приём прогнозов на него уже открыт.') : tt('Приём прогнозов пока не откроется.'),
      ]
        .filter(Boolean)
        .join('\n\n');
      if (!ask(question)) return;
      // дедлайн не трогали — сервер оставит тот, что хранится у следующего этапа
      const r = await api.admin.advanceStage(stage.id, invited, lock.dirty ? lockAt : null, opens);
      picked.reset();
      lock.reset();
      setOpenNext(true);
      const done = tt('Проталкивание: {advanced} прошли + {invited} приглашены → {next}', { advanced: r.advanced, invited: r.invited, next: label });
      if (next.kind !== 'playoffs') return done;
      return `${done}. ${r.pairs_needed ? tt('Теперь расставьте пары и откройте приём.') : tt('Проверьте пары и откройте приём.')}`;
    });

  return (
    <div className="mt-4 rounded border border-gold/30 bg-gold/[0.04] p-3" data-form>
      <div className="label text-gold">{title}</div>
      {repeat && <div className="mt-2">{differences}</div>}
      {next && (
        <div className="mt-2 grid gap-3 lg:grid-cols-2">
          <div className="min-w-0">
            <div className="mb-1.5 text-xs text-mute">
              {tr('Прошли: {v} · приглашены: {v2} · нужно: <0>{have}/{need}</0>', { v: <b className="num text-fog">{passed.length}</b>, v2: <b className="num text-fog">{invited.length}</b>, have, need }, [
                <b className={clsx('num', have === need ? 'text-emerald' : 'text-gold')} />,
              ])}
            </div>
            <div className="flex flex-wrap gap-1">
              {invited.map((id, i) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => picked.set(invited.filter((x) => x !== id))}
                  className="inline-flex min-h-8 items-center gap-1 rounded-sm border border-sky/40 bg-sky/10 px-1.5 text-xs text-sky hover:border-ruby/60"
                  title={tt('Убрать приглашение')}
                >
                  {next.kind === 'swiss' && <span className="num text-mute">{i + 1}</span>}
                  <TeamLogo team={teamMap.get(id)} size={16} plate={false} /> {teamMap.get(id)?.tag}
                  <Glyph name="close" className="h-3 w-3" />
                </button>
              ))}
              {passed.map((id) => (
                <span key={id} className="inline-flex min-h-8 items-center gap-1 rounded-sm border border-emerald/30 bg-emerald/10 px-1.5 text-xs text-emerald">
                  <TeamLogo team={teamMap.get(id)} size={16} plate={false} /> {teamMap.get(id)?.tag}
                </span>
              ))}
            </div>
            {invited.length > 0 && hasMatchTime(b) && next.kind === 'swiss' && <Note className="mt-2">{tt('Приглашённые займут первые места посева в порядке рейтинга Valve, прошедшие — за ними.')}</Note>}
            {invited.length > 0 && next.kind === 'playoffs' && <Note className="mt-2">{tt('С приглашёнными пары плей-офф автоматически не расставить: их нужно задать вручную.')}</Note>}
          </div>
          {(passed.length < need || invited.length > 0) && (
            <div className="min-w-0">
              <input className="field h-10 py-1" placeholder={tt('Пригласить команду: поиск…')} aria-label={tt('Пригласить команду: поиск…')} value={q} onChange={(e) => setQ(e.target.value)} />
              <div className="mt-1 flex max-h-32 flex-wrap gap-1 overflow-y-auto">
                {pool.map((id) => (
                  <button
                    key={id}
                    type="button"
                    disabled={have >= need}
                    onClick={() => picked.set([...invited, id])}
                    className="min-h-8 rounded-sm border border-line px-2 text-xs text-fog hover:border-sky/60 disabled:opacity-40"
                    title={teamMap.get(id)?.name}
                  >
                    + {teamMap.get(id)?.tag}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-end gap-3">
        {next && (
          <Field label={`Lock · ${stageLabel(b.stages, next)}`} className="w-full sm:w-60">
            <DateTimeField className="field" value={lockAt} onChange={lock.set} />
          </Field>
        )}
        {next?.kind === 'swiss' && (
          <label className="flex min-h-11 items-center gap-2 text-sm text-fog">
            {tr('{v}Сразу открыть приём (OPEN)', { v: <input type="checkbox" className="h-4 w-4 accent-[#F59E0B]" checked={openNext} onChange={(e) => setOpenNext(e.target.checked)} /> })}
          </label>
        )}
        <Button className="w-full whitespace-normal sm:ml-auto sm:w-auto" loading={!!busy} disabled={!!stop} onClick={(e) => formOk(e.currentTarget) && void go()}>
          {repeat ? tt('Собрать следующий этап заново') : next ? tt('Зафиксировать итоги и протолкнуть') : tt('Зафиксировать итоги (FINISHED)')}
        </Button>
      </div>
      {picked.clash && <ClashNote />}
      {stop ? (
        <Note className="mt-2">{stop}</Note>
      ) : (
        next?.kind === 'playoffs' && <Note className="mt-2">{tt('Приём на плей-офф откроете сами: сначала сверьте пары с сеткой события, затем поставьте этапу статус OPEN.')}</Note>
      )}
    </div>
  );
}
