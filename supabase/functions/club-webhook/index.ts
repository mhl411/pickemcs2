// Supabase Edge Function: приём вебхука платёжного провайдера → handle_payment_event.
// Провайдер-агностичная заготовка: проверка HMAC-SHA256 подписи тела запроса (handler.ts).
// Секреты задаются через `supabase secrets set` — в коде их нет.
//
//   WEBHOOK_SECRET               — общий секрет подписи с провайдером
//   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY — выдаются Supabase автоматически
//
// Подпись: заголовок x-signature = HMAC-SHA256(тело, WEBHOOK_SECRET) в hex.
//
// Выкладка: supabase functions deploy club-webhook --no-verify-jwt
// Без этого ключа Supabase ждёт свой токен и отклоняет запросы провайдера до проверки подписи (в config.toml стоит то же самое).
// Через панель Supabase нужны оба файла — index.ts и handler.ts — и выключенная проверка JWT.
//
// Ожидаемое тело (адаптируйте маппинг под ваш провайдер):
//
// Основной поток — через вкладку «Оплата» (create_payment_intent вернул checkout_url с intent_id):
// { "type": "payment.succeeded", "id": "evt_…", "intent_id": "uuid", "provider": "nowpayments",
//   "payment_id": "номер платежа", "paid_at": "ISO", "amount_cents": 1999, "currency": "USD" }
//   → сумма и валюта сверяются с намерением, период считает сервер.
//   paid_at — момент, когда деньги списаны, а не когда выставлен счёт: от него зависит право на приз. Если провайдер его
//   не сообщает, поле не присылайте — сервер возьмёт время получения события.
//   Следующее списание по той же подписке — то же событие с новым id и payment_id: оно продлит период.
// { "type": "payment.failed" | "payment.canceled" | "payment.expired", "id": "evt_…", "intent_id": "uuid", "reason": "…" }
// { "type": "payment.refunded" | "payment.disputed", "id": "evt_…", "intent_id": "uuid", "provider": "…", "amount_cents": 1999, "currency": "USD" }
//   → сигнал админу в разделе «Оплата»; доступ сам не закрывается.
//
// Без intent_id (подписки, оформленные у провайдера напрямую; сумма должна совпасть с тарифом):
// { "type": "payment.succeeded", "id": "evt_…", "provider": "…", "user_id": "uuid", "plan": "club-monthly",
//   "payment_id": "…", "paid_at": "ISO", "amount_cents": 1999, "currency": "USD" }
// { "type": "subscription.canceled", "id": "evt_…", "provider": "…", "user_id": "uuid", "intent_id": "uuid", "created_at": "ISO" }
//   intent_id — номер намерения, с которого началась эта подписка у провайдера. По нему сервер отличает нынешнюю подписку
//   от старой, которую игрок уже сменил: закрытие старой нынешнюю не трогает.
//
// Ответ 400 на оплату значит: получатель не найден; админ уже видит сигнал, провайдер может повторить.
// Не та сумма — ответ 200 с { ok: false, error: 'AMOUNT_MISMATCH' }: админ тоже видит сигнал, но повтор ничего не изменит.
//
// id — номер события у провайдера, обязателен: повторно присланное событие возвращает прежний ответ и ничего не меняет.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handle } from './handler.ts';

Deno.serve((req) =>
  handle(req, Deno.env.get('WEBHOOK_SECRET'), async (event) => {
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    return await sb.rpc('handle_payment_event', { p_event: event });
  }),
);
