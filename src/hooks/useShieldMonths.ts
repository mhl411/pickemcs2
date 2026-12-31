import { api } from '../lib/api';
import { useAsync } from './useAsync';

/** С какого месяца стажа действует «Защита от 1 ошибки»: первый ранг со щитами. Пока ранги не пришли — 4, как в настройках по умолчанию */
export function useShieldMonths(): number {
  const tiers = useAsync(() => api.listTiers(), []);
  const months = (tiers.data ?? []).filter((t) => t.shields_per_season > 0).map((t) => t.min_months);
  return months.length ? Math.min(...months) : 4;
}
