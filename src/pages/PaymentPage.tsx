import clsx from 'clsx';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useSeo } from '../seo/useSeo';
import { Briefing, BriefingLayout, RewardRow } from '../components/Briefing';
import { Button, LoadError, Loader } from '../components/ui';
import { SectionIcon } from '../components/icons';
import { dateShort, money } from '../lib/format';
import type { PaymentIntent, PaymentKind, PaymentMethod } from '../lib/types';
import { checkoutConsent, currentPlan, isBlocked, isMember, paymentEffect, periodShort, pickPlan } from '../lib/billing';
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
  const { session, ready, club, sub, clubError, refreshClub, toast, fail } = useApp();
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
  const { plan, unknown: planUnknown } = pickPlan(activePlans, params.get('plan'), currentPlan(activePlans, club, sub));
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
  if (intentId) return <PaymentResult id={intentId} onDone={(code) => { setParams(code ? { plan: code } : {}); void refreshClub(); }} />;

  if (!ready || (session && !club && !clubError)) return <Loader />;
  if (!plans.data || !methods.data) {
    const q = !plans.data && plans.error ? plans : methods;
    return q.error ? <LoadError error={q.error} retry={q.reload} title={tt('Не удалось загрузить тарифы и способы оплаты')} /> : <Loader />;
  }
  const blocked = isBlocked(club);

  const pay = async () => {
    if (!plan || !selected?.is_enabled) return;
    setBusy(true);
    try {
      const url = await api.startCheckout(plan.code, selected.code);
      if (url) {
        window.location.href = url;
        return;
      }
      if (api.mode !== 'demo') throw new Error('PAYMENT_METHOD_UNAVAILABLE');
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

  const periodLabel = plan ? periodShort(plan) : '';
  // что даст оплата именно этому игроку: когда начнётся период, что будет с Pro и со стажем
  const effect = plan && club ? paymentEffect(plan, club) : null;
  const streak = effect?.streak ?? (isMember(club) ? 'continues' : 'starts');
  const until = dateShort(effect?.until);
  const outcome = effect && [
    !effect.proUntil
      ? effect.after
        ? tt('Новый период начнётся {after}, сразу после оплаченного, и продлится до {until}.', { after: dateShort(effect.after), until })
        : tt('Подписка будет действовать до {until}.', { until })
      : plan!.level !== 'pro'
        ? tt('Pro останется до {pro}, дальше до {until} — Base.', { pro: dateShort(effect.proUntil), until })
        : club?.level === 'pro'
          ? tt('Pro продлится до {pro}, дальше до {until} — Base.', { pro: dateShort(effect.proUntil), until })
          : tt('Pro включится сразу и будет действовать до {pro}, дальше до {until} — Base: оплаченные дни не пропадут.', { pro: dateShort(effect.proUntil), until }),
    streak === 'restarts' && tt('Стаж начнётся заново.'),
    streak === 'continues' && tt('Стаж продолжится.'),
  ].filter(Boolean).join(' ');

  const briefing = (
    <Briefing
      title={tt('Как проходит оплата')}
      headline={plan ? <>{tr('К оплате <0>{sum}</0> · {period}', { sum: money(plan.price_cents, plan.currency), period: periodLabel }, [<b className="text-gold" />])}</> : null}
      points={[
        <>{tt('Выберите способ: карта, криптовалюта, кошелёк, локальный метод или перевод.')}</>,
        <>{tr('Сумму считает <0>сервер</0> по тарифу — у платёжной системы будет та же сумма.', {}, [<b className="text-white" />])}</>,
        <>{tt('Подписка включается сама, как только платёжная система подтвердит оплату.')}</>,
        <>{tt('На призы турнира играют те, у кого подписка активна на его первый дедлайн. Оплаченная позже действует со следующего турнира.')}</>,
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
              <RewardRow label={tt('Стаж')} value={streak === 'continues' ? tt('продлится без сброса') : streak === 'restarts' ? tt('начнётся заново') : tt('+{n} мес.', { n: plan.period_months })} accent />
              {effect?.after && !(plan.level === 'pro' && club?.level !== 'pro') && <RewardRow label={tt('Новый период — после')} value={dateShort(effect.after)} />}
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
    const Tag = m.is_enabled ? 'button' : 'div';
    return (
      <Tag
        key={m.code}
        {...(m.is_enabled ? { type: 'button' as const, onClick: () => setPicked(m.code), 'aria-pressed': on } : {})}
        className={clsx(
          'relative flex min-h-12 min-w-0 items-center gap-2 rounded border px-2.5 py-1 text-left transition-colors',
          on ? 'border-gold bg-gold/10' : 'border-line',
          m.is_enabled && !on && 'bg-carbon hover:border-[#3a475d]',
        )}
      >
        <KindIcon kind={m.kind} className={clsx('h-5 w-5 shrink-0', KIND_TONE[m.kind])} />
        <span className="min-w-0 flex-1 leading-tight">
          <span className={clsx('block break-words text-[13px] font-semibold', m.is_enabled ? 'text-white' : 'text-fog')}>{m.title}</span>
          {(m.network || popular) && (
            <span className="block break-words text-[12px] text-mute">{m.network ?? tt('Популярно')}</span>
          )}
        </span>
        {!m.is_enabled && (
          <span className="shrink-0 rounded-sm border border-white/10 px-1 py-px text-[12px] font-semibold text-mute">{tt('Скоро')}</span>
        )}
      </Tag>
    );
  };

  const header = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <h1 className="font-display text-[20px] leading-tight text-white lg:text-[30px] lg:leading-none">{tt('Оплата подписки')}</h1>
      {activePlans.length > 1 && (
        <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={tt('Тариф')}>
          {activePlans.map((p) => (
            <button
              key={p.code}
              role="radio"
              aria-checked={p.code === plan?.code}
              onClick={() => setParams({ plan: p.code }, { replace: true })}
              className={clsx('press min-h-9 whitespace-nowrap rounded-sm border px-3 text-[13px] font-semibold', p.code === plan?.code ? 'border-gold text-gold' : 'border-line text-mute')}
            >
              {p.title}
            </button>
          ))}
        </div>
      )}
    </div>
  );

  const notes: ReactNode[] = [
    planUnknown && tt('Тарифа из этой ссылки нет в продаже — показан другой. Проверьте его перед оплатой.'),
    blocked
      ? tr('Аккаунт заблокирован: оплата, игра за призы и вывод недоступны. <0>Напишите в поддержку</0>, если это ошибка.', {}, [<Link to="/support" className="text-white underline underline-offset-2" />])
      : !anyEnabled && [tt('Приём платежей ещё подключается — оплатить подписку пока нельзя.'), groups.length > 0 && tt('Способы ниже заработают после подключения платёжной системы.')].filter(Boolean).join(' '),
  ].filter(Boolean);
  const notice = notes.length > 0 && (
    <div className="space-y-1.5">
      {notes.map((n, i) => (
        <div key={i} className="flex items-start gap-2 rounded border border-gold/30 bg-gold/[0.06] px-3 py-2 text-[13px] leading-snug text-fog">
          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 bg-gold" aria-hidden />
          <span>{n}</span>
        </div>
      ))}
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

  // платить нечем или нельзя — кнопки нет вовсе: почему, сказано выше
  const payBar = anyEnabled && !blocked && (
    <div>
    {!!club && outcome && <p className="mb-1.5 text-[13px] leading-snug text-fog">{outcome}</p>}
    {!!session && !club && <LoadError error={clubError} retry={refreshClub} title={tt('Не удалось загрузить вашу подписку')} className="mb-1.5" />}
    <div className="flex items-center gap-3 rounded-md border border-gold/40 bg-carbon p-2.5 lg:p-3">
      <div className="min-w-0 flex-1 leading-tight">
        <div className="truncate text-[13px] text-mute">
          {selected ? `${selected.title}${selected.network ? ` · ${selected.network}` : ''}` : tt('Способ не выбран')}
        </div>
        <div className="num text-[20px] font-bold text-white lg:text-[22px]">{plan ? money(plan.price_cents, plan.currency) : '—'}</div>
      </div>
      {session ? (
        <Button
          className="h-11 min-w-[150px] px-4"
          loading={busy}
          disabled={!plan || !selected}
          onClick={pay}
        >
          {tt('Оплатить')}
        </Button>
      ) : (
        <Link to="/login" className="flex h-11 min-w-[150px] items-center justify-center press rounded-sm bg-gold px-4 font-display text-[14px] font-semibold uppercase text-ink">{tt('Войти и оплатить')}</Link>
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
        <div className="grid shrink-0 gap-1" style={{ gridTemplateColumns: `repeat(${groups.length || 1}, minmax(0, 1fr))` }} role="tablist" aria-label={tt('Способы оплаты')}>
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
        {payBar && <div className="shrink-0">{payBar}</div>}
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
                <span className="text-[14px] font-semibold text-fog">{g.label()}</span>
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

const TRIES = 30;

/**
 * Возврат от платёжной системы: ждём подтверждение вебхука и показываем итог.
 * Деньги к этому моменту могли уже списаться, поэтому сбой запроса — не «платёж не найден»: спрашиваем дальше
 * и нигде не зовём платить второй раз.
 */
function PaymentResult({ id, onDone }: { id: string; onDone: (planCode?: string) => void }) {
  const { session, ready, authError, retryAuth, refreshClub } = useApp();
  /** null — у этого игрока такого платежа нет; undefined — ещё не знаем */
  const [intent, setIntent] = useState<PaymentIntent | null | undefined>(undefined);
  const [error, setError] = useState<unknown>(null);
  const [stopped, setStopped] = useState(false);
  const [asking, setAsking] = useState(false);
  const [round, setRound] = useState(0);
  const uid = session?.userId;
  const again = () => setRound((n) => n + 1);

  // спрашиваем раз в 4 секунды, около двух минут
  useEffect(() => {
    if (!uid) return;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return setIntent(null);
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    let left = TRIES;
    const check = async () => {
      let r: PaymentIntent | null | undefined;
      let err: unknown = null;
      setAsking(true);
      try {
        r = await api.getPaymentIntent(id);
      } catch (e) {
        err = e;
      }
      if (!alive) return;
      setAsking(false);
      setError(err);
      if (r !== undefined) setIntent(r);
      // платёж, чьё время вышло, могут подтвердить и позже: сами больше не спрашиваем, но дальше можно проверить
      if (!err && r?.status === 'expired') return setStopped(true);
      if (!err && r?.status !== 'pending') return;
      if (--left > 0) timer = setTimeout(check, 4000);
      else setStopped(true);
    };
    setStopped(false);
    void check();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [id, uid, round]);

  // перестали спрашивать, а игрок вернулся на вкладку — проверим ещё раз
  useEffect(() => {
    if (!stopped) return;
    const on = () => document.visibilityState === 'visible' && again();
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, [stopped]);

  const paid = intent?.status === 'paid';
  useEffect(() => {
    if (paid) void refreshClub();
  }, [paid, refreshClub]);

  if (!ready) return <Loader />;
  if (!session && authError) return <div className="mx-auto max-w-md py-6"><LoadError title={tt('Не удалось проверить вход')} error={authError} retry={retryAuth} /></div>;
  if (session && intent === undefined && !error) return <Loader />;

  const support = <Link to="/support" className="press inline-flex h-10 items-center rounded-sm border border-line-2 bg-carbon-2 px-4 font-display text-[14px] font-semibold uppercase text-fog hover:text-white">{tt('Написать в поддержку')}</Link>;
  const methods = <Button variant="outline" onClick={() => onDone(intent?.plan_code)}>{tt('К способам оплаты')}</Button>;
  const recheck = <Button variant="outline" loading={asking} onClick={again}>{tt('Проверить ещё раз')}</Button>;
  const mismatch = intent?.status === 'failed' && !!intent.failure?.includes('AMOUNT_MISMATCH');
  const state: { tone: string; title: string; text: string; actions: ReactNode } = !session
    ? {
        tone: 'border-gold/50', title: tt('Войдите, чтобы увидеть платёж'), text: tt('Статус оплаты виден только в вашем аккаунте. Если деньги уже списаны, второй раз не платите.'),
        actions: <Link to="/login" className="press flex h-10 items-center rounded-sm bg-gold px-4 font-display text-[14px] font-semibold uppercase text-ink">{tt('Войти')}</Link>,
      }
    : intent === undefined
      ? { tone: 'border-gold/50', title: tt('Статус платежа не загрузился'), text: stopped ? tt('Сервер не отвечает. Второй раз не платите: если деньги списаны, подписка включится сама.') : tt('Сервер не ответил, спрашиваем ещё раз. Второй раз не платите: если деньги списаны, подписка включится сама.'), actions: stopped && recheck }
      : intent === null
        ? { tone: 'border-line', title: tt('Платёж не найден'), text: tt('В этом аккаунте такого платежа нет. Если деньги списаны, второй раз не платите — напишите в поддержку.'), actions: <>{support}{methods}</> }
        : paid
          ? { tone: 'border-emerald/50', title: tt('Оплата прошла'), text: tt('Клубная подписка активна. Спасибо!'), actions: <Link to="/club" className="press flex h-10 items-center rounded-sm bg-gold px-4 font-display text-[14px] font-semibold uppercase text-ink">{tt('К подписке')}</Link> }
          : intent.status === 'pending'
            ? { tone: 'border-gold/50', title: tt('Ждём подтверждение'), text: stopped ? tt('Платёжная система ещё не подтвердила оплату. Второй раз не платите: подписка включится сама, как только придёт подтверждение.') : tt('Платёжная система подтверждает оплату. Обычно это занимает до минуты.'), actions: <>{stopped && recheck}{methods}</> }
            : mismatch
              ? { tone: 'border-ruby/50', title: tt('Сумма платежа не совпала'), text: tt('Платёжная система прислала не ту сумму, что в тарифе, поэтому подписка не включилась. Второй раз не платите — напишите в поддержку, платёж проверят вручную.'), actions: support }
              : intent.status === 'expired'
                ? { tone: 'border-ruby/50', title: tt('Время на оплату вышло'), text: tt('Если деньги уже списаны, второй раз не платите: подписка включится, когда платёжная система подтвердит платёж. Если нет — начните оплату заново.'), actions: <>{recheck}{methods}</> }
                : { tone: 'border-ruby/50', title: tt('Платёж не прошёл'), text: tt('Деньги не списаны или будут возвращены платёжной системой. Попробуйте другой способ.'), actions: methods };

  return (
    <div className="mx-auto max-w-md py-6">
      <div className={clsx('rounded-md border bg-carbon p-5', state.tone)} role="status" aria-live="polite">
        <div className="flex items-center gap-2">
          <SectionIcon name="payment" className="h-5 w-5 shrink-0 text-gold" />
          <h1 className="font-display text-[22px] leading-tight text-white">{state.title}</h1>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-fog">{state.text}</p>
        {intent && <div className="num mt-3 text-[13px] text-mute">{money(intent.amount_cents, intent.currency)} · {dateShort(intent.created_at)}</div>}
        {(mismatch || (session && !intent)) && <div className="mt-2 break-all text-[12px] text-mute">{tt('Номер платежа для поддержки: {id}', { id: id.slice(0, 60) })}</div>}
        {state.actions && <div className="mt-4 flex flex-wrap gap-2">{state.actions}</div>}
      </div>
    </div>
  );
}
