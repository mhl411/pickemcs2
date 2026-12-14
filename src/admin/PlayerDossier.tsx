import { useMemo, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Loader, Modal, Tabs } from '../components/ui';
import { TierBadge } from '../components/club';
import { FinanceHistoryView, PickemHistory, VerificationSteps, VerifyPill } from '../components/profile';
import { PAYOUT_METHODS } from '../lib/constants';
import { dateShort, money, num } from '../lib/format';
import { t as tt, tr } from '../i18n';

type Tab = 'pickem' | 'finance' | 'links';

/**
 * Досье игрока для админа (RPC admin_user_dossier — только чтение):
 * та же история Pick'Em, финансы и привязки, что игрок видит в своём «Аккаунте».
 */
export function PlayerDossier({ userId, initial = 'pickem' }: { userId: string; initial?: Tab }) {
  const { toast } = useApp();
  const d = useAsync(() => api.admin.userDossier(userId), [userId]);
  const [tab, setTab] = useState<Tab>(initial);
  const teamsQ = useAsync(() => api.listTeams(), []);
  const teamMap = useMemo(() => new Map((teamsQ.data ?? []).map((t) => [t.id, t])), [teamsQ.data]);

  if (d.loading && !d.data) return <Loader label={tt('Сбор досье…')} />;
  if (d.error || !d.data)
    return (
      <div className="rounded-md border border-gold/30 bg-gold/5 p-3 text-sm text-amber-100">{tr('Досье формирует RPC <0>admin_user_dossier</0> — в демо доступно только для demo_player, полностью — при подключённом Supabase.', {}, [<code className="font-mono" />])}</div>
    );

  const { account: a, pickem, finance } = d.data;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-bold text-white">{a.username}</span>
        <TierBadge tier={a.tier} />
        <span className="num text-xs text-mute">{tr('{v} мес. · подписка {v2}', { v: a.membership?.streak_months ?? 0, v2: a.club_active ? tt('активна') : tt('нет') })}</span>
        <VerifyPill status={a.verification.status} />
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
    </div>
  );
}

/** Поиск игрока и открытие досье (без заявки) */
export function DossierFinder() {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ id: string; username: string }[]>([]);
  const [user, setUser] = useState<{ id: string; username: string } | null>(null);
  const { fail } = useApp();

  const search = async (v: string) => {
    setQ(v);
    if (v.trim().length < 2) return setFound([]);
    try {
      setFound(await api.admin.findUsers(v.trim()));
    } catch (e) {
      fail(e);
    }
  };

  return (
    <div className="relative">
      <input className="field h-10 w-full py-1 sm:w-64" placeholder={tt('Досье игрока: ник…')} value={q} onChange={(e) => void search(e.target.value)} aria-label={tt('Поиск игрока')} />
      {found.length > 0 && (
        <div className="absolute right-0 z-20 mt-1 w-full overflow-hidden rounded border border-line bg-[#121824] shadow-xl sm:w-64">
          {found.map((u) => (
            <button
              key={u.id}
              className="block w-full px-3 py-2 text-left text-sm text-fog hover:bg-white/5 hover:text-white"
              onClick={() => {
                setUser(u);
                setFound([]);
              }}
            >
              {u.username}
            </button>
          ))}
        </div>
      )}
      <Modal open={!!user} onClose={() => setUser(null)} title={tt('Досье · {v}', { v: user?.username ?? '' })} wide>
        {user && <PlayerDossier userId={user.id} />}
      </Modal>
    </div>
  );
}
