import clsx from 'clsx';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { useApp } from '../../lib/app-context';
import { useAsync } from '../../hooks/useAsync';
import { useSubscription } from '../../hooks/useSubscription';
import { Button, Field, Loaded, Modal, Panel } from '../../components/ui';
import { Avatar, TierIcon } from '../../components/club';
import { ProBadge, ProLock, usePlanPending } from '../../components/pro';
import { num, plural } from '../../lib/format';
import { rememberNext } from '../../lib/next';
import { leagueCount } from '../../lib/plans';
import type { League, LeagueScoring, ProLeaderboard } from '../../lib/types';
import { placeText, tiedAt } from './places';
import { usePlanLimits } from './usePlanLimits';
import { t as tt } from '../../i18n';

export type SeasonView = 'all' | 'pro' | 'leagues';

/** Переключатель «Общий рейтинг | Лидерборд Pro | Лиги» */
export function SeasonViewSwitch({ value, onChange }: { value: SeasonView; onChange: (v: SeasonView) => void }) {
  const items: { key: SeasonView; label: string }[] = [
    { key: 'all', label: tt('Общий рейтинг') },
    { key: 'pro', label: tt('Лидерборд Pro') },
    { key: 'leagues', label: tt('Мои лиги') },
  ];
  return (
    <div className={'grid w-full shrink-0 grid-cols-3 rounded-sm border border-line bg-carbon p-0.5 sm:w-auto sm:min-w-[360px]'} role="tablist">
      {items.map((it) => (
        <button
          key={it.key}
          role="tab"
          aria-selected={value === it.key}
          onClick={() => onChange(it.key)}
          className={clsx(
            'press h-9 truncate whitespace-nowrap rounded-sm px-1 text-[13px] font-semibold sm:px-2',
            value === it.key ? 'bg-steel text-white' : 'text-mute hover:text-fog',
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
  const board = useAsync(() => api.proLeaderboard(seasonId), [seasonId, session?.userId, hasProAccess]);
  return (
    <Loaded of={board} title={tt('Таблица не загрузилась')}>
      {(b) => <ProTable board={b} compact={compact} />}
    </Loaded>
  );
}

function ProTable({ board: { rows, preview, prize_note, me }, compact }: { board: ProLeaderboard; compact?: boolean }) {
  const { session } = useApp();
  // превью отдаёт три строки, полная таблица — сто
  const tied = tiedAt(rows, preview ? 3 : 100);
  const cols = 'grid grid-cols-[32px_minmax(0,1fr)_auto_52px] gap-2 px-3 py-1.5 sm:grid-cols-[44px_minmax(0,1fr)_64px_64px]';

  const table = (
    <div className="overflow-hidden rounded border border-line bg-carbon">
      <div className={clsx(cols, 'border-b border-line bg-ink text-[12px] text-mute')}>
        <span>#</span>
        <span>{tt('Прогнозист')}</span>
        <span className="text-end">{tt('Точность')}</span>
        <span className="text-end">{tt('Очки')}</span>
      </div>
      {rows.length === 0 ? (
        <div className="p-4 text-center text-[13px] text-mute">{tt('Игроки Pro появятся в таблице после расчёта турниров сезона.')}</div>
      ) : (
        rows.map((r) => (
          <div key={r.user_id} className={clsx(cols, 'items-center border-b border-line/50 text-[13px] last:border-0', session?.userId === r.user_id && 'bg-emerald/10')}>
            <span className="num whitespace-nowrap font-bold text-fog">{placeText(r.rank, tied(r.rank))}</span>
            <span className="flex min-w-0 items-center gap-2">
              {!compact && <span className="max-sm:hidden"><Avatar name={r.username} gold={r.gold_frame} size={24} /></span>}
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
              {tt('Ваше место:')} <b className="num text-white">#{placeText(me.rank, tied(me.rank))}</b> · <span className="num text-emerald">{tt('{p} очк.', { p: num(me.points, 1) })}</span>
            </>
          ) : (
            tt('Вы появитесь в таблице после расчёта первого турнира сезона.')
          )}
        </span>
        <span className="w-full text-[12px] text-fog">{prize_note ? tt('Награды Pro: {note}', { note: prize_note }) : tt('Отдельные награды Pro на этот сезон администратор ещё не объявил.')}</span>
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
const memberCount = (n: number) => `${n} ${plural(n, [tt('участник'), tt('участника'), tt('участников')])}`;

export function LeaguesPanel({ compact }: { compact?: boolean }) {
  const { session, toast, fail } = useApp();
  const sub = useSubscription();
  const limits = usePlanLimits();
  const pending = usePlanPending();
  const leagues = useAsync(() => (session ? api.myLeagues() : Promise.resolve([] as League[])), [session?.userId]);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  if (!session) {
    return (
      <Panel className="p-4 text-sm text-mute">
        <Link to="/login" onClick={() => rememberNext('/season?view=leagues')} className="text-gold">{tt('Войдите')}</Link>, {tt('чтобы создавать приватные лиги и вступать в них по коду.')}
      </Panel>
    );
  }

  const owned = sub.state?.leagues_owned ?? 0;
  const max = sub.state?.max_leagues ?? 0;
  // список и число своих лиг живут в разных запросах: после любой правки нужны оба
  const refresh = () => Promise.all([leagues.reload(), sub.refresh()]);

  const join = async () => {
    setBusy(true);
    try {
      const r = await api.joinLeague(code);
      toast(tt('Вы вступили в лигу «{name}»', { name: r.name }), 'success');
      setCode('');
      setOpen(r.id);
      await leagues.reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  // проверка лимита перед созданием; повторно проверяет сервер
  const createBlock = !sub.isBaseOrPro ? (
    <ProLock compact title={tt('Приватные лиги')} text={tt('Создавать лиги можно с подпиской. На Base — {leagues}, на Pro — без лимита, и места там можно считать по точности или идеальным сеткам.', { leagues: leagueCount(limits.baseMaxLeagues) })} />
  ) : !sub.canCreateLeague ? (
    <ProLock compact title={tt('Лимит лиг на тарифе Base')} text={tt('На тарифе Base — {leagues}. На Pro лиг может быть сколько угодно, и места там можно считать по точности или идеальным сеткам.', { leagues: leagueCount(max) })} />
  ) : (
    <Button onClick={() => setCreating(true)}>{tt('+ Создать лигу')}</Button>
  );

  return (
    <div className="space-y-2.5">
      <div className={clsx('grid gap-2.5', !compact && 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]')}>
        <Panel className="space-y-2 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[15px] font-semibold text-white">{tt('Мои лиги')}</span>
            {!pending && (sub.isBaseOrPro || owned > 0) && (
              <span className="num text-[12px] text-mute">{sub.hasProAccess ? tt('создано {n} · без лимита', { n: owned }) : tt('создано {n} из {max}', { n: owned, max })}</span>
            )}
          </div>
          {pending ?? createBlock}
        </Panel>
        <Panel className="space-y-2 p-3">
          <span className="block text-[15px] font-semibold text-white">{tt('Вступить по коду')}</span>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy && code.trim().length >= 6) void join();
            }}
          >
            <input className="field h-10 min-w-0 flex-1 uppercase" maxLength={12} placeholder="AB12CD34" value={code} onChange={(e) => setCode(e.target.value)} aria-label={tt('Код приглашения')} autoComplete="off" />
            <Button type="submit" disabled={code.trim().length < 6} loading={busy}>
              {tt('Вступить')}
            </Button>
          </form>
        </Panel>
      </div>

      <Loaded of={leagues} title={tt('Лиги не загрузились')}>
        {(list) =>
          list.length === 0 ? (
            <p className="text-[13px] text-mute">{tt('Вы пока не состоите ни в одной лиге.')}</p>
          ) : (
            <div className="space-y-1.5">
              {list.map((l) => (
                <div key={l.id} className="rounded-md border border-line bg-carbon-2">
                  <button type="button" onClick={() => setOpen(open === l.id ? null : l.id)} className="flex min-h-11 w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-start" aria-expanded={open === l.id}>
                    <span className="min-w-0 break-words font-semibold text-white">{l.name}</span>
                    <span className="text-[12px] text-mute">
                      {SCORING[l.scoring]()} · {memberCount(l.members)}
                    </span>
                    {l.is_owner && (
                      <span className="ms-auto text-[12px] text-fog">
                        {tt('код:')} <b className="num select-all text-white">{l.invite_code}</b>
                      </span>
                    )}
                  </button>
                  {open === l.id && <Standings league={l} onLeft={() => void refresh()} />}
                </div>
              ))}
            </div>
          )
        }
      </Loaded>

      <CreateLeague open={creating} onClose={() => setCreating(false)} onCreated={() => void refresh()} />
    </div>
  );
}

function Standings({ league, onLeft }: { league: League; onLeft: () => void }) {
  const { session, toast, fail } = useApp();
  const st = useAsync(() => api.leagueStandings(league.id), [league.id, session?.userId], [league.members]);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const leave = async () => {
    setBusy(true);
    try {
      await api.leaveLeague(league.id);
      toast(league.is_owner ? tt('Лига удалена') : tt('Вы вышли из лиги'), 'info');
      setConfirm(false);
      onLeft();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  // столбец перед очками — то, по чему здесь считают места; при счёте по очкам — точность для сведения
  const perfect = league.scoring === 'perfect';
  const cols = 'grid grid-cols-[28px_minmax(0,1fr)_72px_60px] items-center gap-2';
  return (
    <div className="border-t border-line px-3 py-2">
      <Loaded of={st} title={tt('Таблица лиги не загрузилась')}>
        {({ rows }) => {
          const tied = tiedAt(rows, Infinity);
          return (
            <>
              <div className={clsx(cols, 'pb-1 text-[12px] text-mute')}>
                <span>#</span>
                <span>{tt('Прогнозист')}</span>
                <span className="text-end">{perfect ? tt('Идеальных') : tt('Точность')}</span>
                <span className="text-end">{tt('Очки')}</span>
              </div>
              {rows.map((r) => (
                <div key={r.user_id} className={clsx(cols, 'py-1 text-[13px]', r.user_id === session?.userId && 'text-gold')}>
                  <span className="num whitespace-nowrap font-bold text-fog">{placeText(r.rank, tied(r.rank))}</span>
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-white">{r.username}</span>
                    {r.is_pro && <ProBadge />}
                  </span>
                  <span className={clsx('num text-end', league.scoring === 'points' ? 'text-fog' : 'font-bold text-white')}>{perfect ? r.perfect : r.accuracy_pct != null ? `${num(r.accuracy_pct, 1)}%` : '—'}</span>
                  <span className={clsx('num text-end', league.scoring === 'points' ? 'font-bold text-white' : 'text-fog')}>{num(r.points, 1)}</span>
                </div>
              ))}
            </>
          );
        }}
      </Loaded>
      <button type="button" onClick={() => setConfirm(true)} className="press mt-1.5 min-h-10 text-[12px] text-mute underline-offset-2 hover:text-ruby hover:underline">
        {league.is_owner ? tt('Удалить лигу') : tt('Выйти из лиги')}
      </button>

      <Modal open={confirm} onClose={() => setConfirm(false)} title={league.is_owner ? tt('Удалить лигу «{name}»?', { name: league.name }) : tt('Выйти из лиги «{name}»?', { name: league.name })}>
        <p className="text-sm leading-relaxed text-fog">
          {!league.is_owner
            ? tt('Вернуться можно будет только по коду приглашения.')
            : league.members > 1
              ? tt('Сейчас в ней {members}. Лига исчезнет у всех, вернуть её нельзя.', { members: memberCount(league.members) })
              : tt('Вернуть её нельзя.')}
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirm(false)}>
            {tt('Отмена')}
          </Button>
          <Button variant="danger" loading={busy} onClick={leave}>
            {league.is_owner ? tt('Удалить') : tt('Выйти из лиги')}
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function CreateLeague({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const { toast, fail } = useApp();
  const { hasProAccess } = useSubscription();
  const [name, setName] = useState('');
  const [scoring, setScoring] = useState<LeagueScoring>('points');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      // вступление всегда только по коду
      const r = await api.createLeague(name, true, hasProAccess ? scoring : 'points');
      toast(tt('Лига создана · код приглашения {code}', { code: r.invite_code }), 'success');
      setName('');
      setScoring('points');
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
        <Field label={tt('Название')} hint={tt('Вступить можно только по коду — он появится после создания.')}>
          <input className="field" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        {hasProAccess ? (
          <Field label={tt('Как считать места')}>
            <select className="field" value={scoring} onChange={(e) => setScoring(e.target.value as LeagueScoring)}>
              {(Object.keys(SCORING) as LeagueScoring[]).map((k) => (
                <option key={k} value={k}>
                  {SCORING[k]()}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <p className="flex items-center gap-1.5 text-[12px] text-fog">
            <ProBadge /> {tt('Места — по очкам сезона. По точности или идеальным сеткам — на тарифе Pro.')}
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
