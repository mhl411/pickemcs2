import clsx from 'clsx';
import { useEffect, useRef, useState } from 'react';
import { rawApi as api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Badge, Button, DateTimeField, Field, Loaded, Modal, NumberField, Panel, SectionTitle, formOk } from '../components/ui';
import { money, num, plural } from '../lib/format';
import type { Season, SeasonStatus, SettleSummary } from '../lib/types';
import { ApiError } from '../lib/errors';
import { mayLeave, useDraft } from './draft';
import { changes, moved } from './tournaments/logic';
import { t as tt, tr } from '../i18n';

const STATUS: Record<SeasonStatus, () => string> = {
  draft: () => tt('черновик'),
  active: () => tt('идёт'),
  finished: () => tt('завершён'),
  settled: () => tt('рассчитан'),
};

export function AdminSeason() {
  const seasons = useAsync(() => api.listSeasons(), []);
  const [id, setId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // итог расчёта живёт здесь: форма после смены статуса открывается заново
  const [result, setResult] = useState<{ id: string; summary: SettleSummary } | null>(null);

  useEffect(() => {
    if (!id && !creating && seasons.data?.length) setId(seasons.data[0].id);
  }, [seasons.data, id, creating]);

  return (
    <div className="space-y-3">
      <SectionTitle
        kicker={tt('Настройки сезона')}
        title={tt('Сезонный рейтинг')}
        right={
          <Button
            onClick={() => {
              if (creating || !mayLeave()) return;
              setCreating(true);
              setId(null);
            }}
          >{tt('+ Новый сезон')}</Button>
        }
      />
      <Loaded of={seasons} title={tt('Сезоны не загрузились')}>
        {(list) => {
          const s = list.find((x) => x.id === id);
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
                    <span className="font-bold text-white">{x.name}</span>
                    <span className="num text-xs text-mute">
                      {STATUS[x.status]()} · {money(x.prize_fund_cents + x.rollover_cents)}
                    </span>
                  </button>
                ))}
                {!list.length && <div className="p-3 text-sm text-mute">{tt('Сезонов пока нет')}</div>}
              </Panel>
              {creating || s ? (
                <SeasonForm
                  key={creating ? 'new' : `${s!.id}:${s!.status}`}
                  s={creating ? undefined : s}
                  running={list.find((x) => x.status === 'active' && x.id !== id)}
                  summary={result && result.id === id ? result.summary : null}
                  onRefresh={seasons.reload}
                  onSettled={async (summary) => {
                    setResult({ id: s!.id, summary });
                    await seasons.reload();
                  }}
                  onSaved={async (n) => {
                    await seasons.reload();
                    setCreating(false);
                    setId(n.id);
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

const blank = (): Omit<Season, 'id' | 'rollover_cents'> => ({
  name: tt('Новый сезон'),
  status: 'draft',
  starts_at: new Date().toISOString(),
  ends_at: new Date(Date.now() + 120 * 86_400_000).toISOString(),
  prize_fund_cents: 100000,
  payout_table: [35, 20, 12, 8, 6, 5, 4, 4, 3, 3],
  prize_note: '',
  pro_prize_note: null,
  pts_swiss_30: 5,
  pts_swiss_advance: 2,
  pts_swiss_03: 5,
  pts_playoff_qf: 3,
  pts_playoff_sf: 5,
  pts_playoff_final: 10,
  stage_multipliers: [1, 1.25, 1.5],
  bonus_multiplier: 1,
  vip_multiplier: 1.5,
});
type Draft = ReturnType<typeof blank>;
const shares = (text: string) => text.split(/[,\s;]+/).filter(Boolean).map(Number);
const sameShares = (a: string, b: string) => shares(a).join() === shares(b).join();
const FIELDS = Object.keys(blank()) as (keyof Draft)[];

function SeasonForm({
  s,
  running,
  summary,
  onRefresh,
  onSaved,
  onSettled,
}: {
  s?: Season;
  /** другой сезон, который сейчас идёт: активным бывает только один */
  running?: Season;
  summary: SettleSummary | null;
  onRefresh: () => Promise<void>;
  onSaved: (s: Season) => Promise<void>;
  onSettled: (r: SettleSummary) => Promise<void>;
}) {
  const { toast, fail } = useApp();
  const [fresh] = useState(blank);
  const base: Draft = s ?? fresh;
  const [f, set] = useDraft({ ...base, table: base.payout_table.join(', ') }, { table: sameShares });
  const [busy, setBusy] = useState(false);
  const [settleOpen, setSettleOpen] = useState(false);
  const locked = s?.status === 'settled';

  const table = shares(f.table);
  const total = table.reduce((a, b) => a + b, 0);
  // «12,5» — это и 12.5, и два места по 12 и 5: не угадываем
  const badTable = locked ? null
    : /\d,\d/.test(f.table) || !table.every((x) => Number.isFinite(x) && x >= 0) ? tt('Разделяйте места запятой с пробелом, дробные проценты пишите через точку: 35, 20, 12.5')
    : total > 100 ? tt('Сумма долей не может быть больше 100%')
    : !total ? tt('Укажите процент хотя бы для одного места: иначе расчёт сезона никому не заплатит')
    : null;

  const next = Object.fromEntries(FIELDS.map((k) => [k, k === 'payout_table' ? table : f[k]])) as Draft;
  const patch = changes(base, next);
  const dirty = Object.keys(patch).length > 0;

  const save = async () => {
    setBusy(true);
    try {
      // множители и доли уходят целым списком: с вкладки, открытой раньше, вернулись бы прежние соседние значения
      const lists = (['stage_multipliers', 'payout_table'] as const).filter((k) => k in patch);
      const now = s && lists.length ? (await api.listSeasons()).find((x) => x.id === s.id) : undefined;
      if (now && moved(base, now, lists)) {
        await onRefresh();
        throw new ApiError('DATA_CHANGED');
      }
      const saved = await api.admin.saveSeason(s ? { id: s.id, ...patch } : next);
      toast(tt('Сезон сохранён'), 'success');
      await onSaved(saved);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const settle = async () => {
    setBusy(true);
    try {
      // окно могло быть открыто давно: фонд пополняют расчёты турниров, доли правят в другой вкладке
      const now = (await api.listSeasons()).find((x) => x.id === s!.id);
      if (now && now.status !== 'settled' && (now.prize_fund_cents + now.rollover_cents !== fund || now.payout_table.join() !== s!.payout_table.join())) {
        await onRefresh();
        toast(tt('Фонд или доли сезона изменились: проверьте новые суммы и подтвердите ещё раз'), 'error');
        return;
      }
      const r = await api.admin.settleSeason(s!.id);
      toast(r.already_settled ? tt('Этот сезон уже был рассчитан') : tt('Сезон рассчитан'), r.already_settled ? 'info' : 'success');
      setSettleOpen(false);
      await onSettled(r);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const points = (label: string, key: 'pts_swiss_30' | 'pts_swiss_advance' | 'pts_swiss_03' | 'pts_playoff_qf' | 'pts_playoff_sf' | 'pts_playoff_final') => (
    <Field label={label}>
      <NumberField disabled={locked} max={1000} value={f[key]} onChange={(v) => set({ [key]: v })} />
    </Field>
  );
  const factor = (label: string, value: number, onChange: (v: number) => void, min = 0) => (
    <Field key={label} label={label}>
      <NumberField disabled={locked} digits={2} min={min} max={10} value={value} onChange={onChange} />
    </Field>
  );

  // расчёт идёт по сохранённому сезону, поэтому и окно показывает его, а не поля формы
  const fund = s ? s.prize_fund_cents + s.rollover_cents : 0;
  const early = !!s && s.status !== 'finished' && Date.now() < Date.parse(s.ends_at);
  // до миграции 0025 база делила бы призы равных мест по порядку строк, а не поровну; своё место в сезоне такая база не отдаёт
  const place = useAsync(async () => (s && s.status !== 'draft' ? api.seasonPlace(s.id) : undefined), [s?.id, s?.status]);
  const wait = !s || locked ? null : dirty ? tt('Сначала сохраните изменения') : early ? tt('Расчёт откроется, когда сезон закончится')
    : place.data === null ? tt('Сначала запустите новые миграции в Supabase: равные места делят приз поровну только с ними') : null;

  return (
    <fieldset disabled={busy} className="min-w-0 space-y-3" data-form>
      {summary && <SettleResult r={summary} />}
      <Panel className="p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="label text-gold">{tt('Длительность и фонд')}</div>
          {s && <Badge>{STATUS[s.status]()}</Badge>}
          {locked && <span className="text-xs text-mute">{tt('Призы выплачены: поменять можно только название и описания.')}</span>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label={tt('Название')}>
            <input className="field" maxLength={80} value={f.name} onChange={(e) => set({ name: e.target.value })} />
          </Field>
          <Field label={tt('Начало')}>
            <DateTimeField disabled={locked} value={f.starts_at} onChange={(starts_at) => set({ starts_at })} />
          </Field>
          <Field label={tt('Окончание')}>
            <DateTimeField disabled={locked} value={f.ends_at} onChange={(ends_at) => set({ ends_at })} />
          </Field>
          <Field label={tt('Статус')} hint={running && !locked ? tt('Сейчас идёт «{name}». Чтобы запустить этот сезон, сначала завершите тот.', { name: running.name }) : undefined}>
            <select className="field" disabled={locked} value={f.status} onChange={(e) => set({ status: e.target.value as SeasonStatus })}>
              <option value="draft">{tt('draft — черновик')}</option>
              <option value="active" disabled={!!running && s?.status !== 'active'}>{tt('active — идёт')}</option>
              <option value="finished">{tt('finished — завершён')}</option>
              {locked && <option value="settled">{tt('settled — рассчитан')}</option>}
            </select>
          </Field>
          <Field label={tt('Призовой фонд сезона, USD')}>
            <NumberField disabled={locked} scale={100} max={10_000_000} value={f.prize_fund_cents} onChange={(v) => set({ prize_fund_cents: v })} />
          </Field>
          <Field label={tt('Перенос из турниров')} hint={tt('Начисляется сервером автоматически')}>
            <input className="field" disabled value={money(s?.rollover_cents ?? 0)} />
          </Field>
        </div>
        <Field
          label={tt('Распределение фонда по местам, %')}
          hint={!badTable ? tt('Сумма {num}% (≤ 100). Мест: {length}', { num: num(total, total % 1 ? 2 : 0), length: table.length }) : undefined}
          className="mt-3"
        >
          <input className={clsx('field font-mono', badTable && 'border-ruby/70')} disabled={locked} aria-invalid={!!badTable} value={f.table} onChange={(e) => set({ table: e.target.value })} />
          {badTable && <span role="alert" className="mt-1 block text-xs text-red-300">{badTable}</span>}
        </Field>
        <Field
          label={tt('Описание призов сезонного фонда')}
          hint={tt('Показывается в брифинге вкладки «Сезонный рейтинг» под разбивкой наград. {length}/280', { length: f.prize_note.length })}
          className="mt-3"
        >
          <textarea
            className="field min-h-[72px] resize-y"
            maxLength={280}
            placeholder={tt('Например: чемпион сезона получает 35% фонда')}
            value={f.prize_note}
            onChange={(e) => set({ prize_note: e.target.value })}
          />
        </Field>
        <Field label={tt('Награды лидерборда Pro')} hint={tt('Необязательно. Пусто — на вкладке «Лидерборд Pro» написано, что награды Pro не объявлены.')} className="mt-3">
          <input className="field" maxLength={300} value={f.pro_prize_note ?? ''} onChange={(e) => set({ pro_prize_note: e.target.value || null })} />
        </Field>
      </Panel>

      <Panel className="p-4">
        <div className="label mb-3 text-gold">{tt('Таблица начисления очков')}</div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {points(tt('Слот 3-0'), 'pts_swiss_30')}
          {points(tt('Слот 3-1/3-2'), 'pts_swiss_advance')}
          {points(tt('Слот 0-3'), 'pts_swiss_03')}
          {points(tt('QF победитель'), 'pts_playoff_qf')}
          {points(tt('SF победитель'), 'pts_playoff_sf')}
          {points(tt('Чемпион'), 'pts_playoff_final')}
        </div>
        <div className="label mb-3 mt-5 text-gold">{tt('Бонусные множители')}</div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
          {['Stage 1', 'Stage 2', 'Stage 3'].map((l, i) => factor(tt('Множитель {l}', { l }), f.stage_multipliers[i] ?? 1, (v) => set({ stage_multipliers: f.stage_multipliers.map((m, j) => (j === i ? v : m)) })))}
          {factor(tt('Бонусные вопросы ×'), f.bonus_multiplier, (v) => set({ bonus_multiplier: v }))}
          {factor(tt('VIP-турниры ×'), f.vip_multiplier, (v) => set({ vip_multiplier: v }), 1)}
        </div>
        <p className="mt-3 text-xs text-mute">{tt('Очки и множители можно менять, пока в сезоне не закрылся первый этап. Бонусы за стаж подписки — в разделе «Клубная подписка».')}</p>
      </Panel>

      {s && !locked && (
        <Panel className="flex flex-wrap items-center gap-x-3 gap-y-2 p-4">
          <Button variant="outline" className="!h-auto min-h-11 min-w-0 !whitespace-normal py-2 text-left leading-tight" disabled={!!wait || busy} onClick={() => setSettleOpen(true)}>{tt('Рассчитать сезон и выплатить топу')}</Button>
          {wait && <span className="text-xs text-mute">{wait}</span>}
        </Panel>
      )}

      <div className="sticky bottom-[calc(54px+env(safe-area-inset-bottom))] z-10 flex items-center justify-end gap-3 rounded border border-line bg-carbon px-3 py-2 lg:bottom-0">
        {!!s && dirty && <span className="text-xs text-gold">{tt('Есть несохранённые изменения')}</span>}
        <Button loading={busy} disabled={!!badTable || !f.name.trim() || (!!s && !dirty)} onClick={(e) => formOk(e.currentTarget) && void save()}>
          {s ? tt('Сохранить') : tt('Создать сезон')}
        </Button>
      </div>

      {s && (
        <Modal open={settleOpen} onClose={() => setSettleOpen(false)} title={tt('Рассчитать сезон?')}>
          <p className="text-sm text-fog">{tr('Фонд {money}: призы получат места с 1 по {n}.', { money: <b className="text-gold">{money(fund)}</b>, n: s.payout_table.length })}</p>
          <ol className="num mt-2 grid max-h-52 grid-cols-2 gap-x-6 overflow-y-auto rounded border border-line bg-ink px-3 py-2 text-[13px] text-fog">
            {s.payout_table.map((pct, i) => (
              <li key={i} className="flex justify-between gap-2">
                <span className="text-mute">{i + 1}. {num(pct, pct % 1 ? 2 : 0)}%</span>
                <span className="text-white">{money(Math.floor((fund * pct) / 100))}</span>
              </li>
            ))}
          </ol>
          <p className="mt-2 text-sm text-fog">{tt('При равных очках игроки делят поровну призы тех мест, которые заняли вместе. Призы незанятых мест не выплачиваются. Расчёт делается один раз, отменить его нельзя.')}</p>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setSettleOpen(false)}>{tt('Отмена')}</Button>
            <Button loading={busy} onClick={settle}>{tt('Рассчитать')}</Button>
          </div>
        </Modal>
      )}
    </fieldset>
  );
}

function SettleResult({ r }: { r: SettleSummary }) {
  const n = Number(r.winners ?? 0);
  const unpaid = Number(r.unpaid_cents ?? 0);
  const box = useRef<HTMLDivElement>(null);
  // кнопка расчёта внизу экрана, а итог — над формой. Скобки нужны: новый Chrome возвращает из scrollIntoView Promise, и React принял бы его за функцию очистки
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'center' });
  }, []);
  return (
    <div ref={box} role="status" className="rounded-md border border-emerald/40 bg-emerald/10 p-4 text-sm text-fog">
      {r.already_settled && <p className="font-semibold text-white">{tt('Этот сезон уже был рассчитан, повторно ничего не начислено.')}</p>}
      {r.fund_cents != null && (
        <p>
          {tr('Фонд {fund}, выплачено {paid}: {n} {players}.', {
            fund: <b className="text-white">{money(Number(r.fund_cents))}</b>,
            paid: <b className="text-emerald">{money(Number(r.paid_cents ?? 0))}</b>,
            n,
            players: plural(n, [tt('игрок'), tt('игрока'), tt('игроков')]),
          })}
        </p>
      )}
      {unpaid > 0 && <p className="text-gold">{tt('Не выплачено {v}: это места без игроков, недостающие до 100 проценты и остаток от деления поровну.', { v: money(unpaid) })}</p>}
    </div>
  );
}
