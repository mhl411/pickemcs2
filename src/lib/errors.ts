/** Ошибки сервера → понятные сообщения на языке сайта. Полноту кодов проверяет tests/unit/errors.test.ts */
import { t as tt } from '../i18n';

/** Коды ошибок сервера → человеческие сообщения */
export const ERROR_TEXT: Record<string, string> = {
  get QUARTER_OVERLAP() { return tt('Даты пересекаются с другим кварталом'); },
  get QUARTER_SETTLED() { return tt('Квартал уже рассчитан — изменить нельзя'); },
  get QUARTER_NOT_FINISHED() { return tt('Квартал ещё идёт — фонд делят после его окончания'); },
  get QUARTER_NOT_FOUND() { return tt('Квартал не найден'); },
  get QUARTER_OVERPAY() { return tt('Выплаты превысили бы фонд — раздел остановлен'); },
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
  get LOGO_UNSAFE_SVG() { return tt('В этом SVG есть код или внешние ссылки — сохраните его как обычную картинку'); },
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
  get LEAGUE_LIMIT_BASE() { return tt('Лимит лиг на тарифе Base исчерпан'); },
  get LEAGUE_NOT_FOUND() { return tt('Лига не найдена — проверьте код приглашения'); },
  get GUEST_EMAIL_REQUIRED() { return tt('Укажите e-mail — на него придёт ответ поддержки'); },
  get SUPPORT_CLOSED() { return tt('Диалог закрыт — начните новый'); },
  get SUPPORT_BUSY() { return tt('Сейчас очень много обращений — попробуйте через несколько минут'); },
  get SUPPORT_LIMIT() { return tt('Достигнут предел обращений — закройте старый диалог или напишите позже'); },
  get SUPPORT_DIALOG_FULL() { return tt('В этом диалоге больше нельзя писать: вы отправили уже 200 сообщений. Закройте его и начните новый'); },
  get SUPPORT_NOT_FOUND() { return tt('Обращение не найдено'); },
  get LEAGUE_FULL() { return tt('В лиге уже максимум участников'); },
  get PAYMENT_METHOD_UNAVAILABLE() { return tt('Этот способ оплаты пока недоступен'); },
  get TOO_MANY_PAYMENT_ATTEMPTS() { return tt('Слишком много попыток оплаты — попробуйте через час'); },
  get PAYMENT_INTENT_NOT_FOUND() { return tt('Платёж не найден'); },
  get DERIVE_SWISS_ONLY() { return tt('Корзины по матчам считаются только для швейцарки'); },
  get DEMO_SERVER_ONLY() { return tt('Операция выполняется только на сервере (RPC). Подключите Supabase.'); },
  // --- турниры, составы, расчёт (миграция 0025)
  get TOURNAMENT_NOT_FOUND() { return tt('Турнир не найден'); },
  get TOURNAMENT_HAS_ENTRIES() { return tt('В турнире уже есть прогнозы игроков'); },
  get TEAM_NOT_FOUND() { return tt('Команда не найдена'); },
  get TEAM_HAS_MATCHES() { return tt('У команды уже есть матчи этого этапа — удалить её нельзя'); },
  get TEAM_ALREADY_IN_ROUND() { return tt('Команда уже играет в этом раунде'); },
  get STAGE_ROSTER_SIZE() { return tt('Состав не совпадает с числом команд этапа'); },
  get STAGE_STILL_OPEN() { return tt('Этап ещё принимает прогнозы — сначала закройте его'); },
  get STAGE_HAS_RESULTS() { return tt('У этапа уже есть результаты — сначала уберите их'); },
  get STAGE_HAS_PICKS() { return tt('Игроки уже сохранили прогнозы на этот этап'); },
  get BAD_SCORE() { return tt('Такого счёта по картам в этом формате не бывает'); },
  get SWISS_RECORD_IMPOSSIBLE() { return tt('У команды больше 3 побед или 3 поражений — проверьте матчи'); },
  get SWISS_RESULTS_MISMATCH() { return tt('Итоги этапа не совпадают с матчами команды'); },
  get OPTION_HAS_ANSWERS() { return tt('Этот вариант уже выбрали игроки — переименуйте его или отмените вопрос'); },
  get QUESTION_HAS_ANSWERS() { return tt('На вопрос уже ответили игроки — его можно только отменить'); },
  get RULES_LOCKED() { return tt('Первый этап закрыт: призовые правила и очки больше не меняются'); },
  get FORMAT_FIXED() { return tt('Формат турнира задаётся при создании'); },
  get SEASON_NOT_FOUND() { return tt('Сезон не найден'); },
  get SEASON_ALREADY_ACTIVE() { return tt('Активный сезон уже есть — сначала завершите его'); },
  get SEASON_ALREADY_SETTLED() { return tt('Сезон уже рассчитан'); },
  get POOL_INVARIANT_VIOLATED() { return tt('Суммы не сошлись — расчёт остановлен, ничего не начислено'); },
  get POOL_NEGATIVE() { return tt('Банк турнира получился отрицательным — проверьте настройки'); },
  get STAGE_NOT_OPENED() { return tt('Этап не открывали для прогнозов. Чтобы рассчитать турнир без него, поставьте этапу статус LOCKED'); },
  get SWISS_MATCHES_INCOMPLETE() { return tt('Внесены не все матчи команды — без них посев следующего этапа будет неверным'); },
  get NEXT_STAGE_HAS_RESULTS() { return tt('В следующем этапе уже есть результаты — сначала уберите их'); },
  get NEXT_STAGE_TEAMS_DIFFER() { return tt('Состав этапа отличается от итогов предыдущего. Если команду не заменяли, проверьте итоги'); },
  get MAJOR_PLAYOFF_SIZE() { return tt('На мейджоре из последней швейцарки выходят 8 команд — плей-офф на 4 не подойдёт'); },
  get DATA_CHANGED() { return tt('Данные уже изменили в другой вкладке или на другом устройстве. Проверьте и сохраните ещё раз'); },
  get JACKPOT_CHANGED() { return tt('Перенос изменился, пока форма была открыта. Проверьте новую сумму и сохраните ещё раз'); },
  get INSURANCE_NO_TIME() { return tt('Время матча ещё не указано — страховка откроется, когда его внесут'); },
  get INSURANCE_MATCH_STARTED() { return tt('Матч уже начался — страховка недоступна'); },
  get INSURANCE_NOT_FOR_GROUPS() { return tt('В групповом этапе страховка не действует'); },
  // --- аккаунт, деньги, поддержка (миграции 0023–0025)
  get USER_NOT_FOUND() { return tt('Игрок не найден'); },
  get USERNAME_INVALID() { return tt('Ник: 3–24 символа, латинские буквы, цифры, точка, дефис и подчёркивание'); },
  get USERNAME_TAKEN() { return tt('Этот ник уже занят'); },
  get USERNAME_RESERVED() { return tt('Такой ник использовать нельзя'); },
  get USERNAME_TOO_SOON() { return tt('Ник можно менять раз в 30 дней'); },
  get ADMIN_CANNOT_BE_BANNED() { return tt('Администратора заблокировать нельзя'); },
  get REASON_REQUIRED() { return tt('Напишите причину отказа — её увидит игрок'); },
  get WITHDRAWAL_NOT_FOUND() { return tt('Заявка не найдена'); },
  get PAYOUT_DETAILS_NOT_FOUND() { return tt('Таких реквизитов нет ни у одного игрока — проверьте способ и адрес'); },
  get STEAM_NOT_LINKED() { return tt('Steam не привязан'); },
  get STEAM_LOCKED_BY_WITHDRAWAL() { return tt('Есть открытая заявка на вывод — Steam можно сменить после неё'); },
  get AMOUNT_MISMATCH() { return tt('Сумма платежа не совпала с тарифом'); },
  get PROVIDER_MISMATCH() { return tt('Платёж пришёл от другого провайдера'); },
  get BAD_PERIOD() { return tt('Неверный период подписки'); },
  get INVALID_INPUT() { return tt('Проверьте значения полей'); },
  get SUPPORT_TOO_FAST() { return tt('Слишком много сообщений подряд — подождите минуту'); },
  get RECORD_GONE() { return tt('Не сохранено: эту запись уже удалили. Обновите страницу'); },
  get NEEDS_MIGRATION() { return tt('База ещё не обновлена: запустите новые миграции в Supabase'); },
  // --- рейтинг Valve
  get NO_PG_NET() { return tt('В базе не включено расширение pg_net'); },
  get NO_RESPONSE() { return tt('GitHub не ответил — попробуйте ещё раз'); },
  get NO_FILE() { return tt('Файл рейтинга не найден'); },
  // --- вход
  get AUTH_TOO_OFTEN() { return tt('Письмо уже отправлено — новое можно запросить через минуту'); },
  get AUTH_BUSY() { return tt('Слишком много запросов на вход, новое письмо не отправлено — попробуйте позже'); },
  get AUTH_BAD_EMAIL() { return tt('Проверьте адрес почты'); },
  get AUTH_EMAIL_FAILED() { return tt('Письмо не отправилось — попробуйте позже или напишите в поддержку'); },
  get AUTH_LINK_EXPIRED() { return tt('Ссылка для входа устарела или уже использована — запросите новую'); },
  get AUTH_OFFLINE() { return tt('Нет связи с сервером входа — попробуйте ещё раз'); },
  get AUTH_SESSION() { return tt('Вход устарел — войдите ещё раз'); },
  get MFA_BAD_CODE() { return tt('Код не подошёл — проверьте время на телефоне и попробуйте следующий код'); },
};

/** Ошибка сервера вместе с кодом Postgres и пояснением (в нём — имя команды, этапа или вопроса) */
export class ApiError extends Error {
  readonly code?: string;
  readonly details?: string | null;
  constructor(message: string, code?: string, details?: string | null) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.details = details;
  }
}

/** Ограничения таблиц → какое поле исправить */
const FIELD_TEXT: [RegExp, () => string][] = [
  [/teams_tag_key/, () => tt('Команда с таким тегом уже есть')],
  [/teams_name_key/, () => tt('Команда с таким названием уже есть')],
  [/teams_tag_check/, () => tt('Тег: 2–6 заглавных латинских букв или цифр')],
  [/teams_name_check/, () => tt('Название команды: от 2 до 40 символов')],
  [/logo_url_check/, () => tt('Эмблема: нужна ссылка https:// или картинка до 200 КБ')],
  [/tournaments_slug_key/, () => tt('Турнир с таким адресом уже есть')],
  [/tournaments_slug_check/, () => tt('Адрес турнира: 3–48 символов, латинские буквы, цифры и дефис')],
  [/tournaments_check1|seasons_check\b|quarter_draws_check\b/, () => tt('Окончание не может быть раньше старта')],
  [/stages_slots_fit/, () => tt('Слотов прогноза больше, чем команд в этапе')],
  [/stages_team_count_check/, () => tt('В этапе может быть от 4 до 32 команд')],
  [/tier_pcts|payout_table|tournaments_check\b/, () => tt('Сумма долей не может быть больше 100%')],
  [/bonus_questions_prompt_check/, () => tt('Текст вопроса: от 3 до 160 символов')],
  [/bonus_options_label_check/, () => tt('Вариант ответа: от 1 до 60 символов')],
  [/leagues_name_check/, () => tt('Название лиги: от 3 до 40 символов')],
  [/guest_email_check|notify_email_check/, () => tt('Проверьте адрес почты')],
  [/payment_methods_check\b/, () => tt('Чтобы включить способ, укажите провайдера и адрес оплаты')],
  [/checkout_url_check/, () => tt('Адрес оплаты должен начинаться с https://')],
  [/swiss_matches_check\b|playoff_matches_check1/, () => tt('Команда не может играть сама с собой')],
];
/** Коды, у которых пояснение — имя или дата: его показываем рядом */
const WITH_DETAILS = new Set(['SWISS_RECORD_IMPOSSIBLE', 'SWISS_MATCHES_INCOMPLETE', 'STAGE_NOT_OPENED', 'SWISS_RESULTS_MISMATCH', 'SWISS_RESULTS_INCOMPLETE', 'BONUS_RESULTS_INCOMPLETE', 'SEASON_ALREADY_SETTLED', 'USERNAME_TOO_SOON']);

/** Человеческий текст ошибки. raw — показать и неизвестную ошибку как есть (админке) */
export function errorText(err: unknown, raw = false): string {
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : (JSON.stringify(err) ?? '');
  const { code: state, details } = (err && typeof err === 'object' ? err : {}) as Partial<ApiError>;
  const known = Object.hasOwn(ERROR_TEXT, message) ? message : Object.keys(ERROR_TEXT).filter((k) => message.includes(k)).sort((a, b) => b.length - a.length)[0];
  if (known) return ERROR_TEXT[known] + (details && WITH_DETAILS.has(known) ? `: ${details}` : '');
  if (/[а-яё\u4e00-\u9fff]/i.test(message)) return message; // уже переведённый текст формы

  const field = FIELD_TEXT.find(([re]) => re.test(message));
  if (field) return field[1]();
  if (/failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(message)) return tt('Нет связи с сервером — проверьте интернет и попробуйте ещё раз');
  if (/jwt|refresh token|session.*(missing|expired)/i.test(message)) return ERROR_TEXT.AUTH_SESSION;
  if (/timeout|<html|bad gateway|service unavailable/i.test(message)) return tt('Сервер не ответил вовремя — попробуйте ещё раз');
  if (state === '23505' || /duplicate key/i.test(message)) return tt('Такая запись уже есть');
  if (state === '23503' || /foreign key/i.test(message)) return tt('Запись используется в других разделах — удалить её нельзя');
  if (state === '23514' || state === '22003' || /check constraint|out of range/i.test(message)) return tt('Значение вне допустимых пределов');
  if (state === 'PGRST116') return ERROR_TEXT.RECORD_GONE;
  if (state === '42501' || /permission denied|row-level security/i.test(message)) return ERROR_TEXT.FORBIDDEN;
  console.error(err);
  return raw && message ? message : tt('Что-то пошло не так — попробуйте ещё раз');
}
