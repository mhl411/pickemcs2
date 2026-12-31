/*
 * База для тестов: настоящие миграции проекта на Postgres в памяти (PGlite).
 * Работает на любой машине без Docker, bash и установленного Postgres.
 *
 *   const d = await openDb();                         // миграции + seed.sql
 *   test('…', d.isolated(async () => { … }));         // всё, что внутри, откатывается
 *   await d.rpc(user, 'save_stage_picks', { … });     // вызов от имени игрока, как с сайта
 *   await d.fails(user, 'request_withdrawal', { … }); // текст ошибки
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const SUPABASE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../supabase');
export const readSql = (file: string) => fs.readFileSync(path.join(SUPABASE, file), 'utf8').replaceAll('\r\n', '\n');
export const MIGRATIONS = fs.readdirSync(path.join(SUPABASE, 'migrations')).filter((f) => f.endsWith('.sql')).sort();

/** null — гость (anon), 'service' — вебхук и cron (service_role), иначе — id игрока */
export type Who = string | null;
export const SERVICE = 'service';
type Row = Record<string, any>;

export interface TournamentOptions {
  format?: 'major' | 'swiss_playoffs' | 'groups_playoffs' | 'single_elim';
  size?: 4 | 8 | 16;
  vip?: boolean;
  /** состав первого этапа и открытый приём прогнозов */
  open?: boolean;
  startsInDays?: number;
}
export interface TestTournament {
  id: string;
  slug: string;
  stages: Row[];
  /** состав первого этапа по посеву */
  field: string[];
}
export type Bucket = '3-0' | 'advance' | '0-3' | 'eliminated';

export class TestDb {
  private n = 0;
  admin = '';
  season = '';
  teams: string[] = [];
  constructor(readonly pg: PGlite) {}

  async q<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.pg.query<T>(sql, params)).rows;
  }
  async one<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T> {
    const rows = await this.q<T>(sql, params);
    if (rows.length !== 1) throw new Error(`ожидалась одна строка, получено ${rows.length}: ${sql}`);
    return rows[0];
  }
  async value<T = any>(sql: string, params: unknown[] = []): Promise<T> {
    return Object.values(await this.one(sql, params))[0] as T;
  }

  /** Выполнить от имени пользователя: роль и auth.uid() — как в запросе с сайта; claims — остальное из токена (session_id, aal) */
  async as<T>(who: Who, fn: () => Promise<T>, claims: Row = {}): Promise<T> {
    const role = who === null ? 'anon' : who === SERVICE ? 'service_role' : 'authenticated';
    await this.pg.query("select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)", [who && who !== SERVICE ? who : '', JSON.stringify(claims)]);
    await this.pg.exec(`set role ${role}`);
    try {
      return await fn();
    } finally {
      // после ошибки внутри транзакции команды не выполняются: роль вернёт откат в error() или isolated()
      await this.pg.exec("reset role; select set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claims', '', false)").catch((e) => {
        if (!/transaction is aborted/.test((e as Error).message)) throw e;
      });
    }
  }

  /** Вызов функции базы с именованными параметрами — как supabase.rpc() */
  async rpc<T = any>(who: Who, fn: string, args: Row = {}): Promise<T> {
    const keys = Object.keys(args);
    const sql = `select public.${fn}(${keys.map((k, i) => `${k} := $${i + 1}`).join(', ')}) as r`;
    return this.as(who, async () => (await this.q(sql, Object.values(args)))[0]?.r as T);
  }
  /** Функция-таблица: все строки */
  async rows<T extends Row = Row>(who: Who, fn: string, args: Row = {}): Promise<T[]> {
    const keys = Object.keys(args);
    return this.as(who, () => this.q<T>(`select * from public.${fn}(${keys.map((k, i) => `${k} := $${i + 1}`).join(', ')})`, Object.values(args)));
  }

  /** Текст ошибки; если её нет — тест падает. Работает и внутри isolated(): ошибка не портит транзакцию */
  async error(fn: () => Promise<unknown>): Promise<string> {
    const point = `p${++this.n}`;
    const inTx = await this.inTransaction();
    if (inTx) await this.pg.exec(`savepoint ${point}`);
    let message: string | null = null;
    try {
      await fn();
    } catch (e) {
      message = (e as Error).message;
    }
    if (inTx) await this.pg.exec(`rollback to savepoint ${point}; reset role; select set_config('request.jwt.claim.sub', '', false)`);
    if (message === null) throw new Error('ожидалась ошибка, а вызов прошёл');
    return message;
  }
  fails(who: Who, fn: string, args: Row = {}): Promise<string> {
    return this.error(() => this.rpc(who, fn, args));
  }
  private depth = 0;
  private async inTransaction() {
    return this.depth > 0;
  }

  /** Тело теста в транзакции с откатом: тесты одного файла не видят изменений друг друга */
  isolated(fn: () => Promise<void>): () => Promise<void> {
    return async () => {
      await this.pg.exec('begin');
      this.depth++;
      try {
        await fn();
      } finally {
        this.depth--;
        await this.pg.exec('rollback; reset role');
      }
    };
  }

  // ------------------------------------------------------------- игроки
  /** Новый игрок; plan — подписка через админку, months — стаж, banned — блокировка */
  async player(o: { name?: string; plan?: 'club' | 'pro'; months?: number; banned?: boolean; admin?: boolean } = {}): Promise<string> {
    const i = ++this.n;
    const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    const name = o.name ?? `player_${i}`;
    await this.q('insert into auth.users (id, email) values ($1, $2)', [id, `${name}@example.test`]);
    await this.q('update public.profiles set username = $2 where id = $1', [id, name]);
    if (o.admin) await this.q('insert into public.admins (user_id) values ($1)', [id]);
    if (o.plan) {
      const code = await this.value<string>('select code from public.subscription_plans where level = $1 and period_months = 1 order by sort limit 1', [o.plan === 'pro' ? 'pro' : 'base']);
      await this.rpc(this.admin, 'admin_grant_subscription', { p_user: id, p_plan_code: code });
      // подписка оформлена раньше любых этапов, которые тест закроет «задним числом»
      await this.q("update public.subscription_payments set period_start = period_start - interval '40 days' where user_id = $1", [id]);
      await this.q("update public.memberships set current_period_start = current_period_start - interval '40 days', streak_started_at = streak_started_at - interval '40 days' where user_id = $1", [id]);
      if (o.months) await this.q('update public.memberships set streak_months = $2, streak_started_at = now() - make_interval(months => $2::int) where user_id = $1', [id, o.months]);
    }
    if (o.banned) await this.q('update public.profiles set is_banned = true where id = $1', [id]);
    return id;
  }

  // ------------------------------------------------------------- турниры
  async stages(tournamentId: string): Promise<Row[]> {
    return this.q('select * from public.stages where tournament_id = $1 order by ord', [tournamentId]);
  }
  async matches(stageId: string): Promise<Row[]> {
    return this.q('select * from public.playoff_matches where stage_id = $1 order by round, slot', [stageId]);
  }

  async tournament(o: TournamentOptions = {}): Promise<TestTournament> {
    const slug = `cup-${++this.n}`;
    const { format = 'swiss_playoffs', size = 8, vip = false, open = true, startsInDays = 1 } = o;
    const id = await this.value<string>(
      `insert into public.tournaments (season_id, slug, name, status, starts_at, ends_at, format, playoff_size, is_vip)
       values ($1, $2, $2, 'upcoming', now() + make_interval(days => $3::int), now() + make_interval(days => $3::int + 8), $4, $5, $6) returning id`,
      [this.season, slug, startsInDays, format, size, vip],
    );
    const stages = await this.stages(id);
    const first = stages[0];
    const field = this.teams.slice(0, first.kind === 'swiss' ? first.team_count : size);
    if (first.kind === 'swiss') for (const [i, team] of field.entries()) await this.q('insert into public.stage_teams (stage_id, team_id, seed) values ($1, $2, $3)', [first.id, team, i + 1]);
    else for (const [i, m] of (await this.matches(first.id)).filter((x) => x.round === 1).entries()) await this.q('update public.playoff_matches set team_a = $1, team_b = $2 where id = $3', [field[2 * i], field[2 * i + 1], m.id]);
    if (open) await this.q("update public.stages set status = 'open', lock_at = now() + interval '1 day' where id = $1", [first.id]);
    return { id, slug, stages: await this.stages(id), field };
  }

  /** Прогноз швейцарки по порядку команд: первые — 3-0, дальше проход, дальше 0-3 */
  swissPicks(stage: Row, order: string[]): { team_id: string; bucket: Bucket }[] {
    const plan: Bucket[] = [...Array(stage.slots_30).fill('3-0'), ...Array(stage.slots_adv).fill('advance'), ...Array(stage.slots_03).fill('0-3')];
    return plan.map((bucket, i) => ({ team_id: order[i], bucket }));
  }
  /** Полная сетка плей-офф: win решает, кто проходит дальше (по умолчанию — верхняя команда пары) */
  async bracketPicks(stageId: string, win: (m: Row, pair: string[]) => number = () => 0): Promise<{ match_id: string; team_id: string }[]> {
    const ms = await this.matches(stageId);
    const picked = new Map<string, string>();
    for (const m of ms) {
      const feeders = ms.filter((x) => x.round === m.round - 1 && Math.ceil(x.slot / 2) === m.slot);
      const pair = m.round === 1 ? [m.team_a, m.team_b] : feeders.map((x) => picked.get(x.id)!);
      picked.set(m.id, pair[win(m, pair)]);
    }
    return [...picked].map(([match_id, team_id]) => ({ match_id, team_id }));
  }
  save(who: Who, stageId: string, picks: unknown) {
    return this.rpc(who, 'save_stage_picks', { p_stage_id: stageId, p_picks: JSON.stringify(picks) });
  }

  /** Дедлайн прошёл */
  async lock(stageId: string) {
    await this.q("update public.stages set lock_at = now() - interval '1 hour' where id = $1", [stageId]);
  }
  /** Итоги швейцарки ровно по прогнозу: остальные команды вылетели */
  async swissResults(stage: Row, field: string[], picks: { team_id: string; bucket: Bucket }[]) {
    const by = new Map(picks.map((p) => [p.team_id, p.bucket]));
    await this.rpc(this.admin, 'admin_set_swiss_results', {
      p_stage_id: stage.id,
      p_results: JSON.stringify(field.map((team_id) => ({ team_id, bucket: by.get(team_id) ?? 'eliminated' }))),
    });
  }
  async winner(matchId: string, teamId: string) {
    await this.as(this.admin, () => this.q('update public.playoff_matches set winner = $2, score_a = case when team_a = $2 then 2 else 1 end, score_b = case when team_b = $2 then 2 else 1 end where id = $1', [matchId, teamId]));
  }
  /** Сыграть весь плей-офф по готовой сетке */
  async playBracket(stageId: string, picks: { match_id: string; team_id: string }[]) {
    const by = new Map(picks.map((p) => [p.match_id, p.team_id]));
    for (const m of await this.matches(stageId)) await this.winner(m.id, by.get(m.id)!);
  }
  settle(tournamentId: string) {
    return this.rpc(this.admin, 'settle_tournament', { p_tournament_id: tournamentId });
  }
}

/** Чистая база: заглушки окружения Supabase, все миграции (или до upTo включительно) и seed.sql.
 *  UPTO=20261228 npm run test:db — те же тесты на старой базе: видно, что именно чинит новая миграция */
export async function openDb({ upTo = process.env.UPTO, seed = true }: { upTo?: string; seed?: boolean } = {}): Promise<TestDb> {
  const pg = new PGlite({ extensions: { pgcrypto } });
  const run = async (file: string) => {
    try {
      await pg.exec(readSql(file));
    } catch (e) {
      throw new Error(`${file}: ${(e as Error).message}`);
    }
  };
  await run('tests/local_stubs.sql');
  for (const f of MIGRATIONS) {
    if (upTo && f > `${upTo}~`) break;
    await run(`migrations/${f}`);
  }
  const d = new TestDb(pg);
  if (!seed) return d;
  await run('seed.sql');
  d.admin = await d.player({ name: 'admin', admin: true });
  d.season = await d.value("select id from public.seasons where status = 'active' order by starts_at desc limit 1");
  d.teams = (await d.q('select id from public.teams order by name')).map((x) => x.id);
  return d;
}
