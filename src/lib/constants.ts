import type { PayoutMethod, ResultBucket, SwissBucket, TenureTier, WithdrawalStatus } from './types';

/**
 * Единый источник названий разделов.
 * Сайт и админ-панель рендерят вкладки из этого массива — поэтому названия
 * совпадают буква в букву и не могут разойтись при правках.
 */
export const SECTIONS = [
  { key: 'tournaments', label: "Турниры / Pick'Em", short: 'Турниры', path: 'tournaments' },
  { key: 'season', label: 'Сезонный рейтинг', short: 'Рейтинг', path: 'season' },
  { key: 'club', label: 'Клубная подписка', short: 'Клуб', path: 'club' },
  { key: 'payouts', label: 'Выплаты и заявки', short: 'Выплаты', path: 'payouts' },
  { key: 'guide', label: 'Как играть', short: 'Правила', path: 'guide' },
] as const;
// short — подпись нижней панели вкладок на телефоне (одинакова на сайте и в админке)

export type SectionKey = (typeof SECTIONS)[number]['key'];

export const SWISS_BUCKETS: { key: SwissBucket; label: string; hint: string; slots: number; tone: 'gold' | 'emerald' | 'ruby' }[] = [
  { key: '3-0', label: '3-0', hint: 'Без поражений', slots: 2, tone: 'gold' },
  { key: 'advance', label: '3-1 / 3-2', hint: 'Проход дальше', slots: 7, tone: 'emerald' },
  { key: '0-3', label: '0-3', hint: 'Вылет без побед', slots: 2, tone: 'ruby' },
];

export const RESULT_LABEL: Record<ResultBucket, string> = {
  '3-0': '3-0',
  advance: '3-1 / 3-2',
  '0-3': '0-3',
  eliminated: 'Вылет 1-3 / 2-3',
};

/** Название раунда плей-офф по расстоянию до финала */
export function roundLabel(round: number, totalRounds: number): string {
  const toFinal = totalRounds - round;
  return ['Финал', 'Полуфиналы', 'Четвертьфиналы', '1/8 финала'][toFinal] ?? `Раунд ${round}`;
}

export const FORMAT_LABEL: Record<'major' | 'groups_playoffs' | 'single_elim', string> = {
  major: 'Major: 3 × Swiss + Playoffs',
  groups_playoffs: 'Группы + Playoffs',
  single_elim: 'Single Elimination',
};

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];
/** Подпись вкладки этапа в стиле турнирного хаба: ЭТАП I / ЭТАП II / … / ПЛЕЙ-ОФФ */
export function stageTabLabel(st: { kind: string; variant?: string; ord: number }, bucketIndex: number): string {
  if (st.kind === 'playoffs') return 'Плей-офф';
  if (st.variant === 'groups') return 'Группы';
  return `Этап ${ROMAN[bucketIndex] ?? bucketIndex + 1}`;
}

export const TIER_META: Record<TenureTier, { title: string; range: string; color: string; ring: string }> = {
  contender: { title: 'Contender', range: '1-й месяц', color: '#9AA4B2', ring: 'ring-slate-400/40' },
  veteran: { title: 'Veteran', range: '2–3 месяца', color: '#38BDF8', ring: 'ring-sky-400/50' },
  elite: { title: 'Elite', range: '4–6 месяцев', color: '#C084FC', ring: 'ring-purple-400/60' },
  legend: { title: 'Major Legend', range: '7+ месяцев', color: '#F59E0B', ring: 'ring-amber-400/80' },
};

export const TIER_ORDER: TenureTier[] = ['contender', 'veteran', 'elite', 'legend'];

export const WITHDRAWAL_STATUS: { key: WithdrawalStatus; label: string; one: string; tone: string }[] = [
  { key: 'new', label: 'Новые', one: 'Новая', tone: 'text-gold border-gold/40 bg-gold/10' },
  { key: 'processing', label: 'В обработке', one: 'В работе', tone: 'text-sky border-sky/40 bg-sky/10' },
  { key: 'completed', label: 'Завершенные', one: 'Завершена', tone: 'text-emerald border-emerald/40 bg-emerald/10' },
  { key: 'failed', label: 'С ошибкой', one: 'С ошибкой', tone: 'text-ember border-ember/40 bg-ember/10' },
  { key: 'rejected', label: 'Отклоненные', one: 'Отклонена', tone: 'text-ruby border-ruby/40 bg-ruby/10' },
];

export const PAYOUT_METHODS: { key: PayoutMethod; label: string; placeholder: string }[] = [
  { key: 'usdt_trc20', label: 'USDT · TRC-20', placeholder: 'T…  (34 символа)' },
  { key: 'usdt_ton', label: 'USDT · TON', placeholder: 'UQ… / EQ…' },
  { key: 'btc', label: 'Bitcoin', placeholder: 'bc1… / 1… / 3…' },
  { key: 'skrill_email', label: 'Skrill (e-mail)', placeholder: 'name@example.com' },
];

export const REGIONS = ['EU', 'CIS', 'NA', 'SA', 'ASIA', 'OCE', 'MENA'] as const;

/** Коды ошибок сервера → человеческие сообщения */
export const ERROR_TEXT: Record<string, string> = {
  STAGE_NOT_READY: 'Этап ожидает итогов предыдущего — состав ещё не сформирован',
  STAGE_NOT_LOCKED: 'Этап ещё принимает прогнозы — дождитесь дедлайна',
  STAGE_RESULTS_INCOMPLETE: 'Итоги этапа внесены не полностью',
  NEXT_STAGE_SIZE: 'Число прошедших и приглашённых команд не совпадает с размером следующего этапа',
  NEXT_STAGE_HAS_PICKS: 'В следующем этапе уже есть прогнозы — состав менять нельзя',
  INVITED_ALREADY_ADVANCED: 'Приглашённая команда уже прошла из этого этапа',
  LOCK_IN_PAST: 'Дедлайн этапа должен быть в будущем, чтобы открыть приём',
  ADVANCE_FROM_PLAYOFFS: 'Плей-офф — последний этап, проталкивать некуда',
  LOGO_TOO_LARGE: 'Файл эмблемы больше 150 КБ — сожмите или используйте SVG',
  LOGO_BAD_TYPE: 'Поддерживаются SVG, PNG, WebP, AVIF и JPEG',
  LOGO_READ_FAILED: 'Не удалось прочитать файл эмблемы',
  AUTH_REQUIRED: 'Войдите, чтобы сохранить прогноз на сервере',
  ACCOUNT_BANNED: 'Аккаунт заблокирован',
  BAD_PAYLOAD: 'Некорректные данные запроса',
  STAGE_NOT_FOUND: 'Этап не найден',
  STAGE_LOCKED: 'Этап заблокирован — дедлайн прошёл',
  TOURNAMENT_CLOSED: 'Турнир закрыт для прогнозов',
  VIP_ONLY: 'VIP-турнир доступен только рангу Major Legend',
  INVALID_BUCKET: 'Недопустимая секция',
  DUPLICATE_TEAM: 'Команда выбрана дважды',
  BUCKET_OVERFLOW: 'Секция переполнена',
  TEAM_NOT_IN_STAGE: 'Команда не участвует в этом этапе',
  DUPLICATE_MATCH: 'Матч указан дважды',
  INVALID_PICK: 'Сетка несогласована: победитель должен пройти из предыдущего раунда',
  PLAYOFF_TEAMS_NOT_SET: 'Пары плей-офф ещё не определены',
  MATCH_NOT_IN_STAGE: 'Матч не относится к этапу',
  QUESTION_LOCKED: 'Вопрос заблокирован',
  QUESTION_NOT_FOUND: 'Вопрос не найден',
  OPTION_NOT_IN_QUESTION: 'Вариант не относится к вопросу',
  DUPLICATE_QUESTION: 'Вопрос указан дважды',
  FORBIDDEN: 'Недостаточно прав',
  TOURNAMENT_SETTLED: 'Турнир уже рассчитан — результаты заблокированы',
  TEAM_HAS_PICKS: 'На команду уже есть прогнозы — удалить нельзя',
  STAGES_NOT_LOCKED: 'Не все этапы заблокированы',
  SWISS_RESULTS_INCOMPLETE: 'Итоги этапа неполные: число команд в корзинах не совпадает с настройкой этапа',
  PLAYOFF_RESULTS_INCOMPLETE: 'Не все матчи плей-офф имеют победителя',
  BONUS_RESULTS_INCOMPLETE: 'Не у всех бонусных вопросов отмечен ответ',
  SEASON_REQUIRED: 'Турнир не привязан к сезону',
  SEASON_NOT_FINISHED: 'Сезон ещё не завершён',
  TOURNAMENTS_NOT_SETTLED: 'В сезоне есть нерассчитанные турниры',
  INVALID_STEAM_ID: 'Неверный SteamID64 (17 цифр, начинается с 7656119)',
  STEAM_IN_USE: 'Этот Steam уже привязан к другому аккаунту',
  STEAM_ALREADY_VERIFIED: 'Steam уже подтверждён — смена через поддержку',
  INVALID_DETAILS: 'Неверный формат реквизитов',
  PAYOUT_DETAILS_IN_USE: 'Реквизиты уже привязаны к другому аккаунту',
  PAYOUT_DETAILS_DUPLICATE: 'Эти реквизиты уже добавлены',
  PAYOUT_ACCOUNTS_LIMIT: 'Не более 3 реквизитов на аккаунт',
  PAYOUT_ACCOUNT_IN_USE: 'Реквизиты используются в заявках',
  CLUB_REQUIRED: 'Вывод доступен только при активной Клубной подписке',
  STEAM_REQUIRED: 'Привяжите Steam перед выводом',
  PAYOUT_ACCOUNT_NOT_FOUND: 'Выберите реквизиты',
  AMOUNT_TOO_SMALL: 'Сумма меньше минимальной',
  INSUFFICIENT_FUNDS: 'Недостаточно средств',
  TOO_MANY_OPEN_WITHDRAWALS: 'Уже есть открытая заявка',
  INVALID_TRANSITION: 'Недопустимая смена статуса',
  NO_ACTIVE_SUBSCRIPTION: 'Нет активной подписки',
  PLAN_NOT_FOUND: 'Тариф не найден',
  DERIVE_SWISS_ONLY: 'Корзины по матчам считаются только для швейцарки',
  DEMO_SERVER_ONLY: 'Операция выполняется только на сервере (RPC). Подключите Supabase.',
};

export function errorText(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : JSON.stringify(err);
  const code = Object.keys(ERROR_TEXT).find((k) => raw.includes(k));
  return code ? ERROR_TEXT[code] : raw || 'Неизвестная ошибка';
}
