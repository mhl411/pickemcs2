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

export const SWISS_BUCKETS: { key: SwissBucket; label: string; hint: string; slots: number; tone: 'gold' | 'emerald' | 'ruby' }[] = [
  { key: '3-0', label: '3-0', get hint() { return tt('Без поражений'); }, slots: 2, tone: 'gold' },
  { key: 'advance', label: '3-1 / 3-2', get hint() { return tt('Проход дальше'); }, slots: 7, tone: 'emerald' },
  { key: '0-3', label: '0-3', get hint() { return tt('Вылет без побед'); }, slots: 2, tone: 'ruby' },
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

/** Коды ошибок сервера → человеческие сообщения */
export const ERROR_TEXT: Record<string, string> = {
  get QUARTER_OVERLAP() { return tt('Даты пересекаются с другим кварталом'); },
  get QUARTER_SETTLED() { return tt('Квартал уже разыгран — изменить нельзя'); },
  get QUARTER_NOT_FINISHED() { return tt('Квартал ещё идёт — розыгрыш после его окончания'); },
  get QUARTER_NOT_FOUND() { return tt('Квартал не найден'); },
  get QUARTER_OVERPAY() { return tt('Выплаты превысили бы фонд — розыгрыш остановлен'); },
  get STAGE_NOT_READY() { return tt('Этап ожидает итогов предыдущего — состав ещё не сформирован'); },
  get STAGE_NOT_LOCKED() { return tt('Этап ещё принимает прогнозы — дождитесь дедлайна'); },
  get STAGE_RESULTS_INCOMPLETE() { return tt('Итоги этапа внесены не полностью'); },
  get NEXT_STAGE_SIZE() { return tt('Число прошедших и приглашённых команд не совпадает с размером следующего этапа'); },
  get NEXT_STAGE_HAS_PICKS() { return tt('В следующем этапе уже есть прогнозы — состав менять нельзя'); },
  get INVITED_ALREADY_ADVANCED() { return tt('Приглашённая команда уже прошла из этого этапа'); },
  get LOCK_IN_PAST() { return tt('Дедлайн этапа должен быть в будущем, чтобы открыть приём'); },
  get ADVANCE_FROM_PLAYOFFS() { return tt('Плей-офф — последний этап, проталкивать некуда'); },
  get LOGO_TOO_LARGE() { return tt('Файл эмблемы больше 150 КБ — сожмите или используйте SVG'); },
  get LOGO_BAD_TYPE() { return tt('Поддерживаются SVG, PNG, WebP, AVIF и JPEG'); },
  get LOGO_READ_FAILED() { return tt('Не удалось прочитать файл эмблемы'); },
  get AUTH_REQUIRED() { return tt('Войдите, чтобы сохранить прогноз на сервере'); },
  get ACCOUNT_BANNED() { return tt('Аккаунт заблокирован'); },
  get BAD_PAYLOAD() { return tt('Некорректные данные запроса'); },
  get STAGE_NOT_FOUND() { return tt('Этап не найден'); },
  get STAGE_LOCKED() { return tt('Этап заблокирован — дедлайн прошёл'); },
  get TOURNAMENT_CLOSED() { return tt('Турнир закрыт для прогнозов'); },
  get VIP_ONLY() { return tt('VIP-турнир доступен только рангу Major Legend'); },
  get INVALID_BUCKET() { return tt('Недопустимая секция'); },
  get DUPLICATE_TEAM() { return tt('Команда выбрана дважды'); },
  get BUCKET_OVERFLOW() { return tt('Секция переполнена'); },
  get TEAM_NOT_IN_STAGE() { return tt('Команда не участвует в этом этапе'); },
  get DUPLICATE_MATCH() { return tt('Матч указан дважды'); },
  get INVALID_PICK() { return tt('Сетка несогласована: победитель должен пройти из предыдущего раунда'); },
  get PLAYOFF_TEAMS_NOT_SET() { return tt('Пары плей-офф ещё не определены'); },
  get MATCH_NOT_IN_STAGE() { return tt('Матч не относится к этапу'); },
  get QUESTION_LOCKED() { return tt('Вопрос заблокирован'); },
  get QUESTION_NOT_FOUND() { return tt('Вопрос не найден'); },
  get OPTION_NOT_IN_QUESTION() { return tt('Вариант не относится к вопросу'); },
  get DUPLICATE_QUESTION() { return tt('Вопрос указан дважды'); },
  get FORBIDDEN() { return tt('Недостаточно прав'); },
  get TOURNAMENT_SETTLED() { return tt('Турнир уже рассчитан — результаты заблокированы'); },
  get TEAM_HAS_PICKS() { return tt('На команду уже есть прогнозы — удалить нельзя'); },
  get STAGES_NOT_LOCKED() { return tt('Не все этапы заблокированы'); },
  get SWISS_RESULTS_INCOMPLETE() { return tt('Итоги этапа неполные: число команд в корзинах не совпадает с настройкой этапа'); },
  get PLAYOFF_RESULTS_INCOMPLETE() { return tt('Не все матчи плей-офф имеют победителя'); },
  get BONUS_RESULTS_INCOMPLETE() { return tt('Не у всех бонусных вопросов отмечен ответ'); },
  get SEASON_REQUIRED() { return tt('Турнир не привязан к сезону'); },
  get SEASON_NOT_FINISHED() { return tt('Сезон ещё не завершён'); },
  get TOURNAMENTS_NOT_SETTLED() { return tt('В сезоне есть нерассчитанные турниры'); },
  get INVALID_STEAM_ID() { return tt('Неверный SteamID64 (17 цифр, начинается с 7656119)'); },
  get STEAM_IN_USE() { return tt('Этот Steam уже привязан к другому аккаунту'); },
  get STEAM_ALREADY_VERIFIED() { return tt('Steam уже подтверждён — смена через поддержку'); },
  get INVALID_DETAILS() { return tt('Неверный формат реквизитов'); },
  get PAYOUT_DETAILS_IN_USE() { return tt('Реквизиты уже привязаны к другому аккаунту'); },
  get PAYOUT_DETAILS_DUPLICATE() { return tt('Эти реквизиты уже добавлены'); },
  get PAYOUT_ACCOUNTS_LIMIT() { return tt('Не более 3 реквизитов на аккаунт'); },
  get PAYOUT_ACCOUNT_IN_USE() { return tt('Реквизиты используются в заявках'); },
  get CLUB_REQUIRED() { return tt('Вывод доступен только при активной Клубной подписке'); },
  get STEAM_REQUIRED() { return tt('Привяжите Steam перед выводом'); },
  get PAYOUT_ACCOUNT_NOT_FOUND() { return tt('Выберите реквизиты'); },
  get AMOUNT_TOO_SMALL() { return tt('Сумма меньше минимальной'); },
  get INSUFFICIENT_FUNDS() { return tt('Недостаточно средств'); },
  get TOO_MANY_OPEN_WITHDRAWALS() { return tt('Уже есть открытая заявка'); },
  get INVALID_TRANSITION() { return tt('Недопустимая смена статуса'); },
  get NO_ACTIVE_SUBSCRIPTION() { return tt('Нет активной подписки'); },
  get PLAN_NOT_FOUND() { return tt('Тариф не найден'); },
  get PRO_REQUIRED() { return tt('Доступно на тарифе Pro'); },
  get INSURANCE_LIMIT() { return tt('Страховка этого сезона уже использована'); },
  get INSURANCE_STAGE_OPEN() { return tt('Приём прогнозов ещё открыт — пик можно поменять бесплатно'); },
  get INSURANCE_TOO_LATE() { return tt('Этап завершён — страховка больше недоступна'); },
  get INSURANCE_TEAM_DECIDED() { return tt('Судьба команды уже решена — её пик менять нельзя'); },
  get INSURANCE_BAD_PICK() { return tt('Выберите две команды из разных корзин своего прогноза'); },
  get INSURANCE_NO_PICKS() { return tt('В этом турнире у вас нет прогноза'); },
  get LEAGUES_NEED_SUBSCRIPTION() { return tt('Создавать лиги можно с Клубной подпиской (Base или Pro)'); },
  get LEAGUE_LIMIT_BASE() { return tt('На тарифе Base доступна 1 приватная лига'); },
  get LEAGUE_NOT_FOUND() { return tt('Лига не найдена — проверьте код приглашения'); },
  get GUEST_EMAIL_REQUIRED() { return tt('Укажите e-mail — на него придёт ответ поддержки'); },
  get SUPPORT_CLOSED() { return tt('Диалог закрыт — начните новый'); },
  get SUPPORT_BUSY() { return tt('Сейчас очень много обращений — попробуйте через несколько минут'); },
  get SUPPORT_LIMIT() { return tt('Слишком много открытых обращений — дождитесь ответа на текущие'); },
  get SUPPORT_NOT_FOUND() { return tt('Обращение не найдено'); },
  get LEAGUE_FULL() { return tt('В лиге уже максимум участников'); },
  get PAYMENT_METHOD_UNAVAILABLE() { return tt('Этот способ оплаты пока недоступен'); },
  get TOO_MANY_PAYMENT_ATTEMPTS() { return tt('Слишком много попыток оплаты — попробуйте через час'); },
  get PAYMENT_INTENT_NOT_FOUND() { return tt('Платёж не найден'); },
  get DERIVE_SWISS_ONLY() { return tt('Корзины по матчам считаются только для швейцарки'); },
  get DEMO_SERVER_ONLY() { return tt('Операция выполняется только на сервере (RPC). Подключите Supabase.'); },
};

export function errorText(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : JSON.stringify(err);
  const code = Object.keys(ERROR_TEXT).find((k) => raw.includes(k));
  return code ? ERROR_TEXT[code] : raw || tt('Неизвестная ошибка');
}
