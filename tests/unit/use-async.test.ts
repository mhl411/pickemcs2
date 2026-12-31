/**
 * Загрузчик данных страниц: чужой или запоздавший ответ не должен попасть на новый экран.
 * Запуск: node --import tsx --test tests/unit/use-async.test.ts
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { page } from './page';
import { useAsync } from '../../src/hooks/useAsync';

const tick = () => new Promise((r) => setImmediate(r));
/** Страница, которая загружает данные по id; ответы сервера отдаёт сам тест */
const open = (id: string) => {
  const asked: { id: string; answer: (x: string) => void; fail: (e: Error) => void }[] = [];
  const view = page((p: { id: string }) => useAsync(() => new Promise<string>((answer, fail) => asked.push({ id: p.id, answer, fail })), [p.id]), { id });
  return { asked, view };
};

test('reload с прежнего экрана не отменяет загрузку нового', async () => {
  const { asked, view } = open('a');
  const first = view();
  asked[0].answer('A');
  await tick();
  assert.equal(view().data, 'A');

  // сохранили на экране «a», перешли на «b», и только тогда пришёл ответ на сохранение
  assert.deepEqual([view({ id: 'b' }).data, view().loading], [undefined, true]);
  void first.reload();
  assert.deepEqual(asked.map((x) => x.id), ['a', 'b'], 'прежний экран больше ничего не спрашивает');
  asked[1].answer('B');
  await tick();
  assert.deepEqual([view().data, view().loading], ['B', false]);
});

test('поздний ответ прежнего экрана не показывается, ошибка не стирает данные', async () => {
  const { asked, view } = open('a');
  view();
  view({ id: 'b' });
  asked[1].answer('B');
  asked[0].answer('A');
  await tick();
  assert.equal(view().data, 'B');

  void view().reload();
  asked[2].fail(new Error('нет связи'));
  await tick();
  assert.deepEqual([view().data, (view().error as Error).message, view().loading], ['B', 'нет связи', false]);

  // два обновления подряд: на экране последнее, в каком бы порядке ни ответил сервер
  void view().reload();
  void view().reload();
  asked[4].answer('B2');
  asked[3].answer('B1');
  await tick();
  assert.deepEqual([view().data, view().error], ['B2', null]);
});
