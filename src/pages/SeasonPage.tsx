import clsx from 'clsx';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Empty, Loader, Panel, SectionTitle } from '../components/ui';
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
  const me = session ? rows.find((r) => r.user_id === session.userId) : undefined;
  const share = (rank: number) => Math.floor((fund * (season.payout_table[rank - 1] ?? 0)) / 100);

  return (
    <div className="space-y-3">
      <SectionTitle
        kicker={`Season leaderboard · ${dateShort(season.starts_at)} — ${dateShort(season.ends_at)}`}
        title="Сезонный рейтинг"
        right={
          (seasons.data?.length ?? 0) > 1 && (
            <select className="field h-10 w-auto py-1" value={seasonId ?? ''} onChange={(e) => setSeasonId(e.target.value)} aria-label="Сезон">
              {seasons.data!.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )
        }
      />

      {/* ---- Ключевые цифры: моя позиция, фонд, топ-3 ---- */}
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)]">
        <Panel corners className="p-4">
          <div className="label text-gold">Ваша позиция</div>
          {me ? (
            <div className="mt-1 flex items-end gap-4">
              <div className="num text-5xl font-bold leading-none text-white">#{me.rank}</div>
              <div className="pb-0.5">
                <div className="num text-xl font-bold text-gold">{num(me.points, 1)} очк.</div>
                <div className="text-xs text-mute">
                  {me.rank <= season.payout_table.length ? `в призовой зоне · ${money(share(me.rank))}` : `призовая зона — топ-${season.payout_table.length}`}
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-2 text-sm text-mute">
              {session ? 'Вас пока нет в таблице — очки появятся после расчёта турнира с активной подпиской.' : 'Войдите, чтобы видеть свою позицию.'}
            </div>
          )}
        </Panel>
        <Panel className="p-4">
          <div className="label">Призовой пул сезона</div>
          <div className="num mt-1 text-3xl font-bold leading-none text-white">{money(fund)}</div>
          <div className="mt-1 text-xs text-mute">
            База {money(season.prize_fund_cents)} + перенос из турниров <span className="text-sky">{money(season.rollover_cents)}</span> · {season.payout_table.length} призовых мест
          </div>
        </Panel>
        <Panel className="p-2">
          {rows.slice(0, 3).map((r, i) => (
            <div key={r.user_id} className={clsx('flex items-center gap-3 px-2 py-1.5', i > 0 && 'border-t border-line')}>
              <span className={clsx('num w-6 text-lg font-bold', i === 0 ? 'text-gold' : 'text-fog')}>{r.rank}</span>
              <Avatar name={r.username} gold={r.gold_frame} size={28} />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold text-white">{r.username}</span>
              <span className="num text-sm font-bold text-white">{num(r.points, 1)}</span>
              <span className="num hidden w-24 text-right text-xs text-emerald sm:block">{money(share(r.rank))}</span>
            </div>
          ))}
          {!rows.length && <div className="p-3 text-sm text-mute">Таблица пока пуста</div>}
        </Panel>
      </div>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_300px]">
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
                        <td className="px-4 py-2">
                          <span className={clsx('num font-bold ', r.rank <= 3 ? 'text-gold' : paid ? 'text-fog' : 'text-mute')}>{r.rank}</span>
                        </td>
                        <td className="px-2 py-2">
                          <div className="flex items-center gap-2.5">
                            <Avatar name={r.username} gold={r.gold_frame} size={30} />
                            <span className="truncate font-semibold text-white">{r.username}</span>
                            <TierBadge tier={r.tier} />
                          </div>
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums text-fog">{r.tournaments}</td>
                        <td className="px-2 py-2 text-right tabular-nums text-emerald">{r.perfect || '—'}</td>
                        <td className="px-4 py-2.5 text-right num font-bold  text-white">{num(r.points, 1)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <div className="space-y-3">
          <Panel className="p-4">
            <div className="label mb-3 text-gold">Распределение фонда</div>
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
            <div className="label mb-3 text-gold">Очки за этапы</div>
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
            <div className="label mb-2 mt-4 text-gold">Бонус выслуги</div>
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
