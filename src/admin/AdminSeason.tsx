import clsx from 'clsx';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Badge, Button, Field, Loader, Modal, Panel, SectionTitle } from '../components/ui';
import { fromLocalInput, money, num, toLocalInput } from '../lib/format';
import type { Season, SeasonStatus, SettleSummary } from '../lib/types';
import { t as tt, tr } from '../i18n';

export function AdminSeason() {
  const seasons = useAsync(() => api.listSeasons(), []);
  const [id, setId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!id && !creating && seasons.data?.length) setId(seasons.data[0].id);
  }, [seasons.data, id, creating]);

  if (seasons.loading && !seasons.data) return <Loader />;
  const s = seasons.data?.find((x) => x.id === id);

  return (
    <div className="space-y-3">
      <SectionTitle
        kicker={tt('Настройки сезона')}
        title={tt('Сезонный рейтинг')}
        right={
          <Button
            onClick={() => {
              setCreating(true);
              setId(null);
            }}
          >{tt('+ Новый сезон')}</Button>
        }
      />
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[260px_minmax(0,1fr)]">
        <Panel className="h-fit p-2">
          {seasons.data?.map((x) => (
            <button
              key={x.id}
              onClick={() => {
                setCreating(false);
                setId(x.id);
              }}
              className={clsx('flex w-full flex-col items-start rounded-md px-3 py-2.5 text-left', id === x.id ? 'bg-gold/10 ring-1 ring-gold/50' : 'hover:bg-white/5')}
            >
              <span className="font-bold text-white">{x.name}</span>
              <span className="font-mono text-[10px] uppercase tracking-widest text-mute">
                {x.status} · {money(x.prize_fund_cents + x.rollover_cents)}
              </span>
            </button>
          ))}
        </Panel>
        {creating ? (
          <SeasonForm
            onSaved={async (n) => {
              setCreating(false);
              await seasons.reload();
              setId(n.id);
            }}
          />
        ) : s ? (
          <SeasonForm key={s.id} s={s} onSaved={() => seasons.reload()} />
        ) : null}
      </div>
    </div>
  );
}

function SeasonForm({ s, onSaved }: { s?: Season; onSaved: (s: Season) => void | Promise<void> }) {
  const { toast, fail } = useApp();
  const [f, setF] = useState<Partial<Season>>(
    s ?? {
      name: tt('Новый сезон'),
      status: 'draft',
      starts_at: new Date().toISOString(),
      ends_at: new Date(Date.now() + 120 * 86_400_000).toISOString(),
      prize_fund_cents: 100000,
      payout_table: [35, 20, 12, 8, 6, 5, 4, 4, 3, 3],
      prize_note: '',
      pts_swiss_30: 5,
      pts_swiss_advance: 2,
      pts_swiss_03: 5,
      pts_playoff_qf: 3,
      pts_playoff_sf: 5,
      pts_playoff_final: 10,
      stage_multipliers: [1, 1.25, 1.5],
      bonus_multiplier: 1,
      vip_multiplier: 1.5,
    },
  );
  const [table, setTable] = useState((f.payout_table ?? []).join(', '));
  const [busy, setBusy] = useState(false);
  const [settleOpen, setSettleOpen] = useState(false);
  const [summary, setSummary] = useState<SettleSummary | null>(null);
  const set = (p: Partial<Season>) => setF((x) => ({ ...x, ...p }));

  const parsed = table
    .split(/[,\s;]+/)
    .filter(Boolean)
    .map(Number);
  const tableOk = parsed.every((x) => Number.isFinite(x) && x >= 0) && parsed.reduce((a, b) => a + b, 0) <= 100;
  const mult = f.stage_multipliers ?? [1, 1, 1];

  const save = async () => {
    setBusy(true);
    try {
      const saved = await api.admin.saveSeason({ ...f, payout_table: parsed });
      toast(tt('Сезон сохранён'), 'success');
      await onSaved(saved);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const numField = (label: string, key: keyof Season, hint?: string) => (
    <Field label={label} hint={hint}>
      <input className="field" inputMode="decimal" value={String(f[key] ?? '')} onChange={(e) => set({ [key]: Number(e.target.value) || 0 } as Partial<Season>)} />
    </Field>
  );

  return (
    <div className="space-y-3">
      <Panel className="p-4">
        <div className="mb-3 flex items-center gap-2">
          <div className="label text-gold">{tt('Длительность и фонд')}</div>
          {s && <Badge>{s.status}</Badge>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label={tt('Название')}>
            <input className="field" value={f.name ?? ''} onChange={(e) => set({ name: e.target.value })} />
          </Field>
          <Field label={tt('Начало')}>
            <input type="datetime-local" className="field" value={toLocalInput(f.starts_at)} onChange={(e) => set({ starts_at: fromLocalInput(e.target.value) })} />
          </Field>
          <Field label={tt('Окончание')}>
            <input type="datetime-local" className="field" value={toLocalInput(f.ends_at)} onChange={(e) => set({ ends_at: fromLocalInput(e.target.value) })} />
          </Field>
          <Field label={tt('Статус')}>
            <select className="field" value={f.status} onChange={(e) => set({ status: e.target.value as SeasonStatus })}>
              <option value="draft">draft</option>
              <option value="active">{tt('active — идёт')}</option>
              <option value="finished">{tt('finished — завершён')}</option>
              <option value="settled" disabled>{tt('settled — рассчитан')}</option>
            </select>
          </Field>
          <Field label={tt('Призовой фонд сезона, USD')}>
            <input className="field" inputMode="decimal" value={(f.prize_fund_cents ?? 0) / 100} onChange={(e) => set({ prize_fund_cents: Math.round(Number(e.target.value) * 100) || 0 })} />
          </Field>
          <Field label={tt('Перенос из турниров')} hint={tt('Начисляется сервером автоматически')}>
            <input className="field" disabled value={money(f.rollover_cents ?? 0)} />
          </Field>
        </div>
        <Field label={tt('Распределение фонда по местам, %')} hint={tt('Сумма {num}% (≤ 100). Мест: {length}', { num: num(parsed.reduce((a, b) => a + b, 0)), length: parsed.length })} className="mt-3">
          <input className={clsx('field font-mono', !tableOk && 'border-ruby')} value={table} onChange={(e) => setTable(e.target.value)} />
        </Field>
        <Field
          label={tt('Описание призов сезонного фонда')}
          hint={tt('Показывается в брифинге вкладки «Сезонный рейтинг» под разбивкой наград. {length}/280', { length: (f.prize_note ?? '').length })}
          className="mt-3"
        >
          <textarea
            className="field min-h-[72px] resize-y"
            maxLength={280}
            placeholder={tt('Например: чемпион сезона получает 35% фонда и золотую рамку профиля')}
            value={f.prize_note ?? ''}
            onChange={(e) => set({ prize_note: e.target.value })}
          />
        </Field>
        <Field label={tt('Награды лидерборда Pro')} hint={tt('Необязательно. Пусто — на вкладке «Лидерборд Pro» написано, что награды Pro не объявлены.')} className="mt-3">
          <input className="field" maxLength={300} value={f.pro_prize_note ?? ''} onChange={(e) => set({ pro_prize_note: e.target.value || null })} />
        </Field>
      </Panel>

      <Panel className="p-4">
        <div className="label mb-3 text-gold">{tt('Таблица начисления очков')}</div>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {numField(tt('Слот 3-0'), 'pts_swiss_30')}
          {numField(tt('Слот 3-1/3-2'), 'pts_swiss_advance')}
          {numField(tt('Слот 0-3'), 'pts_swiss_03')}
          {numField(tt('QF победитель'), 'pts_playoff_qf')}
          {numField(tt('SF победитель'), 'pts_playoff_sf')}
          {numField(tt('Чемпион'), 'pts_playoff_final')}
        </div>
        <div className="label mb-3 mt-5 text-gold">{tt('Бонусные множители')}</div>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {['Stage 1', 'Stage 2', 'Stage 3'].map((l, i) => (
            <Field key={l} label={tt('Множитель {l}', { l })}>
              <input
                className="field"
                inputMode="decimal"
                value={mult[i] ?? 1}
                onChange={(e) => set({ stage_multipliers: mult.map((m, j) => (j === i ? Number(e.target.value) || 0 : m)) })}
              />
            </Field>
          ))}
          {numField(tt('Бонусные вопросы ×'), 'bonus_multiplier')}
          {numField(tt('VIP-турниры ×'), 'vip_multiplier')}
        </div>
        <p className="mt-3 text-xs text-mute">{tt('Множители выслуги (+10/+20/+30%) настраиваются во вкладке «Клубная подписка».')}</p>
      </Panel>

      <div className="sticky bottom-0 z-10 flex flex-wrap justify-between gap-2 rounded border border-line bg-carbon px-3 py-2.5">
        {s ? (
          <Button variant="outline" className="!h-auto min-h-11 min-w-0 !whitespace-normal py-2 text-left leading-tight" disabled={s.status === 'settled'} onClick={() => setSettleOpen(true)}>{tt('Рассчитать сезон и выплатить топу')}</Button>
        ) : (
          <span />
        )}
        <Button loading={busy} disabled={!tableOk || !f.name} onClick={save}>
          {s ? tt('Сохранить') : tt('Создать сезон')}
        </Button>
      </div>
      {summary && (
        <Panel className="p-4 text-sm text-fog">{tr('Фонд {money} · выплачено {money2} · победителей {String}', { money: money(Number(summary.fund_cents ?? 0)), money2: money(Number(summary.paid_cents ?? 0)), String: String(summary.winners ?? 0) })}</Panel>
      )}

      <Modal open={settleOpen} onClose={() => setSettleOpen(false)} title={tt('Рассчитать сезон?')}>
        <p className="text-sm text-fog">{tr('Топ-{length} таблицы получит {money} по распределению {table}. Операция необратима и идемпотентна.', { length: parsed.length, money: money((s?.prize_fund_cents ?? 0) + (s?.rollover_cents ?? 0)), table })}</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setSettleOpen(false)}>{tt('Отмена')}</Button>
          <Button
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                setSummary(await api.admin.settleSeason(s!.id));
                toast(tt('Сезон рассчитан'), 'success');
                setSettleOpen(false);
                await onSaved(s!);
              } catch (e) {
                fail(e);
              } finally {
                setBusy(false);
              }
            }}
          >{tt('Рассчитать')}</Button>
        </div>
      </Modal>
    </div>
  );
}
