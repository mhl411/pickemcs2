import clsx from 'clsx';
import { useEffect, useState } from 'react';
import { rawApi as api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Badge, Button, DateTimeField, Field, LoadError, Loaded, Loader, NumberField, Panel, SectionTitle, Toggle, formOk } from '../components/ui';
import { Glyph } from '../components/icons';
import { ask, dateShort, money, plural } from '../lib/format';
import { QUARTER_PRIZE_CENTS, quarterOf } from '../lib/quarter';
import type { QuarterDraw, QuarterPhase } from '../lib/types';
import { PlayerLink } from './PlayerDossier';
import { mayLeave, useDraft } from './draft';
import { changes } from './tournaments/logic';
import { t as tt, tr } from '../i18n';

const PHASE_LABEL: Record<QuarterPhase, () => string> = {
  upcoming: () => tt('Скоро старт'),
  active: () => tt('Идёт квартал'),
  closed: () => tt('Ждёт раздела фонда'),
  settled: () => tt('Рассчитан'),
};
const PHASE_TONE: Record<QuarterPhase, string> = {
  upcoming: 'text-sky',
  active: 'text-emerald',
  closed: 'text-gold',
  settled: 'text-mute',
};

/** Кубок $10 000: фонд квартала — даты, фонд, доли, претенденты и фиксация результата (всё считает сервер) */
export function AdminCup() {
  const draws = useAsync(() => api.admin.listQuarterDraws(), []);
  const [id, setId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!id && !creating && draws.data?.length) setId((draws.data.find((d) => d.status === 'scheduled') ?? draws.data[0]).id);
  }, [draws.data, id, creating]);

  return (
    <div className="space-y-3">
      <SectionTitle
        kicker={tt('Квартальный фонд · VIP · 0–1 ошибка')}
        title={tt('Кубок $10 000')}
        right={
          <Button
            onClick={() => {
              if (creating || !mayLeave()) return;
              setCreating(true);
              setId(null);
            }}
          >{tt('+ Новый квартал')}</Button>
        }
      />
      <Loaded of={draws} title={tt('Кварталы не загрузились')}>
        {(list) => {
          const d = list.find((x) => x.id === id);
          return (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-[260px_minmax(0,1fr)]">
              <Panel className="h-fit p-2">
                {list.map((x) => (
                  <button
                    key={x.id}
                    onClick={() => {
                      if (x.id === id || !mayLeave()) return;
                      setCreating(false);
                      setId(x.id);
                    }}
                    className={clsx('flex w-full flex-col items-start rounded-md px-3 py-2.5 text-left', id === x.id ? 'bg-gold/10 ring-1 ring-gold/50' : 'hover:bg-white/5')}
                  >
                    <span className="font-bold text-white">{x.title}</span>
                    <span className="num text-xs text-mute">
                      <span className={PHASE_TONE[x.phase]}>{PHASE_LABEL[x.phase]()}</span> · {money(x.pool_cents)}
                    </span>
                  </button>
                ))}
                {!list.length && <div className="p-3 text-sm text-mute">{tt('Кварталов пока нет')}</div>}
              </Panel>
              {creating || d ? (
                <Draw
                  key={creating ? 'new' : d!.id}
                  d={creating ? undefined : d}
                  last={list[0]}
                  onSaved={async (nid) => {
                    await draws.reload();
                    setCreating(false);
                    setId(nid);
                  }}
                />
              ) : null}
            </div>
          );
        }}
      </Loaded>
    </div>
  );
}

type Draft = Pick<QuarterDraw, 'title' | 'starts_at' | 'ends_at' | 'prize_cents' | 'weight_zero' | 'weight_one' | 'carry_unclaimed'>;

/** Новый квартал начинается ровно там, где кончается последний: в щели между ними турниры никуда не засчитались бы */
function nextQuarter(last?: QuarterDraw): Draft {
  const rules = { prize_cents: QUARTER_PRIZE_CENTS, weight_zero: 2, weight_one: 1, carry_unclaimed: true };
  if (!last) return { ...quarterOf(new Date()), ...rules };
  const end = new Date(last.ends_at);
  // граница по Гринвичу двигается по Гринвичу: иначе перевод часов сместит её на час
  if (end.getUTCDate() === 1 && end.getUTCHours() === 0) end.setUTCMonth(end.getUTCMonth() + 3);
  else end.setMonth(end.getMonth() + 3);
  // название — по середине квартала: у границы дата в другом поясе попадает в соседний
  const { title } = quarterOf(new Date((Date.parse(last.ends_at) + end.getTime()) / 2));
  return { title, starts_at: last.ends_at, ends_at: end.toISOString(), ...rules };
}

function Draw({ d, last, onSaved }: { d?: QuarterDraw; last?: QuarterDraw; onSaved: (id: string) => Promise<void> }) {
  const { toast, fail } = useApp();
  const [fresh] = useState(() => nextQuarter(last));
  const { title, starts_at, ends_at, prize_cents, weight_zero, weight_one, carry_unclaimed } = d ?? fresh;
  const row: Draft = { title, starts_at, ends_at, prize_cents, weight_zero, weight_one, carry_unclaimed };
  const [f, set] = useDraft(row);
  const patch = changes(row, { ...f, title: f.title.trim() });
  const dirty = Object.keys(patch).length > 0;
  const [busy, setBusy] = useState(false);
  const locked = d?.status === 'settled';

  const save = async () => {
    setBusy(true);
    try {
      let own: Partial<QuarterDraw> = { ...f, title: f.title.trim() };
      if (d) {
        // название и даты сервер требует всегда: нетронутые берём из базы, а не с экрана — их могли поменять в другой вкладке
        const now = (await api.admin.listQuarterDraws()).find((x) => x.id === d.id) ?? d;
        own = { id: d.id, title: now.title, starts_at: now.starts_at, ends_at: now.ends_at, ...patch };
      }
      const nid = await api.admin.saveQuarterDraw(own);
      toast(tt('Квартал сохранён'), 'success');
      await onSaved(nid);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <Panel className="p-4">
        <fieldset disabled={busy} className="min-w-0" data-form>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h3 className="font-display text-lg font-semibold uppercase text-white">{d ? d.title : tt('Новый квартал')}</h3>
            {d && <Badge className={clsx('border-line bg-carbon-2', PHASE_TONE[d.phase])}>{PHASE_LABEL[d.phase]()}</Badge>}
            {d && <span className="num ml-auto text-sm text-mute">{tr('Фонд {v}', { v: <b className="text-gold">{money(d.pool_cents)}</b> })}{d.carryover_in_cents > 0 && tr(' · вкл. перенос {v}', { v: money(d.carryover_in_cents) })}</span>}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Field label={tt('Название')}>
              <input className="field" disabled={locked} value={f.title} maxLength={60} onChange={(e) => set({ title: e.target.value })} />
            </Field>
            <Field label={tt('Начало квартала')}>
              <DateTimeField disabled={locked} value={f.starts_at} onChange={(v) => set({ starts_at: v })} />
            </Field>
            <Field label={tt('Финал квартала')} hint={tt('обычно +3 месяца')}>
              <DateTimeField disabled={locked} value={f.ends_at} onChange={(v) => set({ ends_at: v })} />
            </Field>
            <Field label={tt('Гарантированный фонд, USD')} hint={tt('перенос добавляется автоматически')}>
              <NumberField disabled={locked} scale={100} max={10_000_000} value={f.prize_cents} onChange={(v) => set({ prize_cents: v })} />
            </Field>
            <Field label={tt('Доли за 0 ошибок')}>
              <NumberField disabled={locked} min={1} max={10} value={f.weight_zero} onChange={(v) => set({ weight_zero: v })} />
            </Field>
            <Field label={tt('Доли за 1 ошибку')}>
              <NumberField disabled={locked} min={1} max={10} value={f.weight_one} onChange={(v) => set({ weight_one: v })} />
            </Field>
            <div className="flex items-end sm:col-span-2">
              <Toggle checked={f.carry_unclaimed} onChange={(v) => !locked && set({ carry_unclaimed: v })} label={tt('Без претендентов — перенести фонд в следующий квартал')} />
            </div>
          </div>
          <p className="mt-3 text-xs text-mute">
            {tt('Претендент: VIP на финал квартала + хотя бы один турнир, рассчитанный в окне квартала, на 0 или 1 ошибку (после щита). Доля = фонд × доли игрока / все доли. Остаток от округления и фонд без претендентов уходят в следующий квартал; он создаётся автоматически.')}
          </p>
          {!locked && (
            <div className="mt-3">
              <Button onClick={(e) => formOk(e.currentTarget) && void save()} loading={busy} disabled={!f.title.trim() || (!!d && !dirty)}>{d ? tt('Сохранить') : tt('Создать квартал')}</Button>
            </div>
          )}
        </fieldset>
      </Panel>
      {d && <Qualifiers d={d} dirty={dirty} onSettled={() => onSaved(d.id)} />}
    </div>
  );
}

function Qualifiers({ d, dirty, onSettled }: { d: QuarterDraw; dirty: boolean; onSettled: () => Promise<void> }) {
  const { toast, fail } = useApp();
  // доли зависят от фонда, весов и дат: сохранили квартал — пересчитать
  const rows = useAsync(() => api.admin.quarterQualifiers(d.id), [d.id], [d.status, d.pool_cents, d.weight_zero, d.weight_one, d.starts_at, d.ends_at]);
  const [busy, setBusy] = useState(false);
  const settled = d.status === 'settled';
  const list = rows.data ?? [];
  const paid = list.reduce((a, r) => a + r.amount_cents, 0);
  const rest = Math.max(0, d.pool_cents - paid);
  const wait = d.phase !== 'closed' ? tt('Доступно после финала квартала') : dirty ? tt('Сначала сохраните изменения') : null;
  const players = (n: number) => plural(n, [tt('игрок'), tt('игрока'), tt('игроков')]);

  // деньги уходят по данным базы, поэтому и в вопросе свежие суммы: страница могла быть открыта давно
  const confirmed = async () => {
    const [draws, list] = await Promise.all([api.admin.listQuarterDraws(), api.admin.quarterQualifiers(d.id)]);
    const now = draws.find((x) => x.id === d.id) ?? d;
    const paid = list.reduce((a, r) => a + r.amount_cents, 0);
    const rest = Math.max(0, now.pool_cents - paid);
    const v = { title: now.title, n: list.length, players: players(list.length), paid: money(paid), rest: money(rest) };
    const question = !list.length
      ? now.carry_unclaimed
        ? tt('Закрыть «{title}» без победителей? Весь фонд {rest} перейдёт в следующий квартал. Отменить нельзя.', v)
        : tt('Закрыть «{title}» без победителей? Фонд {rest} не достанется никому. Отменить нельзя.', v)
      : now.carry_unclaimed && rest > 0
        ? tt('Разделить фонд «{title}»? На балансы уйдёт {paid} ({n} {players}), в следующий квартал — {rest}. Отменить нельзя.', v)
        : tt('Разделить фонд «{title}»? На балансы уйдёт {paid} ({n} {players}). Отменить нельзя.', v);
    return ask(question);
  };
  const settle = async () => {
    setBusy(true);
    try {
      if (!(await confirmed())) return;
      const r = await api.admin.settleQuarterDraw(d.id);
      toast(
        r.already_settled
          ? tt('Фонд этого квартала уже разделён')
          : r.winners
            ? tt('Фонд разделён: {n} {players}, выплачено {paid}', { n: r.winners, players: players(r.winners), paid: money(r.paid_cents) })
            : tt('Квартал закрыт без победителей'),
        'success',
      );
      await onSettled();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel className="p-4">
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 className="font-display text-lg font-semibold uppercase text-white">{settled ? tt('Победители квартала') : tt('Претенденты сейчас')}</h3>
        <span className="num text-sm text-mute">
          {tr('0 ошибок: {z} · 1 ошибка: {o} · долей: {w}', { z: d.zero_count, o: d.one_count, w: d.total_weight })}
        </span>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
          {settled ? (
            <span className="num text-sm text-mute">{tr('Рассчитан {date} · выплачено {paid} · перенос {rolled}', { date: dateShort(d.settled_at), paid: money(d.paid_cents), rolled: money(d.rolled_cents) })}</span>
          ) : (
            <>
              {wait && <span className="text-xs text-mute">{wait}</span>}
              <Button onClick={settle} loading={busy} disabled={!!wait || !rows.data || rows.loading}>{tt('Разделить фонд')}</Button>
            </>
          )}
        </div>
      </div>
      {rows.error ? (
        <LoadError error={rows.error} retry={rows.reload} title={tt('Претенденты не загрузились')} />
      ) : !rows.data ? (
        <Loader />
      ) : !list.length ? (
        <div className="rounded border border-line bg-[#161D2B] p-3 text-sm text-mute">
          {settled
            ? d.rolled_cents > 0
              ? tt('Победителей не было: {v} перешли в следующий квартал.', { v: money(d.rolled_cents) })
              : tt('Победителей не было, фонд не выплачен.')
            : d.carry_unclaimed
              ? tr('Претендентов нет — после закрытия весь фонд {v} перейдёт в следующий квартал.', { v: money(d.pool_cents) })
              : tt('Претендентов нет — делить фонд не между кем.')}
        </div>
      ) : (
        <>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left">
                <th className="label py-2 font-normal">{tt('Игрок')}</th>
                <th className="label py-2 font-normal">{tt('Лучший результат')}</th>
                <th className="label hidden py-2 text-right font-normal sm:table-cell">{tt('Турниров ≤ 1 ош.')}</th>
                <th className="label hidden py-2 text-right font-normal sm:table-cell">{tt('Доли')}</th>
                <th className="label py-2 pl-4 text-right font-normal">{settled ? tt('Начислено') : tt('Доля сейчас')}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.user_id} className="border-b border-line/60">
                  <td className="max-w-[130px] py-1 pr-2 sm:max-w-none"><PlayerLink id={r.user_id} username={r.username} /></td>
                  <td className={clsx('py-1 font-semibold', r.best_errors === 0 ? 'text-gold' : 'text-emerald')}>{r.best_errors === 0 ? tt('0 ошибок') : tt('1 ошибка')}</td>
                  <td className="num hidden py-1 text-right sm:table-cell">{r.results}</td>
                  <td className="num hidden py-1 text-right sm:table-cell">{r.weight}</td>
                  <td className="num whitespace-nowrap py-1 pl-4 text-right font-bold text-white">
                    <span className="inline-flex items-center justify-end gap-1.5">
                      {money(r.amount_cents)}
                      {settled && r.credited && <span className="text-emerald" title={tt('Зачислено на баланс')}><Glyph name="check" className="h-3.5 w-3.5" /></span>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 flex flex-wrap justify-end gap-x-3 text-sm text-mute">
            {d.carry_unclaimed ? tt('Итого / остаток в перенос') : tt('Итого / остаток')}
            <span className="num font-bold text-gold">{money(paid)} / {money(rest)}</span>
          </p>
        </>
      )}
    </Panel>
  );
}
