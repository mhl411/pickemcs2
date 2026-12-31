/*
 * Разбор вебхука без привязки к Deno: подпись, размер, JSON — и один вызов базы.
 * Всё, что касается денег (цена, срок, повтор события, чужой провайдер), решает handle_payment_event в базе.
 */
const enc = new TextEncoder();
/** событие об оплате — сотни байт; всё, что больше, точно не оно */
export const MAX_BODY = 64 * 1024;

export async function sign(body: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(body)));
  return [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Сравнение за одинаковое время: по скорости ответа подпись не подобрать */
export async function verify(body: string, signature: string | null, secret: string): Promise<boolean> {
  if (!signature) return false;
  const [hex, got] = [await sign(body, secret), signature.trim().toLowerCase()];
  if (hex.length !== got.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

export type Rpc = (event: unknown) => Promise<{ data: unknown; error: { message: string } | null }>;

/** Ошибки, при которых повторять запрос бессмысленно: ответ 400. Остальное — сбой у нас, 500, и провайдер повторит */
const FINAL = /^(BAD_PAYLOAD|PAYMENT_INTENT_NOT_FOUND|PROVIDER_MISMATCH|PLAN_NOT_FOUND|USER_NOT_FOUND)$/;

const text = (status: number, body: string) => new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });

export async function handle(req: Request, secret: string | undefined, rpc: Rpc): Promise<Response> {
  if (req.method !== 'POST') return text(405, 'method not allowed');
  if (!secret) return text(500, 'not configured');
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return text(413, 'too large');

  const body = await req.text();
  if (body.length > MAX_BODY) return text(413, 'too large');
  if (!(await verify(body, req.headers.get('x-signature'), secret))) return text(401, 'bad signature');

  let event: unknown;
  try {
    event = JSON.parse(body);
  } catch {
    return text(400, 'BAD_PAYLOAD');
  }

  const { data, error } = await rpc(event);
  // деньги есть, а получатель не найден: база записала сигнал админу, провайдеру — отказ, чтобы он повторил
  const lost = data as { unmatched?: boolean; error?: string } | null;
  if (!error && lost?.unmatched) return text(400, lost.error ?? 'error');
  if (!error) return Response.json(data ?? { ok: true });
  // подробности сбоя — в журнал функции, наружу только код
  console.error('club-webhook:', error.message);
  return FINAL.test(error.message) ? text(400, error.message) : text(500, 'error');
}
