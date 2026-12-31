import clsx from 'clsx';
import { useState } from 'react';
import { Glyph } from '../../components/icons';
import { Button, DateTimeField, Empty, Field, formOk, NumberField, Panel } from '../../components/ui';
import { rawApi as api } from '../../lib/api';
import { ask } from '../../lib/format';
import type { BonusOption, BonusQuestion, TournamentBundle } from '../../lib/types';
import { t as tt } from '../../i18n';
import { hasMatchTime } from './logic';
import { ClashNote, Note, useDraft, useEdit, useKept, useRun } from './shared';

interface Props {
  b: TournamentBundle;
  reload: () => Promise<unknown>;
}
type Run = ReturnType<typeof useRun>['run'];
const promptOk = (s: string) => s.trim().length >= 3;

// =========================================================================== вопросы и варианты
export function BonusEditor({ b, reload }: Props) {
  const { busy, run } = useRun(reload);
  const settled = !!b.tournament.settled_at;
  const firstLock = [...b.stages].sort((x, y) => x.ord - y.ord)[0]?.lock_at ?? b.tournament.starts_at;
  // до миграции 0025 сервер молча удалял вариант вместе с ответами игроков
  const guarded = hasMatchTime(b);
  return (
    <div className="space-y-3">
      {b.questions.map((q, i) => (
        <QuestionEditor key={q.id} q={q} index={i} settled={settled} guarded={guarded} busy={busy} run={run} />
      ))}
      {!b.questions.length && <Empty title={tt('Вопросов нет')}>{tt('Добавьте 3–5 вопросов: MVP, карта с наибольшим числом раундов, овертаймы в финале…')}</Empty>}
      {!settled && <NewQuestion tournamentId={b.tournament.id} ord={Math.max(0, ...b.questions.map((q) => q.ord)) + 1} lockAt={firstLock} busy={busy} run={run} />}
    </div>
  );
}

function NewQuestion({ tournamentId, ord, lockAt, busy, run }: { tournamentId: string; ord: number; lockAt: string; busy: string | null; run: Run }) {
  const [f, setF] = useKept(`question:new:${tournamentId}`, { prompt: '', points: 3, lock: null as string | null });
  const set = (x: Partial<typeof f>) => setF((v) => ({ ...v, ...x }));
  const { prompt, points, lock } = f;
  const add = () =>
    run('new', async () => {
      await api.admin.saveQuestion({ tournament_id: tournamentId, prompt: prompt.trim(), points, ord, lock_at: lock ?? lockAt });
      setF((v) => (v.prompt === prompt ? { ...v, prompt: '' } : v)); // следующий вопрос могли начать, пока сервер отвечал
      return tt('Вопрос добавлен');
    });
  return (
    <Panel className="p-4">
      <div className="label mb-2 text-gold">{tt('Новый вопрос')}</div>
      <div className="flex flex-wrap items-start gap-3" data-form>
        <Field label={tt('Вопрос')} hint={tt('Игроки увидят его сразу: сначала напишите текст, потом добавьте варианты')} className="min-w-[240px] flex-1">
          <input className="field" value={prompt} maxLength={160} placeholder={tt('Например: кто станет MVP турнира?')} onChange={(e) => set({ prompt: e.target.value })} />
        </Field>
        <Field label={tt('Очки')} className="w-24">
          <NumberField max={100} value={points} onChange={(points) => set({ points })} />
        </Field>
        <Field label={tt('Lock (дедлайн)')} className="w-full sm:w-56">
          <DateTimeField className="field" value={lock ?? lockAt} onChange={(lock) => set({ lock })} />
        </Field>
        <Button className="sm:mt-[22px]" variant="outline" loading={busy === 'new'} disabled={!promptOk(prompt) || !!busy} onClick={(e) => formOk(e.currentTarget) && void add()}>
          {tt('+ Вопрос')}
        </Button>
      </div>
    </Panel>
  );
}

function QuestionEditor({ q, index, settled, guarded, busy, run }: { q: BonusQuestion; index: number; settled: boolean; guarded: boolean; busy: string | null; run: Run }) {
  const { v: diff, clash, set, reset, sent, done } = useEdit<BonusQuestion>(`question:${q.id}`, q, { locked: settled ? ['prompt', 'points', 'lock_at'] : q.correct_option_id ? ['lock_at'] : [] });
  const [opt, setOpt] = useState('');
  const f = { ...q, ...diff };

  const save = async () => {
    const ok = await run(q.id, async () => {
      await api.admin.saveQuestion({ id: q.id, ...diff });
      sent();
      return tt('Вопрос сохранён');
    });
    if (ok) done();
  };
  const remove = () =>
    run(q.id, async () => {
      if (!ask(guarded ? tt('Удалить вопрос?') : `${tt('Удалить вопрос?')}\n\n${tt('Ответы игроков на него тоже удалятся.')}`)) return;
      await api.admin.deleteQuestion(q.id);
      return tt('Вопрос удалён');
    });
  const add = () =>
    run(q.id, async () => {
      await api.admin.saveOption({ question_id: q.id, label: opt.trim(), ord: Math.max(0, ...q.options.map((o) => o.ord)) + 1 });
      setOpt('');
    });

  return (
    <Panel className="p-4">
      <div className="flex flex-wrap items-start gap-3" data-form>
        <span className="mt-[22px] grid h-10 w-10 shrink-0 place-items-center rounded border border-gold/40 bg-gold/10 font-display text-gold">{index + 1}</span>
        <Field label={tt('Вопрос')} className="min-w-[220px] flex-1">
          <input className="field" value={f.prompt} maxLength={160} disabled={settled} onChange={(e) => set({ prompt: e.target.value })} />
        </Field>
        <Field label={tt('Очки')} className="w-24">
          <NumberField max={100} disabled={settled} value={f.points} onChange={(points) => set({ points })} />
        </Field>
        <Field label={tt('Lock (дедлайн)')} className="w-full sm:w-56">
          <DateTimeField className="field" disabled={settled || !!q.correct_option_id} value={f.lock_at} onChange={(lock_at) => set({ lock_at })} />
        </Field>
        {!settled && (
          <div className="flex flex-wrap items-center gap-2 sm:mt-[22px]">
            <Button variant="outline" disabled={!Object.keys(diff).length || !promptOk(f.prompt) || !!busy} loading={busy === q.id} onClick={(e) => formOk(e.currentTarget) && void save()}>
              {tt('Сохранить')}
            </Button>
            {Object.keys(diff).length > 0 && (
              <Button size="sm" variant="ghost" disabled={!!busy} onClick={reset}>
                {tt('Отменить правки')}
              </Button>
            )}
            <Button variant="ghost" className="text-red-300" disabled={!!busy} onClick={() => void remove()}>
              {tt('Удалить')}
            </Button>
          </div>
        )}
      </div>
      {clash && <ClashNote />}
      <div className="label mb-1.5 mt-3">{tt('Варианты ответа: название можно исправить прямо здесь')}</div>
      <div className="flex flex-wrap items-center gap-2">
        {q.options.map((o) => (
          <OptionEditor key={o.id} o={o} disabled={settled || !!busy} guarded={guarded} run={run} />
        ))}
        {!settled && (
          <form
            className="flex gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              if (opt.trim() && !busy) void add();
            }}
          >
            <input className="field h-10 w-44 py-1 text-sm" placeholder={tt('Новый вариант')} aria-label={tt('Новый вариант')} value={opt} maxLength={60} onChange={(e) => setOpt(e.target.value)} />
            <Button size="sm" variant="outline" type="submit" className="h-10" disabled={!!busy || !opt.trim()} aria-label={tt('Добавить вариант')}>
              +
            </Button>
          </form>
        )}
      </div>
      {q.options.length < 2 && <Note tone="warn" className="mt-2">{tt('Добавьте хотя бы два варианта: пока ответить на вопрос нельзя.')}</Note>}
    </Panel>
  );
}

function OptionEditor({ o, disabled, guarded, run }: { o: BonusOption; disabled: boolean; guarded: boolean; run: Run }) {
  const d = useDraft(`option:${o.id}`, o.label);
  const save = () => {
    const label = d.value.trim();
    if (!label) return d.reset();
    if (label !== o.label) void run(o.id, () => api.admin.saveOption({ id: o.id, label }).then(() => tt('Вариант переименован')));
  };
  return (
    <span className="inline-flex items-center rounded border border-line bg-ink focus-within:border-gold">
      <input
        className="h-10 w-36 bg-transparent pl-3 text-sm text-fog outline-none disabled:opacity-60"
        value={d.value}
        maxLength={60}
        disabled={disabled}
        aria-label={tt('Вариант ответа')}
        onChange={(e) => d.set(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
      <button
        type="button"
        disabled={disabled}
        className="grid h-10 w-9 place-items-center text-mute hover:text-red-300 disabled:opacity-45"
        aria-label={tt('Удалить вариант {label}', { label: o.label })}
        onClick={() =>
          void run(o.id, async () => {
            const text = tt('Удалить вариант «{label}»?', { label: o.label });
            if (!ask(guarded ? text : `${text}\n\n${tt('Ответы игроков, которые его выбрали, тоже удалятся.')}`)) return;
            await api.admin.deleteOption(o.id);
            return tt('Вариант удалён');
          })
        }
      >
        <Glyph name="close" className="h-3.5 w-3.5" />
      </button>
    </span>
  );
}

// =========================================================================== верные ответы
export function BonusAnswers({ b, reload }: Props) {
  const { busy, run } = useRun(reload);
  const settled = !!b.tournament.settled_at;
  if (!b.questions.length) return null;
  const chip = 'min-h-10 rounded border px-3 py-1 text-sm disabled:opacity-60';

  const mark = (q: BonusQuestion, id: string) =>
    run(q.id, async () => {
      const on = q.correct_option_id !== id;
      if (on && !q.correct_option_id && Date.now() < Date.parse(q.lock_at) && !ask(tt('Приём ответов на этот вопрос ещё открыт. Если отметить верный ответ, он закроется прямо сейчас. Продолжить?'))) return;
      await api.admin.setCorrectOption(q.id, on ? id : null);
      return on ? tt('Верный ответ отмечен') : tt('Отметка снята');
    });
  const toggleVoid = (q: BonusQuestion) =>
    run(q.id, async () => {
      if (!q.is_void && !ask(tt('Аннулировать вопрос? Очки за него никто не получит. Вернуть вопрос можно до расчёта.'))) return;
      await api.admin.setQuestionVoid(q.id, !q.is_void);
      return q.is_void ? tt('Вопрос возвращён') : tt('Вопрос аннулирован');
    });

  return (
    <Panel className="p-4">
      <div className="label mb-3 text-gold">{tt('Ответы на бонусные вопросы')}</div>
      <div className="space-y-4">
        {b.questions.map((q) => (
          <div key={q.id}>
            <div className={clsx('mb-1.5 font-semibold', q.is_void ? 'text-mute line-through' : 'text-white')}>{q.prompt}</div>
            <div className="flex flex-wrap items-center gap-2">
              {q.options.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  disabled={settled || !!busy || q.is_void}
                  aria-pressed={q.correct_option_id === o.id}
                  onClick={() => void mark(q, o.id)}
                  className={clsx(chip, q.correct_option_id === o.id ? 'border-emerald bg-emerald/15 text-emerald' : 'border-line text-fog hover:border-fog/40')}
                >
                  {o.label}
                </button>
              ))}
              {!q.options.length && <span className="text-sm text-mute">{tt('Нет вариантов: добавьте их во вкладке «Бонусные вопросы».')}</span>}
              <button type="button" disabled={settled || !!busy} aria-pressed={q.is_void} onClick={() => void toggleVoid(q)} className={clsx(chip, q.is_void ? 'border-ruby bg-ruby/10 text-red-300' : 'border-line text-mute hover:text-fog')}>
                {q.is_void ? tt('Аннулирован: вернуть') : tt('Аннулировать')}
              </button>
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}
