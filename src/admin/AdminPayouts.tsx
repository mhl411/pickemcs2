import clsx from 'clsx';
import { useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Badge, Button, Empty, Loader, Modal, Panel, SectionTitle, Tabs } from '../components/ui';
import { TierBadge } from '../components/club';
import { StatusPill } from '../pages/PayoutsPage';
import { WITHDRAWAL_STATUS } from '../lib/constants';
import { dateTime, money } from '../lib/format';
import type { Withdrawal, WithdrawalStatus } from '../lib/types';

const NEXT: Record<WithdrawalStatus, { to: WithdrawalStatus; label: string; variant: 'gold' | 'emerald' | 'danger' | 'outline' }[]> = {
  new: [
    { to: 'processing', label: 'Взять в обработку', variant: 'gold' },
    { to: 'rejected', label: 'Отклонить (вернуть на баланс)', variant: 'danger' },
  ],
  processing: [
    { to: 'completed', label: 'Выплачено', variant: 'emerald' },
    { to: 'failed', label: 'Ошибка выплаты', variant: 'outline' },
  ],
  failed: [
    { to: 'processing', label: 'Повторить', variant: 'gold' },
    { to: 'rejected', label: 'Отклонить (вернуть на баланс)', variant: 'danger' },
  ],
  completed: [],
  rejected: [],
};

export function AdminPayouts() {
  const list = useAsync(() => api.admin.listWithdrawals(), []);
  const [status, setStatus] = useState<WithdrawalStatus>('new');
  const [open, setOpen] = useState<Withdrawal | null>(null);

  if (list.loading && !list.data) return <Loader />;
  const all = list.data ?? [];
  const rows = all.filter((w) => w.status === status);
  const queueSum = all.filter((w) => w.status === 'new' || w.status === 'processing').reduce((s, w) => s + w.amount_cents, 0);

  return (
    <div className="space-y-5">
      <SectionTitle kicker="Очередь" title="Выплаты и заявки" right={<Badge className="border-gold/40 bg-gold/10 text-gold">В очереди: {money(queueSum)}</Badge>} />
      <Tabs<WithdrawalStatus>
        value={status}
        onChange={setStatus}
        items={WITHDRAWAL_STATUS.map((s) => ({
          key: s.key,
          label: s.label,
          badge: <span className="rounded bg-white/5 px-1.5 font-mono text-[10px] text-mute">{all.filter((w) => w.status === s.key).length}</span>,
        }))}
      />
      {!rows.length ? (
        <Empty title="Заявок нет" />
      ) : (
        <Panel className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="border-b border-line text-left">
                <th className="label px-4 py-3 font-normal">Игрок</th>
                <th className="label px-2 py-3 font-normal">Ранг</th>
                <th className="label px-2 py-3 text-right font-normal">Сумма</th>
                <th className="label px-2 py-3 font-normal">Создана</th>
                <th className="label px-2 py-3 font-normal">Статус</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {rows.map((w) => (
                <tr key={w.id} className={clsx('border-b border-line/50 last:border-0', w.priority && 'bg-sky/5')}>
                  <td className="px-4 py-2.5 font-semibold text-white">
                    {w.username ?? w.user_id.slice(0, 8)}
                    {w.priority && <span className="ml-2 font-mono text-[10px] font-bold text-sky">PRIORITY</span>}
                  </td>
                  <td className="px-2 py-2.5">
                    <TierBadge tier={w.tier} />
                  </td>
                  <td className="px-2 py-2.5 text-right num font-bold text-white">{money(w.amount_cents)}</td>
                  <td className="px-2 py-2.5 text-mute">{dateTime(w.created_at)}</td>
                  <td className="px-2 py-2.5">
                    <StatusPill status={w.status} />
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <Button size="sm" variant="outline" onClick={() => setOpen(w)}>
                      Проверить
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}
      {open && (
        <ReviewModal
          w={open}
          onClose={() => setOpen(null)}
          onDone={async () => {
            setOpen(null);
            await list.reload();
          }}
        />
      )}
    </div>
  );
}

type Dossier = {
  profile?: { username: string; is_banned: boolean };
  account_age_days?: number;
  links?: { steam_id: string | null; steam_verified_at: string | null };
  payout_account?: { method: string; details: string; masked: string };
  wallet?: { available_cents: number; held_cents: number; lifetime_won_cents: number };
  club_active?: boolean;
  tier?: string | null;
  entries?: { tournament: string; raw_points: number; mistakes: number; pool: string | null; prize_cents: number; shield_used: boolean }[];
  ledger?: { id: number; kind: string; amount_cents: number; created_at: string }[];
  abuse_signals?: { action: string; at: string }[];
  other_withdrawals?: { id: string; amount_cents: number; status: string; created_at: string }[];
};

function ReviewModal({ w, onClose, onDone }: { w: Withdrawal; onClose: () => void; onDone: () => Promise<void> }) {
  const { toast, fail } = useApp();
  const review = useAsync(() => api.admin.review(w.id) as Promise<Dossier>, [w.id]);
  const [note, setNote] = useState(w.admin_note ?? '');
  const [busy, setBusy] = useState<string | null>(null);
  const d = review.data;

  const change = async (to: WithdrawalStatus) => {
    setBusy(to);
    try {
      await api.admin.setWithdrawalStatus(w.id, to, note || undefined);
      toast(`Статус: ${WITHDRAWAL_STATUS.find((s) => s.key === to)?.label}`, 'success');
      await onDone();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const flags = d
    ? [
        { ok: !!d.club_active, label: 'Активная подписка' },
        { ok: !!d.links?.steam_id, label: 'Steam привязан' },
        { ok: !!d.links?.steam_verified_at, label: 'Steam подтверждён' },
        { ok: !d.profile?.is_banned, label: 'Не заблокирован' },
        { ok: (d.abuse_signals?.length ?? 0) === 0, label: 'Нет сигналов мультиаккаунта' },
        { ok: (d.account_age_days ?? 0) >= 7, label: `Возраст аккаунта ${d.account_age_days ?? 0} дн.` },
      ]
    : [];

  return (
    <Modal open onClose={onClose} title={`Заявка · ${money(w.amount_cents)}`} wide>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <span className="font-bold text-white">{w.username}</span>
        <TierBadge tier={w.tier} />
        <StatusPill status={w.status} />
        {w.priority && <Badge className="border-sky/40 bg-sky/10 text-sky">Приоритет</Badge>}
      </div>

      {review.loading ? (
        <Loader label="Сбор досье…" />
      ) : review.error ? (
        <div className="rounded-md border border-gold/30 bg-gold/5 p-3 text-sm text-amber-100">
          Досье формируется RPC <code className="font-mono">admin_withdrawal_review</code> — доступно при подключённом Supabase.
        </div>
      ) : (
        d && (
          <div className="space-y-4">
            <div className="grid gap-1.5 text-sm sm:grid-cols-3">
              {flags.map((f) => (
                <div key={f.label} className={clsx('rounded-lg border px-2.5 py-1.5', f.ok ? 'border-emerald/30 text-emerald' : 'border-ruby/40 text-red-300')}>
                  {f.ok ? '✓' : '!'} {f.label}
                </div>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-md border border-line bg-ink p-3 text-sm">
                <div className="label mb-1">Реквизиты</div>
                <div className="font-bold text-white">{d.payout_account?.method}</div>
                <div className="break-all font-mono text-xs text-fog">{d.payout_account?.details}</div>
              </div>
              <div className="rounded-md border border-line bg-ink p-3 text-sm">
                <div className="label mb-1">Steam</div>
                <div className="font-mono text-fog">{d.links?.steam_id ?? '—'}</div>
                {d.links?.steam_id && !d.links.steam_verified_at && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-2"
                    onClick={async () => {
                      try {
                        await api.admin.verifySteam(w.user_id);
                        toast('Steam подтверждён', 'success');
                        await review.reload();
                      } catch (e) {
                        fail(e);
                      }
                    }}
                  >
                    Подтвердить Steam
                  </Button>
                )}
              </div>
            </div>
            {!!d.abuse_signals?.length && (
              <div className="rounded-md border border-ruby/40 bg-ruby/10 p-3 text-sm text-red-200">
                Попытки привязать чужие реквизиты/Steam: {d.abuse_signals.map((s) => `${s.action} (${dateTime(s.at)})`).join(', ')}
              </div>
            )}
            <div>
              <div className="label mb-2">История прогнозов</div>
              <div className="max-h-48 overflow-y-auto rounded-md border border-line">
                {(d.entries ?? []).map((e, i) => (
                  <div key={i} className="flex items-center gap-3 border-b border-line/50 px-3 py-2 text-xs last:border-0">
                    <span className="font-semibold text-white">{e.tournament}</span>
                    <span className="text-mute">{e.raw_points} очк. · ошибок {e.mistakes}</span>
                    {e.shield_used && <span className="text-emerald">щит</span>}
                    <span className="ml-auto font-mono text-emerald">{e.prize_cents ? money(e.prize_cents) : ''}</span>
                  </div>
                ))}
                {!d.entries?.length && <div className="p-3 text-xs text-mute">Нет рассчитанных турниров</div>}
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-md border border-line bg-ink p-3 text-sm">
                <div className="label">Доступно</div>
                <div className="num font-bold text-emerald">{money(d.wallet?.available_cents ?? 0)}</div>
              </div>
              <div className="rounded-md border border-line bg-ink p-3 text-sm">
                <div className="label">Заморожено</div>
                <div className="num font-bold text-gold">{money(d.wallet?.held_cents ?? 0)}</div>
              </div>
              <div className="rounded-md border border-line bg-ink p-3 text-sm">
                <div className="label">Выиграно всего</div>
                <div className="num font-bold text-white">{money(d.wallet?.lifetime_won_cents ?? 0)}</div>
              </div>
            </div>
          </div>
        )
      )}

      <textarea className="field mt-4 min-h-20" placeholder="Комментарий (tx hash, причина отказа…)" value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {NEXT[w.status].length === 0 && <span className="text-sm text-mute">Заявка закрыта.</span>}
        {NEXT[w.status].map((n) => (
          <Button key={n.to} variant={n.variant} loading={busy === n.to} onClick={() => change(n.to)}>
            {n.label}
          </Button>
        ))}
      </div>
    </Modal>
  );
}
