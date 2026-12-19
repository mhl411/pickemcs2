import clsx from 'clsx';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useSeo } from '../seo/useSeo';
import { Briefing, BriefingLayout, RewardRow } from '../components/Briefing';
import { Button, Loader } from '../components/ui';
import { SectionIcon } from '../components/icons';
import { dateShort, money } from '../lib/format';
import type { PaymentIntent, PaymentKind, PaymentMethod, Plan } from '../lib/types';
import { checkoutConsent, periodShort } from '../lib/billing';
import { t as tt, tr, useLang } from '../i18n';

/** Группы способов в порядке показа */
const KINDS: { key: PaymentKind; label: () => string; short: () => string }[] = [
  { key: 'card', label: () => tt('Банковская карта'), short: () => tt('Карта') },
  { key: 'crypto', label: () => tt('Криптовалюта'), short: () => tt('Крипто') },
  { key: 'wallet', label: () => tt('Электронные кошельки'), short: () => tt('Кошельки') },
  { key: 'local', label: () => tt('Локальные способы'), short: () => tt('Локальные') },
  { key: 'bank', label: () => tt('Банковский перевод'), short: () => tt('Банк') },
];

/** Регион, где способ популярен, — по языку интерфейса (не по местоположению) */
const LANG_REGION: Record<string, string> = { 'pt-BR': 'BR', pl: 'PL', 'zh-CN': 'CN' };

function KindIcon({ kind, className }: { kind: PaymentKind; className?: string }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'square' as const };
  return (
    <svg viewBox="0 0 24 24" className={className ?? 'h-4 w-4'} aria-hidden>
      {kind === 'card' && (
        <>
          <rect {...p} x="3" y="6" width="18" height="12" rx="1.5" />
          <path {...p} d="M3 10h18M6.5 14.5h4" />
        </>
      )}
      {kind === 'crypto' && (
        <>
          <path {...p} d="M12 3 20 7.5v9L12 21l-8-4.5v-9Z" />
          <path {...p} d="M9.5 9h4a1.5 1.5 0 0 1 0 3h-4h4.5a1.5 1.5 0 0 1 0 3h-4.5V9M11 7.5V9M11 15v1.5" strokeWidth={1.4} />
        </>
      )}
      {kind === 'wallet' && (
        <>
          <path {...p} d="M4 7h15v12H4zM4 7l11-3v3" />
          <path {...p} d="M15 11.5h4v3h-4z" />
        </>
      )}
      {kind === 'local' && (
        <>
          <circle {...p} cx="12" cy="12" r="8.5" />
          <path {...p} d="M3.5 12h17M12 3.5c2.5 2.5 3.5 5.5 3.5 8.5s-1 6-3.5 8.5c-2.5-2.5-3.5-5.5-3.5-8.5s1-6 3.5-8.5Z" strokeWidth={1.4} />
        </>
      )}
      {kind === 'bank' && <path {...p} d="M3 9.5 12 4l9 5.5M5 10v7M9.5 10v7M14.5 10v7M19 10v7M3 20h18" />}
    </svg>
  );
}

const KIND_TONE: Record<PaymentKind, string> = {
  card: 'text-sky-300',
  crypto: 'text-emerald',
  wallet: 'text-violet-300',
  local: 'text-gold',
  bank: 'text-fog',
};

export function PaymentPage() {
  useSeo({ kind: 'payment' });
  const { session, club, refreshClub, toast, fail } = useApp();
  const { lang } = useLang();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const phone = useMediaQuery('(max-width: 1023px)');
  const plans = useAsync(() => api.listPlans(), []);
  const methods = useAsync(() => api.listPaymentMethods(), []);
  const [kindTab, setKindTab] = useState<PaymentKind>('card');
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const activePlans = (plans.data ?? []).filter((p) => p.is_active);
  const plan: Plan | undefined = activePlans.find((p) => p.code === params.get('plan')) ?? activePlans[0];
  const region = LANG_REGION[lang];

  // группы: внутри «Локальных» сначала способы региона текущего языка
  const groups = useMemo(() => {
    const list = methods.data ?? [];
    return KINDS.map((k) => ({
      ...k,
      items: list
        .filter((m) => m.kind === k.key)
        .sort((a, b) => Number(!!region && b.regions.includes(region)) - Number(!!region && a.regions.includes(region)) || a.sort - b.sort),
    })).filter((g) => g.items.length > 0);
  }, [methods.data, region]);

  const anyEnabled = (methods.data ?? []).some((m) => m.is_enabled);
  const selected = (methods.data ?? []).find((m) => m.code === picked) ?? null;

  // по умолчанию — первый доступный способ
  useEffect(() => {
    if (picked || !methods.data) return;
    const first = methods.data.find((m) => m.is_enabled);
    if (first) {
      setPicked(first.code);
      setKindTab(first.kind);
    }
  }, [methods.data, picked]);

  const intentId = params.get('intent') ?? params.get('intent_id');
  if (intentId) return <PaymentResult id={intentId} onDone={() => { setParams({}); refreshClub(); }} />;

  if ((plans.loading && !plans.data) || (methods.loading && !methods.data)) return <Loader />;

  const pay = async () => {
    if (!session) return nav('/login');
    if (!plan || !selected?.is_enabled) return;
    setBusy(true);
    try {
      const url = await api.startCheckout(plan.code, selected.code);
      if (url) {
        window.location.href = url;
        return;
      }
      // демо: оплата проходит сразу
      toast(tt('Оплата прошла'), 'success');
      await refreshClub();
      nav('/club');
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const renews = club?.status === 'active' && club.period_end;
  const periodLabel = plan ? periodShort(plan) : '';

  const briefing = (
    <Briefing
      title={tt('Как проходит оплата')}
      headline={plan ? <>{tr('К оплате <0>{sum}</0> · {period}', { sum: money(plan.price_cents, plan.currency), period: periodLabel }, [<b className="text-gold" />])}</> : null}
      points={[
        <>{tt('Выберите способ: карта, криптовалюта, кошелёк, локальный метод или перевод.')}</>,
        <>{tr('Сумму считает <0>сервер</0> по тарифу — у платёжной системы будет та же сумма.', {}, [<b className="text-white" />])}</>,
        <>{tt('Подписка включается сама, как только платёжная система подтвердит оплату.')}</>,
      ]}
      rewardLabel={tt('К оплате')}
      reward={
        plan ? (
          <>
            <div className="flex items-baseline gap-2">
              <span className="num text-[28px] font-bold leading-none text-white">{money(plan.price_cents, plan.currency)}</span>
              <span className="text-xs text-mute">/ {periodLabel}</span>
            </div>
            <div className="mt-2">
              <RewardRow label={tt('Тариф')} value={plan.title} />
              <RewardRow label={tt('Стаж')} value={renews ? tt('продлится без сброса') : tt('+{n} мес.', { n: plan.period_months })} accent />
              {renews && <RewardRow label={tt('Новый период — после')} value={dateShort(club!.period_end)} />}
            </div>
          </>
        ) : (
          <div className="text-xs text-mute">{tt('Тарифы не настроены.')}</div>
        )
      }
    />
  );

  const tile = (m: PaymentMethod) => {
    const on = picked === m.code;
    const popular = !!region && m.regions.includes(region);
    return (
      <button
        key={m.code}
        type="button"
        onClick={() => setPicked(m.code)}
        aria-pressed={on}
        className={clsx(
          'relative flex h-12 min-w-0 items-center gap-2 rounded border px-2.5 text-left transition-colors',
          on ? 'border-gold bg-gold/10' : 'border-line bg-[#121824] hover:border-[#3a475d]',
          !m.is_enabled && !on && 'opacity-60',
        )}
      >
        <KindIcon kind={m.kind} className={clsx('h-5 w-5 shrink-0', KIND_TONE[m.kind])} />
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-[13px] font-semibold text-white">{m.title}</span>
          {(m.network || popular) && (
            <span className="block truncate text-[10px] uppercase tracking-[0.08em] text-mute">{m.network ?? tt('Популярно')}</span>
          )}
        </span>
        {!m.is_enabled && (
          <span className="shrink-0 rounded-sm border border-white/10 px-1 py-px text-[9px] font-bold uppercase tracking-[0.1em] text-mute">{tt('Скоро')}</span>
        )}
      </button>
    );
  };

  const header = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <SectionIcon name="payment" className="h-5 w-5 shrink-0 text-gold" />
      <h1 className="font-display text-[17px] font-semibold uppercase leading-none tracking-[0.03em] text-white lg:text-xl">{tt('Оплата подписки')}</h1>
      {activePlans.length > 1 && (
        <div className="flex gap-1" role="radiogroup" aria-label={tt('Тариф')}>
          {activePlans.map((p) => (
            <button
              key={p.code}
              role="radio"
              aria-checked={p.code === plan?.code}
              onClick={() => setParams({ plan: p.code })}
              className={clsx('whitespace-nowrap rounded-sm border px-2 py-1 text-[11px] font-bold uppercase', p.code === plan?.code ? 'border-gold text-gold' : 'border-line text-mute')}
            >
              {p.title}
            </button>
          ))}
        </div>
      )}
    </div>
  );

  const notice = !anyEnabled && (
    <div className="flex items-start gap-2 rounded border border-gold/30 bg-gold/[0.06] px-3 py-2 text-[12px] leading-snug text-fog">
      <span className="mt-1 h-1.5 w-1.5 shrink-0 bg-gold" aria-hidden />
      <span>{tt('Приём платежей подключается. Все способы ниже станут доступны сразу после подключения платёжной системы.')}</span>
    </div>
  );

  // согласие с условиями продления — прямо над кнопкой, ссылка на «Условия использования»
  const consent = plan && session && (
    <p className="renew-note mt-1.5">
      {checkoutConsent(plan, selected).split('{terms}').map((part, i) =>
        i === 0 ? (
          <span key={i}>{part}</span>
        ) : (
          <span key={i}>
            <Link to="/terms" className="text-fog underline underline-offset-2 hover:text-white">{tt('Условия использования')}</Link>
            {part}
          </span>
        ),
      )}
    </p>
  );

  const payBar = (
    <div>
    <div className="flex items-center gap-3 rounded-md border border-gold/40 bg-[#121824] p-2.5 lg:p-3">
      <div className="min-w-0 flex-1 leading-tight">
        <div className="truncate text-[11px] uppercase tracking-[0.1em] text-mute">
          {selected ? `${selected.title}${selected.network ? ` · ${selected.network}` : ''}` : tt('Способ не выбран')}
        </div>
        <div className="num text-[20px] font-bold text-white lg:text-[22px]">{plan ? money(plan.price_cents, plan.currency) : '—'}</div>
      </div>
      {session ? (
        <Button
          className="h-11 min-w-[150px] px-4"
          loading={busy}
          disabled={!plan || !selected?.is_enabled}
          onClick={pay}
        >
          {selected && !selected.is_enabled ? tt('Скоро') : tt('Оплатить')}
        </Button>
      ) : (
        <Link to="/login" className="flex h-11 min-w-[150px] items-center justify-center rounded bg-gold px-4 font-display text-[13px] font-semibold uppercase text-ink">{tt('Войти и оплатить')}</Link>
      )}
    </div>
    {consent}
    </div>
  );

  if (phone) {
    const g = groups.find((x) => x.key === kindTab) ?? groups[0];
    return (
      <div className="phone-fit gap-1.5">
        <div className="shrink-0">{briefing}</div>
        <div className="shrink-0">{header}</div>
        {notice && <div className="shrink-0">{notice}</div>}
        <div className="grid shrink-0 gap-1" style={{ gridTemplateColumns: `repeat(${groups.length}, minmax(0, 1fr))` }} role="tablist" aria-label={tt('Способы оплаты')}>
          {groups.map((x) => (
            <button
              key={x.key}
              role="tab"
              aria-selected={x.key === g?.key}
              onClick={() => setKindTab(x.key)}
              className={clsx('flex min-w-0 flex-col items-center gap-0.5 rounded-sm border px-0.5 py-1.5 text-[11px] font-semibold', x.key === g?.key ? 'border-gold bg-gold/10 text-white' : 'border-line text-mute')}
            >
              <KindIcon kind={x.key} className={clsx('h-4 w-4', KIND_TONE[x.key])} />
              <span className="max-w-full truncate whitespace-nowrap">{x.short()}</span>
            </button>
          ))}
        </div>
        <div className="phone-scroll grid content-start grid-cols-2 gap-1.5">{g?.items.map(tile)}</div>
        <div className="shrink-0">{payBar}</div>
      </div>
    );
  }

  return (
    <BriefingLayout briefing={briefing}>
      <div className="space-y-2.5">
        {header}
        {notice}
        <div className="space-y-2">
          {groups.map((g) => (
            <section key={g.key} className="grid gap-2 lg:grid-cols-[170px_minmax(0,1fr)] lg:items-start" aria-label={g.label()}>
              <div className="flex items-center gap-2 pt-3.5">
                <KindIcon kind={g.key} className={clsx('h-4 w-4', KIND_TONE[g.key])} />
                <span className="font-display text-[13px] font-semibold uppercase tracking-[0.04em] text-fog">{g.label()}</span>
              </div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-1.5">{g.items.map(tile)}</div>
            </section>
          ))}
        </div>
        {payBar}
        <p className="text-[11px] leading-snug text-mute">
          {tt('Мы не храним данные карт и кошельков: оплата проходит на стороне платёжной системы. Сумма и статус платежа проверяются на сервере.')}
        </p>
      </div>
    </BriefingLayout>
  );
}

/** Возврат от платёжной системы: ждём подтверждение вебхука и показываем итог */
function PaymentResult({ id, onDone }: { id: string; onDone: () => void }) {
  const [intent, setIntent] = useState<PaymentIntent | null | undefined>(undefined);
  const [tries, setTries] = useState(0);
  const { refreshClub } = useApp();

  useEffect(() => {
    let alive = true;
    api.getPaymentIntent(id).then(
      (r) => alive && setIntent(r),
      () => alive && setIntent(null),
    );
    return () => {
      alive = false;
    };
  }, [id, tries]);

  // pending: опрашиваем статус до ~2 минут
  useEffect(() => {
    if (intent?.status !== 'pending' || tries >= 30) return;
    const t = setTimeout(() => setTries((n) => n + 1), 4000);
    return () => clearTimeout(t);
  }, [intent, tries]);

  useEffect(() => {
    if (intent?.status === 'paid') refreshClub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent?.status]);

  if (intent === undefined) return <Loader />;

  const state =
    intent === null
      ? { tone: 'border-line', title: tt('Платёж не найден'), text: tt('Проверьте ссылку или начните оплату заново.') }
      : intent.status === 'paid'
        ? { tone: 'border-emerald/50', title: tt('Оплата прошла'), text: tt('Клубная подписка активна. Спасибо!') }
        : intent.status === 'pending'
          ? { tone: 'border-gold/50', title: tt('Ждём подтверждение'), text: tries >= 30 ? tt('Платёжная система ещё не подтвердила оплату. Статус обновится сам — загляните позже.') : tt('Платёжная система подтверждает оплату. Обычно это занимает до минуты.') }
          : { tone: 'border-ruby/50', title: tt('Платёж не прошёл'), text: tt('Деньги не списаны или будут возвращены платёжной системой. Попробуйте другой способ.') };

  return (
    <div className="mx-auto max-w-md py-6">
      <div className={clsx('rounded-md border bg-[#121824] p-5', state.tone)} role="status" aria-live="polite">
        <div className="flex items-center gap-2">
          <SectionIcon name="payment" className="h-5 w-5 text-gold" />
          <h1 className="font-display text-xl font-semibold uppercase tracking-[0.03em] text-white">{state.title}</h1>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-fog">{state.text}</p>
        {intent && <div className="num mt-3 text-[13px] text-mute">{money(intent.amount_cents, intent.currency)} · {dateShort(intent.created_at)}</div>}
        <div className="mt-4 flex gap-2">
          {intent?.status === 'paid' ? (
            <Link to="/club" className="flex h-10 items-center rounded bg-gold px-4 font-display text-[13px] font-semibold uppercase text-ink">{tt('К подписке')}</Link>
          ) : (
            <Button variant="outline" onClick={onDone}>{tt('К способам оплаты')}</Button>
          )}
        </div>
      </div>
    </div>
  );
}
