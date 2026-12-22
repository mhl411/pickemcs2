import clsx from 'clsx';
import { useEffect, useMemo, useState } from 'react';
import type { BonusAnswer, BonusQuestion } from '../../lib/types';
import { Button, Empty } from '../../components/ui';
import { LockClock } from '../../components/LockTimer';
import { Glyph } from '../../components/icons';
import { plural } from '../../lib/format';
import { t as tt, tr } from '../../i18n';

export function BonusQuestions({
  questions,
  answers,
  onSave,
  saving,
  canSave,
}: {
  questions: BonusQuestion[];
  answers: BonusAnswer[];
  onSave: (a: BonusAnswer[]) => Promise<void>;
  saving: boolean;
  canSave: boolean;
}) {
  const initial = useMemo(() => Object.fromEntries(answers.map((a) => [a.question_id, a.option_id])), [answers]);
  const [draft, setDraft] = useState<Record<string, string>>(initial);
  useEffect(() => setDraft(initial), [initial]);

  const dirty = Object.entries(draft).some(([q, o]) => initial[q] !== o);
  const total = questions.reduce((n, q) => n + (q.is_void ? 0 : q.points), 0);

  if (!questions.length) return <Empty title={tt('Бонусных вопросов нет')}>{tt('Администратор ещё не добавил вопросы к этому турниру.')}</Empty>;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-mute sm:mb-4">
        <span>{tr('До {v} бонусных {total} в таблицу турнира и сезонный рейтинг.', { v: <b className="num text-white">{total}</b>, total: plural(total, [tt('очка'), tt('очков'), tt('очков')]) })}</span>
        <span>{tt('без коэффициентов')}</span>
      </div>
      <div className="grid gap-1.5 sm:gap-3 lg:grid-cols-2">
        {questions.map((q) => {
          const locked = Date.now() >= Date.parse(q.lock_at) || q.is_void;
          const resolved = !!q.correct_option_id;
          return (
            <section key={q.id} className="panel p-3 sm:p-4">
              <header className="mb-3 sm:mb-4">
                <h3 className="text-[15px] font-semibold leading-snug tracking-normal text-white sm:text-base">{q.prompt}</h3>
                <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[13px]">
                  <span className="num font-bold text-emerald">{tr('+{points} очк.', { points: q.points })}</span>
                  {q.is_void ? <span className="text-red-300">{tt('аннулирован')}</span> : <LockClock lockAt={q.lock_at} className="text-[13px] !font-semibold" />}
                </div>
              </header>
              <div className="flex flex-wrap gap-1.5 sm:gap-2" role="radiogroup" aria-label={q.prompt}>
                {q.options.map((o) => {
                  const chosen = draft[q.id] === o.id;
                  const correct = resolved && q.correct_option_id === o.id;
                  return (
                    <button
                      key={o.id}
                      type="button"
                      role="radio"
                      aria-checked={chosen}
                      disabled={locked}
                      onClick={() => setDraft((d) => ({ ...d, [q.id]: o.id }))}
                      className={clsx(
                        'press flex min-h-11 items-center gap-2 rounded-sm border px-3.5 text-[13px] font-semibold sm:text-[14px]',
                        chosen ? 'border-gold bg-gold/15 text-white' : 'border-line bg-ink text-fog hover:border-fog/40',
                        correct && 'border-emerald bg-emerald/15 text-emerald',
                        resolved && chosen && !correct && 'border-ruby bg-ruby/10 text-red-300',
                        locked && !chosen && !correct && 'opacity-50',
                      )}
                    >
                      {o.label}
                      {correct && <Glyph name="check" className="h-3.5 w-3.5" />}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
      <div className="sticky bottom-0 mt-3 flex justify-end border-t border-line bg-ink py-3">
        <Button
          disabled={!dirty || !canSave}
          loading={saving}
          onClick={() =>
            onSave(
              Object.entries(draft)
                .filter(([qid, oid]) => {
                  const q = questions.find((x) => x.id === qid);
                  return initial[qid] !== oid && q && !q.is_void && Date.now() < Date.parse(q.lock_at);
                })
                .map(([question_id, option_id]) => ({ question_id, option_id })),
            )
          }
        >{tt('Сохранить ответы')}</Button>
      </div>
    </div>
  );
}
