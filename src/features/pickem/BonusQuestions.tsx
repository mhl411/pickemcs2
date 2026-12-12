import clsx from 'clsx';
import { motion } from 'framer-motion';
import { useEffect, useMemo, useState } from 'react';
import type { BonusAnswer, BonusQuestion } from '../../lib/types';
import { Button, Empty } from '../../components/ui';
import { LockTimer } from '../../components/LockTimer';
import { plural } from '../../lib/format';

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

  if (!questions.length) return <Empty title="Бонусных вопросов нет">Администратор ещё не добавил вопросы к этому турниру.</Empty>;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3 text-sm text-mute">
        <span>
          До <b className="text-gold">{total}</b> бонусных {plural(total, ['очка', 'очков', 'очков'])} в таблицу турнира и сезонный рейтинг.
        </span>
        <span className="rounded-md border border-line px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest">без коэффициентов</span>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {questions.map((q, qi) => {
          const locked = Date.now() >= Date.parse(q.lock_at) || q.is_void;
          const resolved = !!q.correct_option_id;
          return (
            <motion.section
              key={q.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: qi * 0.05 }}
              className="panel p-4"
            >
              <header className="mb-3 flex items-start gap-3">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-gold/40 bg-gold/10 font-display text-gold">
                  {qi + 1}
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="font-bold leading-snug text-white">{q.prompt}</h3>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] font-bold text-emerald">+{q.points} очк.</span>
                    {q.is_void ? (
                      <span className="label text-ruby">аннулирован</span>
                    ) : (
                      <LockTimer lockAt={q.lock_at} compact />
                    )}
                  </div>
                </div>
              </header>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={q.prompt}>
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
                        'min-h-10 whitespace-nowrap rounded-md border px-3.5 py-2 text-sm font-semibold transition',
                        chosen ? 'border-gold bg-gold/15 text-white' : 'border-line bg-ink text-fog hover:border-fog/40',
                        correct && 'border-emerald bg-emerald/15 text-emerald',
                        resolved && chosen && !correct && 'border-ruby bg-ruby/10 text-red-300',
                        locked && !chosen && !correct && 'opacity-50',
                      )}
                    >
                      {o.label}
                      {correct && ' ✓'}
                    </button>
                  );
                })}
              </div>
            </motion.section>
          );
        })}
      </div>
      <div className="mt-4 flex justify-end">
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
        >
          Сохранить ответы
        </Button>
      </div>
    </div>
  );
}
