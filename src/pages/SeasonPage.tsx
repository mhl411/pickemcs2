import clsx from 'clsx';
import { motion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Empty, Loader, Panel, SectionTitle, Stat } from '../components/ui';
import { Avatar, TierBadge } from '../components/club';
import { dateShort, money, num } from '../lib/format';
import { TIER_META, TIER_ORDER } from '../lib/constants';

export function SeasonPage() {
  const { session } = useApp();
  const seasons = useAsync(() => api.listSeasons(), []);
  const tiers = useAsync(() => api.listTiers(), []);
  const [seasonId, setSeasonId] = useState<string | null>(null);

  useEffect(() => {
    if (!seasonId && seasons.data?.length) setSeasonId((seasons.data.find((s) => s.status === 'active') ?? seasons.data[0]).id);
  }, [seasons.data, seasonId]);

  const season = seasons.data?.find((s) => s.id === seasonId);
  const board = useAsync(() => (seasonId ? api.leaderboard(seasonId, 100) : Promise.resolve([])), [seasonId]);

  if (seasons.loading && !seasons.data) return <Loader />;
  if (!season) return <Empty title="Сезон ещё не начался" />;

  const fund = season.prize_fund_cents + season.rollover_cents;
  const rows = board.data ?? [];
  const podium = rows.slice(0, 3);

  return (
    <div className="space-y-6">
      <SectionTitle
        kicker="Season Leaderboard"
        title="Сезонный рейтинг"
        right={
          (seasons.data?.length ?? 0) > 1 && (
            <select className="field w-auto" value={seasonId ?? ''} onChange={(e) => setSeasonId(e.target.value)} aria-label="Сезон">
              {seasons.data!.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Сезонный фонд" value={money(fund)} accent="text-gold" />
        <Stat label="Из них перенос из турниров" value={money(season.rollover_cents)} accent="text-sky" />
        <Stat label="Призовых мест" value={season.payout_table.length} />
        <Stat label="Период" value={<span className="text-base">{dateShort(season.starts_at)} — {dateShort(season.ends_at)}</span>} />
      </div>

      {podium.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-3">
          {podium.map((r, i) => (
            <motion.div
              key={r.user_id}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.08 }}
              className={clsx('panel relative overflow-hidden p-5', i === 0 && 'tac-corners sm:order-2 sm:-mt-3', i === 1 && 'sm:order-1', i === 2 && 'sm:order-3')}
            >
              <div className="pointer-events-none absolute -right-6 -top-8 font-display text-[110px] leading-none text-white/[0.04]">{r.rank}</div>
              <div className="flex items-center gap-3">
                <Avatar name={r.username} gold={r.gold_frame} size={48} />
                <div className="min-w-0">
                  <div className="truncate font-bold text-white">{r.username}</div>
                  <TierBadge tier={r.tier} />
                </div>
              </div>
              <div className="mt-4 flex items-end justify-between">
                <div>
                  <div className="label">Очки</div>
                  <div className={clsx('font-display text-3xl tabular-nums', i === 0 ? 'text-gold' : 'text-white')}>{num(r.points, 1)}</div>
                </div>
                <div className="text-right">
                  <div className="label">Доля фонда сейчас</div>
                  <div className="font-display text-lg text-emerald">{money(Math.floor((fund * (season.payout_table[i] ?? 0)) / 100))}</div>
                </div>
              </div>
            </motion.div>
          ))}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Panel className="overflow-hidden">
          {board.loading && !rows.length ? (
            <Loader />
          ) : !rows.length ? (
            <div className="p-6">
              <Empty title="Таблица пуста">Очки появятся после расчёта первого турнира сезона.</Empty>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead>
                  <tr className="border-b border-line text-left">
                    <th className="label px-4 py-3 font-normal">#</th>
                    <th className="label px-2 py-3 font-normal">Игрок</th>
                    <th className="label px-2 py-3 text-right font-normal">Турниров</th>
                    <th className="label px-2 py-3 text-right font-normal">Идеальных</th>
                    <th className="label px-4 py-3 text-right font-normal">Очки</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const me = session?.userId === r.user_id;
                    const paid = r.rank <= season.payout_table.length;
                    return (
                      <tr key={r.user_id} className={clsx('border-b border-line/60 last:border-0', me && 'bg-gold/10')}>
                        <td className="px-4 py-2.5">
                          <span className={clsx('font-display tabular-nums', r.rank <= 3 ? 'text-gold' : paid ? 'text-fog' : 'text-mute')}>{r.rank}</span>
                        </td>
                        <td className="px-2 py-2.5">
                          <div className="flex items-center gap-2.5">
                            <Avatar name={r.username} gold={r.gold_frame} size={30} />
                            <span className="truncate font-semibold text-white">{r.username}</span>
                            <TierBadge tier={r.tier} />
                          </div>
                        </td>
                        <td className="px-2 py-2.5 text-right tabular-nums text-fog">{r.tournaments}</td>
                        <td className="px-2 py-2.5 text-right tabular-nums text-emerald">{r.perfect || '—'}</td>
                        <td className="px-4 py-2.5 text-right font-display tabular-nums text-white">{num(r.points, 1)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <div className="space-y-4">
          <Panel className="p-4">
            <div className="label mb-3 text-gold/80">Распределение фонда</div>
            <div className="space-y-1.5">
              {season.payout_table.map((pct, i) => (
                <div key={i} className="flex items-center gap-3 text-sm">
                  <span className="w-6 font-display text-mute">{i + 1}</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink">
                    <div className="h-full rounded-full bg-gradient-to-r from-ember to-gold" style={{ width: `${(pct / (season.payout_table[0] || 1)) * 100}%` }} />
                  </div>
                  <span className="w-10 text-right font-mono text-xs text-fog">{num(pct)}%</span>
                </div>
              ))}
            </div>
          </Panel>
          <Panel className="p-4">
            <div className="label mb-3 text-gold/80">Очки за этапы</div>
            <ul className="space-y-1.5 text-sm text-fog">
              <li className="flex justify-between">
                <span>Слот 3-0 / 0-3</span>
                <b className="text-white">{season.pts_swiss_30} / {season.pts_swiss_03}</b>
              </li>
              <li className="flex justify-between">
                <span>Слот 3-1 / 3-2</span>
                <b className="text-white">{season.pts_swiss_advance}</b>
              </li>
              <li className="flex justify-between">
                <span>Четвертьфинал · Полуфинал · Чемпион</span>
                <b className="text-white">
                  {season.pts_playoff_qf}·{season.pts_playoff_sf}·{season.pts_playoff_final}
                </b>
              </li>
              <li className="flex justify-between">
                <span>Множители Stage 1/2/3</span>
                <b className="text-white">×{season.stage_multipliers.join(' / ×')}</b>
              </li>
            </ul>
            <div className="label mb-2 mt-4 text-gold/80">Бонус выслуги</div>
            <div className="flex flex-wrap gap-1.5">
              {TIER_ORDER.map((t) => {
                const cfg = tiers.data?.find((x) => x.tier === t);
                return (
                  <span key={t} className="rounded-md border px-2 py-1 font-mono text-[11px]" style={{ borderColor: `${TIER_META[t].color}55`, color: TIER_META[t].color }}>
                    {TIER_META[t].title} +{num(cfg?.season_bonus_pct ?? 0)}%
                  </span>
                );
              })}
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
