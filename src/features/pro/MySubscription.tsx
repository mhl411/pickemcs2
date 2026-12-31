import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../../lib/app-context';
import { useAsync } from '../../hooks/useAsync';
import { useSubscription } from '../../hooks/useSubscription';
import { api } from '../../lib/api';
import { memberLine, memberState } from '../../lib/billing';
import { Button, Loader, LoadError, Modal } from '../../components/ui';
import { DevPlanSwitch, ProBadge, usePlanPending } from '../../components/pro';
import { dateShort } from '../../lib/format';
import { PLAN_LABEL, proFeatures } from '../../lib/plans';
import { t as tt, tr } from '../../i18n';
import { usePlanLimits } from './usePlanLimits';

const supportLink = <Link to="/support" className="text-white underline underline-offset-2" />;

/** Льготные дни: что случилось и что делать — один текст на странице клуба и в «Моей подписке» */
export function graceText(end: string | null, until: string | null, payOff: boolean): ReactNode {
  const date = (iso: string | null) => <b className="font-semibold text-white">{dateShort(iso)}</b>;
  const v = { v: date(end), v2: date(until) };
  return payOff
    ? tr('Оплаченный период закончился {v}, доступ открыт до {v2}. Оплата пока недоступна — чтобы сохранить стаж, до этого дня <0>напишите в поддержку</0>.', v, [supportLink])
    : tr('Оплаченный период закончился {v}. Продлите до {v2} — стаж не сбросится.', v);
}

/** Блок «Моя подписка» в профиле: тариф, следующий период, страховка, управление продлением, поддержка */
export function MySubscriptionPanel({ graceDays }: { graceDays?: number }) {
  const sub = useSubscription();
  const { club, clubError, refreshClub, toast, fail } = useApp();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const limits = usePlanLimits();
  const pending = usePlanPending();
  const methods = useAsync(() => api.listPaymentMethods(), []);
  const st = sub.state;
  const state = memberState(club, st, graceDays);
  const { kind } = state;
  const grace = kind === 'grace';
  const until = dateShort(state.until);
  const autoRenew = !!(club?.auto_renew ?? st?.auto_renew);
  // платить нечем — кнопок оплаты нет; пока способы не пришли, их тоже нет, чтобы не мигали
  const payOff = !!methods.data && !methods.data.some((m) => m.is_enabled);
  const canPay = kind !== 'blocked' && !payOff && !!(methods.data || methods.error);
  // база без миграции 0024 в льготные дни не говорит тариф: доступ открыт, а уровень «free»
  const label = sub.plan === 'free' && kind !== 'none' && kind !== 'blocked' ? tt('Клубная подписка') : PLAN_LABEL[sub.plan]();
  // Pro оплачен на меньший срок, чем вся подписка (перешли с Base на Pro посреди периода)
  const proEnds = sub.plan === 'pro' && st?.pro_until && sub.renewsAt && Date.parse(st.pro_until) < Date.parse(sub.renewsAt) ? st.pro_until : null;

  const stopRenew = async () => {
    setBusy(true);
    try {
      await sub.cancelAutoRenew();
      toast(kind === 'blocked' ? tt('Автопродление отключено, новых списаний не будет.') : tt('Автопродление отключено. Доступ сохранится до {d}.', { d: until }), 'info');
      setConfirm(false);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  if (pending) return <>{pending}</>;
  if (!club) return clubError ? <LoadError error={clubError} retry={refreshClub} title={tt('Подписка не загрузилась')} /> : <Loader />;
  return (
    <div className="space-y-3">
      <div className="rounded-md border border-line bg-carbon p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-display text-lg font-semibold uppercase tracking-[0.03em] text-white">{label}</span>
          {sub.hasProBadge && <ProBadge />}
          {!grace && kind !== 'blocked' && <span className="text-[13px] text-fog">{memberLine(state, autoRenew)}</span>}
        </div>
        {(grace || kind === 'blocked' || payOff) && (
          <p className="mt-1.5 text-[13px] leading-snug text-fog">
            {grace
              ? graceText(club.period_end, state.until, payOff)
              : kind === 'blocked'
                ? tr('Аккаунт заблокирован: оплата, игра за призы и вывод недоступны. <0>Напишите в поддержку</0>, если это ошибка.', {}, [supportLink])
                : tt('Приём платежей ещё подключается — оплатить подписку пока нельзя.')}
          </p>
        )}
        {proEnds && <p className="mt-1.5 text-[13px] text-fog">{tt('Pro действует до {d}, дальше до конца периода — Base.', { d: dateShort(proEnds) })}</p>}
        <div className="mt-2.5 flex flex-wrap gap-2">
          {grace && canPay && (
            <Button size="sm" onClick={() => sub.activatePlan(sub.plan === 'pro' ? 'pro' : 'base')}>
              {tt('Продлить')}
            </Button>
          )}
          {sub.plan !== 'pro' && canPay && (
            <Button size="sm" variant={grace ? 'outline' : 'gold'} onClick={() => sub.activatePlan('pro')}>
              {tt('Перейти на Pro')}
            </Button>
          )}
          {kind === 'none' && canPay && (
            <Button size="sm" variant="outline" onClick={() => sub.activatePlan('base')}>
              {tt('Подключить Base')}
            </Button>
          )}
          {autoRenew && kind !== 'none' && club.status !== 'expired' && (
            <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>
              {tt('Отключить автопродление')}
            </Button>
          )}
          <Link to="/club" className="inline-flex h-8 items-center text-[12px] text-fog underline-offset-2 hover:text-white hover:underline">
            {tt('Подробнее о тарифах')}
          </Link>
        </div>
      </div>

      {kind === 'blocked' ? null : sub.hasProAccess ? (
        <div className="rounded-md border border-emerald/30 bg-[#0f1a18] p-3 text-[13px]">
          <div className="flex items-center gap-2 text-white">
            {tt('Страховка пика в этом сезоне:')}
            <b className="num">{Math.max(0, sub.insuranceLimit - sub.insuranceUsedCount)} / {sub.insuranceLimit}</b>
          </div>
          {st?.insurance_log.length ? (
            <ul className="mt-1.5 space-y-0.5 text-[12px] text-emerald">
              {st.insurance_log.map((x) => (
                <li key={x.id}>{tt('Страховка применена: {t} · {s}, {d}', { t: x.tournament, s: x.kind === 'playoffs' ? tt('Плей-офф') : tt('Швейцарка'), d: dateShort(x.used_at) })}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-[12px] text-fog">{tt('Используйте её в турнире: кнопка «Pro» → «Страховка пика», когда этап уже закрыт, а матч ещё не начался.')}</p>
          )}
        </div>
      ) : (
        <div className="rounded-md border border-line bg-carbon p-3">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-white">
            {tt('Что даёт Pro')} <ProBadge />
          </div>
          <ul className="mt-1.5 space-y-1 text-[12px] text-fog">
            {proFeatures(limits).map((f) => (
              <li key={f}>· {f}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-carbon p-3 text-[13px]">
        <span className="text-white">{tt('Поддержка')}</span>
        {sub.hasProAccess && (
          <span className="rounded-sm border border-emerald/60 px-1.5 py-px text-[11px] font-semibold text-emerald">{tt('Приоритетная поддержка')}</span>
        )}
        <Link to="/support" className="ms-auto text-[12px] text-gold underline-offset-2 hover:underline">
          {tt('Написать в поддержку')}
        </Link>
      </div>

      <DevPlanSwitch />

      <Modal open={confirm} onClose={() => setConfirm(false)} title={tt('Отключить автопродление?')}>
        <p className="text-sm leading-relaxed text-fog">
          {kind === 'blocked'
            ? tt('Новых списаний не будет. Аккаунт останется заблокированным.')
            : tt('Новых списаний не будет. Тариф и стаж сохранятся до {d}; продлите до этой даты (или в льготный срок), чтобы стаж не сбросился.', { d: until })}
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirm(false)}>
            {tt('Оставить')}
          </Button>
          <Button loading={busy} onClick={stopRenew}>
            {tt('Отключить')}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
