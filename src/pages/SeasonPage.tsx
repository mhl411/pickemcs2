import clsx from 'clsx';
import { useSeo } from '../seo/useSeo';
import { Fragment, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Empty, Loader } from '../components/ui';
import { Avatar, TierIcon } from '../components/club';
import { LiveAmount, RewardRow } from '../components/Briefing';
import { dateShort, money, num } from '../lib/format';
import type { LeaderRow } from '../lib/types';
import { ProBadge } from '../components/pro';
import { LeaguesPanel, ProBoard, SeasonViewSwitch, type SeasonView } from '../features/pro/SeasonPro';
import { t as tt, tr } from '../i18n';

/** Золото / серебро / бронза первых трёх мест */
const MEDAL = ['#F5C451', '#C9D1DC', '#D08A4E'];

/*
 * Сезонный рейтинг: страница и есть таблица. В каждой строке — доля фонда за это место,
 * под последним призовым местом — черта. Справа (на телефоне сверху) — своя позиция и фонд.
 */

export function SeasonPage() {
  useSeo({ kind: 'season' });
  const { session, club } = useApp();
  const seasons = useAsync(() => api.listSeasons(), []);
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
  const [params] = useSearchParams();
  const [view, setView] = useState<SeasonView>(params.get('view') === 'leagues' ? 'leagues' : 'all');

  if (seasons.loading && !seasons.data) return <Loader />;
  if (!season) return <Empty title={tt('Сезон ещё не начался')} />;

  const fund = season.prize_fund_cents + season.rollover_cents;
  const rows = board.data ?? [];
  const me = session ? rows.find((r) => r.user_id === session.userId) : undefined;
  const share = (rank: number) => Math.floor((fund * (season.payout_table[rank - 1] ?? 0)) / 100);
  const paidPlaces = season.payout_table.length;
  const none = session ? tt('Очки появятся после расчёта турнира с активной подпиской.') : tt('Войдите, чтобы видеть свою позицию.');

  return (
    <div className="phone-fit gap-3 lg:gap-5">
      <header className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-2">
        <div className="min-w-0 flex-1 basis-40">
          <h1 className="font-display text-[20px] leading-tight text-white lg:text-[30px] lg:leading-none">{tt('Сезонный рейтинг')}</h1>
          <p className="mt-1 truncate text-[13px] text-mute lg:mt-2">
            {season.name} · {dateShort(season.starts_at)} — {dateShort(season.ends_at)}
          </p>
        </div>
        {(seasons.data?.length ?? 0) > 1 && (
          <select className="field h-10 w-auto max-w-[45%] py-0" value={seasonId ?? ''} onChange={(e) => setSeasonId(e.target.value)} aria-label={tt('Сезон')}>
            {seasons.data!.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        )}
        <SeasonViewSwitch value={view} onChange={setView} />
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-3 lg:grid lg:grid-cols-[minmax(0,1fr)_288px] lg:grid-rows-[minmax(0,1fr)] lg:gap-8">
        {/* ---- своя позиция и фонд ---- */}
        <aside className="shrink-0 lg:order-2 lg:min-h-0 lg:overflow-y-auto">
          <div className="grid grid-cols-2 items-start gap-x-4 lg:block lg:rounded-md lg:border lg:border-line lg:bg-carbon lg:p-4">
            <div className="min-w-0">
              <h2 className="text-[13px] font-normal tracking-normal text-mute">{tt('Ваша позиция')}</h2>
              {me ? (
                <>
                  <div className="mt-1 flex items-baseline gap-3">
                    <span className="num text-[24px] font-bold leading-none text-white lg:text-[40px]">#{me.rank}</span>
                    <span className="num text-[14px] font-bold text-fog lg:text-[16px]">{tr('{points} очк.', { points: num(me.points, 1) })}</span>
                  </div>
                  <p className="mt-1.5 text-[12px] leading-snug text-mute lg:text-[13px]">
                    {me.rank <= paidPlaces ? tt('в призах · {money}', { money: money(share(me.rank)) }) : tt('призовая зона — топ-{length}', { length: paidPlaces })}
                  </p>
                </>
              ) : (
                <p className="mt-1 text-[12px] leading-snug text-fog lg:text-[13px]">{none}</p>
              )}
              {!!club?.season_bonus_pct && (
                <p className="mt-2 hidden items-center gap-1.5 text-[13px] text-fog lg:flex">
                  {club.tier && <TierIcon tier={club.tier} className="h-4 w-4" />}
                  {tt('Бонус стажа')} <b className="num text-emerald">+{num(club.season_bonus_pct)}%</b>
                </p>
              )}
              {!club?.club_active && (
                <Link to="/club" className="mt-2 hidden text-[13px] leading-snug text-fog underline decoration-gold underline-offset-4 hover:text-white lg:inline-block">
                  {tt('Подключите Major Club Pass, чтобы очки шли в зачёт')}
                </Link>
              )}
            </div>
            <div className="min-w-0 lg:mt-5 lg:border-t lg:border-line lg:pt-4">
              <h2 className="text-[13px] font-normal tracking-normal text-mute">{tt('Сезонный призовой фонд')}</h2>
              <LiveAmount cents={fund} format={money} className="mt-1 block text-[24px] font-bold leading-none text-white lg:text-[32px]" />
              <p className="mt-1.5 text-[12px] leading-snug text-mute lg:hidden">{tr('В конце сезона топ-{length} делит сезонный призовой фонд.', { length: paidPlaces })}</p>
              <div className="mt-3 hidden lg:block">
                <RewardRow label={tt('1-е место')} value={money(share(1))} accent />
                <RewardRow label={tt('2-е место')} value={money(share(2))} />
                <RewardRow label={tt('3-е место')} value={money(share(3))} />
                {paidPlaces > 3 && <RewardRow label={tt('4–{length} места', { length: paidPlaces })} value={`${money(share(4))} – ${money(share(paidPlaces))}`} />}
              </div>
              {season.prize_note && <p className="mt-3 hidden text-[12px] leading-snug text-fog lg:block">{season.prize_note}</p>}
              <p className="mt-4 hidden border-t border-line pt-4 text-[12px] leading-relaxed text-mute lg:block">
                {tt('Очки: 3:0 / 0:3 — {pts_swiss_30}, 3:1·3:2 — {pts_swiss_advance}, плей-офф {pts_playoff_qf}·{pts_playoff_sf}·{pts_playoff_final}; множители этапов ×{join}.', { pts_swiss_30: season.pts_swiss_30, pts_swiss_advance: season.pts_swiss_advance, pts_playoff_qf: season.pts_playoff_qf, pts_playoff_sf: season.pts_playoff_sf, pts_playoff_final: season.pts_playoff_final, join: season.stage_multipliers.join(' / ×') })}
              </p>
            </div>
          </div>
        </aside>

        {/* ---- таблица ---- */}
        <div className="min-h-0 flex-1 overflow-auto overscroll-contain max-lg:pb-16 lg:order-1">
          {view === 'pro' ? (
            <ProBoard seasonId={season.id} />
          ) : view === 'leagues' ? (
            <LeaguesPanel />
          ) : board.loading && !rows.length ? (
            <Loader />
          ) : !rows.length ? (
            <Empty title={tt('Таблица пуста')}>{tt('Очки появятся после расчёта первого турнира сезона.')}</Empty>
          ) : (
            <table className="w-full text-[14px]">
              <thead className="sticky top-0 z-10 bg-ink text-[12px] text-mute">
                <tr className="border-b border-line-2">
                  <th className="w-10 py-2.5 pl-1 text-left font-normal lg:w-14 lg:pl-3">#</th>
                  <th className="py-2.5 text-left font-normal">{tt('Прогнозист')}</th>
                  <th className="hidden whitespace-nowrap px-3 py-2.5 text-right font-normal md:table-cell">{tt('Турниров')}</th>
                  <th className="hidden whitespace-nowrap px-3 py-2.5 text-right font-normal md:table-cell">{tt('Точность')}</th>
                  <th className="hidden whitespace-nowrap px-3 py-2.5 text-right font-normal xl:table-cell">{tt('Идеальных')}</th>
                  <th className="hidden whitespace-nowrap px-3 py-2.5 text-right font-normal xl:table-cell">{tt('Призовые')}</th>
                  <th className="py-2.5 pl-2 text-right font-normal lg:pl-4">{tt('Очки')}</th>
                  <th className="whitespace-nowrap py-2.5 pl-4 pr-1 text-right font-normal lg:pl-8 lg:pr-3">{tt('Доля фонда')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <Fragment key={r.user_id}>
                    <LeaderTr r={r} mine={session?.userId === r.user_id} pro={isPro(r.user_id)} prize={r.rank <= paidPlaces ? share(r.rank) : null} />
                    {r.rank === paidPlaces && rows.length > paidPlaces && (
                      <tr aria-hidden>
                        <td colSpan={8} className="border-t border-emerald/60 pb-2 pt-1.5 text-right text-[12px] text-emerald lg:pr-3">{tt('призовая зона — топ-{length}', { length: paidPlaces })}</td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
              {me && me.rank > 12 && (
                <tfoot className="sticky bottom-0 z-10 bg-carbon-2">
                  <LeaderTr r={me} mine pro={isPro(me.user_id)} prize={me.rank <= paidPlaces ? share(me.rank) : null} />
                </tfoot>
              )}
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

function LeaderTr({ r, mine, pro, prize }: { r: LeaderRow; mine: boolean; pro: boolean; prize: number | null }) {
  const top = r.rank <= 3;
  return (
    <tr className={clsx('border-b border-line/70', mine ? 'bg-gold/10' : 'hover:bg-carbon')}>
      <td className={clsx('pl-1 pr-3 lg:pl-3 lg:pr-4', top ? 'py-3 lg:py-3.5' : 'py-2.5')}>
        <span className={clsx('num font-bold', top ? 'text-[18px] lg:text-[22px]' : prize != null ? 'text-fog' : 'text-mute')} style={top ? { color: MEDAL[r.rank - 1] } : undefined}>
          {r.rank}
        </span>
      </td>
      <td className="w-full max-w-0 pr-2">
        <span className="flex min-w-0 items-center gap-2 lg:gap-3">
          <span className="hidden sm:block">
            <Avatar name={r.username} gold={r.gold_frame} size={top ? 36 : 28} />
          </span>
          <span className={clsx('truncate font-semibold text-white', top && 'lg:text-[16px]')}>{r.username}</span>
          {r.tier && <TierIcon tier={r.tier} className="h-4 w-4 shrink-0" />}
          {pro && <ProBadge />}
          {mine && <span className="shrink-0 text-[12px] font-semibold text-gold">{tt('вы')}</span>}
        </span>
      </td>
      <td className="num hidden px-3 text-right text-fog md:table-cell">{r.tournaments}</td>
      <td className="hidden px-3 text-right md:table-cell">
        <Accuracy v={r.accuracy_pct} />
      </td>
      <td className="num hidden px-3 text-right text-fog xl:table-cell">{r.perfect || '—'}</td>
      <td className="num hidden px-3 text-right text-fog xl:table-cell">{r.prize_cents ? money(r.prize_cents) : '—'}</td>
      <td className={clsx('num pl-2 text-right font-bold text-white lg:pl-4', top && 'lg:text-[17px]')}>{num(r.points, 1)}</td>
      <td className={clsx('num whitespace-nowrap pl-4 pr-1 text-right lg:pl-8 lg:pr-3', prize == null ? 'text-mute' : 'font-bold text-emerald')}>{prize == null ? '—' : money(Math.floor(prize / 100) * 100)}</td>
    </tr>
  );
}

function Accuracy({ v }: { v: number | null }) {
  if (v == null) return <span className="text-mute">—</span>;
  return (
    <span className="inline-flex items-center gap-2">
      <span className="hidden h-1 w-12 overflow-hidden rounded-sm bg-line-2 lg:block">
        <span className="block h-full bg-fog" style={{ width: `${Math.min(100, v)}%` }} />
      </span>
      <span className="num text-fog">{num(v, 1)}%</span>
    </span>
  );
}
