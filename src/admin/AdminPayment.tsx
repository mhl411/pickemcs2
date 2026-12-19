import clsx from 'clsx';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Badge, Button, Loader, Panel, SectionTitle, Toggle } from '../components/ui';
import { dateTime, money } from '../lib/format';
import type { PaymentIntentStatus, PaymentKind, PaymentMethod } from '../lib/types';
import { t as tt } from '../i18n';

const KIND_LABEL: Record<PaymentKind, () => string> = {
  card: () => tt('Банковская карта'),
  crypto: () => tt('Криптовалюта'),
  wallet: () => tt('Электронные кошельки'),
  local: () => tt('Локальные способы'),
  bank: () => tt('Банковский перевод'),
};

const STATUS_LABEL: Record<PaymentIntentStatus, { label: () => string; cls: string }> = {
  pending: { label: () => tt('Ожидает'), cls: 'border-gold/40 text-gold' },
  paid: { label: () => tt('Оплачен'), cls: 'border-emerald/40 text-emerald' },
  failed: { label: () => tt('Ошибка'), cls: 'border-ruby/40 text-red-300' },
  canceled: { label: () => tt('Отменён'), cls: 'border-line text-mute' },
  expired: { label: () => tt('Истёк'), cls: 'border-line text-mute' },
};

/**
 * Админка вкладки «Оплата»: каталог способов (провайдер, адрес оплаты, вкл/выкл, порядок)
 * и журнал платежей. Включение способа без провайдера и адреса запрещено и в БД (CHECK).
 */
export function AdminPayment() {
  const { toast, fail } = useApp();
  const methods = useAsync(() => api.listPaymentMethods(), []);
  const intents = useAsync(() => api.admin.listPaymentIntents(50), []);

  if (!methods.data) return <Loader />;

  const save = async (m: Partial<PaymentMethod> & { code: string }) => {
    try {
      await api.admin.savePaymentMethod(m);
      toast(tt('Способ оплаты сохранён'), 'success');
      await methods.reload();
    } catch (e) {
      fail(e);
    }
  };

  const base = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/+$/, '');
  const webhook = base ? `${base}/functions/v1/club-webhook` : 'https://<project>.supabase.co/functions/v1/club-webhook';
  const enabled = methods.data.filter((m) => m.is_enabled).length;

  return (
    <div className="space-y-3">
      <SectionTitle
        kicker={tt('Способы оплаты и платежи')}
        title={tt('Шаг оплаты')}
        right={<Badge className={enabled ? 'border-emerald/40 text-emerald' : 'border-gold/40 text-gold'}>{tt('Включено: {n} из {total}', { n: enabled, total: methods.data.length })}</Badge>}
      />

      <Panel corners className="p-4">
        <div className="label mb-2 text-gold">{tt('Подключение платёжной системы')}</div>
        <ol className="list-decimal space-y-1 pl-5 text-[13px] leading-snug text-fog">
          <li>{tt('Укажите у способа провайдера (например, nowpayments или stripe) и адрес оплаты.')}</li>
          <li>
            {tt('В адресе можно использовать подстановки:')}{' '}
            <code className="text-white">{'{intent_id} {amount} {amount_cents} {currency} {plan} {method}'}</code>.{' '}
            {tt('Без {v} параметры intent_id и method добавятся в конец адреса.', { v: '{intent_id}' })}
          </li>
          <li>
            {tt('Вебхук провайдера направьте на')} <code className="break-all text-white">{webhook}</code>{' '}
            {tt('и задайте секрет подписи WEBHOOK_SECRET в настройках Edge Functions.')}
          </li>
          <li>{tt('Включите способ — он сразу появится у игроков на шаге оплаты после кнопки «Подключить».')}</li>
        </ol>
      </Panel>

      <Panel className="p-4">
        <div className="label mb-3 text-gold">{tt('Способы оплаты')}</div>
        <div className="space-y-1.5">
          {methods.data.map((m) => (
            <MethodRow key={m.code} m={m} onSave={save} />
          ))}
        </div>
      </Panel>

      <Panel className="p-4">
        <div className="label mb-3 text-gold">{tt('Последние платежи')}</div>
        {!intents.data ? (
          <Loader />
        ) : intents.data.length === 0 ? (
          <p className="text-sm text-mute">{tt('Платежей пока нет.')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[13px]">
              <thead className="text-[10px] uppercase tracking-[0.12em] text-mute">
                <tr>
                  <th className="py-1.5 pr-3 font-bold">{tt('Дата')}</th>
                  <th className="py-1.5 pr-3 font-bold">{tt('Тариф')}</th>
                  <th className="py-1.5 pr-3 font-bold">{tt('Способ')}</th>
                  <th className="py-1.5 pr-3 font-bold">{tt('Сумма')}</th>
                  <th className="py-1.5 pr-3 font-bold">{tt('Статус')}</th>
                  <th className="py-1.5 font-bold">{tt('ID у провайдера')}</th>
                </tr>
              </thead>
              <tbody>
                {intents.data.map((i) => {
                  const st = STATUS_LABEL[i.status];
                  return (
                    <tr key={i.id} className="border-t border-white/[0.06] text-fog">
                      <td className="num py-1.5 pr-3">{dateTime(i.created_at)}</td>
                      <td className="py-1.5 pr-3">{i.plan_title ?? '—'}</td>
                      <td className="py-1.5 pr-3">{i.method_code} <span className="text-mute">· {i.provider}</span></td>
                      <td className="num py-1.5 pr-3 text-white">{money(i.amount_cents, i.currency)}</td>
                      <td className="py-1.5 pr-3">
                        <span className={clsx('rounded-sm border px-1.5 py-px text-[10px] font-bold uppercase', st.cls)}>{st.label()}</span>
                        {i.failure && <span className="ml-1.5 text-[11px] text-red-300">{i.failure}</span>}
                      </td>
                      <td className="max-w-[180px] truncate py-1.5 text-mute">{i.provider_ref ?? '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

function MethodRow({ m, onSave }: { m: PaymentMethod; onSave: (m: Partial<PaymentMethod> & { code: string }) => void }) {
  const init = () => ({ provider: m.provider ?? '', checkout_url: m.checkout_url ?? '', sort: m.sort, is_enabled: m.is_enabled, recurring: !!m.recurring });
  const [f, setF] = useState(init);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setF(init()), [m]);
  const ready = /^[a-z0-9_-]{2,40}$/.test(f.provider) && /^https:\/\/\S+$/.test(f.checkout_url);
  const dirty = f.provider !== (m.provider ?? '') || f.checkout_url !== (m.checkout_url ?? '') || f.sort !== m.sort || f.is_enabled !== m.is_enabled || f.recurring !== !!m.recurring;
  return (
    <div className="grid items-center gap-2 rounded-md border border-line bg-ink/60 p-2.5 md:grid-cols-[190px_140px_minmax(0,1fr)_70px_auto_auto_auto]">
      <div className="min-w-0 leading-tight">
        <div className="truncate text-[13px] font-semibold text-white">
          {m.title}
          {m.network && <span className="ml-1 text-mute">· {m.network}</span>}
        </div>
        <div className="truncate text-[10px] uppercase tracking-[0.1em] text-mute">{KIND_LABEL[m.kind]()} · {m.code}</div>
      </div>
      <input className="field h-10 py-1" placeholder={tt('провайдер')} value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value.trim().toLowerCase() })} aria-label={tt('Провайдер')} />
      <input className="field h-10 py-1" placeholder="https://…/{intent_id}" value={f.checkout_url} onChange={(e) => setF({ ...f, checkout_url: e.target.value.trim() })} aria-label={tt('Адрес оплаты')} />
      <input className="field h-10 py-1" inputMode="numeric" value={f.sort} onChange={(e) => setF({ ...f, sort: Number(e.target.value) || 0 })} aria-label={tt('Порядок')} />
      <Toggle checked={f.recurring} onChange={(v) => setF({ ...f, recurring: v })} label={tt('Повторные списания')} />
      <Toggle checked={f.is_enabled && ready} onChange={(v) => setF({ ...f, is_enabled: v && ready })} label={ready ? tt('Включён') : tt('Нужен провайдер')} />
      <Button
        size="sm"
        disabled={!dirty}
        onClick={() =>
          onSave({
            code: m.code,
            provider: f.provider || null,
            checkout_url: f.checkout_url || null,
            sort: f.sort,
            is_enabled: f.is_enabled && ready,
            recurring: f.recurring,
          })
        }
      >
        {tt('Сохранить')}
      </Button>
    </div>
  );
}
