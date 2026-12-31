import clsx from 'clsx';
import type { BonusQuestion } from '../../lib/types';
import { Empty } from '../../components/ui';
import { LockClock } from '../../components/LockTimer';
import { Glyph } from '../../components/icons';
import { num, plural } from '../../lib/format';
import { questionOpen } from '../../lib/stage-phase';
import type { Picks } from './model';
import { t as tt, tr } from '../../i18n';

/** Очки с множителем бывают дробными: 5 × 1,5 = 7,5 */
const pts = (v: number) => num(v, Number.isInteger(v) ? 0 : 1);

export function BonusQuestions({
  questions,
  answers,
  onAnswer,
  readOnly,
  weight,
}: {
  questions: BonusQuestion[];
  /** вопрос → выбранный вариант: сохранённый или ещё нет */
  answers: Picks;
  onAnswer: (question: string, option: string) => void;
  readOnly: boolean;
  /** множитель бонусных очков: сезонный и VIP-турнира */
  weight: number;
}) {
  const total = questions.reduce((n, q) => n + (q.is_void ? 0 : q.points), 0) * weight;

  if (!questions.length) return <Empty title={tt('Бонусных вопросов нет')}>{tt('Администратор ещё не добавил вопросы к этому турниру.')}</Empty>;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-mute sm:mb-4">
        <span>{tr('До {v} бонусных {total} в таблицу турнира и сезонный рейтинг.', { v: <b className="num text-white">{pts(total)}</b>, total: plural(total, [tt('очка'), tt('очков'), tt('очков')]) })}</span>
        <span>{tt('Это не ставки.')}</span>
      </div>
      <div className="grid gap-1.5 sm:gap-3 lg:grid-cols-2">
        {questions.map((q) => {
          const open = questionOpen(q);
          const locked = !open || readOnly;
          const resolved = !!q.correct_option_id;
          return (
            <section key={q.id} className="panel p-3 sm:p-4">
              <header className="mb-3 sm:mb-4">
                <h3 className="text-[15px] font-semibold leading-snug tracking-normal text-white sm:text-base">{q.prompt}</h3>
                <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[13px]">
                  <span className="num font-bold text-emerald">{tr('+{points} очк.', { points: pts(q.points * weight) })}</span>
                  {q.is_void ? <span className="text-red-300">{tt('аннулирован')}</span> : <LockClock lockAt={q.lock_at} forcedLocked={!open} className="text-[13px] !font-semibold" />}
                </div>
              </header>
              <div className="flex flex-wrap gap-1.5 sm:gap-2" role="radiogroup" aria-label={q.prompt}>
                {q.options.map((o) => {
                  const chosen = answers[q.id] === o.id;
                  const correct = resolved && q.correct_option_id === o.id;
                  return (
                    <button
                      key={o.id}
                      type="button"
                      role="radio"
                      aria-checked={chosen}
                      disabled={locked}
                      onClick={() => onAnswer(q.id, o.id)}
                      className={clsx(
                        'press flex min-h-11 items-center gap-2 rounded-sm border px-3.5 text-[13px] font-semibold sm:text-[14px]',
                        correct
                          ? clsx('border-emerald text-emerald', chosen ? 'bg-emerald/15' : 'bg-ink')
                          : resolved && chosen
                            ? 'border-ruby bg-ruby/10 text-red-300'
                            : chosen
                              ? 'border-gold bg-gold/15 text-white'
                              : clsx('border-line bg-ink text-fog', locked ? 'opacity-50' : 'hover:border-fog/40'),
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
    </div>
  );
}
