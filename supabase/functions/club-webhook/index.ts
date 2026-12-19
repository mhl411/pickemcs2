// Supabase Edge Function: приём вебхука платёжного провайдера → record_subscription_payment.
// Провайдер-агностичная заготовка: проверка HMAC-SHA256 подписи тела запроса.
// Секреты задаются через `supabase secrets set` — в коде их нет.
//
//   WEBHOOK_SECRET               — общий секрет подписи с провайдером
//   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY — выдаются Supabase автоматически
//
// Ожидаемое тело (адаптируйте маппинг под ваш провайдер):
//
// Основной поток — через вкладку «Оплата» (create_payment_intent вернул checkout_url с intent_id):
// { "type": "payment.succeeded", "intent_id": "uuid", "provider": "nowpayments", "id": "evt_…",
//   "amount_cents": 1999, "currency": "USD" }
//   → confirm_payment_intent: сумма/валюта сверяются с намерением, период считает сервер.
// { "type": "payment.failed" | "payment.canceled" | "payment.expired", "intent_id": "uuid", "reason": "…" }
//
// Без intent_id (подписки, оформленные у провайдера напрямую):
// { "type": "payment.succeeded" | "subscription.canceled", "id": "evt_…", "user_id": "uuid",
//   "plan": "club-monthly", "amount_cents": 1999, "currency": "USD",
//   "period_start": "ISO", "period_end": "ISO" }
import { createClient } from 'npm:@supabase/supabase-js@2';

const enc = new TextEncoder();

async function verify(body: string, signature: string | null, secret: string): Promise<boolean> {
  if (!signature) return false;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(body)));
  const hex = [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (hex.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });

  const secret = Deno.env.get('WEBHOOK_SECRET');
  if (!secret) return new Response('not configured', { status: 500 });

  const body = await req.text();
  if (!(await verify(body, req.headers.get('x-signature'), secret))) {
    return new Response('bad signature', { status: 401 });
  }

  const evt = JSON.parse(body);
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  if (evt.intent_id && evt.type === 'payment.succeeded') {
    // идемпотентность: повторный вебхук того же намерения возвращает duplicate, не начисляя второй раз
    const { data, error } = await sb.rpc('confirm_payment_intent', {
      p_intent: evt.intent_id,
      p_provider: evt.provider,
      p_provider_ref: evt.id,
      p_amount_cents: evt.amount_cents,
      p_currency: evt.currency,
    });
    if (error) return new Response(error.message, { status: 400 });
    return Response.json(data);
  }

  if (evt.intent_id && /^payment\.(failed|canceled|expired)$/.test(evt.type)) {
    const { data, error } = await sb.rpc('fail_payment_intent', {
      p_intent: evt.intent_id,
      p_status: evt.type.split('.')[1],
      p_reason: evt.reason ?? null,
    });
    if (error) return new Response(error.message, { status: 400 });
    return Response.json(data);
  }

  if (evt.type === 'payment.succeeded') {
    // идемпотентность обеспечивает БД: (provider, provider_ref) уникальны
    const { data, error } = await sb.rpc('record_subscription_payment', {
      p_user: evt.user_id,
      p_plan_code: evt.plan,
      p_provider: 'webhook',
      p_provider_ref: evt.id,
      p_amount_cents: evt.amount_cents,
      p_currency: evt.currency,
      p_period_start: evt.period_start,
      p_period_end: evt.period_end,
    });
    if (error) return new Response(error.message, { status: 400 });
    return Response.json(data);
  }

  if (evt.type === 'subscription.canceled') {
    const { data, error } = await sb.rpc('record_subscription_cancel', { p_user: evt.user_id });
    if (error && !error.message.includes('NO_ACTIVE_SUBSCRIPTION')) return new Response(error.message, { status: 400 });
    return Response.json(data ?? { ok: true });
  }

  return new Response('ignored', { status: 202 });
});
