import clsx from 'clsx';
import { useSeo } from '../seo/useSeo';
import { motion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { Empty, Loader, Panel } from '../components/ui';
import { Avatar, TierBadge, TierIcon } from '../components/club';
import { SectionIcon } from '../components/icons';
import { Briefing, BriefingLayout, LiveAmount, RewardRow } from '../components/Briefing';
import { dateShort, money, num } from '../lib/format';
import type { LeaderRow } from '../lib/types';
import { ProBadge } from '../components/pro';
import { LeaguesPanel, ProBoard, SeasonViewSwitch, type SeasonView } from '../features/pro/SeasonPro';
import { t as tt, tr } from '../i18n';

/** Золото / серебро / бронза подиума */
const MEDAL = [
  { c: '#F5C451', bg: 'rgb(245 196 81 / 0.10)', label: '1' },
  { c: '#C9D1DC', bg: 'rgb(201 209 220 / 0.08)', label: '2' },
  { c: '#D08A4E', bg: 'rgb(208 138 78 / 0.09)', label: '3' },
];

export function SeasonPage() {
  useSeo({ kind: 'season' });
  const { session, club } = useApp();
  const seasons = useAsync(() => api.listSeasons(), []);
  const phone = useMediaQuery('(max-width: 1023px)');
  const [seasonId, setSeasonId] = useState<string | null>(null);

  useEffect(() => {
    if (!seasonId && seasons.data?.length) setSeasonId((seasons.data.find((s) => s.status === 'active') ?? seasons.data[0]).id);
  }, [seasons.data, seasonId]);

  // живой счётчик фонда: фонд растёт от долей турниров — перечитываем сезон каждые 30 с
  useEffect(() => {
    const t = setInterval(() => void seasons.reload(), 30_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const season = seasons.data?.find((s) => s.id === seasonId);
  const board = useAsync(() => (seasonId ? api.leaderboard(seasonId, 100) : Promise.resolve([])), [seasonId]);
  // бейдж PRO в общей таблице
  const flags = useAsync(() => api.proFlags((board.data ?? []).map((r) => r.user_id)), [board.data]);
  const isPro = (id: string) => !!flags.data?.has(id);
  const [view, setView] = useState<SeasonView>('all');

  if (seasons.loading && !seasons.data) return <Loader />;
  if (!season) return <Empty title={tt('Сезон ещё не начался')} />;

  const fund = season.prize_fund_cents + season.rollover_cents;
  const rows = board.data ?? [];
  const me = session ? rows.find((r) => r.user_id === session.userId) : undefined;
  const share = (rank: number) => Math.floor((fund * (season.payout_table[rank - 1] ?? 0)) / 100);
  const podium = [rows[1], rows[0], rows[2]]; // 2 · 1 · 3

  const briefing = (
          <Briefing
            title={tt('Сезонная лига прогнозистов')}
            headline={<>{tr('Фонд {v} · чемпиону {money}', { v: <b className="num text-gold">{money(fund)}</b>, money: money(share(1)) })}</>}
            points={[
              <>{tt('Очки за все Pick\'Em-сетки турниров и бонусные вопросы складываются в одну таблицу сезона.')}</>,
              <>{tr('Непрерывная VIP-подписка повышает множитель очков: <0>+10%</0> · <1>+20%</1> · <2>+30%</2>.', {}, [<b className="text-sky" />, <b className="text-purple-300" />, <b className="text-gold" />])}</>,
              <>{tr('В конце сезона топ-{length} делит сезонный призовой фонд.', { length: season.payout_table.length })}</>,
            ]}
            rewardLabel={tt('Сезонный призовой фонд')}
            reward={
              <>
                <div className="flex items-center gap-2">
                  <LiveAmount cents={fund} format={money} className="text-[28px] font-bold leading-none text-white" />
                  <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-emerald">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald" /> live
                  </span>
                </div>
                <div className="mt-2 rounded-sm border border-gold/40 bg-gold/10 px-2.5 py-2">
                  <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-gold">{tt('1-е место · Чемпион сезона')}</div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="num text-xl font-bold leading-tight text-gold">{money(share(1))}</span>
                    <span className="text-[11px] text-mute">{tr('{v}% фонда', { v: season.payout_table[0] ?? 0 })}</span>
                  </div>
                </div>
                <div className="mt-1.5">
                  <RewardRow label={tt('2-е место')} value={money(share(2))} />
                  <RewardRow label={tt('3-е место')} value={money(share(3))} />
                  <RewardRow label={tt('Топ-3 вместе')} value={money(share(1) + share(2) + share(3))} accent />
                  {season.payout_table.length > 3 && (
                    <RewardRow
                      label={tt('4–{length} места', { length: season.payout_table.length })}
                      value={`${money(share(season.payout_table.length))} – ${money(share(4))}`}
                    />
                  )}
                  <RewardRow
                    label={tt('Топ-{length} всего', { length: season.payout_table.length })}
                    value={money(season.payout_table.reduce((n, _, i) => n + share(i + 1), 0))}
                    accent
                  />
                </div>
                {season.prize_note && <p className="mt-2 text-[11px] leading-snug text-fog">{season.prize_note}</p>}
              </>
            }
          />
  );

  if (phone) {
    return (
      <div className="phone-fit gap-1.5">
        <div className="flex shrink-0 items-center gap-2">
          <SectionIcon name="season" className="h-4 w-4 text-gold" />
          <h1 className="font-display text-[15px] font-semibold uppercase leading-none tracking-[0.03em] text-white">{tt('Сезонный рейтинг')}</h1>
          {(seasons.data?.length ?? 0) > 1 ? (
            <select className="field ml-auto h-8 w-auto max-w-[45%] py-0" value={seasonId ?? ''} onChange={(e) => setSeasonId(e.target.value)} aria-label={tt('Сезон')}>
              {seasons.data!.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          ) : (
            <span className="ml-auto truncate text-[11px] text-mute">{season.name}</span>
          )}
        </div>
        <div className="shrink-0">{briefing}</div>
        <SeasonViewSwitch value={view} onChange={setView} compact />
        {view !== 'all' ? (
          <div className="phone-scroll">{view === 'pro' ? <ProBoard seasonId={season.id} compact /> : <LeaguesPanel compact />}</div>
        ) : (
        <>
        {/* подиум: три компактные плашки */}
        <div className="grid shrink-0 grid-cols-3 gap-1.5">
          {[0, 1, 2].map((i) => {
            const r = rows[i];
            const m = MEDAL[i];
            return (
              <div key={i} className="min-w-0 rounded border px-1.5 py-1" style={{ borderColor: `${m.c}66`, background: m.bg }}>
                <div className="flex items-center gap-1">
                  <span className="num text-[11px] font-bold" style={{ color: m.c }}>
                    #{i + 1}
                  </span>
                  <span className="truncate text-[12px] font-semibold text-white">{r?.username ?? '—'}</span>
                </div>
                <div className="flex items-baseline justify-between gap-1">
                  <span className="num text-[12px] font-bold text-white">{r ? num(r.points, 1) : '—'}</span>
                  <span className="num truncate text-[11px] text-emerald">{money(Math.floor(share(i + 1) / 100) * 100)}</span>
                </div>
              </div>
            );
          })}
        </div>
        {/* моя позиция */}
        <div className="flex shrink-0 items-center gap-2 rounded border border-gold/30 bg-gold/[0.06] px-2.5 py-1.5 text-[12px]">
          <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-gold">{tt('Вы')}</span>
          {me ? (
            <>
              <span className="num font-bold text-white">#{me.rank}</span>
              <span className="num text-gold">{tr('{points} очк.', { points: num(me.points, 1) })}</span>
              <span className="ml-auto truncate text-[11px] text-mute">
                {me.rank <= season.payout_table.length ? tt('приз {money}', { money: money(share(me.rank)) }) : tt('зона призов — топ-{length}', { length: season.payout_table.length })}
              </span>
            </>
          ) : (
            <span className="truncate text-[11px] text-mute">{session ? tt('очки появятся после расчёта турнира') : tt('войдите, чтобы видеть позицию')}</span>
          )}
          {club?.tier && (
            <span className="flex shrink-0 items-center gap-1">
              <TierIcon tier={club.tier} className="h-3.5 w-3.5" />
              <span className="num text-[11px] font-bold text-emerald">+{num(club.season_bonus_pct)}%</span>
            </span>
          )}
        </div>
        {/* таблица: место · игрок/ранг · очки · приз — прокручивается внутри панели */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded border border-line bg-carbon">
          <div className="grid shrink-0 grid-cols-[24px_minmax(0,1fr)_50px_84px] gap-1.5 border-b border-line bg-[#0b0f17] px-2 py-1 text-[10px] font-bold uppercase tracking-[0.1em] text-mute">
            <span>#</span>
            <span>{tt('Игрок')}</span>
            <span className="text-right">{tt('Очки')}</span>
            <span className="text-right">{tt('Приз')}</span>
          </div>
          <div className="phone-scroll">
            {board.loading && !rows.length ? (
              <Loader />
            ) : !rows.length ? (
              <div className="p-3 text-center text-[12px] text-mute">{tt('Очки появятся после расчёта первого турнира сезона.')}</div>
            ) : (
              rows.map((r) => {
                const mine = session?.userId === r.user_id;
                const medal = r.rank <= 3 ? MEDAL[r.rank - 1] : null;
                const paid = r.rank <= season.payout_table.length;
                return (
                  <div key={r.user_id} className={clsx('grid grid-cols-[24px_minmax(0,1fr)_50px_84px] items-center gap-1.5 border-b border-line/50 px-2 py-1.5 text-[12px] last:border-0', mine && 'bg-gold/10')}>
                    <span className="num font-bold" style={{ color: medal?.c ?? (paid ? '#c3cad6' : '#7d8899') }}>
                      {r.rank}
                    </span>
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate font-semibold text-white">{r.username}</span>
                      {isPro(r.user_id) && <ProBadge />}
                      {r.tier && <TierIcon tier={r.tier} className="h-3.5 w-3.5 shrink-0" />}
                      {mine && <span className="rounded-sm bg-gold px-1 text-[9px] font-bold uppercase text-ink">{tt('вы')}</span>}
                    </span>
                    <span className="num text-right font-bold text-white">{num(r.points, 1)}</span>
                    <span className={clsx('num truncate text-right', paid ? 'text-emerald' : 'text-mute')}>{paid ? money(share(r.rank)) : '—'}</span>
                  </div>
                );
              })
            )}
          </div>
        </div>
        </>
        )}
      </div>
    );
  }

  return (
    <div className="phone-fit gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <SectionIcon name="season" className="h-5 w-5 text-gold" />
          <h1 className="font-display text-xl leading-none text-white sm:text-2xl">{tt('Сезонный рейтинг')}</h1>
        </div>
        <span className="text-xs text-mute">
          {season.name} · {dateShort(season.starts_at)} — {dateShort(season.ends_at)}
        </span>
        <SeasonViewSwitch value={view} onChange={setView} />
        {(seasons.data?.length ?? 0) > 1 && (
          <select className="field ml-auto h-10 w-auto py-1" value={seasonId ?? ''} onChange={(e) => setSeasonId(e.target.value)} aria-label={tt('Сезон')}>
            {seasons.data!.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
      </div>

      <BriefingLayout fit briefing={briefing}>
      {view !== 'all' ? (
        <div className="min-h-0 flex-1 overflow-auto">{view === 'pro' ? <ProBoard seasonId={season.id} /> : <LeaguesPanel />}</div>
      ) : (
      <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="grid shrink-0 gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
        {/* ---- подиум 2 · 1 · 3 ---- */}
        <div className="grid grid-cols-3 items-end gap-2 sm:gap-3">
          {podium.map((r, i) => {
            const place = i === 1 ? 0 : i === 0 ? 1 : 2;
            return r ? <PodiumCard key={r.user_id} r={r} place={place} prize={share(r.rank)} /> : <div key={i} />;
          })}
        </div>

        {/* ---- моя позиция ---- */}
        <Panel corners className="flex flex-col justify-between gap-3 p-4">
          <div>
            <div className="label text-gold">{tt('Ваша позиция')}</div>
            {me ? (
              <div className="mt-1 flex items-end gap-3">
                <span className="num text-5xl font-bold leading-none text-white">#{me.rank}</span>
                <span className="pb-1">
                  <span className="num block text-lg font-bold leading-none text-gold">{tr('{points} очк.', { points: num(me.points, 1) })}</span>
                  <span className="text-[11px] text-mute">
                    {me.rank <= season.payout_table.length ? tt('в призах · {money}', { money: money(share(me.rank)) }) : tt('призовая зона — топ-{length}', { length: season.payout_table.length })}
                  </span>
                </span>
              </div>
            ) : (
              <p className="mt-1 text-sm text-mute">{session ? tt('Очки появятся после расчёта турнира с активной подпиской.') : tt('Войдите, чтобы видеть свою позицию.')}</p>
            )}
          </div>
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded border border-line bg-line text-xs">
            <div className="bg-[#0b0f17] px-3 py-2">
              <dt className="text-mute">{tt('Бонус стажа')}</dt>
              <dd className="mt-0.5 flex items-center gap-1.5">
                {club?.tier && <TierIcon tier={club.tier} className="h-4 w-4" />}
                <span className="num text-base font-bold text-emerald">+{num(club?.season_bonus_pct ?? 0)}%</span>
              </dd>
            </div>
            <div className="bg-[#0b0f17] px-3 py-2">
              <dt className="text-mute">{tt('Фонд сезона')}</dt>
              <dd className="num mt-0.5 text-base font-bold text-white">{money(Math.floor(fund / 100) * 100)}</dd>
            </div>
          </dl>
          {!club?.club_active && (
            <Link to="/club" className="text-xs text-gold underline-offset-2 hover:underline">{tt('Подключите Major Club Pass, чтобы очки шли в зачёт →')}</Link>
          )}
        </Panel>
      </div>

      {/* ---- таблица ---- */}
      <Panel className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {board.loading && !rows.length ? (
          <Loader />
        ) : !rows.length ? (
          <div className="p-6">
            <Empty title={tt('Таблица пуста')}>{tt('Очки появятся после расчёта первого турнира сезона.')}</Empty>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-line bg-[#0b0f17] text-left">
                  <th className="label px-3 py-2.5 font-normal">#</th>
                  <th className="label px-2 py-2.5 font-normal">{tt('Прогнозист')}</th>
                  <th className="label px-2 py-2.5 text-right font-normal">{tt('Турниров')}</th>
                  <th className="label px-2 py-2.5 text-right font-normal">{tt('Точность')}</th>
                  <th className="label px-2 py-2.5 text-right font-normal">{tt('Идеальных')}</th>
                  <th className="label px-2 py-2.5 text-right font-normal">{tt('Призовые')}</th>
                  <th className="label px-3 py-2.5 text-right font-normal">{tt('Очки')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const mine = session?.userId === r.user_id;
                  const medal = r.rank <= 3 ? MEDAL[r.rank - 1] : null;
                  const paid = r.rank <= season.payout_table.length;
                  return (
                    <tr key={r.user_id} className={clsx('border-b border-line/50 last:border-0', mine ? 'bg-gold/10' : 'hover:bg-white/[0.02]')}>
                      <td className="px-3 py-2">
                        <span className="num font-bold" style={{ color: medal?.c ?? (paid ? '#c3cad6' : '#7d8899') }}>
                          {r.rank}
                        </span>
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex items-center gap-2.5">
                          <Avatar name={r.username} gold={r.gold_frame} size={28} />
                          <span className="truncate font-semibold text-white">{r.username}</span>
                          {isPro(r.user_id) && <ProBadge />}
                          {r.tier && <TierIcon tier={r.tier} className="h-4 w-4 shrink-0" />}
                          {mine && <span className="rounded-sm bg-gold px-1 text-[9px] font-bold uppercase text-ink">{tt('вы')}</span>}
                        </div>
                      </td>
                      <td className="num px-2 py-2 text-right text-fog">{r.tournaments}</td>
                      <td className="px-2 py-2 text-right">
                        <Accuracy v={r.accuracy_pct} />
                      </td>
                      <td className="num px-2 py-2 text-right text-emerald">{r.perfect || '—'}</td>
                      <td className="num px-2 py-2 text-right text-fog">{r.prize_cents ? money(r.prize_cents) : '—'}</td>
                      <td className="num px-3 py-2 text-right font-bold text-white">{num(r.points, 1)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <p className="shrink-0 truncate text-[11px] text-mute">{tr('Очки: 3:0 / 0:3 — {pts_swiss_30}, 3:1·3:2 — {pts_swiss_advance}, плей-офф {pts_playoff_qf}·{pts_playoff_sf}·{pts_playoff_final}; множители этапов ×{join}. Топ-{length} делит фонд: {join2}.', { pts_swiss_30: season.pts_swiss_30, pts_swiss_advance: season.pts_swiss_advance, pts_playoff_qf: season.pts_playoff_qf, pts_playoff_sf: season.pts_playoff_sf, pts_playoff_final: season.pts_playoff_final, join: season.stage_multipliers.join(' / ×'), length: season.payout_table.length, join2: season.payout_table.map((p) => `${p}%`).join(' · ') })}</p>
      </div>
      )}
      </BriefingLayout>
    </div>
  );
}

function PodiumCard({ r, place, prize }: { r: LeaderRow; place: number; prize: number }) {
  const m = MEDAL[place];
  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: place * 0.08 }}
      className={clsx('panel relative overflow-hidden p-2.5 text-center sm:p-4', place === 0 && 'pb-4 sm:pb-6')}
      style={{ borderColor: `${m.c}66`, background: `linear-gradient(180deg, ${m.bg}, transparent 70%), #121824` }}
    >
      <div className="absolute inset-x-0 top-0 h-0.5" style={{ background: m.c }} />
      <div className="num pointer-events-none absolute -right-1 -top-3 text-[72px] font-bold leading-none opacity-[0.07] sm:text-[96px]" style={{ color: m.c }} aria-hidden>
        {m.label}
      </div>
      <div className="relative mx-auto w-fit">
        <Avatar name={r.username} gold={r.gold_frame} size={place === 0 ? 52 : 42} />
        <span className="num absolute -bottom-1.5 -right-1.5 grid h-5 w-5 place-items-center rounded-full text-[11px] font-bold text-ink" style={{ background: m.c }}>
          {m.label}
        </span>
      </div>
      <div className="mt-2 truncate text-sm font-semibold text-white">{r.username}</div>
      <div className="mt-1 hidden justify-center sm:flex">
        <TierBadge tier={r.tier} />
      </div>
      <div className="num mt-2 text-xl font-bold leading-none sm:text-2xl" style={{ color: place === 0 ? m.c : '#fff' }}>
        {num(r.points, 1)}
      </div>
      <div className="mt-1 text-[10px] text-mute sm:text-[11px]">{tr('точность {v}', { v: <b className="num text-fog">{r.accuracy_pct != null ? `${num(r.accuracy_pct, 1)}%` : '—'}</b> })}</div>
      <div className="num mt-1 text-xs font-bold text-emerald">{money(prize)}</div>
    </motion.div>
  );
}

function Accuracy({ v }: { v: number | null }) {
  if (v == null) return <span className="text-mute">—</span>;
  return (
    <span className="inline-flex items-center gap-2">
      <span className="hidden h-1 w-12 overflow-hidden rounded-sm bg-ink sm:block">
        <span className="block h-full bg-emerald" style={{ width: `${Math.min(100, v)}%` }} />
      </span>
      <span className="num text-fog">{num(v, 1)}%</span>
    </span>
  );
}
