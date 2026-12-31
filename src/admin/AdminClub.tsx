import { useState, type MouseEvent } from 'react';
import { AdminPayment, PaymentAlerts } from './AdminPayment';
import { PlayerMatches, usePlayerSearch } from './PlayerDossier';
import { pending, useDraft } from './draft';
import { changes } from './tournaments/logic';
import { rawApi as api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Button, Field, Loaded, Loader, NumberField, Panel, SectionTitle, Toggle, formOk } from '../components/ui';
import { TierIcon } from '../components/club';
import { TIER_META } from '../lib/constants';
import { ask, dateShort, money, plural, uuid } from '../lib/format';
import type { ClubSettings, Plan, TierConfig } from '../lib/types';
import { t as tt, tr } from '../i18n';

export function AdminClub() {
  const { toast, fail } = useApp();
  const plans = useAsync(() => api.listPlans(), []);
  const tiers = useAsync(() => api.listTiers(), []);
  const settings = useAsync(() => api.getClubSettings(), []);
  const alerts = useAsync(() => api.admin.paymentAlerts(), []);
  const [adding, setAdding] = useState(false);

  const act = async (fn: () => Promise<unknown>, ok: string, reload: () => Promise<void>) => {
    try {
      await fn();
      toast(ok, 'success');
      await reload();
    } catch (e) {
      fail(e);
    }
  };

  if ([plans, tiers, settings, alerts].some(pending)) return <Loader />;

  return (
    <div className="space-y-3">
      <SectionTitle kicker={tt('Подписка и выслуга')} title={tt('Клубная подписка')} />
      <PaymentAlerts q={alerts} />

      <Loaded of={settings} title={tt('Настройки клуба не загрузились')}>
        {(s) => <SettingsForm s={s} onSave={(p) => act(() => api.admin.saveClubSettings(p), tt('Настройки клуба сохранены'), settings.reload)} />}
      </Loaded>

      <Panel className="p-4">
        <div className="label mb-3 text-gold">{tt('Ранги стажа: с какого месяца и что дают')}</div>
        <Loaded of={tiers}>
          {(rows) => (
            <div className="space-y-2">
              {rows.map((t) => (
                <TierRow key={t.tier} t={t} onSave={(n) => act(() => api.admin.saveTier({ tier: t.tier, ...n }), tt('Ранг {title} сохранён', { title: TIER_META[t.tier].title }), tiers.reload)} />
              ))}
            </div>
          )}
        </Loaded>
        <p className="mt-3 text-xs text-mute">{tt('Ранг зависит от того, сколько месяцев подряд игрок платит. Отмена подписки обнуляет стаж, продление в льготный срок — сохраняет.')}</p>
      </Panel>

      <Panel className="p-4">
        <div className="label mb-3 text-gold">{tt('Тарифы')}</div>
        <Loaded of={plans}>
          {(rows) => (
            <>
              <div className="space-y-2">
                {rows.map((p) => (
                  <PlanRow key={p.id} p={p} onSave={(n) => act(() => api.admin.savePlan({ id: p.id, ...n }), tt('Тариф сохранён'), plans.reload)} />
                ))}
              </div>
              <Button
                size="sm"
                variant="outline"
                className="mt-3"
                loading={adding}
                onClick={async () => {
                  setAdding(true);
                  await act(
                    () => api.admin.savePlan({ code: `plan-${Date.now().toString(36)}`, title: tt('Новый тариф'), price_cents: 2499, currency: 'USD', period_months: 3, is_active: false, sort: rows.length + 1 }),
                    tt('Тариф добавлен'),
                    plans.reload,
                  );
                  setAdding(false);
                }}
              >{tt('+ Тариф')}</Button>
            </>
          )}
        </Loaded>
      </Panel>

      {!!plans.data?.length && <GrantPanel plans={plans.data} />}

      {/* оплата — скрытый шаг раздела (вкладки в меню нет): способы оплаты и журнал платежей */}
      <AdminPayment />
    </div>
  );
}

/** Сохранение строки: поля с ошибкой не пускают, повторное нажатие ждёт ответа */
function useSave(save: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const onClick = async (e: MouseEvent<HTMLButtonElement>) => {
    if (!formOk(e.currentTarget)) return;
    setBusy(true);
    await save();
    setBusy(false);
  };
  return { loading: busy, onClick };
}

function SettingsForm({ s, onSave }: { s: ClubSettings; onSave: (p: Partial<ClubSettings>) => Promise<void> }) {
  const [f, set, patch, dirty] = useDraft(s);
  const save = useSave(() => onSave(patch));
  return (
    <Panel corners className="p-4">
      <fieldset disabled={save.loading} className="min-w-0" data-form>
        <div className="label mb-3 text-gold">{tt('Экономика')}</div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label={tt('Банк переноса, USD')} hint={tt('Считает сервер: ждёт следующего открытого турнира')}>
            <input className="field" disabled value={money(s.carryover_bank_cents ?? 0)} />
          </Field>
          <Field label={tt('Льготный срок продления, дней')} hint={tt('Выслуга не сбрасывается')}>
            <NumberField max={14} value={f.renewal_grace_days} onChange={(v) => set({ renewal_grace_days: v })} />
          </Field>
          <Field label={tt('Минимальный вывод, USD')}>
            <NumberField scale={100} min={0.01} max={100000} value={f.min_withdrawal_cents} onChange={(v) => set({ min_withdrawal_cents: v })} />
          </Field>
          <Field label={tt('Страховок пика за сезон (Pro)')}>
            <NumberField max={10} value={f.pro_insurance_per_season ?? 1} onChange={(v) => set({ pro_insurance_per_season: v })} />
          </Field>
          <Field label={tt('Приватных лиг на Base')}>
            <NumberField max={50} value={f.base_max_leagues ?? 1} onChange={(v) => set({ base_max_leagues: v })} />
          </Field>
          <Field label={tt('Открытых заявок на вывод у игрока')}>
            <NumberField min={1} max={5} value={f.max_open_withdrawals} onChange={(v) => set({ max_open_withdrawals: v })} />
          </Field>
        </div>
        <div className="mt-4 flex justify-end">
          <Button {...save} disabled={!dirty}>{tt('Сохранить')}</Button>
        </div>
      </fieldset>
    </Panel>
  );
}

function TierRow({ t, onSave }: { t: TierConfig; onSave: (t: Partial<TierConfig>) => Promise<void> }) {
  const [f, set, patch, dirty] = useDraft(t);
  const save = useSave(async () => {
    if (patch.shields_per_season !== undefined && !ask(tt('Защита изменится сразу, в том числе в турнирах, где прогнозы уже закрыты, а расчёта ещё не было: от неё зависит, кто получит приз. Начисленные призы не изменятся. Сохранить?'))) return;
    await onSave(patch);
  });
  const m = TIER_META[t.tier];
  return (
    <fieldset disabled={save.loading} data-form className="grid min-w-0 items-end gap-3 rounded-md border border-line bg-ink/60 p-3 sm:grid-cols-2 lg:grid-cols-[180px_repeat(2,minmax(0,1fr))_auto]">
      <div className="flex h-10 items-center gap-2 sm:col-span-2 lg:col-span-1" style={{ color: m.color }}>
        <TierIcon tier={t.tier} className="h-6 w-6" />
        <span className="font-display text-lg">{m.title}</span>
      </div>
      <Field label={tt('С месяца подряд')}>
        <NumberField className="field h-10 py-1" min={1} max={120} value={f.min_months} onChange={(v) => set({ min_months: v })} />
      </Field>
      <Field label={tt('Бонус к сезону, %')}>
        <NumberField className="field h-10 py-1" digits={2} max={200} value={f.season_bonus_pct} onChange={(v) => set({ season_bonus_pct: v })} />
      </Field>
      <Button size="sm" className="h-10 max-lg:order-last sm:max-lg:col-span-2 sm:max-lg:justify-self-end" {...save} disabled={!dirty}>{tt('Сохранить')}</Button>
      <div className="flex flex-wrap gap-x-5 gap-y-3 sm:col-span-2 lg:col-span-4">
        {/* защита действует в каждом турнире, поэтому это «есть или нет», а не запас на сезон */}
        <Toggle checked={f.shields_per_season > 0} onChange={(v) => set({ shields_per_season: v ? 1 : 0 })} label={tt('Защита от 1 ошибки в каждом турнире')} />
        <Toggle checked={f.priority_payout} onChange={(v) => set({ priority_payout: v })} label={tt('Приоритетный вывод')} />
        <Toggle checked={f.vip_access} onChange={(v) => set({ vip_access: v })} label={tt('VIP-турниры')} />
        <Toggle checked={f.gold_frame} onChange={(v) => set({ gold_frame: v })} label={tt('Золотая рамка')} />
      </div>
    </fieldset>
  );
}

function PlanRow({ p, onSave }: { p: Plan; onSave: (p: Partial<Plan>) => Promise<void> }) {
  const [f, set] = useDraft(p);
  const patch = changes(p, { ...f, title: f.title.trim(), code: f.code.trim() });
  const save = useSave(() => onSave(patch));
  const badCode = !/^[a-z0-9_-]{2,32}$/.test(f.code.trim());
  return (
    <fieldset disabled={save.loading} data-form className="grid min-w-0 items-start gap-3 rounded-md border border-line bg-ink/60 p-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_110px_90px_100px]">
      <Field label={tt('Название')}>
        <input className="field h-10 py-1" maxLength={60} value={f.title} aria-invalid={!f.title.trim()} onChange={(e) => set({ title: e.target.value })} />
      </Field>
      <Field label={tt('Код (для провайдера)')}>
        <input className="field h-10 py-1 font-mono" maxLength={32} value={f.code} aria-invalid={badCode} onChange={(e) => set({ code: e.target.value.toLowerCase() })} />
        {badCode && <span className="mt-1 block text-xs text-red-300">{tt('От 2 символов: латинские буквы, цифры, дефис, подчёркивание')}</span>}
      </Field>
      <Field label={tt('Цена, USD')}>
        <NumberField className="field h-10 py-1" scale={100} min={0.01} max={100000} value={f.price_cents} onChange={(v) => set({ price_cents: v })} />
      </Field>
      <Field label={tt('Месяцев')}>
        <NumberField className="field h-10 py-1" min={1} max={12} value={f.period_months} onChange={(v) => set({ period_months: v })} />
      </Field>
      <Field label={tt('Уровень')}>
        <select className="field h-10 py-1" value={f.level ?? 'base'} onChange={(e) => set({ level: e.target.value as 'base' | 'pro' })} aria-label={tt('Уровень тарифа')}>
          <option value="base">Base</option>
          <option value="pro">Pro</option>
        </select>
      </Field>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 sm:col-span-2 xl:col-span-5">
        <Toggle checked={f.is_active} onChange={(v) => set({ is_active: v })} label={tt('Активен')} />
        <Toggle checked={f.auto_renew !== false} onChange={(v) => set({ auto_renew: v })} label={tt('Автопродление')} />
        <Button size="sm" className="ml-auto h-10" {...save} disabled={!Object.keys(patch).length}>{tr('{price_cents} · Сохранить', { price_cents: money(f.price_cents) })}</Button>
      </div>
    </fieldset>
  );
}

/** Номер выдачи на пару «игрок и тариф»: ответ мог потеряться, а срок — добавиться, поэтому до успеха номер тот же, и второй раз сервер по нему не выдаст */
const grantIds = new Map<string, string>();

function GrantPanel({ plans }: { plans: Plan[] }) {
  const { toast, fail } = useApp();
  const search = usePlayerSearch();
  const [code, setCode] = useState(plans[0].code);
  const [busy, setBusy] = useState(false);
  const plan = plans.find((p) => p.code === code) ?? plans[0];
  const term = `${plan.period_months} ${plural(plan.period_months, [tt('месяц'), tt('месяца'), tt('месяцев')])}`;

  const grant = async (u: { id: string; username: string }) => {
    if (busy) return;
    setBusy(true);
    const key = `${u.id}:${plan.code}`;
    const again = grantIds.has(key);
    try {
      const { club_active, membership } = (await api.admin.userDossier(u.id)).account;
      const date = club_active && membership?.period_end ? dateShort(membership.period_end) : null;
      const now = !date
        ? tt('Сейчас подписки нет, срок начнётся сегодня.')
        : again
          ? tt('Сейчас подписка оплачена до {date}. Прошлая попытка закончилась ошибкой, но срок мог уже добавиться: сверьте дату.', { date })
          : tt('Сейчас подписка оплачена до {date}, срок добавится к её концу.', { date });
      if (!ask(tt('Выдать {name} тариф «{plan}» на {term}? {now} Отменить выдачу из админки нельзя.', { name: u.username, plan: plan.title, term, now }))) return;
      if (!again) grantIds.set(key, uuid());
      const r = await api.admin.grantSubscription(u.id, plan.code, grantIds.get(key)!);
      grantIds.delete(key);
      toast(
        r.duplicate
          ? tt('{name}: срок уже добавлен прошлой попыткой, второй раз он не добавлен', { name: u.username })
          : r.period_end
            ? tt('{name}: «{plan}» до {date}, стаж {n} мес.', { name: u.username, plan: plan.title, date: dateShort(r.period_end), n: r.streak_months ?? 0 })
            : tt('{name}: «{plan}» выдан', { name: u.username, plan: plan.title }),
        r.duplicate ? 'info' : 'success',
      );
      search.setQ('');
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel className="p-4">
      <div className="label mb-1 text-gold">{tt('Ручная выдача периода')}</div>
      <p className="mb-3 max-w-[80ch] text-xs text-mute">{tt('Для компенсаций и проверок: игрок получает подписку без оплаты, стаж растёт как обычно. Срок добавляется к концу уже оплаченного.')}</p>
      <div className="flex flex-wrap gap-2">
        <select className="field w-full sm:w-auto" value={plan.code} onChange={(e) => setCode(e.target.value)} aria-label={tt('Тариф')}>
          {plans.map((p) => (
            <option key={p.id} value={p.code}>
              {p.title}
            </option>
          ))}
        </select>
        <input className="field sm:max-w-xs" placeholder={tt('Ник игрока')} value={search.q} onChange={(e) => search.setQ(e.target.value)} aria-label={tt('Ник игрока')} />
      </div>
      {(search.users || !!search.error) && (
        <div className={busy ? 'pointer-events-none mt-2 max-w-md rounded border border-line bg-ink/60 opacity-50' : 'mt-2 max-w-md rounded border border-line bg-ink/60'}>
          <PlayerMatches search={search} onPick={grant} label={(u) => tt('Выдать → {username}', { username: u.username })} />
        </div>
      )}
    </Panel>
  );
}
