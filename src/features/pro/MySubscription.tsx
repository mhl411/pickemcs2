import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../../lib/app-context';
import { useSubscription } from '../../hooks/useSubscription';
import { Button, Modal } from '../../components/ui';
import { DevPlanSwitch, ProBadge } from '../../components/pro';
import { dateShort } from '../../lib/format';
import { PLAN_LABEL, proFeatures } from '../../lib/plans';
import { t as tt } from '../../i18n';

/** Блок «Моя подписка» в профиле: тариф, следующий период, страховка, управление продлением, поддержка */
export function MySubscriptionPanel({ userId, username }: { userId: string; username: string }) {
  const sub = useSubscription();
  const { toast, fail } = useApp();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const st = sub.state;

  const stopRenew = async () => {
    setBusy(true);
    try {
      await sub.cancelAutoRenew();
      toast(tt('Автопродление отключено. Доступ сохранится до {d}.', { d: dateShort(sub.renewsAt) }), 'info');
      setConfirm(false);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  // приоритетная поддержка: метка уходит в тему и тело обращения
  const email = (import.meta.env.VITE_CONTACT_EMAIL as string | undefined) || '';
  const payload = { user_id: userId, username, plan: sub.plan, priority: sub.hasProAccess };
  const subject = `${sub.hasProAccess ? '[PRO · priority] ' : ''}${tt('Обращение в поддержку')} · ${username}`;
  const body = `${tt('Опишите вопрос:')}\n\n\n---\n${JSON.stringify(payload)}`;
  const mailto = email ? `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}` : null;

  return (
    <div className="space-y-3">
      <div className="rounded-md border border-line bg-[#121824] p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-display text-lg font-semibold uppercase tracking-[0.03em] text-white">{PLAN_LABEL[sub.plan]()}</span>
          {sub.hasProBadge && <ProBadge />}
          <span className="text-[13px] text-fog">
            {sub.plan === 'free'
              ? tt('подписка не подключена')
              : sub.cancelAtPeriodEnd
                ? tt('без автопродления · доступ до {d}', { d: dateShort(sub.renewsAt) })
                : tt('следующий период с {d}', { d: dateShort(sub.renewsAt) })}
          </span>
        </div>
        <div className="mt-2.5 flex flex-wrap gap-2">
          {sub.plan !== 'pro' && (
            <Button size="sm" onClick={() => sub.activatePlan('pro')}>
              {tt('Перейти на Pro')}
            </Button>
          )}
          {sub.plan === 'free' && (
            <Button size="sm" variant="outline" onClick={() => sub.activatePlan('base')}>
              {tt('Подключить Base')}
            </Button>
          )}
          {sub.plan !== 'free' && !sub.cancelAtPeriodEnd && (
            <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>
              {tt('Отключить автопродление')}
            </Button>
          )}
          <Link to="/club" className="inline-flex h-8 items-center text-[12px] text-fog underline-offset-2 hover:text-white hover:underline">
            {tt('Подробнее о тарифах')}
          </Link>
        </div>
      </div>

      {sub.hasProAccess ? (
        <div className="rounded-md border border-[#10B981]/30 bg-[#0f1a18] p-3 text-[13px]">
          <div className="flex items-center gap-2 text-white">
            {tt('Страховка пика в этом сезоне:')}
            <b className="num">{Math.max(0, sub.insuranceLimit - sub.insuranceUsedCount)} / {sub.insuranceLimit}</b>
          </div>
          {st?.insurance_log.length ? (
            <ul className="mt-1.5 space-y-0.5 text-[12px] text-[#10B981]">
              {st.insurance_log.map((x) => (
                <li key={x.id}>{tt('Страховка применена: {t} · {s}, {d}', { t: x.tournament, s: x.stage, d: dateShort(x.used_at) })}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-[12px] text-[#9CA3AF]">{tt('Используйте её в турнире: кнопка «Pro» → «Страховка пика», когда этап уже закрыт.')}</p>
          )}
        </div>
      ) : (
        <div className="rounded-md border border-line bg-[#121824] p-3">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-white">
            {tt('Что даёт Pro')} <ProBadge />
          </div>
          <ul className="mt-1.5 space-y-1 text-[12px] text-[#9CA3AF]">
            {proFeatures().map((f) => (
              <li key={f}>· {f}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-[#121824] p-3 text-[13px]">
        <span className="text-white">{tt('Поддержка')}</span>
        {sub.hasProAccess && (
          <span className="rounded-sm border border-[#10B981]/60 px-1.5 py-px text-[11px] font-semibold text-[#10B981]">{tt('Приоритетная поддержка')}</span>
        )}
        {mailto ? (
          <a href={mailto} className="ms-auto text-[12px] text-gold underline-offset-2 hover:underline">
            {tt('Написать в поддержку')}
          </a>
        ) : (
          <span className="ms-auto text-[12px] text-mute">{tt('Адрес поддержки задаётся в VITE_CONTACT_EMAIL')}</span>
        )}
      </div>

      <DevPlanSwitch />

      <Modal open={confirm} onClose={() => setConfirm(false)} title={tt('Отключить автопродление?')}>
        <p className="text-sm leading-relaxed text-fog">
          {tt('Новых списаний не будет. Тариф и стаж сохранятся до {d}; продлите до этой даты (или в льготный срок), чтобы стаж не сбросился.', { d: dateShort(sub.renewsAt) })}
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
