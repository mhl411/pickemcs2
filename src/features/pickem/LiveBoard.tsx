import clsx from 'clsx';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { useApp } from '../../lib/app-context';
import { useAsync } from '../../hooks/useAsync';
import type { Coin, CoinTask, League, LiveMe, LiveRow, LiveScore, TournamentBundle } from '../../lib/types';
import { Empty, Loader, LoadError } from '../../components/ui';
import { Avatar } from '../../components/club';
import { Glyph } from '../../components/icons';
import { COIN_LEVELS, CoinIcon, coinTitle } from '../../components/coin';
import { ProBadge } from '../../components/pro';
import { isBlocked } from '../../lib/billing';
import { roundLabel, stageLabel } from '../../lib/constants';
import { dateTime, num, plural } from '../../lib/format';
import { rememberNext } from '../../lib/next';
import { t as tt, tr } from '../../i18n';

/*
 * Вкладка «Рейтинг»: место и счёт по ходу турнира, таблица игроков и монета с заданиями.
 * Цифры считает сервер (миграция 0022); до закрытия первого этапа таблицы нет — прогнозы ещё можно менять.
 */

const taskWord = (n: number) => `${n} ${plural(n, [tt('задание'), tt('задания'), tt('заданий')])}`;

export function LiveBoard({ bundle, live, coin, error, onRetry, wide }: { bundle: TournamentBundle; live: LiveScore | null; coin: Coin | null; error: unknown; onRetry: () => unknown; wide: boolean }) {
  const { session } = useApp();
  const [chosen, setLeague] = useState('');
  const league = session ? chosen : ''; // вышел из аккаунта — лиги больше не видны
  const leagues = useAsync(() => (session ? api.myLeagues() : Promise.resolve([] as League[])), [session?.userId]);
  // лига обновляется вместе с общей таблицей: live меняется при каждом опросе. Другая лига — другие данные: строки прошлой сразу убираются
  const own = useAsync(() => (league ? api.liveScore(bundle.tournament.id, league) : Promise.resolve(null)), [bundle.tournament.id, session?.userId, league], [live]);
  const board = league ? (own.data ?? null) : live;
  // бейдж PRO: список перечитывается, только когда в таблице сменились игроки
  const ids = (board?.rows ?? []).map((r) => r.user_id);
  const flags = useAsync(() => api.proFlags(ids), [], [ids.join()]);

  if (!live) return error ? <LoadError title={tt('Рейтинг не загрузился')} error={error === true ? undefined : error} retry={onRetry} /> : <Loader />;

  const before = live.phase === 'before';
  const firstLock = [...bundle.stages].sort((a, b) => a.ord - b.ord)[0]?.lock_at;
  return (
    <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-6">
      {coin && (
        <aside className="lg:order-2">
          <CoinPanel coin={coin} bundle={bundle} open={wide || before} />
        </aside>
      )}
      <section className="min-w-0 lg:order-1" aria-label={tt('Рейтинг турнира')}>
        {before ? (
          <div className="board p-4 sm:p-6">
            <h2 className="font-display text-[18px] text-white sm:text-[22px]">{tt('Рейтинг откроется, когда закроется приём')}</h2>
            <p className="mt-2 max-w-[60ch] text-[14px] leading-relaxed text-fog">{tt('После каждого матча здесь будет видно, сколько ты угадал, сколько команд ещё в игре и какое у тебя место.')}</p>
            {firstLock && <p className="num mt-3 text-[13px] text-mute">{tt('Приём закроется: {date}', { date: dateTime(firstLock) })}</p>}
          </div>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <h2 className="font-display text-[18px] leading-none text-white lg:text-[22px]">{live.phase === 'final' ? tt('Итоговый рейтинг') : tt('Рейтинг турнира')}</h2>
              {session &&
                (leagues.error && !leagues.data ? (
                  <button type="button" onClick={() => void leagues.reload()} className="press ml-auto min-h-10 text-[13px] text-fog underline decoration-line-2 underline-offset-4 hover:text-white">{tt('Лиги не загрузились · Повторить')}</button>
                ) : leagues.data?.length ? (
                  <select className="field ml-auto h-10 w-auto max-w-full py-0 !text-[14px] max-sm:!text-[16px]" value={league} onChange={(e) => setLeague(e.target.value)} aria-label={tt('Кого показать')}>
                    <option value="">{tt('Все игроки')}</option>
                    {leagues.data.map((l) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                ) : (
                  leagues.data && (
                    <Link to="/season?view=leagues" className="ml-auto text-[13px] text-fog underline decoration-line-2 underline-offset-4 hover:text-white">{tt('Сравнить с друзьями в лиге')}</Link>
                  )
                ))}
            </div>
            {board ? (
              <Table board={board} userId={session?.userId ?? null} pro={flags.data} slug={bundle.tournament.slug} />
            ) : own.error ? (
              <LoadError title={tt('Рейтинг не загрузился')} error={own.error} retry={own.reload} />
            ) : (
              <Loader />
            )}
          </>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------- таблица

function Table({ board, userId, pro, slug }: { board: LiveScore; userId: string | null; pro?: Set<string>; slug: string }) {
  const live = board.phase === 'live';
  const listed = board.rows.some((r) => r.user_id === userId);
  return (
    <>
      <MyScore board={board} loggedIn={!!userId} slug={slug} />
      {!board.rows.length ? (
        <Empty title={tt('В таблице пока никого')}>{tt('На закрытые этапы никто не сохранил прогноз.')}</Empty>
      ) : (
        <table className="w-full text-[14px]">
          <thead className="text-[12px] text-mute">
            <tr className="border-b border-line-2">
              <th className="w-10 py-2 pl-1 text-left font-normal lg:w-14 lg:pl-3">#</th>
              <th className="py-2 text-left font-normal">{tt('Прогнозист')}</th>
              <th className="whitespace-nowrap px-2 py-2 text-right font-normal sm:px-3">{tt('Угадано')}</th>
              {live && <th className="hidden whitespace-nowrap px-3 py-2 text-right font-normal sm:table-cell">{tt('В игре')}</th>}
              <th className="hidden whitespace-nowrap px-3 py-2 text-right font-normal sm:table-cell">{tt('Мимо')}</th>
              <th className="whitespace-nowrap py-2 pl-2 pr-1 text-right font-normal lg:pr-3">{tt('Очки')}</th>
            </tr>
          </thead>
          <tbody>
            {board.rows.map((r) => (
              <PlayerRow key={r.user_id} r={r} live={live} mine={r.user_id === userId} pro={pro?.has(r.user_id)} />
            ))}
          </tbody>
          {board.me && !listed && (
            <tfoot>
              <PlayerRow r={{ ...board.me, user_id: userId ?? '', username: tt('Ты'), avatar_url: null, coin: null }} live={live} mine self />
            </tfoot>
          )}
        </table>
      )}
      <p className="mt-3 text-[12px] leading-snug text-mute">
        {board.players > board.rows.length && <>{tt('Показаны первые {n} из {total}.', { n: board.rows.length, total: num(board.players) })} </>}
        {tt('В рейтинге все, кто сохранил прогноз. Место — по очкам, приз — по числу ошибок. Приз и сезонный зачёт — только с подпиской.')}
      </p>
    </>
  );
}

function PlayerRow({ r, live, mine, self, pro }: { r: LiveRow; live: boolean; mine: boolean; self?: boolean; pro?: boolean }) {
  return (
    <tr className={clsx('border-b border-line/70', mine && 'bg-gold/10')}>
      <td className="num py-2.5 pl-1 pr-2 font-bold text-fog lg:pl-3">{r.rank}</td>
      <td className="w-full max-w-0 pr-2">
        <span className="flex min-w-0 items-center gap-2 lg:gap-3">
          {!self && (
            <span className="hidden sm:block">
              <Avatar name={r.username} size={26} />
            </span>
          )}
          <span className="truncate font-semibold text-white">{r.username}</span>
          {r.coin && <CoinIcon level={r.coin} className="h-4 w-4" label={coinTitle(r.coin)} />}
          {pro && <ProBadge />}
          {mine && !self && <span className="shrink-0 text-[12px] font-semibold text-gold">{tt('вы')}</span>}
        </span>
      </td>
      <td className="num px-2 text-right text-emerald sm:px-3">{r.correct}</td>
      {live && <td className="num hidden px-3 text-right text-fog sm:table-cell">{r.alive}</td>}
      <td className="num hidden px-3 text-right text-red-300 sm:table-cell">{r.missed}</td>
      <td className="num pl-2 pr-1 text-right font-bold text-white lg:pr-3">{num(r.points, 1)}</td>
    </tr>
  );
}

/** Своя строка крупнее: место, очки и три счётчика */
function MyScore({ board, loggedIn, slug }: { board: LiveScore; loggedIn: boolean; slug: string }) {
  const { club } = useApp();
  const me = board.me;
  if (!loggedIn)
    return (
      <p className="mb-3 text-[13px] text-fog">
        {tr('<0>Войди</0>, чтобы видеть своё место.', {}, [<Link to="/login" onClick={() => rememberNext(`/tournaments/${slug}?tab=live`)} className="text-gold underline-offset-2 hover:underline" />])}
      </p>
    );
  if (!me && isBlocked(club))
    return (
      <p className="mb-3 text-[13px] text-fog">
        {tr('Аккаунт заблокирован: оплата, игра за призы и вывод недоступны. <0>Напишите в поддержку</0>, если это ошибка.', {}, [<Link to="/support" className="text-white underline underline-offset-2" />])}
      </p>
    );
  if (!me) return <p className="mb-3 text-[13px] text-fog">{tt('На закрытые этапы твоего прогноза нет, поэтому места в таблице пока нет.')}</p>;
  const cells: { k: string; v: ReactNode; tone: string }[] = [
    { k: tt('Место'), v: <>{me.rank}<span className="text-[13px] font-normal text-mute"> / {num(board.players)}</span></>, tone: 'text-white' },
    { k: tt('Очки'), v: num(me.points, 1), tone: 'text-white' },
    { k: tt('Угадано'), v: me.correct, tone: 'text-emerald' },
    ...(board.phase === 'live' ? [{ k: tt('В игре'), v: me.alive, tone: 'text-fog' }] : []),
    { k: tt('Мимо'), v: me.missed, tone: 'text-red-300' },
  ];
  return (
    <div className="board mb-3 px-3 py-2.5 sm:px-4 sm:py-3" role="group" aria-label={tt('Твой счёт')}>
      <dl className="flex justify-between gap-2 sm:justify-start sm:gap-10">
        {cells.map((x) => (
          <div key={x.k} className="min-w-0">
            <dt className="truncate text-[12px] text-mute">{x.k}</dt>
            <dd className={clsx('num mt-0.5 whitespace-nowrap text-[17px] font-bold leading-tight sm:text-[20px]', x.tone)}>{x.v}</dd>
          </div>
        ))}
      </dl>
      {me.alive > 0 && <p className="mt-2 text-[12px] leading-snug text-mute">{tt('Если сыграет всё, что ещё в игре, будет {n} очк.', { n: num(me.max_points, 1) })}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------- монета

function taskText(k: CoinTask, b: TournamentBundle): string {
  if (k.key === 'start') return tt('Сохрани первый прогноз');
  const st = b.stages.find((s) => s.id === k.stage_id);
  const stage = st ? stageLabel(b.stages, st) : '';
  if (k.key === 'fill') return tt('{stage}: заполни все слоты', { stage });
  if (k.key === 'hit') return tt('{stage}: угадай {need} из {total}', { stage, need: k.need, total: k.total });
  if (k.total === 1) return tt('Угадай чемпиона');
  const rounds = Math.max(...b.matches.filter((m) => m.stage_id === k.stage_id).map((m) => m.round));
  return tt('{stage}: угадай {need} из {total}', { stage: roundLabel(k.round ?? 1, rounds), need: k.need, total: k.total });
}

/** Сколько заданий до следующего уровня; null — выше уже не подняться */
function toNext(c: Coin): number | null {
  const next = [1, c.silver_at, c.gold_at, c.total].find((at) => c.done < at);
  const reachable = c.total - c.tasks.filter((x) => x.state === 'failed').length;
  return next == null || next > reachable ? null : next - c.done;
}

function CoinPanel({ coin, bundle, open }: { coin: Coin; bundle: TournamentBundle; open: boolean }) {
  // на телефоне задания свёрнуты, чтобы таблица была на первом экране
  const [shown, setShown] = useState<boolean | null>(null);
  const expanded = shown ?? open;
  const next = toNext(coin);
  const at = [1, coin.silver_at, coin.gold_at, coin.total];
  return (
    <section className="board p-3 sm:p-4" aria-label={tt('Монета турнира')}>
      <button type="button" onClick={() => setShown(!expanded)} aria-expanded={expanded} className="press flex w-full items-center gap-3 rounded-sm text-left">
        <CoinIcon level={coin.level} className="h-12 w-12 sm:h-14 sm:w-14" />
        <span className="min-w-0 flex-1">
          <span className="block font-display text-[16px] leading-tight text-white sm:text-[18px]">{coinTitle(coin.level)}</span>
          <span className="mt-1 block text-[13px] leading-snug text-fog">{tt('Выполнено {done} из {total} заданий', { done: coin.done, total: coin.total })}</span>
          <span className="mt-0.5 block text-[12px] leading-snug text-mute">
            {coin.done >= coin.total ? tt('Все задания выполнены') : next == null ? tt('На этом турнире уровень уже не вырастет') : tt('До следующего уровня — ещё {tasks}', { tasks: taskWord(next) })}
          </span>
        </span>
        <Glyph name="chevron" className={clsx('h-4 w-4 shrink-0 text-mute', expanded && 'rotate-180')} />
      </button>

      {expanded && (
        <>
          <ol className="mt-4 grid grid-cols-4" aria-label={tt('Уровни монеты')}>
            {COIN_LEVELS.map((l, i) => {
              const got = coin.done >= at[i];
              return (
                <li key={l} className="flex flex-col items-center gap-1 text-center">
                  <CoinIcon level={got ? l : null} className="h-7 w-7" label={coinTitle(l)} />
                  <span className={clsx('num text-[12px]', got ? 'font-bold text-white' : 'text-mute')}>{at[i]}</span>
                </li>
              );
            })}
          </ol>
          <ul className="mt-3 divide-y divide-line border-t border-line">
            {coin.tasks.map((k) => (
              <li key={`${k.key}-${k.stage_id}-${k.round}`} className="flex items-center gap-2.5 py-2 text-[13px] leading-snug">
                <span className={clsx('grid h-4 w-4 shrink-0 place-items-center', k.state === 'done' ? 'text-emerald' : k.state === 'failed' ? 'text-red-300' : 'text-mute')}>
                  {k.state === 'todo' ? <span className="h-3 w-3 rounded-full border border-current" aria-hidden /> : <Glyph name={k.state === 'done' ? 'check' : 'close'} className="h-3.5 w-3.5" />}
                  <span className="sr-only">{k.state === 'done' ? tt('Выполнено') : k.state === 'failed' ? tt('Не выполнено') : tt('Ещё можно выполнить')}</span>
                </span>
                <span className={clsx('min-w-0 flex-1', k.state === 'done' ? 'text-white' : k.state === 'failed' ? 'text-mute' : 'text-fog')}>{taskText(k, bundle)}</span>
                <span className="num shrink-0 text-[12px] text-mute">{Math.min(k.have, k.need)}/{k.need}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[12px] leading-snug text-mute">{tt('Монета — значок за точность в твоём профиле. Подписка не нужна, денег и подарков за неё нет.')}</p>
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------- краткий счёт рядом с действием

/** Правая колонка: место, счётчики и монета; нажатие открывает «Рейтинг» */
export function LiveCard({ me, players, coin, settled, onOpen }: { me: LiveMe | null; players: number; coin: Coin | null; settled: boolean; onOpen: () => void }) {
  if (!me && !coin) return null;
  return (
    <div className="mt-4 border-t border-line pt-4">
      {me && (
        <>
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="text-[15px] font-semibold tracking-normal text-white">{tt('Твой счёт')}</h3>
            <span className="num text-[20px] font-bold leading-none text-white">#{me.rank}<span className="text-[13px] font-normal text-mute"> / {num(players)}</span></span>
          </div>
          <dl className="mt-3 space-y-2 text-[13px]">
            {/* после расчёта очки и ошибки показывает «Итог турнира» */}
            {!settled && <Line k={tt('Очки')} v={num(me.points, 1)} />}
            <Line k={tt('Угадано')} v={me.correct} tone="text-emerald" />
            {me.alive > 0 && <Line k={tt('В игре')} v={me.alive} />}
            {!settled && <Line k={tt('Мимо')} v={me.missed} tone="text-red-300" />}
          </dl>
        </>
      )}
      <button type="button" onClick={onOpen} className={clsx('press flex min-h-11 w-full items-center gap-2.5 rounded-sm border border-line-2 px-3 py-2 text-left hover:border-fog/50', me && 'mt-3')}>
        {coin && <CoinIcon level={coin.level} className="h-6 w-6" />}
        <span className="min-w-0 flex-1 text-[13px] font-semibold leading-tight text-fog">
          {tt('Рейтинг и монета')}
          {coin && <span className="mt-0.5 block text-[12px] font-normal text-mute">{tt('Выполнено {done} из {total} заданий', { done: coin.done, total: coin.total })}</span>}
        </span>
        <Glyph name="arrow" className="h-4 w-4 shrink-0 text-mute" />
      </button>
    </div>
  );
}

function Line({ k, v, tone }: { k: string; v: ReactNode; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-mute">{k}</dt>
      <dd className={clsx('num font-bold', tone ?? 'text-white')}>{v}</dd>
    </div>
  );
}
