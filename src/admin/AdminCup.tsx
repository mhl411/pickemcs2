import clsx from 'clsx';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Badge, Button, Field, Loader, Panel, SectionTitle, Toggle } from '../components/ui';
import { ask, dateShort, fromLocalInput, money, toLocalInput } from '../lib/format';
import { QUARTER_PRIZE_CENTS, quarterOf } from '../lib/quarter';
import type { QuarterDraw, QuarterPhase } from '../lib/types';
import { t as tt, tr } from '../i18n';

const PHASE_LABEL: Record<QuarterPhase, () => string> = {
  upcoming: () => tt('Скоро старт'),
  active: () => tt('Идёт квартал'),
  closed: () => tt('Ждёт розыгрыша'),
  settled: () => tt('Разыгран'),
};
const PHASE_TONE: Record<QuarterPhase, string> = {
  upcoming: 'text-sky',
  active: 'text-emerald',
  closed: 'text-gold',
  settled: 'text-mute',
};

/** Кубок $10 000: квартальные розыгрыши — даты, фонд, доли, претенденты и фиксация результата (всё считает сервер) */
export function AdminCup() {
  const draws = useAsync(() => api.admin.listQuarterDraws(), []);
  const [id, setId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!id && !creating && draws.data?.length) setId((draws.data.find((d) => d.status === 'scheduled') ?? draws.data[0]).id);
  }, [draws.data, id, creating]);

  if (draws.loading && !draws.data) return <Loader />;
  const d = draws.data?.find((x) => x.id === id);

  return (
    <div className="space-y-3">
      <SectionTitle
        kicker={tt('Квартальные розыгрыши · VIP · 0–1 ошибка')}
        title={tt('Кубок $10 000')}
        right={
          <Button
            onClick={() => {
              setCreating(true);
              setId(null);
            }}
          >{tt('+ Новый квартал')}</Button>
        }
      />
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[260px_minmax(0,1fr)]">
        <Panel className="h-fit p-2">
          {draws.data?.map((x) => (
            <button
              key={x.id}
              onClick={() => {
                setCreating(false);
                setId(x.id);
              }}
              className={clsx('flex w-full flex-col items-start rounded-md px-3 py-2.5 text-left', id === x.id ? 'bg-gold/10 ring-1 ring-gold/50' : 'hover:bg-white/5')}
            >
              <span className="font-bold text-white">{x.title}</span>
              <span className="font-mono text-[10px] uppercase tracking-widest text-mute">
                <span className={PHASE_TONE[x.phase]}>{PHASE_LABEL[x.phase]()}</span> · {money(x.pool_cents)}
              </span>
            </button>
          ))}
          {!draws.data?.length && <div className="p-3 text-sm text-mute">{tt('Кварталов пока нет')}</div>}
        </Panel>
        {creating ? (
          <DrawForm
            last={draws.data?.[0]}
            onSaved={async (nid) => {
              setCreating(false);
              await draws.reload();
              setId(nid);
            }}
          />
        ) : d ? (
          <div className="space-y-3">
            <DrawForm key={d.id + d.status} d={d} onSaved={() => draws.reload()} />
            <Qualifiers key={d.id + d.status + d.carryover_in_cents} d={d} onSettled={() => draws.reload()} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function DrawForm({ d, last, onSaved }: { d?: QuarterDraw; last?: QuarterDraw; onSaved: (id: string) => void | Promise<void> }) {
  const { toast, fail } = useApp();
  // новый квартал по умолчанию встаёт сразу после последнего
  const [f, setF] = useState(() => {
    if (d) return d;
    const q = quarterOf(last ? new Date(Date.parse(last.ends_at) + 86_400_000) : new Date());
    return { ...q, prize_cents: QUARTER_PRIZE_CENTS, weight_zero: 2, weight_one: 1, carry_unclaimed: true } as Partial<QuarterDraw>;
  });
  const [busy, setBusy] = useState(false);
  const locked = d?.status === 'settled';
  const set = (p: Partial<QuarterDraw>) => setF((x) => ({ ...x, ...p }));

  const save = async () => {
    setBusy(true);
    try {
      const nid = await api.admin.saveQuarterDraw({
        id: d?.id, title: f.title, starts_at: f.starts_at, ends_at: f.ends_at,
        prize_cents: f.prize_cents, weight_zero: f.weight_zero, weight_one: f.weight_one, carry_unclaimed: f.carry_unclaimed,
      });
      toast(tt('Квартал сохранён'), 'success');
      await onSaved(nid);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel className="p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h3 className="font-display text-lg font-semibold uppercase text-white">{d ? d.title : tt('Новый квартал')}</h3>
        {d && <Badge className={PHASE_TONE[d.phase]}>{PHASE_LABEL[d.phase]()}</Badge>}
        {d && <span className="num ml-auto text-sm text-mute">{tr('Фонд {v}', { v: <b className="text-gold">{money(d.pool_cents)}</b> })}{d.carryover_in_cents > 0 && tr(' · вкл. перенос {v}', { v: money(d.carryover_in_cents) })}</span>}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Field label={tt('Название')}>
          <input className="field" disabled={locked} value={f.title ?? ''} maxLength={60} onChange={(e) => set({ title: e.target.value })} />
        </Field>
        <Field label={tt('Начало квартала')}>
          <input type="datetime-local" className="field" disabled={locked} value={toLocalInput(f.starts_at)} onChange={(e) => set({ starts_at: fromLocalInput(e.target.value) })} />
        </Field>
        <Field label={tt('Финал квартала')} hint={tt('обычно +3 месяца')}>
          <input type="datetime-local" className="field" disabled={locked} value={toLocalInput(f.ends_at)} onChange={(e) => set({ ends_at: fromLocalInput(e.target.value) })} />
        </Field>
        <Field label={tt('Гарантированный фонд, USD')} hint={tt('перенос добавляется автоматически')}>
          <input className="field" inputMode="decimal" disabled={locked} value={(f.prize_cents ?? 0) / 100} onChange={(e) => set({ prize_cents: Math.round(Number(e.target.value) * 100) || 0 })} />
        </Field>
        <Field label={tt('Доли за 0 ошибок')}>
          <input className="field" inputMode="numeric" disabled={locked} value={f.weight_zero ?? 2} onChange={(e) => set({ weight_zero: Math.min(10, Math.max(1, Number(e.target.value) || 1)) })} />
        </Field>
        <Field label={tt('Доли за 1 ошибку')}>
          <input className="field" inputMode="numeric" disabled={locked} value={f.weight_one ?? 1} onChange={(e) => set({ weight_one: Math.min(10, Math.max(1, Number(e.target.value) || 1)) })} />
        </Field>
        <div className="flex items-end sm:col-span-2">
          <Toggle checked={!!f.carry_unclaimed} onChange={(v) => !locked && set({ carry_unclaimed: v })} label={tt('Без претендентов — перенести фонд в следующий квартал')} />
        </div>
      </div>
      <p className="mt-3 text-xs text-mute">
        {tt('Претендент: VIP на финал квартала + хотя бы один турнир, рассчитанный в окне квартала, на 0 или 1 ошибку (после щита). Доля = фонд × доли игрока / все доли. Остаток от округления и фонд без претендентов уходят в следующий квартал; он создаётся автоматически.')}
      </p>
      {!locked && (
        <div className="mt-3">
          <Button onClick={save} disabled={busy || !f.title}>{d ? tt('Сохранить') : tt('Создать квартал')}</Button>
        </div>
      )}
    </Panel>
  );
}

function Qualifiers({ d, onSettled }: { d: QuarterDraw; onSettled: () => void }) {
  const { toast, fail } = useApp();
  const rows = useAsync(() => api.admin.quarterQualifiers(d.id), [d.id]);
  const [busy, setBusy] = useState(false);
  const settled = d.status === 'settled';
  const paid = (rows.data ?? []).reduce((a, r) => a + r.amount_cents, 0);

  const settle = async () => {
    if (!ask(tt('Зафиксировать «{title}»? Доли {v} будут начислены на балансы, остаток уйдёт в следующий квартал. Повторный запуск ничего не начислит.', { title: d.title, v: money(d.pool_cents) }))) return;
    setBusy(true);
    try {
      const r = await api.admin.settleQuarterDraw(d.id);
      toast(r.already_settled ? tt('Квартал уже был разыгран') : tt('Розыгрыш зафиксирован: {n} победителей, перенос {v}', { n: r.winners, v: money(r.rolled_cents) }), 'success');
      onSettled();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel className="p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h3 className="font-display text-lg font-semibold uppercase text-white">{settled ? tt('Победители розыгрыша') : tt('Претенденты сейчас')}</h3>
        <span className="num text-sm text-mute">
          {tr('0 ошибок: {z} · 1 ошибка: {o} · долей: {w}', { z: d.zero_count, o: d.one_count, w: d.total_weight })}
        </span>
        <div className="ml-auto">
          {settled ? (
            <span className="num text-sm text-mute">{tr('Разыгран {date} · выплачено {paid} · перенос {rolled}', { date: dateShort(d.settled_at), paid: money(d.paid_cents), rolled: money(d.rolled_cents) })}</span>
          ) : (
            <Button onClick={settle} disabled={busy || d.phase !== 'closed'} title={d.phase !== 'closed' ? tt('Доступно после финала квартала') : undefined}>
              {tt('Зафиксировать розыгрыш')}
            </Button>
          )}
        </div>
      </div>
      {rows.loading && !rows.data ? (
        <Loader />
      ) : !rows.data?.length ? (
        <div className="rounded border border-line bg-[#161D2B] p-3 text-sm text-mute">
          {d.carry_unclaimed ? tr('Претендентов нет — при фиксации весь фонд {v} перейдёт в следующий квартал.', { v: money(d.pool_cents) }) : tt('Претендентов нет — фонд не будет разыгран.')}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead>
              <tr className="border-b border-line text-left">
                <th className="label py-2 font-normal">{tt('Игрок')}</th>
                <th className="label py-2 font-normal">{tt('Лучший результат')}</th>
                <th className="label py-2 text-right font-normal">{tt('Турниров ≤ 1 ош.')}</th>
                <th className="label py-2 text-right font-normal">{tt('Доли')}</th>
                <th className="label py-2 text-right font-normal">{settled ? tt('Начислено') : tt('Доля сейчас')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.data.map((r) => (
                <tr key={r.user_id} className="border-b border-line/60">
                  <td className="py-1.5 font-semibold text-white">{r.username}</td>
                  <td className={clsx('py-1.5 font-semibold', r.best_errors === 0 ? 'text-gold' : 'text-emerald')}>{r.best_errors === 0 ? tt('0 ошибок') : tt('1 ошибка')}</td>
                  <td className="num py-1.5 text-right">{r.results}</td>
                  <td className="num py-1.5 text-right">{r.weight}</td>
                  <td className="num py-1.5 text-right font-bold text-white">{money(r.amount_cents)}{settled && (r.credited ? ' ✓' : '')}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={4} className="py-2 text-right text-mute">{tt('Итого / остаток в перенос')}</td>
                <td className="num py-2 text-right font-bold text-gold">
                  {money(paid)} / {money(Math.max(0, d.pool_cents - paid))}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </Panel>
  );
}
