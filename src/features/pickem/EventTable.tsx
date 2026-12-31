import clsx from 'clsx';
import { useMemo, useState } from 'react';
import type { PlayoffMatch, ResultBucket, Stage, SwissMatch, SwissResult, Team, Tournament, TournamentBundle } from '../../lib/types';
import { stageLabel } from '../../lib/constants';
import { dateShort, num } from '../../lib/format';
import { TeamLogo } from '../../components/TeamLogo';
import { Glyph } from '../../components/icons';
import { Loader } from '../../components/ui';
import { RoundsTree } from './SwissBoard';
import { PlayoffBracket } from './PlayoffBracket';
import { t as tt } from '../../i18n';

/*
 * Турнирная таблица: структура страницы события на HLTV — швейцарка (схема по счёту или сводная таблица),
 * плей-офф, матч за 3-е место, команды с составами. Только просмотр: прогноз собирают на вкладках этапов.
 */

const NOOP = () => {};

/** Место в рейтинге Valve. Без даты рейтинга это старое место, внесённое вручную, — его не показываем */
const place = (t: Team): number | null => (t.rank_date ? t.world_rank ?? null : null);

export function EventTable({ bundle, teamMap, phone }: { bundle: TournamentBundle; teamMap: Map<string, Team>; phone: boolean }) {
  const swiss = bundle.stages.filter((s) => s.kind === 'swiss');
  const playoffs = bundle.stages.find((s) => s.kind === 'playoffs');
  // названия команд ещё не пришли: «состав не определён» было бы неправдой
  if (!teamMap.size && bundle.stageTeams.length) return <Loader />;
  return (
    <div className="space-y-8 pb-4 lg:space-y-10">
      {swiss.map((s) => (
        <GroupPlay key={s.id} stage={s} bundle={bundle} teamMap={teamMap} phone={phone} />
      ))}
      {playoffs && <Playoffs stage={playoffs} bundle={bundle} teamMap={teamMap} phone={phone} />}
      <Lineups bundle={bundle} teamMap={teamMap} />
    </div>
  );
}

const Title = ({ id, children }: { id?: string; children: string }) => (
  <h2 id={id} className="font-display text-[17px] leading-tight text-white lg:text-[20px]">{children}</h2>
);

// =============================================================================== швейцарка и группы

function GroupPlay({ stage, bundle, teamMap, phone }: { stage: Stage; bundle: TournamentBundle; teamMap: Map<string, Team>; phone: boolean }) {
  const teams = useMemo(
    () =>
      bundle.stageTeams
        .filter((x) => x.stage_id === stage.id)
        .sort((a, b) => (a.seed ?? 99) - (b.seed ?? 99))
        .map((x) => teamMap.get(x.team_id))
        .filter((x): x is Team => !!x),
    [bundle.stageTeams, stage.id, teamMap],
  );
  const matches = useMemo(() => bundle.swissMatches.filter((m) => m.stage_id === stage.id), [bundle.swissMatches, stage.id]);
  const results = useMemo(() => bundle.swissResults.filter((r) => r.stage_id === stage.id), [bundle.swissResults, stage.id]);
  const groups = stage.variant === 'groups';
  const [chosen, setChosen] = useState<'tree' | 'table' | null>(null);
  // до жеребьёвки схема пуста, а на телефоне она шире экрана — там начинаем со сводной таблицы
  const view = groups ? 'table' : chosen ?? (matches.length && !phone ? 'tree' : 'table');
  const id = `table-${stage.ord}`;

  return (
    <section aria-labelledby={id}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <Title id={id}>{stageLabel(bundle.stages, stage)}</Title>
          {!groups && <p className="mt-1 text-[13px] leading-snug text-mute">{tt('3 победы — проход дальше, 3 поражения — вылет')}</p>}
        </div>
        {!groups && teams.length > 0 && (
          <div className="flex rounded-sm border border-line bg-carbon p-0.5">
            {(['tree', 'table'] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setChosen(v)}
                className={clsx('press h-9 whitespace-nowrap rounded-sm px-3 text-[13px] font-semibold', view === v ? 'bg-steel text-white' : 'text-mute hover:text-fog')}
              >
                {v === 'tree' ? tt('По раундам') : tt('Сводная')}
              </button>
            ))}
          </div>
        )}
      </div>
      {!teams.length ? (
        <p className="board px-4 py-6 text-[14px] text-mute">{tt('Состав этапа ещё не определён')}</p>
      ) : view === 'tree' ? (
        <div className="board no-scrollbar overflow-x-auto p-2 sm:p-4">
          <RoundsTree teams={teams} matches={matches} />
        </div>
      ) : (
        <GroupTables stage={stage} teams={teams} matches={matches} results={results} caption={stageLabel(bundle.stages, stage)} />
      )}
    </section>
  );
}

/** Швейцарка — одна таблица; групповой этап — по таблице на группу, когда известны матчи */
function GroupTables({ stage, teams, matches, results, caption }: { stage: Stage; teams: Team[]; matches: SwissMatch[]; results: SwissResult[]; caption: string }) {
  const groups = stage.variant === 'groups';
  if (!groups || !matches.length) return <Standings teams={teams} matches={matches} results={results} groups={groups} caption={caption} />;
  const pools = [...new Set(matches.map((m) => m.pool))].sort();
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {pools.map((p) => {
        const ms = matches.filter((m) => m.pool === p);
        const ids = new Set(ms.flatMap((m) => [m.team_a, m.team_b]));
        return (
          <div key={p} className="min-w-0">
            <h3 className="mb-2 text-[14px] font-semibold text-fog">{tt('Группа {p}', { p })}</h3>
            <Standings teams={teams.filter((t) => ids.has(t.id))} matches={ms} results={results} groups caption={tt('Группа {p}', { p })} />
          </div>
        );
      })}
    </div>
  );
}

interface Row {
  team: Team;
  w: number;
  l: number;
  /** раунды на всех картах; null — счёт по раундам не внесён */
  rw: number | null;
  rl: number | null;
  /** внесённый итог этапа */
  result?: ResultBucket;
  /** итог внесён, а матчей к нему нет: ни счёта, ни раундов мы не знаем */
  unplayed: boolean;
}

/** 3 победы — проход, 3 поражения — вылет */
const recordOf = (w: number, l: number): ResultBucket | undefined => (w >= 3 ? (l ? 'advance' : '3-0') : l >= 3 ? (w ? 'eliminated' : '0-3') : undefined);
/** Место в таблице для итога без матчей: 3:1 и 3:2, 1:3 и 2:3 по нему не различить — ставим между ними */
const AS_RECORD: Record<ResultBucket, [number, number]> = { '3-0': [3, 0], advance: [3, 1.5], eliminated: [1.5, 3], '0-3': [0, 3] };

/** Bo1 хранит раунды прямо в счёте матча, у серий они лежат отдельно */
const roundsOf = (m: SwissMatch, side: 'a' | 'b'): number | null => (side === 'a' ? m.rounds_a : m.rounds_b) ?? (m.best_of === 1 ? (side === 'a' ? m.score_a : m.score_b) : null);

export function standings(teams: Team[], matches: SwissMatch[], results: SwissResult[] = [], groups = false): Row[] {
  const plus = (x: number | null, y: number | null) => (x == null || y == null ? null : x + y);
  const rows = teams.map((team) => {
    const r: Row = { team, w: 0, l: 0, rw: 0, rl: 0, result: results.find((x) => x.team_id === team.id)?.bucket, unplayed: false };
    for (const m of matches) {
      if (!m.winner || (m.team_a !== team.id && m.team_b !== team.id)) continue;
      const me = m.team_a === team.id ? 'a' : 'b';
      if (m.winner === team.id) r.w++;
      else r.l++;
      r.rw = plus(r.rw, roundsOf(m, me));
      r.rl = plus(r.rl, roundsOf(m, me === 'a' ? 'b' : 'a'));
    }
    // внесённый итог важнее матчей — так же считает и сервер. В группе корзина не говорит о счёте, поэтому сверяем её только без матчей
    if (r.result && (groups ? r.w + r.l === 0 : recordOf(r.w, r.l) !== r.result)) {
      const [w, l] = AS_RECORD[r.result];
      return { ...r, w, l, rw: null, rl: null, unplayed: true };
    }
    return r;
  });
  const diff = (r: Row) => (r.rw ?? 0) - (r.rl ?? 0);
  const rank = (r: Row) => place(r.team) ?? 999;
  // при равенстве — место в рейтинге; если его нет, остаётся порядок посева (сортировка устойчивая)
  return rows.sort((x, y) => y.w - x.w || x.l - y.l || diff(y) - diff(x) || rank(x) - rank(y));
}

function Standings({ teams, matches, results, groups, caption }: { teams: Team[]; matches: SwissMatch[]; results: SwissResult[]; groups: boolean; caption: string }) {
  const rows = useMemo(() => standings(teams, matches, results, groups), [teams, matches, results, groups]);
  const ranked = rows.some((r) => place(r.team) != null);
  // черта прохода появляется с первым результатом: до него порядок — это посев, а не места
  const line = !groups && (results.length || matches.some((m) => m.winner)) ? Math.floor(teams.length / 2) - 1 : -1;
  const cols: [string, string][] = [
    [tt('М'), tt('Сыграно матчей')],
    [tt('РВ'), tt('Раундов выиграно')],
    [tt('РП'), tt('Раундов проиграно')],
    ['+/−', tt('Разница раундов')],
    [tt('Итог'), tt('Победы и поражения')],
  ];
  return (
    <div className="board overflow-hidden">
      <table className="w-full table-fixed text-[13px] lg:text-[14px]">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-line text-[12px] text-mute">
            <th scope="col" className="py-2.5 pl-3 text-left font-medium lg:pl-4">{tt('Команда')}</th>
            {cols.map(([k, full]) => (
              <th key={k} scope="col" title={full} className="w-[32px] py-2.5 text-right font-medium last:w-[50px] last:pr-3 lg:w-[90px] lg:last:w-[110px] lg:last:pr-4">
                <span aria-hidden>{k}</span>
                <span className="sr-only">{full}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const d = r.rw == null || r.rl == null ? null : r.rw - r.rl;
            const fate = r.result ?? (groups ? undefined : recordOf(r.w, r.l));
            const state = !fate ? null : fate === '3-0' || fate === 'advance' ? 'in' : 'out';
            return (
              <tr key={r.team.id} className={clsx('border-b last:border-b-0', i === line ? 'border-b-2 border-emerald/50' : 'border-line')}>
                <th scope="row" className="h-11 pl-3 text-left font-semibold text-white lg:pl-4">
                  <span className="flex min-w-0 items-center gap-2 lg:gap-2.5">
                    {ranked && (
                      <span title={tt('Место в рейтинге Valve')} className="num w-[26px] shrink-0 text-[12px] font-medium text-mute lg:w-9 lg:text-[13px]">
                        {place(r.team) != null ? `#${place(r.team)}` : '–'}
                      </span>
                    )}
                    <TeamLogo team={r.team} size={26} />
                    <span className="truncate">{r.team.name}</span>
                    {state && <span className="sr-only">{state === 'in' ? tt('прошли') : tt('выбыли')}</span>}
                  </span>
                </th>
                <td className="num text-right text-fog">{r.unplayed ? '–' : r.w + r.l}</td>
                <td className="num text-right text-fog">{r.rw == null ? '–' : num(r.rw)}</td>
                <td className="num text-right text-fog">{r.rl == null ? '–' : num(r.rl)}</td>
                <td className="num text-right text-fog">{d == null ? '–' : d > 0 ? `+${d}` : d < 0 ? `−${-d}` : 0}</td>
                <td className={clsx('num whitespace-nowrap pr-3 text-right font-bold lg:pr-4', state === 'in' ? 'text-emerald' : state === 'out' ? 'text-red-300' : 'text-white')}>
                  {Number.isInteger(r.w + r.l) ? `${r.w}:${r.l}` : <Glyph name={state === 'in' ? 'check' : 'close'} className="ml-auto h-4 w-4" />}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// =============================================================================== плей-офф и матч за 3-е место

function Playoffs({ stage, bundle, teamMap, phone }: { stage: Stage; bundle: TournamentBundle; teamMap: Map<string, Team>; phone: boolean }) {
  const matches = useMemo(() => bundle.matches.filter((m) => m.stage_id === stage.id), [bundle.matches, stage.id]);
  // сетка результатов: «выбор» в каждой паре — её настоящий победитель
  const winners = useMemo(() => Object.fromEntries(matches.filter((m) => m.winner).map((m) => [m.id, m.winner!])), [matches]);
  return (
    <section aria-labelledby="table-playoffs">
      <div className="mb-3">
        <Title id="table-playoffs">{tt('Плей-офф')}</Title>
      </div>
      <div className={clsx('board', phone ? 'p-2' : 'p-4')}>
        <PlayoffBracket results matches={matches} teams={teamMap} picks={winners} onChange={NOOP} locked onReject={NOOP} compact={phone} />
      </div>
      {bundle.tournament.third_place && <ThirdPlace t={bundle.tournament} matches={matches} teamMap={teamMap} />}
    </section>
  );
}

/** Участники матча за 3-е место — проигравшие полуфиналов, в порядке сетки */
export function thirdPlaceTeams(matches: PlayoffMatch[]): [string | null, string | null] {
  const total = Math.max(0, ...matches.map((m) => m.round));
  const semis = matches.filter((m) => m.round === total - 1).sort((a, b) => a.slot - b.slot);
  const loser = (m?: PlayoffMatch) => (m?.winner ? (m.winner === m.team_a ? m.team_b : m.team_a) : null);
  return [loser(semis[0]), loser(semis[1])];
}

function ThirdPlace({ t, matches, teamMap }: { t: Tournament; matches: PlayoffMatch[]; teamMap: Map<string, Team> }) {
  const ids = thirdPlaceTeams(matches);
  const score = [t.third_score_a ?? null, t.third_score_b ?? null];
  const done = score[0] != null && score[1] != null && score[0] !== score[1];
  return (
    <div className="mt-5">
      <h3 className="mb-2 text-[14px] font-semibold text-fog">{tt('Матч за 3-е место')}</h3>
      <div className="board w-full p-2 sm:w-[320px] sm:p-3">
        {ids.map((id, i) => {
          const team = id ? teamMap.get(id) : undefined;
          const won = done && score[i]! > score[1 - i]!;
          return (
            <div
              key={i}
              className={clsx(
                'flex h-11 items-center gap-2 rounded-sm border px-2.5 text-[13px]',
                i === 0 && 'mb-1',
                !team ? 'border-dashed border-line-2 text-mute' : won ? 'border-emerald bg-emerald/10' : 'border-line bg-carbon-2',
              )}
            >
              {team ? (
                <>
                  <TeamLogo team={team} size={24} />
                  <span className={clsx('min-w-0 flex-1 truncate font-semibold', done && !won ? 'text-mute' : 'text-white')}>{team.name}</span>
                  {score[i] != null && <span className={clsx('num text-sm font-bold', won ? 'text-white' : 'text-mute')}>{score[i]}</span>}
                </>
              ) : (
                <span className="truncate">{tt('Проигравший полуфинала {n}', { n: i + 1 })}</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// =============================================================================== команды и составы

/** Участники всех этапов: место, состав. Раздел появляется, когда в базе есть рейтинг Valve */
function Lineups({ bundle, teamMap }: { bundle: TournamentBundle; teamMap: Map<string, Team> }) {
  const teams = useMemo(() => {
    const seed = new Map<string, number>();
    for (const x of bundle.stageTeams) if (!seed.has(x.team_id)) seed.set(x.team_id, x.seed ?? 99);
    return [...seed.keys()]
      .map((id) => teamMap.get(id))
      .filter((x): x is Team => !!x)
      .sort((a, b) => (place(a) ?? 999) - (place(b) ?? 999) || seed.get(a.id)! - seed.get(b.id)!);
  }, [bundle.stageTeams, teamMap]);
  const date = teams.reduce((d, t) => (t.rank_date && t.rank_date > d ? t.rank_date : d), '');
  if (!date) return null;
  return (
    <section aria-labelledby="table-lineups">
      <div className="mb-3">
        <Title id="table-lineups">{tt('Команды и составы')}</Title>
        <p className="mt-1 text-[13px] leading-snug text-mute">{tt('Места и составы — по рейтингу Valve, {date}', { date: dateShort(`${date}T12:00:00`) })}</p>
      </div>
      <div className="board overflow-hidden">
        <ul className="-mb-px -mr-px grid sm:grid-cols-2 xl:grid-cols-4">
          {teams.map((t) => (
            <li key={t.id} className="min-w-0 border-b border-r border-line p-3 lg:p-4">
              <div className="flex items-center gap-2.5">
                <TeamLogo team={t} size={28} />
                <h3 className="min-w-0 flex-1 truncate text-[14px] font-semibold text-white">{t.name}</h3>
                <span title={tt('Место в рейтинге Valve')} className="num shrink-0 text-[13px] font-medium text-mute">{place(t) != null ? `#${place(t)}` : '–'}</span>
              </div>
              <p className={clsx('mt-2 break-words text-[13px] leading-relaxed', t.roster?.length ? 'text-fog' : 'text-mute')}>
                {t.roster?.length ? t.roster.join(' · ') : tt('Состава в рейтинге нет')}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
