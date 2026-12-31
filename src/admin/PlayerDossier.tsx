import { useEffect, useMemo, useState } from 'react';
import { rawApi as api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Badge, Button, Field, LoadError, Loader, Modal, Tabs } from '../components/ui';
import { TierBadge } from '../components/club';
import { FinanceHistoryView, PickemHistory, VerificationSteps, VerifyPill } from '../components/profile';
import { PAYOUT_METHODS } from '../lib/constants';
import { errorText } from '../lib/errors';
import { ask, dateShort, money, num } from '../lib/format';
import { t as tt, tr } from '../i18n';

type Tab = 'pickem' | 'finance' | 'links';
type Player = { id: string; username: string };

/**
 * Досье игрока для админа (RPC admin_user_dossier): та же история Pick'Em, финансы и привязки,
 * что игрок видит в своём «Аккаунте», плюс блокировка и подтверждение Steam.
 * rev — перечитать, onChanged — здесь что-то поменяли.
 */
export function PlayerDossier({ userId, initial = 'pickem', rev = 0, onChanged }: { userId: string; initial?: Tab; rev?: number; onChanged?: () => void }) {
  const { toast } = useApp();
  const d = useAsync(() => api.admin.userDossier(userId), [userId], [rev]);
  const [tab, setTab] = useState<Tab>(initial);
  const teamsQ = useAsync(() => api.listTeams(), []);
  const teamMap = useMemo(() => new Map((teamsQ.data ?? []).map((t) => [t.id, t])), [teamsQ.data]);

  if (!d.data) {
    if (!d.error) return <Loader label={tt('Сбор досье…')} />;
    if (api.mode === 'supabase') return <LoadError error={d.error} retry={d.reload} />;
    return (
      <div className="rounded-md border border-gold/30 bg-gold/5 p-3 text-sm text-amber-100">{tr('Досье формирует RPC <0>admin_user_dossier</0> — в демо доступно только для demo_player, полностью — при подключённом Supabase.', {}, [<code className="font-mono" />])}</div>
    );
  }

  const { account: a, pickem, finance } = d.data;
  const changed = async () => {
    await d.reload();
    onChanged?.();
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-bold text-white">{a.username}</span>
        <TierBadge tier={a.tier} />
        <span className="num text-xs text-mute">{tr('{v} мес. · подписка {v2}', { v: a.membership?.streak_months ?? 0, v2: a.club_active ? tt('активна') : tt('нет') })}</span>
        <VerifyPill status={a.verification.status} />
        {a.is_banned && <Badge className="border-ruby/50 bg-ruby/10 text-red-300">{tt('Заблокирован')}</Badge>}
        <span className="ml-auto font-mono text-[11px] text-mute">{tr('с {created_at}', { created_at: dateShort(a.created_at) })}</span>
      </div>
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded border border-line bg-line text-xs sm:grid-cols-5">
        {[
          [tt('Доступно'), money(a.wallet.available_cents), 'text-emerald'],
          [tt('В заявках'), money(a.wallet.held_cents), 'text-gold'],
          [tt('Выиграно'), money(a.wallet.lifetime_won_cents), 'text-white'],
          [tt('Точность'), a.career.accuracy_pct != null ? `${num(a.career.accuracy_pct, 1)}%` : '—', 'text-white'],
          [tt('Место в сезоне'), a.season?.rank ? `#${a.season.rank}` : '—', 'text-gold'],
        ].map(([k, v, c]) => (
          <div key={k} className="bg-[#0b0f17] px-2.5 py-1.5">
            <dt className="text-mute">{k}</dt>
            <dd className={`num font-bold ${c}`}>{v}</dd>
          </div>
        ))}
      </dl>
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        items={[
          { key: 'pickem', label: tt('История прогнозов') },
          { key: 'finance', label: tt('Финансовая история') },
          { key: 'links', label: tt('Привязки') },
        ]}
      />
      {tab === 'pickem' && <PickemHistory rows={pickem} loadPicks={(stageId) => api.admin.userStagePicks(userId, stageId)} linkTournaments={false} teams={teamMap} />}
      {tab === 'finance' && <FinanceHistoryView data={finance} onCopy={(id) => toast(tt('ID {slice}… скопирован', { slice: id.slice(0, 8) }), 'info')} />}
      {tab === 'links' && (
        <div className="space-y-3">
          <VerificationSteps v={a.verification} clubActive={a.club_active} />
          <div className="grid gap-2 text-sm sm:grid-cols-2">
            <div className="rounded border border-line bg-ink p-3">
              <div className="label mb-1">Steam ID</div>
              <div className="font-mono text-fog">{a.verification.steam_id ?? '—'}</div>
              <div className="text-[11px] text-mute">{a.verification.steam_verified ? tt('подтверждён') : a.verification.steam_id ? tt('не подтверждён') : tt('не привязан')}</div>
              <SteamActions userId={userId} username={a.username} steamId={a.verification.steam_id} verified={a.verification.steam_verified} onDone={changed} />
            </div>
            <div className="rounded border border-line bg-ink p-3">
              <div className="label mb-1">{tr('Реквизиты ({length})', { length: a.payout_accounts.length })}</div>
              {a.payout_accounts.map((p) => (
                <div key={p.id} className="flex gap-2 text-xs">
                  <span className="font-bold text-white">{PAYOUT_METHODS.find((m) => m.key === p.method)?.label}</span>
                  <span className="truncate font-mono text-fog">{p.details_masked}</span>
                </div>
              ))}
              {!a.payout_accounts.length && <div className="text-xs text-mute">{tt('нет')}</div>}
              {a.verification.flags > 0 && <div className="mt-1 text-xs text-red-300">{tr('Совпадений с другими аккаунтами: {flags}', { flags: a.verification.flags })}</div>}
            </div>
          </div>
        </div>
      )}
      {/* до миграции 0025 сервер не говорит, заблокирован ли игрок */}
      {a.is_banned !== undefined && <BanPanel key={String(a.is_banned)} userId={userId} username={a.username} banned={a.is_banned} onDone={changed} />}
    </div>
  );
}

/** Блокировка и её снятие: причина обязательна и остаётся в журнале базы */
function BanPanel({ userId, username, banned, onDone }: { userId: string; username: string; banned: boolean; onDone: () => Promise<void> }) {
  const { session, toast, fail } = useApp();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  if (session?.userId === userId) return null;

  const save = async () => {
    if (!ask(banned ? tt('Разблокировать {name}?', { name: username }) : tt('Заблокировать {name}? Игрок не сможет сохранять прогнозы, выводить деньги и получать призы.', { name: username }))) return;
    setBusy(true);
    try {
      await api.admin.setBan(userId, !banned, reason.trim());
      toast(banned ? tt('Игрок разблокирован') : tt('Игрок заблокирован'), 'success');
      await onDone();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded border border-line bg-ink p-3">
      {!open ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-mute">{banned ? tt('Игрок заблокирован: прогнозы, призы и вывод денег ему закрыты.') : tt('Блокировка закрывает прогнозы, призы и вывод денег. Баланс и история остаются.')}</span>
          <Button size="sm" variant={banned ? 'outline' : 'danger'} onClick={() => setOpen(true)}>{banned ? tt('Разблокировать') : tt('Заблокировать')}</Button>
        </div>
      ) : (
        <div className="space-y-2">
          <Field label={banned ? tt('Почему снимаете блокировку') : tt('Причина блокировки')} hint={tt('Останется в журнале базы. Игрок её не увидит.')}>
            <input className="field" autoFocus maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>{tt('Отмена')}</Button>
            <Button size="sm" variant={banned ? 'outline' : 'danger'} loading={busy} disabled={reason.trim().length < 3} onClick={save}>{banned ? tt('Разблокировать') : tt('Заблокировать')}</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Подтвердить Steam игрока или отвязать его: привязку может записать кто угодно, и чужая мешает владельцу */
export function SteamActions({ userId, username, steamId, verified, onDone }: { userId: string; username: string; steamId: string | null | undefined; verified: boolean; onDone: () => Promise<void> }) {
  const { toast, fail } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  if (!steamId) return null;
  const run = async (key: string, fn: () => Promise<void>, ok: string) => {
    setBusy(key);
    try {
      await fn();
      toast(ok, 'success');
      await onDone();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {!verified && (
        <Button size="sm" variant="outline" loading={busy === 'verify'} disabled={!!busy} onClick={() => run('verify', () => api.admin.verifySteam(userId), tt('Steam подтверждён'))}>{tt('Подтвердить Steam')}</Button>
      )}
      <Button
        size="sm"
        variant="ghost"
        loading={busy === 'unlink'}
        disabled={!!busy}
        onClick={() => {
          if (!ask(tt('Отвязать Steam {steam} от {name}? Игрок сможет привязать другой, его нужно будет подтвердить заново.', { steam: steamId, name: username }))) return;
          void run('unlink', () => api.admin.unlinkSteam(userId), tt('Steam отвязан'));
        }}
      >{tt('Отвязать Steam')}</Button>
    </div>
  );
}

/** Ник, по нажатию — досье. Без ника показываем начало ID */
export function PlayerLink({ id, username }: { id: string; username?: string | null }) {
  const [open, setOpen] = useState(false);
  const name = username || `ID ${id.slice(0, 8)}`;
  return (
    <>
      <button type="button" className="min-h-8 max-w-full truncate text-left font-semibold text-white underline decoration-line-2 underline-offset-4 hover:decoration-gold" title={tt('Открыть досье')} onClick={() => setOpen(true)}>
        {name}
      </button>
      {open && (
        <Modal open onClose={() => setOpen(false)} title={tt('Досье · {v}', { v: username ?? '' })} wide>
          <PlayerDossier userId={id} />
        </Modal>
      )}
    </>
  );
}

/** Поиск по нику: ждёт паузы в наборе; ответ на прежний текст не показывается. Сервер отдаёт не больше 10 */
export function usePlayerSearch() {
  const [q, setQ] = useState('');
  const [text, setText] = useState('');
  const now = q.trim();
  useEffect(() => {
    const timer = setTimeout(() => setText(now), 250);
    return () => clearTimeout(timer);
  }, [now]);
  const r = useAsync(async () => (text.length < 2 ? null : api.admin.findUsers(text)), [text]);
  const mine = now.length >= 2 && now === text;
  return { q, setQ, users: mine ? r.data : null, error: mine ? r.error : null, retry: r.reload };
}

/** Что нашлось: никого, список или подсказка уточнить ник */
export function PlayerMatches({ search: s, onPick, label }: { search: ReturnType<typeof usePlayerSearch>; onPick: (u: Player) => void; label?: (u: Player) => string }) {
  const { club } = useApp();
  if (s.error)
    return (
      <div role="alert" className="flex items-center justify-between gap-2 px-3 py-2 text-sm text-red-300">
        {errorText(s.error, !!club?.is_admin)}
        <Button size="sm" variant="ghost" onClick={s.retry}>{tt('Повторить')}</Button>
      </div>
    );
  if (!s.users) return null;
  if (!s.users.length) return <p role="status" className="px-3 py-2 text-sm text-mute">{tt('Игрок не найден')}</p>;
  return (
    <>
      {s.users.map((u) => (
        <button key={u.id} type="button" className="block min-h-10 w-full px-3 py-2 text-left text-sm text-fog hover:bg-white/5 hover:text-white" onClick={() => onPick(u)}>
          {label ? label(u) : u.username}
        </button>
      ))}
      {s.users.length >= 10 && <p className="border-t border-line px-3 py-2 text-xs text-mute">{tt('Показаны первые 10. Не нашли — уточните ник.')}</p>}
    </>
  );
}

/** Поиск игрока и открытие досье (без заявки) */
export function DossierFinder() {
  const search = usePlayerSearch();
  const [user, setUser] = useState<Player | null>(null);

  return (
    <div className="relative w-full sm:w-64">
      <input
        className="field h-10 w-full py-1"
        placeholder={tt('Досье игрока: ник…')}
        value={search.q}
        onChange={(e) => search.setQ(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && search.setQ('')}
        aria-label={tt('Поиск игрока')}
      />
      {(search.users || !!search.error) && (
        <div className="absolute right-0 z-20 mt-1 w-full overflow-hidden rounded border border-line bg-[#121824] shadow-xl">
          <PlayerMatches
            search={search}
            onPick={(u) => {
              setUser(u);
              search.setQ('');
            }}
          />
        </div>
      )}
      <Modal open={!!user} onClose={() => setUser(null)} title={tt('Досье · {v}', { v: user?.username ?? '' })} wide>
        {user && <PlayerDossier userId={user.id} />}
      </Modal>
    </div>
  );
}
