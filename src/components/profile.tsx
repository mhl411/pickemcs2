import clsx from 'clsx';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Modal, Spinner } from './ui';
import { TeamLogo } from './TeamLogo';
import { TIER_TONE, errorTierLabel } from '../lib/tiers';
import { PAYOUT_METHODS, WITHDRAWAL_STATUS } from '../lib/constants';
import { dateShort, dateTime, money, num } from '../lib/format';
import type {
  AccountVerification,
  FinanceHistory,
  PickemHistoryRow,
  PickemStageHistory,
  StagePickDetail,
  Team,
  TournamentStatus,
  VerificationStatus,
} from '../lib/types';

/*
 * Общие блоки профиля игрока: история Pick'Em, финансовая история, статус проверки.
 * Используются на странице «Аккаунт» и в досье игрока в админке — данные только отображаются,
 * все цифры приходят из серверных RPC (get_my_* / admin_user_dossier).
 */

export const LEDGER_LABEL: Record<string, string> = {
  prize_grand: 'Куш за 0 ошибок',
  prize_master: 'Master Pool (до 0011)',
  prize_tier: 'Тир ошибок 1–4',
  prize_season: 'Сезонный фонд',
  withdrawal_hold: 'Заявка на вывод',
  withdrawal_refund: 'Возврат по заявке',
  adjustment: 'Корректировка',
};

const T_STATUS: Record<TournamentStatus, { label: string; tone: string }> = {
  draft: { label: 'Черновик', tone: 'text-mute border-line' },
  upcoming: { label: 'Скоро', tone: 'text-sky border-sky/40 bg-sky/10' },
  live: { label: 'Идёт', tone: 'text-emerald border-emerald/40 bg-emerald/10' },
  finished: { label: 'Завершён', tone: 'text-fog border-line-2 bg-white/[0.03]' },
};

const ST_STATUS: Record<string, string> = { draft: 'черновик', open: 'открыт', locked: 'закрыт', settled: 'рассчитан' };

export const VERIFY_META: Record<VerificationStatus, { label: string; tone: string; hint: string }> = {
  verified: { label: 'Аккаунт проверен', tone: 'text-emerald border-emerald/40 bg-emerald/10', hint: 'Steam подтверждён, реквизиты уникальны — заявки идут без задержек.' },
  pending: { label: 'На проверке', tone: 'text-gold border-gold/40 bg-gold/10', hint: 'Steam привязан и ждёт подтверждения администратором.' },
  incomplete: { label: 'Не завершена', tone: 'text-fog border-line-2 bg-white/[0.03]', hint: 'Привяжите Steam ID и добавьте реквизиты для вывода.' },
  flagged: { label: 'Требует проверки', tone: 'text-red-300 border-ruby/50 bg-ruby/10', hint: 'Найдено совпадение Steam или реквизитов с другим аккаунтом.' },
};

export function StatusPill({ status }: { status: string }) {
  const s = WITHDRAWAL_STATUS.find((x) => x.key === status);
  return <span className={clsx('whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-bold', s?.tone)}>{s?.one ?? status}</span>;
}

export function VerifyPill({ status }: { status: VerificationStatus }) {
  const m = VERIFY_META[status];
  return <span className={clsx('whitespace-nowrap rounded-sm border px-2 py-0.5 text-[11px] font-bold', m.tone)}>{m.label}</span>;
}

/** Метки этапов в духе сетки: Этап I / II / III, Группы, Плей-офф */
export function stageLabels(stages: PickemStageHistory[], format: string): Map<string, string> {
  const roman = ['I', 'II', 'III', 'IV', 'V'];
  let i = 0;
  const out = new Map<string, string>();
  for (const s of [...stages].sort((a, b) => a.ord - b.ord)) {
    if (s.kind === 'playoffs') out.set(s.stage_id, 'Плей-офф');
    else out.set(s.stage_id, format === 'groups_playoffs' ? 'Группы' : `Этап ${roman[i++] ?? i}`);
  }
  return out;
}

const pts = (v: number | null | undefined) => num(v ?? 0, 1).replace(/[,.]0$/, '');

// ======================================================================= история Pick'Em

export function PickemHistory({
  rows,
  loadPicks,
  linkTournaments = true,
  teams,
}: {
  /** справочник команд: эмблемы (logo_url из базы) в детализации прогноза */
  teams?: Map<string, Team>;
  rows: PickemHistoryRow[];
  loadPicks: (stageId: string) => Promise<StagePickDetail>;
  linkTournaments?: boolean;
}) {
  const [open, setOpen] = useState<string | null>(rows[0]?.entry_id ?? null);
  const [picks, setPicks] = useState<{ title: string; data: StagePickDetail | null; error?: string } | null>(null);

  const openPicks = async (title: string, stageId: string) => {
    setPicks({ title, data: null });
    try {
      setPicks({ title, data: await loadPicks(stageId) });
    } catch (e) {
      setPicks({ title, data: null, error: e instanceof Error ? e.message : String(e) });
    }
  };

  if (!rows.length) {
    return (
      <div className="rounded border border-dashed border-line px-4 py-6 text-center text-sm text-mute">
        Прогнозов пока нет.{' '}
        {linkTournaments && (
          <Link to="/tournaments" className="text-gold hover:underline">
            Собрать первую сетку
          </Link>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {rows.map((r) => {
        const labels = stageLabels(r.stages, r.format);
        const stagePts = r.stages.reduce((n, s) => n + s.points, 0) + r.bonus.points;
        const decided = r.stages.reduce((n, s) => n + s.decided, 0);
        const correct = r.stages.reduce((n, s) => n + s.correct, 0);
        const isOpen = open === r.entry_id;
        const st = T_STATUS[r.status];
        return (
          <div key={r.entry_id} className={clsx('rounded border bg-[#0f141d]', isOpen ? 'border-[#2a3446]' : 'border-line')}>
            <button
              type="button"
              className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-3 py-2.5 text-left sm:grid-cols-[minmax(0,1fr)_repeat(4,auto)]"
              onClick={() => setOpen(isOpen ? null : r.entry_id)}
              aria-expanded={isOpen}
            >
              <span className="min-w-0">
                <span className="flex items-center gap-2">
                  <span className="truncate font-display text-[15px] font-semibold uppercase tracking-[0.03em] text-white">{r.name}</span>
                  {r.is_vip && <span className="rounded-sm border border-gold/50 px-1 text-[9px] font-bold text-gold">VIP</span>}
                </span>
                <span className="text-[11px] text-mute">
                  {dateShort(r.starts_at)} — {dateShort(r.ends_at)}
                </span>
                <span className="num block text-[11px] text-fog sm:hidden">
                  верно {r.settled ? r.correct_slots : correct}/{r.settled ? r.total_slots : decided || '—'} · <b className="text-gold">{pts(r.settled ? r.season_points : stagePts)}</b> очк.
                  {r.prize_cents > 0 && <b className="text-emerald"> · {money(r.prize_cents)}</b>}
                  {r.shield_used && <span className="text-sky"> · защита</span>}
                </span>
              </span>
              <span className={clsx('justify-self-end rounded-sm border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider', st.tone)}>{st.label}</span>
              <Metric label="Верно" value={`${r.settled ? r.correct_slots : correct}/${r.settled ? r.total_slots : decided || '—'}`} />
              <Metric label={r.settled ? 'Очки сезона' : 'Очки'} value={pts(r.settled ? r.season_points : stagePts)} accent />
              <span className="hidden items-center justify-end gap-2 sm:flex">
                {r.shield_used && <ShieldMark />}
                <Metric label="Выигрыш" value={r.prize_cents > 0 ? money(r.prize_cents) : '—'} tone={r.prize_cents > 0 ? 'text-emerald' : 'text-mute'} />
              </span>
            </button>

            {isOpen && (
              <div className="border-t border-line px-3 pb-3 pt-2">
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 xl:grid-cols-4">
                  {[...r.stages]
                    .sort((a, b) => a.ord - b.ord)
                    .map((s) => (
                      <div key={s.stage_id} className="rounded-sm border border-line bg-ink/60 px-2.5 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display text-sm font-semibold uppercase tracking-[0.04em] text-white">{labels.get(s.stage_id)}</span>
                          <span className="text-[10px] uppercase tracking-wider text-mute">{ST_STATUS[s.status] ?? s.status}</span>
                        </div>
                        <div className="mt-1 flex items-baseline justify-between gap-2 text-xs">
                          <span className="text-mute">
                            {s.picks ? (
                              <>
                                верно <b className="num text-fog">{s.correct}</b>/{s.decided || '—'} · слотов {s.picks}/{s.slots}
                              </>
                            ) : (
                              'прогноз не сделан'
                            )}
                          </span>
                          <span className="num font-bold text-gold">{pts(s.points)}</span>
                        </div>
                        <button
                          type="button"
                          disabled={!s.picks}
                          onClick={() => openPicks(`${r.name} · ${labels.get(s.stage_id)}`, s.stage_id)}
                          className="mt-1.5 text-[11px] font-bold uppercase tracking-wider text-sky hover:underline disabled:text-[#56637a] disabled:no-underline"
                        >
                          Открыть прогноз →
                        </button>
                      </div>
                    ))}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-mute">
                  <span>
                    Бонусные вопросы: <b className="text-fog">{r.bonus.correct}</b>/{r.bonus.answered} · {pts(r.bonus.points)} очк.
                  </span>
                  {r.settled ? (
                    <span>
                      Ошибок <b className="text-fog">{r.mistakes}</b>
                      {r.shield_used && <span className="text-sky"> → защита → {r.effective_mistakes}</span>} · тир{' '}
                      <b style={{ color: r.effective_mistakes != null && r.effective_mistakes <= 5 ? TIER_TONE[r.effective_mistakes] : undefined }}>
                        {r.is_club ? errorTierLabel(r.effective_mistakes) : 'без подписки'}
                      </b>
                      {r.prize_cents > 0 && <b className="text-emerald"> · {money(r.prize_cents)}</b>}
                      {' · '}в сезон <b className="text-gold">{pts(r.season_points)}</b> очк.
                      {r.is_club && r.effective_mistakes === 5 && <span className="text-sky"> (вкл. бонус за 5 ошибок)</span>}
                    </span>
                  ) : (
                    <span>Турнир ещё не рассчитан — очки предварительные, без бонуса стажа.</span>
                  )}
                  {linkTournaments && (
                    <Link to={`/tournaments/${r.slug}`} className="ml-auto text-gold hover:underline">
                      К сетке турнира →
                    </Link>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}

      <Modal open={!!picks} onClose={() => setPicks(null)} title={picks?.title ?? ''} wide>
        {!picks?.data && !picks?.error && (
          <div className="flex justify-center py-6">
            <Spinner className="h-6 w-6" />
          </div>
        )}
        {picks?.error && <div className="text-sm text-red-300">Не удалось загрузить прогноз: {picks.error}</div>}
        {picks?.data && <StagePicksView d={picks.data} teams={teams} />}
      </Modal>
    </div>
  );
}

function Metric({ label, value, accent, tone }: { label: string; value: ReactNode; accent?: boolean; tone?: string }) {
  return (
    <span className="hidden text-right sm:block">
      <span className="block text-[9px] font-bold uppercase tracking-[0.14em] text-mute">{label}</span>
      <span className={clsx('num block text-sm font-bold', tone ?? (accent ? 'text-gold' : 'text-fog'))}>{value}</span>
    </span>
  );
}

function ShieldMark() {
  return (
    <span className="inline-flex items-center gap-1 rounded-sm border border-sky/40 bg-sky/10 px-1.5 py-0.5 text-[10px] font-bold text-sky" title="Использован «Защита от 1 ошибки»">
      <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
        <path d="M12 3 20 6v6c0 4.5-3.4 7.7-8 9-4.6-1.3-8-4.5-8-9V6Z" />
      </svg>
      Защита
    </span>
  );
}

const BUCKET_LABEL: Record<string, string> = { '3-0': '3-0', advance: '3-1 / 3-2', '0-3': '0-3', eliminated: 'вылет' };

/** Сохранённый прогноз этапа: слот → команда → фактический итог */
export function StagePicksView({ d, teams }: { d: StagePickDetail; teams?: Map<string, Team> }) {
  const mark = (c: boolean | null) =>
    c === null ? <span className="text-mute">ждём</span> : c ? <span className="text-emerald">✓ верно</span> : <span className="text-red-300">✕ мимо</span>;
  const team = (name: string, tag: string, color: string, id?: string) => (
    <span className="flex min-w-0 items-center gap-2">
      <TeamLogo team={(id && teams?.get(id)) || { name, tag, color, logo_url: null }} size={24} />
      <span className="truncate text-sm text-white">{name}</span>
    </span>
  );
  if (!d.swiss.length && !d.playoffs.length) return <div className="text-sm text-mute">На этом этапе прогноза нет.</div>;
  const total = d.swiss.length + d.playoffs.length;
  const ok = [...d.swiss, ...d.playoffs].filter((x) => x.correct).length;
  const known = [...d.swiss, ...d.playoffs].filter((x) => x.correct !== null).length;
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-x-4 text-xs text-mute">
        <span>
          Статус этапа: <b className="text-fog">{ST_STATUS[d.stage?.status ?? ''] ?? d.stage?.status}</b>
        </span>
        <span>
          Верно: <b className="num text-gold">{ok}</b>/{known || '—'} из {total}
        </span>
        {d.stage && <span>Закрытие: {dateTime(d.stage.lock_at)}</span>}
      </div>
      <div className="divide-y divide-line rounded border border-line">
        {d.swiss.map((p) => (
          <div key={p.team_id} className="grid grid-cols-[72px_minmax(0,1fr)_auto] items-center gap-3 px-3 py-1.5">
            <span className="num text-xs font-bold text-gold">{BUCKET_LABEL[p.bucket]}</span>
            {team(p.team, p.tag, p.color, p.team_id)}
            <span className="text-right text-xs">
              {p.actual && <span className="mr-2 text-mute">факт {BUCKET_LABEL[p.actual]}</span>}
              {mark(p.correct)}
            </span>
          </div>
        ))}
        {d.playoffs.map((p) => (
          <div key={p.match_id} className="grid grid-cols-[72px_minmax(0,1fr)_auto] items-center gap-3 px-3 py-1.5">
            <span className="text-xs font-bold text-gold">Р{p.round} · М{p.slot}</span>
            {team(p.team, p.tag, p.color, p.team_id)}
            <span className="text-right text-xs">
              {p.winner && (
                <span className="mr-2 text-mute">
                  победил {p.winner}
                  {p.score_a != null && p.score_b != null && ` (${p.score_a}:${p.score_b})`}
                </span>
              )}
              {mark(p.correct)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ======================================================================= финансовая история

export function FinanceHistoryView({ data, onCopy }: { data: FinanceHistory; onCopy?: (text: string) => void }) {
  const method = (m: string) => PAYOUT_METHODS.find((x) => x.key === m)?.label ?? m;
  const copy = (id: string) => {
    try {
      void navigator.clipboard?.writeText(id);
    } catch {
      /* буфер недоступен */
    }
    onCopy?.(id);
  };
  return (
    <div className="grid grid-cols-1 gap-3 2xl:grid-cols-2">
      <section>
        <div className="label mb-1.5 text-gold">Заявки на вывод</div>
        {!data.withdrawals.length ? (
          <div className="rounded border border-dashed border-line px-3 py-4 text-sm text-mute">Заявок пока нет.</div>
        ) : (
          <div className="divide-y divide-line rounded border border-line">
            {data.withdrawals.map((w) => (
              <div key={w.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-3 py-2">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="num text-[15px] font-bold text-white">{money(w.amount_cents)}</span>
                  <StatusPill status={w.status} />
                  {w.priority && <span className="text-[10px] font-bold uppercase text-sky">приоритет</span>}
                </span>
                <span className="text-right text-[11px] text-mute">{dateTime(w.created_at)}</span>
                <span className="min-w-0 truncate text-[11px] text-mute">
                  {method(w.method)} · <span className="font-mono text-fog">{w.details_masked}</span>
                </span>
                <button
                  type="button"
                  onClick={() => copy(w.id)}
                  className="justify-self-end font-mono text-[11px] text-sky hover:underline"
                  title="Скопировать ID заявки"
                >
                  #{w.id.slice(0, 8)}
                </button>
                {w.admin_note && <span className="col-span-2 text-[11px] text-fog">Комментарий: {w.admin_note}</span>}
              </div>
            ))}
          </div>
        )}
      </section>
      <section>
        <div className="label mb-1.5 text-gold">Начисления и движения баланса</div>
        {!data.ledger.length ? (
          <div className="rounded border border-dashed border-line px-3 py-4 text-sm text-mute">Движений по балансу пока нет.</div>
        ) : (
          <div className="divide-y divide-line rounded border border-line">
            {data.ledger.map((l) => (
              <div key={l.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-2">
                <span className="min-w-0">
                  <span className="block truncate text-sm text-white">{LEDGER_LABEL[l.kind] ?? l.kind}</span>
                  <span className="block truncate text-[11px] text-mute">
                    {l.tournament ?? l.season ?? (l.withdrawal_id ? `заявка #${l.withdrawal_id.slice(0, 8)}` : '—')} · {dateTime(l.created_at)}
                  </span>
                </span>
                <span className="text-right">
                  <span className={clsx('num block text-sm font-bold', l.amount_cents >= 0 ? 'text-emerald' : 'text-fog')}>
                    {l.amount_cents >= 0 ? '+' : ''}
                    {money(l.amount_cents)}
                  </span>
                  <span className="num block text-[10px] text-mute">баланс {money(l.balance_after_cents)}</span>
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

// ======================================================================= проверка аккаунта

export function VerificationSteps({ v, clubActive }: { v: AccountVerification; clubActive: boolean }) {
  const steps = [
    { ok: clubActive, label: 'Активная Клубная подписка' },
    { ok: !!v.steam_id, label: 'Steam ID привязан' },
    { ok: v.steam_verified, label: 'Steam подтверждён' },
    { ok: v.payout_accounts > 0, label: 'Реквизиты для вывода' },
    { ok: v.flags === 0, label: 'Нет совпадений с другими аккаунтами' },
  ];
  return (
    <ul className="grid grid-cols-1 gap-1 text-xs sm:grid-cols-2">
      {steps.map((s) => (
        <li key={s.label} className={clsx('flex items-center gap-2 rounded-sm border px-2 py-1.5', s.ok ? 'border-emerald/30 text-emerald' : 'border-line text-mute')}>
          <span aria-hidden>{s.ok ? '✓' : '○'}</span>
          {s.label}
        </li>
      ))}
    </ul>
  );
}
