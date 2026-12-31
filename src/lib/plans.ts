import { t as tt } from '../i18n';
import { plural } from './format';
import type { PlanLevel, SubscriptionState } from './types';

/**
 * Единый конфиг тарифов на клиенте.
 * Источник правды — сервер: цены и периоды — таблица subscription_plans (админка → «Клубная подписка» → «Тарифы»),
 * лимиты — club_settings.pro_insurance_per_season / base_max_leagues (usePlanLimits). Здесь — значения по умолчанию,
 * пока настройки не пришли, и подписи. Все права проверяются на сервере (RPC миграции 0016).
 */
export interface PlanLimits {
  /** страховок пика за сезон на Pro */
  insuranceLimit: number;
  /** приватных лиг на Base; на Pro — без лимита */
  baseMaxLeagues: number;
}
export const PLAN_LIMITS: PlanLimits = { insuranceLimit: 1, baseMaxLeagues: 1 };

/** Коды тарифов в subscription_plans */
export const PLAN_CODES = { base: 'club-monthly', pro: 'club-pro' } as const;

export const PLAN_LABEL: Record<PlanLevel, () => string> = {
  free: () => tt('Без подписки'),
  base: () => 'Base',
  pro: () => 'Pro',
};

export type ProFeatureKey = 'insurance' | 'analytics' | 'leagues' | 'leaderboard' | 'support';

/** «2 приватные лиги» */
export const leagueCount = (n: number) => `${n} ${plural(n, [tt('приватная лига'), tt('приватные лиги'), tt('приватных лиг')])}`;
const swapCount = (n: number) => `${n} ${plural(n, [tt('замена'), tt('замены'), tt('замен')])}`;

/** Что и когда меняет страховка — ровно то, что проверяет сервер (_insurance_guard и _insurance_time, миграция 0025) */
export const insuranceRule = () =>
  tt('После закрытия приёма поменяйте корзины двух команд своего прогноза или победителя пары плей-офф — до начала их матчей. В групповом этапе не действует.');

/** Пять механик Pro с деталями для витрины тарифа: что даёт Base и что даёт Pro */
export function proFeatureCards(l: PlanLimits = PLAN_LIMITS): { key: ProFeatureKey; title: string; detail: string; base: string; pro: string }[] {
  return [
    { key: 'insurance', title: tt('Страховка пика'), detail: insuranceRule(), base: '—', pro: tt('{n} / сезон', { n: l.insuranceLimit }) },
    { key: 'analytics', title: tt('Аналитика Pro'), detail: tt('Форма команд и куда ставят комьюнити и топ-100 сезона.'), base: '—', pro: tt('есть') },
    { key: 'leagues', title: tt('Приватные лиги'), detail: tt('Свои лиги с друзьями по коду. На Pro места можно считать по очкам, точности или идеальным сеткам.'), base: String(l.baseMaxLeagues), pro: '∞' },
    { key: 'leaderboard', title: tt('Лидерборд Pro'), detail: tt('Закрытая таблица сезона только для игроков Pro.'), base: tt('топ-3'), pro: tt('вся таблица') },
    { key: 'support', title: tt('Статус и поддержка'), detail: tt('Бейдж PRO в рейтингах и лигах, ответы поддержки — первыми.'), base: '—', pro: tt('приоритет') },
  ];
}

/** Пять механик Pro — для карточки тарифа и тизеров */
export function proFeatures(l: PlanLimits = PLAN_LIMITS): string[] {
  return [
    tt('Страховка пика: {swaps} за сезон, до начала матча', { swaps: swapCount(l.insuranceLimit) }),
    tt('Аналитика Pro: форма команд и пики комьюнити vs топ-100'),
    tt('Приватные лиги без лимита, места — по очкам, точности или идеальным сеткам'),
    tt('Закрытый лидерборд Pro'),
    tt('Бейдж PRO и приоритетная поддержка'),
  ];
}

/** Хелперы доступа: используются только для отображения; сервер всё равно проверит права */
export function accessOf(s: SubscriptionState | null) {
  const plan: PlanLevel = s?.plan ?? 'free';
  const isPro = plan === 'pro';
  const isBaseOrPro = plan === 'base' || plan === 'pro';
  return {
    plan,
    hasProAccess: isPro,
    isBaseOrPro,
    canUseInsurance: isPro && (s?.insurance_used ?? 0) < (s?.insurance_limit ?? 0),
    canCreateLeague: isBaseOrPro && (s?.max_leagues == null ? isPro : (s?.leagues_owned ?? 0) < s.max_leagues),
    canCreateUnlimitedLeagues: isPro,
    canViewProAnalytics: isPro,
    canAccessProLeaderboard: isPro,
    hasProBadge: isPro,
  };
}
