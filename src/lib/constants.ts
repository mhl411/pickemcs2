import type { PayoutMethod, ResultBucket, SwissBucket, TenureTier, WithdrawalStatus } from './types';
import { t as tt } from '../i18n';

/**
 * Единый источник названий разделов.
 * Сайт и админ-панель рендерят вкладки из этого массива — поэтому названия
 * совпадают буква в букву и не могут разойтись при правках.
 */
export const SECTIONS = [
  { key: 'tournaments', get label() { return tt('Турниры / Pick\'Em'); }, get short() { return tt('Турниры'); }, path: 'tournaments' },
  { key: 'season', get label() { return tt('Сезонный рейтинг'); }, get short() { return tt('Рейтинг'); }, path: 'season' },
  { key: 'cup', get label() { return tt('Кубок $10 000'); }, get short() { return tt('$10K'); }, path: 'cup' },
  { key: 'club', get label() { return tt('Клубная подписка'); }, get short() { return tt('Клуб'); }, path: 'club' },
  { key: 'payouts', get label() { return tt('Выплаты и заявки'); }, get short() { return tt('Выплаты'); }, path: 'payouts' },
  { key: 'guide', get label() { return tt('Как играть'); }, get short() { return tt('Правила'); }, path: 'guide' },
] as const;
// short — подпись нижней панели вкладок на телефоне (одинакова на сайте и в админке)

export type SectionKey = (typeof SECTIONS)[number]['key'];

export const SWISS_BUCKETS: { key: SwissBucket; label: string; hint: string; tone: 'gold' | 'emerald' | 'ruby' }[] = [
  { key: '3-0', label: '3-0', get hint() { return tt('Без поражений'); }, tone: 'gold' },
  { key: 'advance', label: '3-1 / 3-2', get hint() { return tt('Проход дальше'); }, tone: 'emerald' },
  { key: '0-3', label: '0-3', get hint() { return tt('Вылет без побед'); }, tone: 'ruby' },
];

export const RESULT_LABEL: Record<ResultBucket, string> = {
  '3-0': '3-0',
  advance: '3-1 / 3-2',
  '0-3': '0-3',
  get eliminated() { return tt('Вылет 1-3 / 2-3'); },
};

/** Название раунда плей-офф по расстоянию до финала */
export function roundLabel(round: number, totalRounds: number): string {
  const toFinal = totalRounds - round;
  return [tt('Финал'), tt('Полуфиналы'), tt('Четвертьфиналы'), tt('1/8 финала')][toFinal] ?? tt('Раунд {round}', { round });
}

/** Короткая подпись раунда для узких мест */
export function shortRound(round: number, totalRounds: number): string {
  return [tt('Финал'), 'SF', 'QF', '1/8'][totalRounds - round] ?? `R${round}`;
}

export const FORMAT_LABEL: Record<'major' | 'swiss_playoffs' | 'groups_playoffs' | 'single_elim', string> = {
  major: 'Major: 3 × Swiss + Playoffs',
  swiss_playoffs: 'Swiss + Playoffs',
  get groups_playoffs() { return tt('Группы + Playoffs'); },
  single_elim: 'Single Elimination',
};

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];
/** Подпись этапа: на мажоре ЭТАП I / II / III, при единственной швейцарке — просто «Швейцарка» */
export function stageLabel(stages: { kind: string; variant?: string; ord: number }[], st: { kind: string; variant?: string; ord: number }): string {
  if (st.kind === 'playoffs') return tt('Плей-офф');
  if (st.variant === 'groups') return tt('Группы');
  const swiss = stages.filter((x) => x.kind === 'swiss');
  if (swiss.length === 1) return tt('Швейцарка');
  const i = swiss.filter((x) => x.ord < st.ord).length;
  return tt('Этап {v}', { v: ROMAN[i] ?? i + 1 });
}

export const TIER_META: Record<TenureTier, { title: string; range: string; color: string; ring: string }> = {
  contender: { title: 'Contender', get range() { return tt('1-й месяц'); }, color: '#9AA4B2', ring: 'ring-slate-400/40' },
  veteran: { title: 'Veteran', get range() { return tt('2–3 месяца'); }, color: '#38BDF8', ring: 'ring-sky-400/50' },
  elite: { title: 'Elite', get range() { return tt('4–6 месяцев'); }, color: '#C084FC', ring: 'ring-purple-400/60' },
  legend: { title: 'Major Legend', get range() { return tt('7+ месяцев'); }, color: '#F59E0B', ring: 'ring-amber-400/80' },
};

export const TIER_ORDER: TenureTier[] = ['contender', 'veteran', 'elite', 'legend'];

export const WITHDRAWAL_STATUS: { key: WithdrawalStatus; label: string; one: string; tone: string }[] = [
  { key: 'new', get label() { return tt('Новые'); }, get one() { return tt('Новая'); }, tone: 'text-gold border-gold/40 bg-gold/10' },
  { key: 'processing', get label() { return tt('В обработке'); }, get one() { return tt('В работе'); }, tone: 'text-sky border-sky/40 bg-sky/10' },
  { key: 'completed', get label() { return tt('Завершенные'); }, get one() { return tt('Завершена'); }, tone: 'text-emerald border-emerald/40 bg-emerald/10' },
  { key: 'failed', get label() { return tt('С ошибкой'); }, get one() { return tt('С ошибкой'); }, tone: 'text-ember border-ember/40 bg-ember/10' },
  { key: 'rejected', get label() { return tt('Отклоненные'); }, get one() { return tt('Отклонена'); }, tone: 'text-ruby border-ruby/40 bg-ruby/10' },
];

export const PAYOUT_METHODS: { key: PayoutMethod; label: string; placeholder: string }[] = [
  { key: 'usdt_trc20', label: 'USDT · TRC-20', get placeholder() { return tt('T…  (34 символа)'); } },
  { key: 'usdt_ton', label: 'USDT · TON', placeholder: 'UQ… / EQ…' },
  { key: 'btc', label: 'Bitcoin', placeholder: 'bc1… / 1… / 3…' },
  { key: 'skrill_email', label: 'Skrill (e-mail)', placeholder: 'name@example.com' },
];

export const REGIONS = ['EU', 'CIS', 'NA', 'SA', 'ASIA', 'OCE', 'MENA'] as const;

export { ApiError, ERROR_TEXT, errorText } from './errors';
