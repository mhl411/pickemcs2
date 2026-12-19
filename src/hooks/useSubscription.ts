import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { accessOf, PLAN_CODES } from '../lib/plans';
import type { PlanLevel } from '../lib/types';

/**
 * Единый источник правды по подписке на клиенте.
 * Данные — RPC get_my_subscription (через AppProvider), права — accessOf(); сервер проверяет всё повторно.
 */
export function useSubscription() {
  const { sub, session, refreshClub } = useApp();
  const nav = useNavigate();
  const access = accessOf(sub);

  /** подключить тариф: переход на шаг оплаты; активация — вебхуком платёжной системы (confirm_payment_intent) */
  const activatePlan = useCallback(
    (plan: Exclude<PlanLevel, 'free'>) => nav(session ? `/payment?plan=${PLAN_CODES[plan]}` : '/login'),
    [nav, session],
  );

  /** отключить автопродление: доступ сохраняется до renewsAt */
  const cancelAutoRenew = useCallback(async () => {
    await api.cancelAutoRenew();
    await refreshClub();
  }, [refreshClub]);

  /** страховка пика (швейцарка — обмен корзин двух команд, плей-офф — смена победителя матча); лимит списывает сервер */
  const useTacticalInsurance = useCallback(
    async (target: { kind: 'swiss'; stageId: string; teamA: string; teamB: string } | { kind: 'playoffs'; matchId: string; teamId: string }) => {
      const r = target.kind === 'swiss' ? await api.applyInsuranceSwiss(target.stageId, target.teamA, target.teamB) : await api.applyInsurancePlayoff(target.matchId, target.teamId);
      await refreshClub();
      return r;
    },
    [refreshClub],
  );

  /** только демо: переключатель тарифа для проверки сценариев */
  const devSetPlan = api.devSetPlan
    ? async (level: PlanLevel) => {
        await api.devSetPlan!(level);
        await refreshClub();
      }
    : null;

  return {
    ...access,
    state: sub,
    status: sub?.status ?? 'none',
    renewsAt: sub?.renews_at ?? null,
    cancelAtPeriodEnd: sub?.cancel_at_period_end ?? false,
    insuranceUsedCount: sub?.insurance_used ?? 0,
    insuranceLimit: sub?.insurance_limit ?? 0,
    activatePlan,
    cancelAutoRenew,
    useTacticalInsurance,
    /** то же, что useTacticalInsurance — имя для вызова из обработчиков событий */
    applyTacticalInsurance: useTacticalInsurance,
    devSetPlan,
    refresh: refreshClub,
  };
}
