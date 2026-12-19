import { useEffect, useState } from 'react';
import { AdminPayment } from './AdminPayment';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Button, Field, Loader, Panel, SectionTitle, Toggle } from '../components/ui';
import { TierIcon } from '../components/club';
import { TIER_META } from '../lib/constants';
import { money } from '../lib/format';
import type { ClubSettings, Plan, TierConfig } from '../lib/types';
import { t as tt, tr } from '../i18n';

export function AdminClub() {
  const { toast, fail } = useApp();
  const plans = useAsync(() => api.listPlans(), []);
  const tiers = useAsync(() => api.listTiers(), []);
  const settings = useAsync(() => api.getClubSettings(), []);

  const act = async (fn: () => Promise<unknown>, ok: string, reload?: () => Promise<void>) => {
    try {
      await fn();
      toast(ok, 'success');
      await reload?.();
    } catch (e) {
      fail(e);
    }
  };

  if (!settings.data || !tiers.data || !plans.data) return <Loader />;

  return (
    <div className="space-y-3">
      <SectionTitle kicker={tt('Подписка и выслуга')} title={tt('Клубная подписка')} />

      <SettingsForm s={settings.data} onSave={(p) => act(() => api.admin.saveClubSettings(p), tt('Настройки клуба сохранены'), settings.reload)} />

      <Panel className="p-4">
        <div className="label mb-3 text-gold">{tt('Пороги выслуги, множители и «Щит от ошибки»')}</div>
        <div className="space-y-2">
          {tiers.data.map((t) => (
            <TierRow key={t.tier} t={t} onSave={(n) => act(() => api.admin.saveTier(n), tt('Ранг {title} сохранён', { title: n.title }), tiers.reload)} />
          ))}
        </div>
        <p className="mt-3 text-xs text-mute">{tt('Ранг определяется по непрерывным месяцам подписки (min_months). Отмена подписки обнуляет счётчик; продление в льготный срок — сохраняет.')}</p>
      </Panel>

      <Panel className="p-4">
        <div className="label mb-3 text-gold">{tt('Тарифы')}</div>
        <div className="space-y-2">
          {plans.data.map((p) => (
            <PlanRow key={p.id} p={p} onSave={(n) => act(() => api.admin.savePlan(n), tt('Тариф сохранён'), plans.reload)} />
          ))}
        </div>
        <Button
          size="sm"
          variant="outline"
          className="mt-3"
          onClick={() =>
            act(
              () => api.admin.savePlan({ code: `plan-${Date.now().toString(36)}`, title: tt('Новый тариф'), price_cents: 2499, currency: 'USD', period_months: 3, is_active: false, sort: plans.data!.length + 1 }),
              tt('Тариф добавлен'),
              plans.reload,
            )
          }
        >{tt('+ Тариф')}</Button>
      </Panel>

      <GrantPanel plans={plans.data} />

      {/* оплата — скрытый шаг раздела (вкладки в меню нет): способы оплаты и журнал платежей */}
      <AdminPayment />
    </div>
  );
}

function SettingsForm({ s, onSave }: { s: ClubSettings; onSave: (p: Partial<ClubSettings>) => void }) {
  const [f, setF] = useState(s);
  useEffect(() => setF(s), [s]);
  return (
    <Panel corners className="p-4">
      <div className="label mb-3 text-gold">{tt('Экономика')}</div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label={tt('Банк переноса, USD')} hint={tt('ждёт следующего открытого турнира')}>
          <input className="field" disabled value={money(f.carryover_bank_cents ?? 0)} />
        </Field>
        <Field label={tt('Льготный срок продления, дней')} hint={tt('Выслуга не сбрасывается')}>
          <input className="field" inputMode="numeric" value={f.renewal_grace_days} onChange={(e) => setF({ ...f, renewal_grace_days: Number(e.target.value) || 0 })} />
        </Field>
        <Field label={tt('Минимальный вывод, USD')}>
          <input className="field" inputMode="decimal" value={f.min_withdrawal_cents / 100} onChange={(e) => setF({ ...f, min_withdrawal_cents: Math.round(Number(e.target.value) * 100) || 0 })} />
        </Field>
        <Field label={tt('Страховок пика за сезон (Pro)')}>
          <input className="field" inputMode="numeric" value={f.pro_insurance_per_season ?? 1} onChange={(e) => setF({ ...f, pro_insurance_per_season: Math.max(0, Number(e.target.value) || 0) })} />
        </Field>
        <Field label={tt('Приватных лиг на Base')}>
          <input className="field" inputMode="numeric" value={f.base_max_leagues ?? 1} onChange={(e) => setF({ ...f, base_max_leagues: Math.max(0, Number(e.target.value) || 0) })} />
        </Field>
        <Field label={tt('Открытых заявок на юзера')}>
          <input className="field" inputMode="numeric" value={f.max_open_withdrawals} onChange={(e) => setF({ ...f, max_open_withdrawals: Number(e.target.value) || 1 })} />
        </Field>
      </div>
      <div className="mt-4 flex justify-end">
        <Button onClick={() => onSave(f)}>{tt('Сохранить')}</Button>
      </div>
    </Panel>
  );
}

function TierRow({ t, onSave }: { t: TierConfig; onSave: (t: TierConfig) => void }) {
  const [f, setF] = useState(t);
  useEffect(() => setF(t), [t]);
  const m = TIER_META[t.tier];
  const dirty = JSON.stringify(f) !== JSON.stringify(t);
  return (
    <div className="grid items-end gap-3 rounded-md border border-line bg-ink/60 p-3 md:grid-cols-[180px_repeat(3,minmax(0,1fr))_auto]">
      <div className="flex items-center gap-2" style={{ color: m.color }}>
        <TierIcon tier={t.tier} className="h-6 w-6" />
        <input className="field h-10 py-1 font-display" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} aria-label={tt('Название ранга')} />
      </div>
      <Field label={tt('С месяца подряд')}>
        <input className="field h-10 py-1" inputMode="numeric" value={f.min_months} onChange={(e) => setF({ ...f, min_months: Number(e.target.value) || 1 })} />
      </Field>
      <Field label={tt('Бонус к сезону, %')}>
        <input className="field h-10 py-1" inputMode="decimal" value={f.season_bonus_pct} onChange={(e) => setF({ ...f, season_bonus_pct: Number(e.target.value) || 0 })} />
      </Field>
      <Field label={tt('Щитов на сезон')}>
        <input className="field h-10 py-1" inputMode="numeric" value={f.shields_per_season} onChange={(e) => setF({ ...f, shields_per_season: Number(e.target.value) || 0 })} />
      </Field>
      <Button size="sm" disabled={!dirty} onClick={() => onSave(f)}>{tt('Сохранить')}</Button>
      <div className="flex flex-wrap gap-4 md:col-span-5">
        <Toggle checked={f.priority_payout} onChange={(v) => setF({ ...f, priority_payout: v })} label={tt('Приоритетный вывод')} />
        <Toggle checked={f.vip_access} onChange={(v) => setF({ ...f, vip_access: v })} label={tt('VIP-турниры')} />
        <Toggle checked={f.gold_frame} onChange={(v) => setF({ ...f, gold_frame: v })} label={tt('Золотая рамка')} />
      </div>
    </div>
  );
}

function PlanRow({ p, onSave }: { p: Plan; onSave: (p: Partial<Plan>) => void }) {
  const [f, setF] = useState(p);
  useEffect(() => setF(p), [p]);
  return (
    <div className="grid items-end gap-3 rounded-md border border-line bg-ink/60 p-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_110px_110px_auto_auto_auto_auto]">
      <Field label={tt('Название')}>
        <input className="field h-10 py-1" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
      </Field>
      <Field label={tt('Код (для провайдера)')}>
        <input className="field h-10 py-1 font-mono" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />
      </Field>
      <Field label={tt('Цена, USD')}>
        <input className="field h-10 py-1" inputMode="decimal" value={f.price_cents / 100} onChange={(e) => setF({ ...f, price_cents: Math.round(Number(e.target.value) * 100) || 0 })} />
      </Field>
      <Field label={tt('Месяцев')}>
        <input className="field h-10 py-1" inputMode="numeric" value={f.period_months} onChange={(e) => setF({ ...f, period_months: Number(e.target.value) || 1 })} />
      </Field>
      <Toggle checked={f.is_active} onChange={(v) => setF({ ...f, is_active: v })} label={tt('Активен')} />
      <Toggle checked={f.auto_renew !== false} onChange={(v) => setF({ ...f, auto_renew: v })} label={tt('Автопродление')} />
      <select className="field h-10 w-auto py-1" value={f.level ?? 'base'} onChange={(e) => setF({ ...f, level: e.target.value as 'base' | 'pro' })} aria-label={tt('Уровень тарифа')}>
        <option value="base">Base</option>
        <option value="pro">Pro</option>
      </select>
      <Button size="sm" onClick={() => onSave(f)}>{tr('{price_cents} · Сохранить', { price_cents: money(f.price_cents) })}</Button>
    </div>
  );
}

function GrantPanel({ plans }: { plans: Plan[] }) {
  const { toast, fail } = useApp();
  const [q, setQ] = useState('');
  const [users, setUsers] = useState<{ id: string; username: string }[]>([]);
  const [plan, setPlan] = useState(plans[0]?.code ?? '');
  return (
    <Panel className="p-4">
      <div className="label mb-1 text-gold">{tt('Ручная выдача периода')}</div>
      <p className="mb-3 text-xs text-mute">{tt('Для компенсаций и тестов: проводится как оплата провайдера «manual» — с выслугой и отчислением в пул.')}</p>
      <div className="flex flex-wrap gap-2">
        <input className="field max-w-xs" placeholder={tt('Ник игрока')} value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="field w-auto" value={plan} onChange={(e) => setPlan(e.target.value)}>
          {plans.map((p) => (
            <option key={p.id} value={p.code}>
              {p.title}
            </option>
          ))}
        </select>
        <Button variant="outline" disabled={q.length < 2} onClick={async () => setUsers(await api.admin.findUsers(q))}>{tt('Найти')}</Button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {users.map((u) => (
          <Button
            key={u.id}
            size="sm"
            variant="outline"
            onClick={async () => {
              try {
                const r = await api.admin.grantSubscription(u.id, plan);
                toast(tt('{username}: выслуга {String} мес.', { username: u.username, String: String(r.streak_months ?? '') }), 'success');
              } catch (e) {
                fail(e);
              }
            }}
          >{tr('Выдать → {username}', { username: u.username })}</Button>
        ))}
      </div>
    </Panel>
  );
}
