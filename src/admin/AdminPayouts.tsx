import clsx from 'clsx';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { rawApi as api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { ALERT, paid } from './AdminPayment';
import { AdminSupport } from './AdminSupport';
import { pending } from './draft';
import { Badge, Button, Empty, Field, LoadError, Loaded, Loader, Modal, Panel, SectionTitle, Tabs } from '../components/ui';
import { TierBadge } from '../components/club';
import { CheckMark, Glyph } from '../components/icons';
import { StatusPill } from '../components/profile';
import { DossierFinder, PlayerDossier, PlayerLink, SteamActions } from './PlayerDossier';
import { PAYOUT_METHODS, WITHDRAWAL_STATUS } from '../lib/constants';
import { ApiError, ERROR_TEXT } from '../lib/errors';
import { ask, dateTime, money } from '../lib/format';
import type { PaymentAlert, PayoutMethod, TenureTier, Withdrawal, WithdrawalQueue, WithdrawalStatus } from '../lib/types';
import { t as tt, tr } from '../i18n';

const NEXT: Record<WithdrawalStatus, { to: WithdrawalStatus; label: string; variant: 'gold' | 'emerald' | 'danger' | 'outline' }[]> = {
  new: [
    { to: 'processing', get label() { return tt('Взять в обработку'); }, variant: 'gold' },
    { to: 'rejected', get label() { return tt('Отклонить (вернуть на баланс)'); }, variant: 'danger' },
  ],
  processing: [
    { to: 'completed', get label() { return tt('Выплачено'); }, variant: 'emerald' },
    { to: 'failed', get label() { return tt('Ошибка выплаты'); }, variant: 'outline' },
  ],
  failed: [
    { to: 'processing', get label() { return tt('Повторить'); }, variant: 'gold' },
    { to: 'rejected', get label() { return tt('Отклонить (вернуть на баланс)'); }, variant: 'danger' },
  ],
  completed: [],
  rejected: [],
};

const sum = (rows: Withdrawal[]) => rows.reduce((s, w) => s + w.amount_cents, 0);
const isDone = (s: WithdrawalStatus) => s === 'completed' || s === 'rejected';
/** Спор или возврат: деньги за подписку могут уйти обратно, а приз — игроку */
const risky = (a: PaymentAlert) => a.kind === 'payment_disputed' || a.kind === 'payment_refunded';

/** Реквизиты нельзя добавить дважды. Если их записал посторонний, владелец пишет в поддержку, а здесь их можно освободить */
function ReleaseDetails() {
  const { toast, fail } = useApp();
  const [method, setMethod] = useState<PayoutMethod>(PAYOUT_METHODS[0].key);
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const release = async () => {
    if (!ask(tt('Освободить эти реквизиты? У игрока, который их записал, они пропадут из списка. Сначала убедитесь, что пишет настоящий владелец.'))) return;
    setBusy(true);
    try {
      await api.admin.releasePayoutDetails(method, details.trim());
      setDetails('');
      toast(tt('Реквизиты свободны: владелец может добавить их себе'), 'success');
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel className="p-4">
      <div className="label mb-1 text-gold">{tt('Реквизиты заняты посторонним')}</div>
      <p className="mb-3 text-xs text-mute">{tt('Если игрок не может добавить свой кошелёк, потому что его уже записал кто-то другой, освободите его здесь.')}</p>
      <div className="grid gap-3 sm:grid-cols-[200px_minmax(0,1fr)_auto] sm:items-end">
        <Field label={tt('Способ')}>
          <select className="field" value={method} onChange={(e) => setMethod(e.target.value as PayoutMethod)}>
            {PAYOUT_METHODS.map((m) => (
              <option key={m.key} value={m.key}>{m.label}</option>
            ))}
          </select>
        </Field>
        <Field label={tt('Адрес кошелька или почта полностью')}>
          <input className="field font-mono" value={details} autoComplete="off" spellCheck={false} onChange={(e) => setDetails(e.target.value)} />
        </Field>
        <Button variant="outline" loading={busy} disabled={!details.trim()} onClick={() => void release()}>{tt('Освободить')}</Button>
      </div>
    </Panel>
  );
}

export function AdminPayouts() {
  const { fail } = useApp();
  const q = useAsync(() => api.admin.listWithdrawals(), []);
  const alerts = useAsync(() => api.admin.paymentAlerts(), []);
  const [status, setStatus] = useState<WithdrawalStatus>('new');
  const [open, setOpen] = useState<Withdrawal | null>(null);
  const [more, setMore] = useState(false);

  const queue = q.data?.open ?? [];
  const failed = queue.filter((w) => w.status === 'failed');
  const doubtful = new Set((alerts.data ?? []).filter(risky).map((a) => a.user_id));
  const doubtfulNames = [...new Set(queue.filter((w) => doubtful.has(w.user_id)).map((w) => w.username ?? w.user_id.slice(0, 8)))];
  // окно показывает заявку из свежей очереди: её могли обработать в другой вкладке
  const shown = open && ([...queue, ...(q.data?.done ?? [])].find((w) => w.id === open.id) ?? open);

  // закрытые заявки приходят частями: следующая часть дописывается к уже показанным
  const loadMore = async (cur: WithdrawalQueue) => {
    setMore(true);
    try {
      const next = await api.admin.listWithdrawals(cur.done.length);
      const seen = new Set(cur.done.map((w) => w.id));
      q.setData({ ...next, done: [...cur.done, ...next.done.filter((w) => !seen.has(w.id))] });
    } catch (e) {
      fail(e);
    } finally {
      setMore(false);
    }
  };

  if (pending(q) || pending(alerts)) return <Loader />;

  return (
    <div className="space-y-3">
      <SectionTitle
        kicker={tt('Очередь')}
        title={tt('Выплаты и заявки')}
        right={
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <DossierFinder />
            {q.data && <Badge className="border-gold/40 bg-gold/10 text-gold">{tr('В очереди: {queueSum}', { queueSum: money(sum(queue) - sum(failed)) })}</Badge>}
            {failed.length > 0 && <Badge className="border-ruby/50 bg-ruby/10 text-red-300">{tt('С ошибкой: {sum}', { sum: money(sum(failed)) })}</Badge>}
            {q.data && <Button size="sm" variant="ghost" loading={q.loading} onClick={() => void q.reload()}>{tt('Обновить')}</Button>}
          </div>
        }
      />
      {!!alerts.error && <LoadError error={alerts.error} retry={alerts.reload} title={tt('Не удалось проверить спорные платежи')} />}
      {doubtfulNames.length > 0 && (
        <div className="flex items-start gap-2 rounded-md border border-ruby/40 bg-ruby/10 px-4 py-3 text-sm text-red-200">
          <Glyph name="warn" className="mt-0.5 h-4 w-4 shrink-0" />
          <p className="min-w-0 [overflow-wrap:anywhere]">
            {tr('Спор или возврат платежа за подписку: {names}. Проверьте <0>эти платежи</0> до выплаты.', { names: doubtfulNames.join(', ') }, [<Link to="/admin/club" className="font-semibold text-white underline underline-offset-2" />])}
          </p>
        </div>
      )}
      <Loaded of={q} title={tt('Заявки не загрузились')}>
        {(data) => {
          const rows = (isDone(status) ? data.done : data.open).filter((w) => w.status === status);
          const left = data.done_total - data.done.length;
          return (
            <>
              <Tabs<WithdrawalStatus>
                value={status}
                onChange={setStatus}
                items={WITHDRAWAL_STATUS.map((s) => ({
                  key: s.key,
                  label: s.label,
                  // закрытых загружена только часть: их точного числа по статусам нет
                  badge: isDone(s.key) && left > 0 ? null : <span className="rounded bg-white/5 px-1.5 font-mono text-[11px] text-mute">{(isDone(s.key) ? data.done : data.open).filter((w) => w.status === s.key).length}</span>,
                }))}
              />
              {!rows.length ? (
                <Empty title={tt('Заявок нет')}>{isDone(status) && left > 0 && tt('Среди последних {n} закрытых таких нет — загрузите ещё.', { n: data.done.length })}</Empty>
              ) : (
                <Panel className="overflow-x-auto">
                  <table className="w-full min-w-[680px] text-sm">
                    <thead>
                      <tr className="border-b border-line text-left">
                        <th className="label px-4 py-3 font-normal">{tt('Игрок')}</th>
                        <th className="label px-2 py-3 font-normal">{tt('Ранг')}</th>
                        <th className="label px-2 py-3 text-right font-normal">{tt('Сумма')}</th>
                        <th className="label px-2 py-3 font-normal">{tt('Создана')}</th>
                        <th className="label px-2 py-3 font-normal">{isDone(status) ? tt('Закрыта') : tt('Статус')}</th>
                        <th className="px-4 py-3" />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((w) => (
                        <tr key={w.id} className={clsx('border-b border-line/50 last:border-0', w.priority && 'bg-sky/5')}>
                          <td className="px-4 py-2">
                            <span className="flex items-center gap-2">
                              <PlayerLink id={w.user_id} username={w.username} />
                              {w.priority && <span className="text-[11px] font-bold text-sky">{tt('Приоритет')}</span>}
                            </span>
                          </td>
                          <td className="px-2 py-2">
                            <TierBadge tier={w.tier} />
                          </td>
                          <td className="px-2 py-2 text-right num font-bold text-white">{money(w.amount_cents)}</td>
                          <td className="px-2 py-2 text-mute">{dateTime(w.created_at)}</td>
                          <td className="px-2 py-2 text-mute">{isDone(status) ? dateTime(w.processed_at) : <StatusPill status={w.status} />}</td>
                          <td className="px-4 py-2 text-right">
                            <Button size="sm" variant="outline" onClick={() => {
                              setOpen(w);
                              if (!isDone(status)) void q.reload();
                            }}>{isDone(status) ? tt('Открыть') : tt('Проверить')}</Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Panel>
              )}
              {isDone(status) && left > 0 && (
                <div className="text-center">
                  <Button size="sm" variant="outline" loading={more} onClick={() => loadMore(data)}>{tt('Показать ещё (закрытых заявок осталось: {n})', { n: left })}</Button>
                </div>
              )}
            </>
          );
        }}
      </Loaded>
      <ReleaseDetails />
      {shown && (
        <ReviewModal
          w={shown}
          onClose={() => setOpen(null)}
          onRefresh={q.reload}
          onDone={async () => {
            setOpen(null);
            await q.reload();
          }}
        />
      )}

      {/* техподдержка: обращения игроков с сайта (приоритетные Pro — первыми) */}
      <Panel className="p-3 sm:p-4">
        <SectionTitle kicker={tt('Онлайн-чат и заявки')} title={tt('Поддержка')} />
        <AdminSupport />
      </Panel>
    </div>
  );
}

type Review = {
  profile?: { username: string; is_banned: boolean };
  account_age_days?: number;
  links?: { steam_id: string | null; steam_verified_at: string | null };
  payout_account?: { method: string; details: string; masked: string };
  wallet?: { available_cents: number; held_cents: number; lifetime_won_cents: number };
  club_active?: boolean;
  tier?: TenureTier | null;
  ledger?: { id: number; kind: string; amount_cents: number; created_at: string }[];
  abuse_signals?: { action: string; at: string }[];
  other_withdrawals?: { id: string; amount_cents: number; status: string; created_at: string }[];
};

const SIGNAL: Record<string, () => string> = {
  steam_collision: () => tt('чужой Steam'),
  payout_details_collision: () => tt('чужие реквизиты'),
};

function ReviewModal({ w, onClose, onRefresh, onDone }: { w: Withdrawal; onClose: () => void; onRefresh: () => Promise<void>; onDone: () => Promise<void> }) {
  const { toast, fail } = useApp();
  const review = useAsync(() => api.admin.review(w.id) as Promise<Review>, [w.id], [w.status]);
  const alerts = useAsync(async () => (await api.admin.paymentAlerts())?.filter((a) => a.user_id === w.user_id && risky(a)) ?? [], [w.user_id]);
  const saved = w.admin_note ?? '';
  // null — не трогали: тогда следует за сервером и не отправляется
  const [typed, setNote] = useState<string | null>(null);
  const note = typed ?? saved;
  const [busy, setBusy] = useState<string | null>(null);
  const [noReason, setNoReason] = useState(false);
  const [rev, setRev] = useState(0);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const d = review.data;
  const name = w.username ?? d?.profile?.username ?? w.user_id.slice(0, 8);
  const method = PAYOUT_METHODS.find((m) => m.key === d?.payout_account?.method)?.label ?? d?.payout_account?.method ?? '—';
  const moves = NEXT[w.status];

  const change = async (to: WithdrawalStatus) => {
    const v = { sum: money(w.amount_cents), name, method };
    if (to === 'rejected') {
      if (!note.trim()) {
        setNoReason(true);
        noteRef.current?.focus();
        return;
      }
      if (!ask(tt('Отклонить заявку {name} на {sum}? Деньги вернутся на баланс, игрок увидит причину. Вернуть заявку в работу будет нельзя.', v))) return;
    }
    const doubt = alerts.data?.length ? `${tt('У игрока спор или возврат платежа за подписку.')}\n\n` : '';
    if (to === 'completed' && !ask(doubt + tt('Отметить {sum} выплаченными? Игрок: {name}, способ: {method}. Сначала отправьте деньги: отменить отметку нельзя.', v))) return;
    setBusy(to);
    try {
      // пустая строка стирает прежний комментарий, без изменений — не трогаем
      await api.admin.setWithdrawalStatus(w.id, to, note.trim() === saved ? undefined : note.trim());
      toast(tt('Статус: {label}', { label: WITHDRAWAL_STATUS.find((s) => s.key === to)?.label }), 'success');
      await onDone();
    } catch (e) {
      // ответ мог потеряться, а заявку — обработать в другой вкладке: показываем её настоящий статус
      await onRefresh();
      if (e instanceof ApiError && e.message === 'INVALID_TRANSITION') toast(tt('Заявку уже обработали в другой вкладке или на другом устройстве. Показан новый статус.'), 'error');
      else fail(e);
    } finally {
      setBusy(null);
    }
  };

  const flags = d
    ? [
        { ok: !!d.club_active, label: d.club_active ? tt('Активная подписка') : tt('Подписки нет') },
        { ok: !!d.links?.steam_id, label: d.links?.steam_id ? tt('Steam привязан') : tt('Steam не привязан') },
        { ok: !!d.links?.steam_verified_at, label: d.links?.steam_verified_at ? tt('Steam подтверждён') : tt('Steam не подтверждён') },
        { ok: !d.profile?.is_banned, label: d.profile?.is_banned ? tt('Заблокирован') : tt('Не заблокирован') },
        { ok: !d.abuse_signals?.length, label: d.abuse_signals?.length ? tt('Есть сигналы мультиаккаунта') : tt('Нет сигналов мультиаккаунта') },
        { ok: (d.account_age_days ?? 0) >= 7, label: tt('Возраст аккаунта {v} дн.', { v: d.account_age_days ?? 0 }) },
      ]
    : [];

  return (
    <Modal open onClose={onClose} title={tt('Заявка · {amount_cents}', { amount_cents: money(w.amount_cents) })} wide dirty={moves.length > 0 && note !== saved}>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <span className="font-bold text-white">{name}</span>
        <TierBadge tier={w.tier} />
        <StatusPill status={w.status} />
        {w.priority && <Badge className="border-sky/40 bg-sky/10 text-sky">{tt('Приоритет')}</Badge>}
      </div>

      {!pending(review) && !pending(alerts) && (alerts.error ? (
        <LoadError className="mb-3" error={alerts.error} retry={alerts.reload} title={tt('Не удалось проверить спорные платежи')} />
      ) : !!alerts.data?.length && (
        <ul className="mb-3 space-y-2 rounded-md border border-ruby/40 bg-ruby/10 p-3 text-sm">
          {alerts.data.map((a) => (
            <li key={a.id}>
              <p className="font-semibold text-red-200">
                {ALERT[a.kind].title()} <span className="num text-[13px] font-normal text-fog">· {dateTime(a.at)} · {paid(a.amount_cents, a.currency)}</span>
              </p>
              <p className="text-[13px] text-fog">{ALERT[a.kind].todo()}</p>
            </li>
          ))}
        </ul>
      ))}
      {!d || pending(alerts) ? (
        !review.error || pending(alerts) ? (
          <Loader label={tt('Сбор досье…')} />
        ) : api.mode === 'supabase' ? (
          <LoadError error={review.error} retry={review.reload} />
        ) : (
          <div className="rounded-md border border-gold/30 bg-gold/5 p-3 text-sm text-amber-100">{tr('Досье формируется RPC <0>admin_withdrawal_review</0> — доступно при подключённом Supabase.', {}, [<code className="font-mono" />])}</div>
        )
      ) : (
        <div className="space-y-3">
          <div className="grid gap-1.5 text-sm sm:grid-cols-3">
            {flags.map((f) => (
              <div key={f.label} className={clsx('flex items-center gap-2 rounded border px-2.5 py-1.5', f.ok ? 'border-emerald/30 text-emerald' : 'border-ruby/40 text-red-300')}>
                {f.ok ? <CheckMark ok /> : <Glyph name="warn" className="h-3.5 w-3.5 shrink-0" />} {f.label}
              </div>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-md border border-line bg-ink p-3 text-sm">
              <div className="label mb-1">{tt('Реквизиты')}</div>
              <div className="font-bold text-white">{method}</div>
              <div className="select-all break-all font-mono text-xs text-fog">{d.payout_account?.details}</div>
            </div>
            <div className="rounded-md border border-line bg-ink p-3 text-sm">
              <div className="label mb-1">Steam</div>
              <div className="font-mono text-fog">{d.links?.steam_id ?? '—'}</div>
              <SteamActions
                userId={w.user_id}
                username={name}
                steamId={d.links?.steam_id}
                verified={!!d.links?.steam_verified_at}
                onDone={async () => {
                  setRev((x) => x + 1);
                  await review.reload();
                }}
              />
            </div>
          </div>
          {!!d.abuse_signals?.length && (
            <div className="rounded-md border border-ruby/40 bg-ruby/10 p-3 text-sm text-red-200">{tr('Попытки привязать чужие реквизиты/Steam: {join}', { join: d.abuse_signals.map((s) => `${SIGNAL[s.action]?.() ?? s.action} (${dateTime(s.at)})`).join(', ') })}</div>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-md border border-line bg-ink p-3 text-sm">
              <div className="label">{tt('Доступно')}</div>
              <div className="num font-bold text-emerald">{money(d.wallet?.available_cents ?? 0)}</div>
            </div>
            <div className="rounded-md border border-line bg-ink p-3 text-sm">
              <div className="label">{tt('Заморожено')}</div>
              <div className="num font-bold text-gold">{money(d.wallet?.held_cents ?? 0)}</div>
            </div>
            <div className="rounded-md border border-line bg-ink p-3 text-sm">
              <div className="label">{tt('Выиграно всего')}</div>
              <div className="num font-bold text-white">{money(d.wallet?.lifetime_won_cents ?? 0)}</div>
            </div>
          </div>
        </div>
      )}

      <div className="mt-4 border-t border-line pt-3">
        <div className="label mb-2 text-gold">{tt('Досье игрока: история прогнозов, финансы, привязки')}</div>
        <PlayerDossier userId={w.user_id} rev={rev} onChanged={() => void review.reload()} />
      </div>

      {moves.length ? (
        <>
          <Field className="mt-4" label={tt('Комментарий увидит игрок')} hint={tt('Например, номер перевода. При отказе — причина, без неё отклонить нельзя.')}>
            <textarea
              ref={noteRef}
              className={clsx('field min-h-20', noReason && 'border-ruby/70')}
              maxLength={500}
              value={note}
              aria-invalid={noReason}
              onChange={(e) => {
                setNote(e.target.value);
                setNoReason(false);
              }}
            />
            {noReason && <span role="alert" className="mt-1 block text-sm text-red-300">{ERROR_TEXT.REASON_REQUIRED}</span>}
          </Field>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            {moves.map((n) => (
              <Button key={n.to} variant={n.variant} loading={busy === n.to} disabled={!!busy || (n.to === 'completed' && (pending(review) || pending(alerts)))} onClick={() => change(n.to)}>
                {n.label}
              </Button>
            ))}
          </div>
        </>
      ) : (
        <div className="mt-4 rounded border border-line bg-ink p-3 text-sm text-mute">
          {tt('Заявка закрыта.')} {w.admin_note && <span className="block break-words text-fog">{tr('Комментарий: {admin_note}', { admin_note: w.admin_note })}</span>}
        </div>
      )}
    </Modal>
  );
}
