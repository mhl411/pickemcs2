import clsx from 'clsx';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { useApp } from '../../lib/app-context';
import { useAsync } from '../../hooks/useAsync';
import { useSubscription } from '../../hooks/useSubscription';
import { Button, Field, Loader, Modal, Panel, Toggle } from '../../components/ui';
import { Avatar, TierIcon } from '../../components/club';
import { ProBadge, ProLock } from '../../components/pro';
import { num } from '../../lib/format';
import { PLAN_LIMITS } from '../../lib/plans';
import type { League, LeagueScoring } from '../../lib/types';
import { t as tt } from '../../i18n';

export type SeasonView = 'all' | 'pro' | 'leagues';

/** Переключатель «Общий рейтинг | Лидерборд Pro | Лиги» */
export function SeasonViewSwitch({ value, onChange, compact }: { value: SeasonView; onChange: (v: SeasonView) => void; compact?: boolean }) {
  const items: { key: SeasonView; label: string }[] = [
    { key: 'all', label: tt('Общий рейтинг') },
    { key: 'pro', label: tt('Лидерборд Pro') },
    { key: 'leagues', label: tt('Мои лиги') },
  ];
  return (
    <div className={clsx('grid shrink-0 grid-cols-3 gap-1 rounded-md border border-line bg-[#0b0f17] p-0.5', !compact && 'min-w-[360px]')} role="tablist">
      {items.map((it) => (
        <button
          key={it.key}
          role="tab"
          aria-selected={value === it.key}
          onClick={() => onChange(it.key)}
          className={clsx(
            'truncate whitespace-nowrap rounded-[5px] px-2 font-semibold transition-colors',
            compact ? 'h-8 text-[12px]' : 'h-8 text-[13px]',
            value === it.key ? (it.key === 'pro' ? 'bg-[#10B981]/15 text-[#10B981]' : 'bg-white/[0.06] text-white') : 'text-mute hover:text-fog',
          )}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ лидерборд Pro

export function ProBoard({ seasonId, compact }: { seasonId: string; compact?: boolean }) {
  const { session } = useApp();
  const { hasProAccess } = useSubscription();
  const board = useAsync(() => api.proLeaderboard(seasonId), [seasonId, hasProAccess]);
  if (!board.data) return <Loader />;
  const { rows, preview, prize_note, me } = board.data;

  const table = (
    <div className="overflow-hidden rounded border border-line bg-carbon">
      <div className="grid grid-cols-[32px_minmax(0,1fr)_64px_64px] gap-2 border-b border-line bg-[#0b0f17] px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.1em] text-mute">
        <span>#</span>
        <span>{tt('Прогнозист')}</span>
        <span className="text-end">{tt('Точность')}</span>
        <span className="text-end">{tt('Очки')}</span>
      </div>
      {rows.length === 0 ? (
        <div className="p-4 text-center text-[13px] text-mute">{tt('Игроки Pro появятся в таблице после расчёта турниров сезона.')}</div>
      ) : (
        rows.map((r) => (
          <div key={r.user_id} className={clsx('grid grid-cols-[32px_minmax(0,1fr)_64px_64px] items-center gap-2 border-b border-line/50 px-3 py-1.5 text-[13px] last:border-0', session?.userId === r.user_id && 'bg-[#10B981]/10')}>
            <span className="num font-bold text-fog">{r.rank}</span>
            <span className="flex min-w-0 items-center gap-2">
              {!compact && <Avatar name={r.username} gold={r.gold_frame} size={24} />}
              <span className="truncate font-semibold text-white">{r.username}</span>
              <ProBadge />
              {r.tier && <TierIcon tier={r.tier} className="h-3.5 w-3.5 shrink-0" />}
            </span>
            <span className="num text-end text-fog">{r.accuracy_pct != null ? `${num(r.accuracy_pct, 1)}%` : '—'}</span>
            <span className="num text-end font-bold text-white">{num(r.points, 1)}</span>
          </div>
        ))
      )}
    </div>
  );

  if (preview) {
    return (
      <ProLock title={tt('Лидерборд Pro')} text={tt('Закрытая таблица сезона только для игроков Pro. Ниже — текущий топ-3; подключите Pro, чтобы попасть в таблицу и видеть её целиком.')}>
        {table}
      </ProLock>
    );
  }

  return (
    <div className="space-y-2.5">
      <Panel className="flex flex-wrap items-center gap-x-4 gap-y-1.5 p-3">
        <span className="flex items-center gap-2 font-display text-[15px] font-semibold uppercase tracking-[0.03em] text-white">
          {tt('Лидерборд Pro')} <ProBadge />
        </span>
        <span className="text-[13px] text-fog">
          {me ? (
            <>
              {tt('Ваше место:')} <b className="num text-white">#{me.rank}</b> · <span className="num text-[#10B981]">{tt('{p} очк.', { p: num(me.points, 1) })}</span>
            </>
          ) : (
            tt('Вы появитесь в таблице после расчёта первого турнира сезона.')
          )}
        </span>
        <span className="w-full text-[12px] text-[#9CA3AF]">{prize_note ? tt('Награды Pro: {note}', { note: prize_note }) : tt('Отдельные награды Pro на этот сезон администратор ещё не объявил.')}</span>
      </Panel>
      {table}
    </div>
  );
}

// ------------------------------------------------------------------ приватные лиги

const SCORING: Record<LeagueScoring, () => string> = {
  points: () => tt('по очкам сезона'),
  accuracy: () => tt('по точности'),
  perfect: () => tt('по идеальным сеткам'),
};

export function LeaguesPanel({ compact }: { compact?: boolean }) {
  const { session, toast, fail } = useApp();
  const sub = useSubscription();
  const leagues = useAsync(() => (session ? api.myLeagues() : Promise.resolve([] as League[])), [session?.userId, sub.state?.leagues_owned]);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  if (!session) {
    return (
      <Panel className="p-4 text-sm text-mute">
        <Link to="/login" className="text-gold">{tt('Войдите')}</Link>, {tt('чтобы создавать приватные лиги и вступать в них по коду.')}
      </Panel>
    );
  }

  const owned = sub.state?.leagues_owned ?? 0;
  const max = sub.state?.max_leagues ?? 0;

  const join = async () => {
    setBusy(true);
    try {
      const r = await api.joinLeague(code);
      toast(tt('Вы вступили в лигу «{name}»', { name: r.name }), 'success');
      setCode('');
      await leagues.reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  // проверка лимита перед созданием: Base — 1 лига, Pro — без лимита; повторно проверяет сервер
  const createBlock = !sub.isBaseOrPro ? (
    <ProLock compact title={tt('Приватные лиги')} text={tt('Создавать лиги можно с Клубной подпиской: Base — 1 лига, Pro — без лимита и со своими правилами.')} />
  ) : !sub.canCreateLeague ? (
    <ProLock
      compact
      title={tt('Лимит лиг на тарифе Base')}
      text={tt('На тарифе Base доступна {n} приватная лига. Перейдите на Pro для безлимитного числа лиг и кастомных правил.', { n: max || PLAN_LIMITS.baseMaxLeagues })}
    />
  ) : (
    <Button onClick={() => setCreating(true)}>{tt('+ Создать лигу')}</Button>
  );

  return (
    <div className="space-y-2.5">
      <div className={clsx('grid gap-2.5', !compact && 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]')}>
        <Panel className="space-y-2 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="label text-gold">{tt('Мои лиги')}</span>
            <span className="num text-[12px] text-mute">{sub.hasProAccess ? tt('создано {n} · без лимита', { n: owned }) : tt('создано {n} из {max}', { n: owned, max })}</span>
          </div>
          {createBlock}
        </Panel>
        <Panel className="space-y-2 p-3">
          <span className="label text-gold">{tt('Вступить по коду')}</span>
          <div className="flex gap-2">
            <input className="field h-10 flex-1 uppercase" maxLength={12} placeholder="AB12CD34" value={code} onChange={(e) => setCode(e.target.value)} aria-label={tt('Код приглашения')} />
            <Button disabled={code.trim().length < 6} loading={busy} onClick={join}>
              {tt('Вступить')}
            </Button>
          </div>
        </Panel>
      </div>

      {!leagues.data ? (
        <Loader />
      ) : leagues.data.length === 0 ? (
        <p className="text-[13px] text-mute">{tt('Вы пока не состоите ни в одной лиге.')}</p>
      ) : (
        <div className="space-y-1.5">
          {leagues.data.map((l) => (
            <div key={l.id} className="rounded-md border border-line bg-[#121824]">
              <button type="button" onClick={() => setOpen(open === l.id ? null : l.id)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-start" aria-expanded={open === l.id}>
                <span className="font-semibold text-white">{l.name}</span>
                <span className="text-[12px] text-mute">
                  {l.is_private ? tt('приватная') : tt('открытая')} · {SCORING[l.scoring]()} · {tt('{n} участн.', { n: l.members })}
                </span>
                {l.is_owner && (
                  <span className="ms-auto text-[12px] text-fog">
                    {tt('код:')} <b className="num select-all text-white">{l.invite_code}</b>
                  </span>
                )}
              </button>
              {open === l.id && <Standings league={l} onLeft={() => void leagues.reload().then(() => sub.refresh())} />}
            </div>
          ))}
        </div>
      )}

      <CreateLeague open={creating} onClose={() => setCreating(false)} onCreated={() => void sub.refresh()} />
    </div>
  );
}

function Standings({ league, onLeft }: { league: League; onLeft: () => void }) {
  const { session, toast, fail } = useApp();
  const st = useAsync(() => api.leagueStandings(league.id), [league.id]);
  const leave = async () => {
    try {
      await api.leaveLeague(league.id);
      toast(league.is_owner ? tt('Лига удалена') : tt('Вы вышли из лиги'), 'info');
      onLeft();
    } catch (e) {
      fail(e);
    }
  };
  if (!st.data) return <Loader />;
  return (
    <div className="border-t border-line px-3 py-2">
      {st.data.rows.map((r) => (
        <div key={r.user_id} className={clsx('grid grid-cols-[28px_minmax(0,1fr)_60px_60px] items-center gap-2 py-1 text-[13px]', r.user_id === session?.userId && 'text-gold')}>
          <span className="num font-bold text-fog">{r.rank}</span>
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-white">{r.username}</span>
            {r.is_pro && <ProBadge />}
          </span>
          <span className="num text-end text-fog">{r.accuracy_pct != null ? `${num(r.accuracy_pct, 1)}%` : '—'}</span>
          <span className="num text-end font-bold text-white">{num(r.points, 1)}</span>
        </div>
      ))}
      <button type="button" onClick={leave} className="mt-1.5 text-[12px] text-mute underline-offset-2 hover:text-ruby hover:underline">
        {league.is_owner ? tt('Удалить лигу') : tt('Выйти из лиги')}
      </button>
    </div>
  );
}

function CreateLeague({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const { toast, fail } = useApp();
  const { hasProAccess } = useSubscription();
  const [name, setName] = useState('');
  const [priv, setPriv] = useState(true);
  const [scoring, setScoring] = useState<LeagueScoring>('points');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      const r = await api.createLeague(name, hasProAccess ? priv : true, hasProAccess ? scoring : 'points');
      toast(tt('Лига создана · код приглашения {code}', { code: r.invite_code }), 'success');
      setName('');
      onClose();
      onCreated();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title={tt('Новая лига')}>
      <div className="space-y-3">
        <Field label={tt('Название')}>
          <input className="field" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        {hasProAccess ? (
          <>
            <Toggle checked={priv} onChange={setPriv} label={tt('Приватная — вступление только по коду')} />
            <Field label={tt('Система очков')}>
              <select className="field" value={scoring} onChange={(e) => setScoring(e.target.value as LeagueScoring)}>
                {(Object.keys(SCORING) as LeagueScoring[]).map((k) => (
                  <option key={k} value={k}>
                    {SCORING[k]()}
                  </option>
                ))}
              </select>
            </Field>
          </>
        ) : (
          <p className="flex items-center gap-1.5 text-[12px] text-[#9CA3AF]">
            <ProBadge /> {tt('Открытые лиги и своя система очков — на тарифе Pro.')}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {tt('Отмена')}
          </Button>
          <Button disabled={name.trim().length < 3} loading={busy} onClick={submit}>
            {tt('Создать')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

