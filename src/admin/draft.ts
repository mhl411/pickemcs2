import { useEffect, useId, useState } from 'react';
import { ask } from '../lib/format';
import { t as tt } from '../i18n';
import { changes, rebase } from './tournaments/logic';

/** Формы на экране, в которых есть несохранённое */
const unsaved = new Set<string>();
export function useUnsaved(dirty: boolean) {
  const id = useId();
  useEffect(() => {
    if (!dirty) return;
    unsaved.add(id);
    return () => void unsaved.delete(id);
  }, [dirty, id]);
}
/** Можно ли убрать форму с экрана: набранное пропадёт, поэтому сначала вопрос. Вызывать перед сменой вкладки, записи и раздела */
export const mayLeave = () => !unsaved.size || ask(tt('Закрыть без сохранения? Введённое пропадёт.'));

/**
 * Черновик строки: [значения, правка полей, отличия от сервера, есть ли что терять].
 * Когда на сервере поменялось содержимое, набранное остаётся в тех полях, которых это не коснулось.
 * На сохранение идут только отличия: вкладка, открытая раньше, не должна вернуть старую цену или включить отключённое.
 * keep — поля, набранное в которых остаётся и тогда (длинный список одной строкой), и как узнать, что на сервере уже то же самое.
 * Пока форма сохраняется, её поля закрыты (fieldset disabled): набранное в это время ответ сервера заменил бы без слов.
 */
export function useDraft<T extends object>(row: T, keep: Partial<Record<keyof T, (mine: string, now: string) => boolean>> = {}) {
  const key = JSON.stringify(row);
  const [state, setState] = useState({ key, row, f: row });
  let cur = state;
  if (state.key !== key) {
    const { v } = rebase(state.row, changes(state.row, state.f), row, { drop: (Object.keys(row) as (keyof T)[]).filter((k) => !keep[k]) });
    for (const k in keep) if (k in v && keep[k]!(String(v[k]), String(row[k]))) delete v[k];
    cur = { key, row, f: { ...row, ...v } };
    setState(cur);
  }
  const patch = changes(row, cur.f);
  const dirty = Object.keys(patch).length > 0;
  useUnsaved(dirty);
  const set = (p: Partial<T>) => setState((s) => ({ ...s, f: { ...s.f, ...p } }));
  return [cur.f, set, patch, dirty] as const;
}

/** Ответа ещё нет: блоки страницы ждут друг друга, чтобы она не прыгала под курсором */
export const pending = (q: { data: unknown; error: unknown }) => q.data === undefined && !q.error;
