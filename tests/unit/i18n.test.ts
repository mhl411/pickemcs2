/*
 * Перевод ищется только среди слов словаря: ники и названия, совпавшие с внутренними именами объекта, остаются текстом.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { localizeApi, registerDict, setLangSilently, t, tr, withLang } from '../../src/i18n';

registerDict('en', { 'Турнир': 'Tournament', 'Игрок {name}': 'Player {name}', '<0>Игрок</0> {name}': '<0>Player {name}</0> {name}' });
registerDict('pl', { 'Турнир': 'Turniej' });
setLangSilently('en');
const NAMES = ['__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', '__defineGetter__'];

test('слово из словаря, запасной английский, неизвестная строка — как есть', () => {
  assert.equal(t('Турнир'), 'Tournament');
  assert.equal(t(' Турнир '), ' Tournament ');
  assert.equal(withLang('pl', () => t('Турнир')), 'Turniej');
  assert.equal(withLang('pl', () => t('Игрок {name}', { name: 'x' })), 'Player x');
  assert.equal(withLang('ru', () => t('Турнир')), 'Турнир');
  assert.equal(t('Нет такого'), 'Нет такого');
});

test('внутренние имена объекта — обычный текст', () => {
  for (const lang of ['en', 'pl', 'zh-CN', 'ru'] as const)
    withLang(lang, () => {
      for (const n of NAMES) {
        assert.equal(t(n), n, `${lang} ${n}`);
        assert.equal(t(` ${n} `), ` ${n} `);
        assert.deepEqual(tr(n), [n]);
        // и как подставленное слово, и как имя подстановки, которой не передали
        assert.match(t('Игрок {name}', { name: n }), new RegExp(`(Player|Игрок) ${n}$`));
        assert.equal(t(`{${n}}`, {}), `{${n}}`);
        assert.deepEqual(tr(`{${n}}`), [`{${n}}`]);
      }
    });
});

test('ответы сервера: строки переводятся, ники не меняются, ключи и прототип целы', async () => {
  const row = JSON.parse(`{"title":"Турнир","names":${JSON.stringify(NAMES)},"by":{"__proto__":"Турнир","x":"Турнир"},"n":5,"none":null}`);
  const api = localizeApi({ get: async () => row, fail: async () => { throw new Error('constructor'); } });
  const r = await api.get();
  assert.equal(r.title, 'Tournament');
  assert.deepEqual(r.names, NAMES);
  assert.equal(Object.getPrototypeOf(r.by), Object.prototype);
  assert.deepEqual(Object.entries(r.by), [['__proto__', 'Tournament'], ['x', 'Tournament']]);
  assert.equal(r.n, 5);
  assert.equal(r.none, null);
  await assert.rejects(api.fail(), { message: 'constructor' });
});
