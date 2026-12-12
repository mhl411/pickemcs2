import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Button, Field, Loader, Panel, SectionTitle, Toggle } from '../components/ui';
import { TierIcon } from '../components/club';
import { TIER_META } from '../lib/constants';
import { money } from '../lib/format';
import type { ClubSettings, Plan, TierConfig } from '../lib/types';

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
    <div className="space-y-5">
      <SectionTitle kicker="Подписка и выслуга" title="Клубная подписка" />

      <SettingsForm s={settings.data} onSave={(p) => act(() => api.admin.saveClubSettings(p), 'Настройки клуба сохранены', settings.reload)} />

      <Panel className="p-5">
        <div className="label mb-3 text-gold/80">Пороги выслуги, множители и «Щит от ошибки»</div>
        <div className="space-y-2">
          {tiers.data.map((t) => (
            <TierRow key={t.tier} t={t} onSave={(n) => act(() => api.admin.saveTier(n), `Ранг ${n.title} сохранён`, tiers.reload)} />
          ))}
        </div>
        <p className="mt-3 text-xs text-mute">
          Ранг определяется по непрерывным месяцам подписки (min_months). Отмена подписки обнуляет счётчик; продление в льготный срок — сохраняет.
        </p>
      </Panel>

      <Panel className="p-5">
        <div className="label mb-3 text-gold/80">Тарифы</div>
        <div className="space-y-2">
          {plans.data.map((p) => (
            <PlanRow key={p.id} p={p} onSave={(n) => act(() => api.admin.savePlan(n), 'Тариф сохранён', plans.reload)} />
          ))}
        </div>
        <Button
          size="sm"
          variant="outline"
          className="mt-3"
          onClick={() =>
            act(
              () => api.admin.savePlan({ code: `plan-${Date.now().toString(36)}`, title: 'Новый тариф', price_cents: 2499, currency: 'USD', period_months: 3, is_active: false, sort: plans.data!.length + 1 }),
              'Тариф добавлен',
              plans.reload,
            )
          }
        >
          + Тариф
        </Button>
      </Panel>

      <GrantPanel plans={plans.data} />
    </div>
  );
}

function SettingsForm({ s, onSave }: { s: ClubSettings; onSave: (p: Partial<ClubSettings>) => void }) {
  const [f, setF] = useState(s);
  useEffect(() => setF(s), [s]);
  return (
    <Panel corners className="p-5">
      <div className="label mb-3 text-gold/80">Экономика</div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Отчисление в призовой пул, %" hint="От каждой оплаты подписки">
          <input className="field" inputMode="decimal" value={f.pool_contribution_pct} onChange={(e) => setF({ ...f, pool_contribution_pct: Number(e.target.value) || 0 })} />
        </Field>
        <Field label="Льготный срок продления, дней" hint="Выслуга не сбрасывается">
          <input className="field" inputMode="numeric" value={f.renewal_grace_days} onChange={(e) => setF({ ...f, renewal_grace_days: Number(e.target.value) || 0 })} />
        </Field>
        <Field label="Минимальный вывод, USD">
          <input className="field" inputMode="decimal" value={f.min_withdrawal_cents / 100} onChange={(e) => setF({ ...f, min_withdrawal_cents: Math.round(Number(e.target.value) * 100) || 0 })} />
        </Field>
        <Field label="Открытых заявок на юзера">
          <input className="field" inputMode="numeric" value={f.max_open_withdrawals} onChange={(e) => setF({ ...f, max_open_withdrawals: Number(e.target.value) || 1 })} />
        </Field>
      </div>
      <div className="mt-4 flex justify-end">
        <Button onClick={() => onSave(f)}>Сохранить</Button>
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
    <div className="grid items-end gap-3 rounded-xl border border-line bg-ink/60 p-3 md:grid-cols-[180px_repeat(3,minmax(0,1fr))_auto]">
      <div className="flex items-center gap-2" style={{ color: m.color }}>
        <TierIcon tier={t.tier} className="h-6 w-6" />
        <input className="field h-10 py-1 font-display" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} aria-label="Название ранга" />
      </div>
      <Field label="С месяца подряд">
        <input className="field h-10 py-1" inputMode="numeric" value={f.min_months} onChange={(e) => setF({ ...f, min_months: Number(e.target.value) || 1 })} />
      </Field>
      <Field label="Бонус к сезону, %">
        <input className="field h-10 py-1" inputMode="decimal" value={f.season_bonus_pct} onChange={(e) => setF({ ...f, season_bonus_pct: Number(e.target.value) || 0 })} />
      </Field>
      <Field label="Щитов на сезон">
        <input className="field h-10 py-1" inputMode="numeric" value={f.shields_per_season} onChange={(e) => setF({ ...f, shields_per_season: Number(e.target.value) || 0 })} />
      </Field>
      <Button size="sm" disabled={!dirty} onClick={() => onSave(f)}>
        Сохранить
      </Button>
      <div className="flex flex-wrap gap-4 md:col-span-5">
        <Toggle checked={f.priority_payout} onChange={(v) => setF({ ...f, priority_payout: v })} label="Приоритетный вывод" />
        <Toggle checked={f.vip_access} onChange={(v) => setF({ ...f, vip_access: v })} label="VIP-турниры" />
        <Toggle checked={f.gold_frame} onChange={(v) => setF({ ...f, gold_frame: v })} label="Золотая рамка" />
      </div>
    </div>
  );
}

function PlanRow({ p, onSave }: { p: Plan; onSave: (p: Partial<Plan>) => void }) {
  const [f, setF] = useState(p);
  useEffect(() => setF(p), [p]);
  return (
    <div className="grid items-end gap-3 rounded-xl border border-line bg-ink/60 p-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_110px_110px_auto_auto]">
      <Field label="Название">
        <input className="field h-10 py-1" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
      </Field>
      <Field label="Код (для провайдера)">
        <input className="field h-10 py-1 font-mono" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />
      </Field>
      <Field label="Цена, USD">
        <input className="field h-10 py-1" inputMode="decimal" value={f.price_cents / 100} onChange={(e) => setF({ ...f, price_cents: Math.round(Number(e.target.value) * 100) || 0 })} />
      </Field>
      <Field label="Месяцев">
        <input className="field h-10 py-1" inputMode="numeric" value={f.period_months} onChange={(e) => setF({ ...f, period_months: Number(e.target.value) || 1 })} />
      </Field>
      <Toggle checked={f.is_active} onChange={(v) => setF({ ...f, is_active: v })} label="Активен" />
      <Button size="sm" onClick={() => onSave(f)}>
        {money(f.price_cents)} · Сохранить
      </Button>
    </div>
  );
}

function GrantPanel({ plans }: { plans: Plan[] }) {
  const { toast, fail } = useApp();
  const [q, setQ] = useState('');
  const [users, setUsers] = useState<{ id: string; username: string }[]>([]);
  const [plan, setPlan] = useState(plans[0]?.code ?? '');
  return (
    <Panel className="p-5">
      <div className="label mb-1 text-gold/80">Ручная выдача периода</div>
      <p className="mb-3 text-xs text-mute">Для компенсаций и тестов: проводится как оплата провайдера «manual» — с выслугой и отчислением в пул.</p>
      <div className="flex flex-wrap gap-2">
        <input className="field max-w-xs" placeholder="Ник игрока" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="field w-auto" value={plan} onChange={(e) => setPlan(e.target.value)}>
          {plans.map((p) => (
            <option key={p.id} value={p.code}>
              {p.title}
            </option>
          ))}
        </select>
        <Button variant="outline" disabled={q.length < 2} onClick={async () => setUsers(await api.admin.findUsers(q))}>
          Найти
        </Button>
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
                toast(`${u.username}: выслуга ${String(r.streak_months ?? '')} мес.`, 'success');
              } catch (e) {
                fail(e);
              }
            }}
          >
            Выдать → {u.username}
          </Button>
        ))}
      </div>
    </Panel>
  );
}
