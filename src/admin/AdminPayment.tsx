import clsx from 'clsx';
import { useState } from 'react';
import { rawApi as api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Badge, Button, LoadError, Loaded, Loader, NumberField, Panel, SectionTitle, Toggle, formOk } from '../components/ui';
import { ERROR_TEXT } from '../lib/errors';
import { dateTime, money, num } from '../lib/format';
import type { PaymentAlert, PaymentIntentStatus, PaymentKind, PaymentMethod } from '../lib/types';
import { PlayerLink } from './PlayerDossier';
import { pending, useDraft } from './draft';
import { changes } from './tournaments/logic';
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

/** Что случилось и что с этим делать. Спор первым: на ответ банку есть срок */
export const ALERT: Record<PaymentAlert['kind'], { title: () => string; todo: () => string }> = {
  payment_disputed: {
    title: () => tt('Игрок оспорил платёж в банке'),
    todo: () => tt('Ответьте на спор у провайдера: там указан срок. Доступ действует до конца оплаченного срока, выплаты этому игроку придержите до решения.'),
  },
  payment_amount_mismatch: {
    title: () => tt('Списана другая сумма'),
    todo: () => tt('Подписка не выдана. Найдите платёж у провайдера: верните деньги или, если сумма вас устраивает, выдайте период вручную.'),
  },
  payment_repeat: {
    title: () => tt('Лишний платёж'),
    todo: () => tt('Подписка уже выдана по первому платежу, дни за этот не добавлены. Верните деньги у провайдера.'),
  },
  charge_after_cancel: {
    title: () => tt('Списание после отключения продления'),
    todo: () => tt('Дни начислены, автопродление осталось выключенным. Отмените подписку у провайдера, иначе он спишет деньги снова. Если игрок не хотел платить, верните деньги.'),
  },
  payment_unmatched: {
    title: () => tt('Платёж без получателя'),
    todo: () => tt('Деньги пришли, но сайт не знает, за что: номера платежа нет или он от другого провайдера. Найдите платёж у провайдера: верните деньги или выдайте период вручную.'),
  },
  payment_refunded: {
    title: () => tt('Деньги вернулись игроку'),
    todo: () => tt('Доступ сам не закрывается: он действует до конца оплаченного срока. Перед выплатой приза этому игроку проверьте, за что был возврат.'),
  },
};

/**
 * Админка вкладки «Оплата»: каталог способов (провайдер, адрес оплаты, вкл/выкл, порядок) и журнал платежей. Включение способа без провайдера и адреса запрещено и в БД (CHECK).
 */
export function AdminPayment() {
  const { toast, fail } = useApp();
  const methods = useAsync(() => api.admin.listPaymentMethods(), []);
  const intents = useAsync(() => api.admin.listPaymentIntents(50), []);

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
  const enabled = methods.data?.filter((m) => m.is_enabled).length ?? 0;

  if (pending(methods) || pending(intents)) return <Loader />;

  return (
    <div className="space-y-3">
      <SectionTitle
        kicker={tt('Способы оплаты и платежи')}
        title={tt('Шаг оплаты')}
        right={methods.data && <Badge className={enabled ? 'border-emerald/40 text-emerald' : 'border-gold/40 text-gold'}>{tt('Включено: {n} из {total}', { n: enabled, total: methods.data.length })}</Badge>}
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
        <Loaded of={methods}>
          {(rows) => (
            <div className="grid gap-x-2 gap-y-1.5 xl:grid-cols-[190px_150px_minmax(0,1fr)_80px_auto_auto_auto]">
              <div className="col-span-full hidden grid-cols-subgrid px-2.5 text-[11px] text-mute xl:grid" aria-hidden>
                <span>{tt('Способ')}</span>
                <span>{tt('Провайдер')}</span>
                <span>{tt('Адрес оплаты')}</span>
                <span>{tt('Порядок')}</span>
              </div>
              {rows.map((m) => (
                <MethodRow key={m.code} m={m} onSave={save} />
              ))}
            </div>
          )}
        </Loaded>
      </Panel>

      <Panel className="p-4">
        <div className="label mb-3 text-gold">{tt('Последние платежи')}</div>
        <Loaded of={intents}>
          {(rows) =>
            !rows.length ? (
              <p className="text-sm text-mute">{tt('Платежей пока нет.')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-[13px]">
                  <thead className="text-[11px] uppercase tracking-[0.1em] text-mute">
                    <tr>
                      <th className="py-1.5 pr-3 font-bold">{tt('Дата')}</th>
                      <th className="py-1.5 pr-3 font-bold">{tt('Игрок')}</th>
                      <th className="py-1.5 pr-3 font-bold">{tt('Тариф')}</th>
                      <th className="py-1.5 pr-3 font-bold">{tt('Способ')}</th>
                      <th className="py-1.5 pr-3 font-bold">{tt('Сумма')}</th>
                      <th className="py-1.5 pr-3 font-bold">{tt('Статус')}</th>
                      <th className="py-1.5 font-bold">{tt('ID у провайдера')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((i) => {
                      const st = STATUS_LABEL[i.status];
                      return (
                        <tr key={i.id} className="border-t border-white/[0.06] text-fog">
                          <td className="num whitespace-nowrap py-1.5 pr-3">{dateTime(i.created_at)}</td>
                          <td className="max-w-[180px] py-1.5 pr-3">{i.user_id ? <PlayerLink id={i.user_id} username={i.username} /> : i.username ?? '—'}</td>
                          <td className="py-1.5 pr-3">{i.plan_title ?? '—'}</td>
                          <td className="py-1.5 pr-3">{i.method_code} <span className="text-mute">· {i.provider}</span></td>
                          <td className="num py-1.5 pr-3 text-white">{money(i.amount_cents, i.currency)}</td>
                          <td className="py-1.5 pr-3">
                            <span className={clsx('whitespace-nowrap rounded-sm border px-1.5 py-px text-[11px] font-bold uppercase', st.cls)}>{st.label()}</span>
                            {i.failure && <span className="ml-1.5 text-xs text-red-300">{ERROR_TEXT[i.failure] ?? i.failure}</span>}
                          </td>
                          <td className="max-w-[180px] truncate py-1.5 text-mute" title={i.provider_ref ?? undefined}>{i.provider_ref ?? '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          }
        </Loaded>
      </Panel>
    </div>
  );
}

/** Валюту присылает провайдер, и это не всегда три буквы (USDTTRC20): Intl на такой падает */
export const paid = (cents: number | null, currency: string | null) => (cents == null ? '—' : !currency || /^[a-z]{3}$/i.test(currency) ? money(cents, currency ?? undefined) : `${num(cents / 100, 2)} ${currency}`);

/** Платежи, которые надо разобрать: у спора в банке есть срок, поэтому блок стоит вверху раздела */
export function PaymentAlerts({ q }: { q: { data: PaymentAlert[] | null | undefined; error: unknown; reload: () => unknown } }) {
  if (q.error) return <LoadError error={q.error} retry={q.reload} title={tt('Не удалось проверить спорные платежи')} />;
  const rows = q.data;
  if (!rows?.length) return null;
  return (
    <section className="space-y-3 rounded-md border border-ruby/40 bg-ruby/5 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold text-white">{tt('Платежи, которые надо разобрать')}</h3>
        <Badge className="border-ruby/50 bg-ruby/10 text-red-300">{rows.length}</Badge>
      </div>
      {(Object.keys(ALERT) as PaymentAlert['kind'][]).map((kind) => {
        const list = rows.filter((r) => r.kind === kind);
        if (!list.length) return null;
        return (
          <div key={kind}>
            <p className="text-sm font-semibold text-red-200">{ALERT[kind].title()}</p>
            <p className="max-w-[80ch] text-[13px] text-fog">{ALERT[kind].todo()}</p>
            <ul className="mt-1.5 max-h-72 divide-y divide-line/60 overflow-y-auto rounded border border-line bg-ink/60 px-3 text-[13px]">
              {list.map((r) => (
                <li key={r.id} className="grid gap-x-4 py-1.5 text-fog sm:grid-cols-[120px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)] sm:items-center">
                  <span className="num text-xs text-mute">{dateTime(r.at)}</span>
                  <span className="min-w-0">{r.user_id ? <PlayerLink id={r.user_id} username={r.username} /> : '—'}</span>
                  <span className="num font-semibold text-white">
                    {paid(r.amount_cents, r.currency)}
                    {r.expected_cents != null && <span className="font-normal text-mute"> {tt('вместо {v}', { v: money(r.expected_cents) })}</span>}
                  </span>
                  <span className="min-w-0 break-all text-xs text-mute">{r.provider ?? '—'} · {r.ref ?? '—'}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <p className="text-xs text-mute">{tt('Здесь платежи за последние 90 дней. Раньше срока исчезает только «Платёж без получателя» — как только его зачислили.')}</p>
    </section>
  );
}

const PROVIDER = /^[a-z0-9_-]{2,40}$/;
const PAY_URL = /^https:\/\/\S+$/;

function MethodRow({ m, onSave }: { m: PaymentMethod; onSave: (m: Partial<PaymentMethod> & { code: string }) => Promise<void> }) {
  const row = { provider: m.provider ?? '', checkout_url: m.checkout_url ?? '', sort: m.sort, is_enabled: m.is_enabled, recurring: !!m.recurring };
  const [f, set, , dirty] = useDraft(row);
  const [busy, setBusy] = useState(false);
  const badProvider = !!f.provider && !PROVIDER.test(f.provider);
  const badUrl = !!f.checkout_url && !PAY_URL.test(f.checkout_url);
  const ready = PROVIDER.test(f.provider) && PAY_URL.test(f.checkout_url);
  const cap = 'mb-1 block text-xs text-mute xl:hidden';
  const bad = 'mt-1 block text-xs text-red-300';
  return (
    <div data-form className="grid grid-flow-row-dense grid-cols-[minmax(0,1fr)_88px] items-start gap-2 rounded-md border border-line bg-ink/60 p-2.5 sm:grid-cols-2 lg:grid-cols-4 xl:col-span-full xl:grid-cols-subgrid">
      <fieldset disabled={busy} className="contents">
        <div className="min-w-0 self-center leading-tight max-sm:col-span-2">
          <div className="truncate text-[13px] font-semibold text-white">
            {m.title}
            {m.network && <span className="ml-1 text-mute">· {m.network}</span>}
          </div>
          <div className="truncate text-[11px] text-mute">{KIND_LABEL[m.kind]()} · {m.code}</div>
        </div>
        <label className="block min-w-0">
          <span className={cap}>{tt('Провайдер')}</span>
          <input className={clsx('field h-10 py-1', badProvider && 'border-ruby/70')} placeholder={tt('провайдер')} maxLength={40} value={f.provider} onChange={(e) => set({ provider: e.target.value.trim().toLowerCase() })} aria-label={tt('Провайдер')} aria-invalid={badProvider} />
          {badProvider && <span className={bad}>{tt('От 2 символов: латинские буквы, цифры, дефис, подчёркивание')}</span>}
        </label>
        <label className="block min-w-0 max-sm:col-span-2">
          <span className={cap}>{tt('Адрес оплаты')}</span>
          <input className={clsx('field h-10 py-1', badUrl && 'border-ruby/70')} placeholder="https://…/{intent_id}" inputMode="url" value={f.checkout_url} onChange={(e) => set({ checkout_url: e.target.value.trim() })} aria-label={tt('Адрес оплаты')} aria-invalid={badUrl} />
          {badUrl && <span className={bad}>{tt('Адрес должен начинаться с https:// и быть без пробелов')}</span>}
        </label>
        <label className="block min-w-0">
          <span className={cap}>{tt('Порядок')}</span>
          <NumberField className="field h-10 py-1" max={9999} value={f.sort} onChange={(sort) => set({ sort })} aria-label={tt('Порядок')} />
        </label>
        <div className="flex min-h-10 items-center max-sm:col-span-2">
          <Toggle checked={f.recurring} onChange={(recurring) => set({ recurring })} label={tt('Повторные списания')} />
        </div>
        <div className="flex min-h-10 items-center max-sm:col-span-2">
          <Toggle
            checked={f.is_enabled && ready}
            onChange={(v) => set({ is_enabled: v && ready })}
            label={ready ? tt('Включён') : !f.provider ? tt('Нужен провайдер') : !f.checkout_url ? tt('Нужен адрес оплаты') : tt('Проверьте поля')}
          />
        </div>
        <Button
          size="sm"
          className="h-10 self-start max-sm:col-span-2 sm:max-xl:-col-end-1 sm:max-xl:justify-self-end"
          disabled={!dirty}
          loading={busy}
          onClick={async (e) => {
            if (!formOk(e.currentTarget)) return;
            setBusy(true);
            const diff = changes(row, { ...f, is_enabled: f.is_enabled && ready });
            // адрес принадлежит провайдеру: по отдельности они могут достаться разным
            const pair = 'provider' in diff || 'checkout_url' in diff ? { provider: f.provider || null, checkout_url: f.checkout_url || null } : {};
            await onSave({ code: m.code, ...diff, ...pair });
            setBusy(false);
          }}
        >
          {tt('Сохранить')}
        </Button>
      </fieldset>
    </div>
  );
}
