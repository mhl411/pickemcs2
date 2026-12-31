/*
 * Сквозной сценарий supabase/tests/e2e.sql без psql: маленький исполнитель понимает
 * \set, \gset, \if / \else / \endif, \echo и :'переменные' — ровно то, чем пользуется файл.
 * С настоящим Postgres тот же файл запускает npm run test:db:pg.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MIGRATIONS, openDb, readSql } from './harness';

test(`e2e.sql: ${MIGRATIONS.length} миграций, сид и сквозной сценарий`, async () => {
  const { pg } = await openDb({ seed: false });
  await pg.exec(readSql('seed.sql'));

  const vars: Record<string, string> = {};
  const branch: boolean[] = [];
  const active = () => branch.every(Boolean);
  const subst = (s: string) =>
    s
      .replace(/(?<!:):'(\w+)'/g, (m, k) => (k in vars ? `'${vars[k].replaceAll("'", "''")}'` : m))
      .replace(/(?<![:\w]):(\w+)/g, (m, k) => (k in vars ? vars[k] : m));
  const text = (v: unknown) => (v === true ? 't' : v === false ? 'f' : v && typeof v === 'object' ? JSON.stringify(v) : String(v ?? ''));

  let buffer = '';
  let checks = 0;
  const flush = async (): Promise<Record<string, unknown>[]> => {
    const sql = subst(buffer);
    buffer = '';
    return sql.trim() ? ((await pg.exec(sql)).at(-1)?.rows as Record<string, unknown>[]) ?? [] : [];
  };

  const lines = readSql('tests/e2e.sql').split('\n');
  for (const [i, line] of lines.entries()) {
    const [sql, ...commands] = line.split(/\\(?=(?:gset|if|else|endif|echo|quit|set|pset)\b)/);
    try {
      if (active()) buffer += sql + '\n';
      for (const command of commands) {
        const [, name, rest] = command.match(/^(\w+)\b(.*)$/s)!;
        if (name === 'gset') {
          if (active()) for (const [k, v] of Object.entries((await flush())[0] ?? {})) vars[k] = text(v);
          continue;
        }
        if (active()) await flush();
        if (name === 'if') {
          const value = subst(rest.trim());
          if (active()) {
            checks++;
            assert.ok(value === 't' || value === 'f', `условие не вычислено: ${rest.trim()}`);
          }
          branch.push(value === 't');
        } else if (name === 'else') branch.push(!branch.pop());
        else if (name === 'endif') branch.pop();
        else if (name === 'set' && active()) {
          const m = rest.trim().match(/^(\w+)\s+'?(.*?)'?$/);
          if (m) vars[m[1]] = m[2];
        }
        else if (name === 'echo' && active()) assert.doesNotMatch(subst(rest), /FAIL/);
        else if (name === 'quit' && active()) assert.fail(`сценарий остановлен: ${lines[i - 1]}`);
      }
    } catch (e) {
      throw new Error(`e2e.sql, строка ${i + 1}: ${(e as Error).message}`);
    }
  }
  await flush();
  assert.equal(branch.length, 0, 'не закрыт \\if');
  assert.ok(checks > 0 || lines.length > 100);
});
