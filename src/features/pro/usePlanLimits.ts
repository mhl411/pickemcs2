import { api } from '../../lib/api';
import { useAsync } from '../../hooks/useAsync';
import { PLAN_LIMITS, type PlanLimits } from '../../lib/plans';

/** Лимиты тарифов из настроек клуба — их меняет админ. Пока не пришли или не загрузились — значения по умолчанию */
export function usePlanLimits(): PlanLimits {
  const { data } = useAsync(() => api.getClubSettings(), []);
  return {
    insuranceLimit: data?.pro_insurance_per_season ?? PLAN_LIMITS.insuranceLimit,
    baseMaxLeagues: data?.base_max_leagues ?? PLAN_LIMITS.baseMaxLeagues,
  };
}
