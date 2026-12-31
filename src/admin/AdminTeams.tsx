import { Link } from 'react-router-dom';
import { useMemo, useState } from 'react';
import { rawApi as api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Button, Field, LoadError, Loader, Modal, Panel, SectionTitle } from '../components/ui';
import { TeamLogo } from '../components/TeamLogo';
import { localLogo, localLogoCount } from '../lib/team-logos';
import clsx from 'clsx';
import { REGIONS } from '../lib/constants';
import { ERROR_TEXT, errorText } from '../lib/errors';
import { ask, dateShort, dateTime } from '../lib/format';
import { LOGO_ACCEPT, LOGO_MAX_BYTES } from '../lib/upload';
import type { Region, Team } from '../lib/types';
import { changes } from './tournaments/logic';
import { t as tt } from '../i18n';

const blank: Partial<Team> = { name: '', tag: '', region: 'EU', color: '#F59E0B', logo_url: '' };
/** Те же типы, что проверяет checkLogo и принимает хранилище */
const COLOR = /^#[0-9a-f]{6}$/i;
/** Другие адреса база не примет (teams_logo_url_check) */
const LOGO_URL = /^(https:\/\/|\/|\.\/|data:image\/)/;

export function AdminTeams() {
  const { toast, fail } = useApp();
  const teams = useAsync(() => api.listTeams(), []);
  const [edit, setEdit] = useState<Partial<Team> | null>(null);
  /** какой команда была при открытии окна: по ней видно, есть ли что терять */
  const [orig, setOrig] = useState<Partial<Team>>(blank);
  const [logoError, setLogoError] = useState<unknown>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [checking, setChecking] = useState(false);
  // рейтинг Valve появляется, когда база знает его колонки (миграция 0021)
  const hasRank = !!teams.data?.some((t) => t.vrs_name !== undefined);
  const ranking = useAsync(() => api.admin.syncRanking(), []);
  const rk = ranking.data;

  const list = useMemo(
    () => (teams.data ?? []).filter((t) => !q || `${t.name} ${t.tag} ${t.region}`.toLowerCase().includes(q.toLowerCase())),
    [teams.data, q],
  );

  const openForm = (t: Partial<Team>) => {
    setOrig(t);
    setEdit(t);
    setLogoError(null);
  };

  const upload = async (file: File, team: Partial<Team>) => {
    setUploading(true);
    setLogoError(null);
    try {
      const url = await api.admin.uploadTeamLogo(file, team.tag || team.name || 'team');
      // пока файл грузился, окно могли закрыть и открыть другую команду
      setEdit((x) => (x && x.id === team.id ? { ...x, logo_url: url } : x));
      toast(tt('Эмблема загружена — сохраните команду'), 'success');
    } catch (e) {
      setLogoError(e);
    } finally {
      setUploading(false);
    }
  };

  /** То, что правит человек: место, состав и дату рейтинга заполняет база */
  const own = (t: Partial<Team>): Partial<Team> => ({
    name: t.name?.trim(), tag: t.tag?.toUpperCase().trim(), region: t.region, color: t.color?.toUpperCase(), logo_url: t.logo_url?.trim() || null,
    ...(hasRank ? { vrs_name: t.vrs_name?.trim() || null } : {}),
  });
  /** у готовой команды — только изменённое: остальное могли поменять в другой вкладке */
  const patch = !edit ? {} : edit.id ? changes(own(orig), own(edit)) : own(edit);
  const same = JSON.stringify(edit) === JSON.stringify(orig);

  const save = async () => {
    if (!edit) return;
    setBusy(true);
    try {
      await api.admin.saveTeam(edit.id ? { id: edit.id, ...patch } : patch);
      toast(tt('Команда сохранена'), 'success');
      setEdit(null);
      await Promise.all([teams.reload(), ranking.reload()]);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const check = async () => {
    setChecking(true);
    try {
      let s = await api.admin.syncRanking(true);
      // ответ GitHub приходит в базу через несколько секунд: спрашиваем, пока загрузка не закончится
      for (let i = 0; i < 15 && s.phase !== 'idle'; i++) {
        await new Promise((r) => setTimeout(r, 2500));
        s = await api.admin.syncRanking();
      }
      ranking.setData(s);
      if (s.phase !== 'idle') toast(tt('GitHub ещё не ответил. Загрузка закончится сама, обновите страницу позже'));
      else if (!s.error) toast(tt('Рейтинг проверен'), 'success');
      await teams.reload();
    } catch (e) {
      fail(e);
    } finally {
      setChecking(false);
    }
  };

  const remove = async (t: Team) => {
    if (!ask(tt('Удалить {name}?', { name: t.name }))) return;
    try {
      await api.admin.deleteTeam(t.id);
      toast(tt('Команда удалена'), 'success');
      await teams.reload();
    } catch (e) {
      fail(e);
    }
  };

  const badLogo = !!edit?.logo_url?.trim() && !LOGO_URL.test(edit.logo_url.trim());

  if (!teams.data) return teams.error ? <LoadError error={teams.error} retry={teams.reload} title={tt('Команды не загрузились')} /> : <Loader />;

  return (
    <div className="space-y-3">
      <SectionTitle
        kicker={tt('Турниры / Pick\'Em · справочник · эмблем в проекте: {localLogoCount}', { localLogoCount })}
        title={tt('База команд')}
        right={
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            <Link to="/admin/tournaments" className="inline-flex h-10 items-center rounded-sm border border-line px-3 text-xs font-bold uppercase tracking-wider text-fog hover:border-gold/60">{tt('← К турнирам')}</Link>
            <input className="field min-w-0 flex-1 sm:w-56 sm:flex-none" placeholder={tt('Поиск')} value={q} onChange={(e) => setQ(e.target.value)} />
            <Button onClick={() => openForm(blank)}>{tt('+ Команда')}</Button>
          </div>
        }
      />
      {hasRank && rk && (
        <Panel className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3">
          <div className="min-w-0 max-w-[75ch] flex-1 basis-80 space-y-1 text-sm text-fog">
            <p className="font-semibold text-white">{rk.file_date ? tt('Рейтинг Valve, {date}', { date: dateShort(`${rk.file_date}T12:00:00`) }) : tt('Рейтинг Valve ещё не загружен')}</p>
            <p>
              {rk.auto ? tt('База проверяет его сама каждые 6 часов.') : tt('Проверка по расписанию выключена: включите в Supabase расширения pg_cron и pg_net.')}{' '}
              {rk.checked_at && tt('Последняя проверка: {time}.', { time: dateTime(rk.checked_at) })}
            </p>
            {rk.error && <p role="alert" className="text-red-300">{tt('Последняя загрузка не удалась ({error}). Показаны прошлые данные, повтор через час.', { error: ERROR_TEXT[rk.error] ?? rk.error })}</p>}
            {rk.missing.length > 0 && <p className="text-mute">{tt('Нет в рейтинге: {names}', { names: rk.missing.join(', ') })}</p>}
          </div>
          <Button variant="outline" loading={checking} onClick={check}>{tt('Проверить сейчас')}</Button>
        </Panel>
      )}
      <Panel className="overflow-x-auto">
        <table className="w-full text-sm md:min-w-[640px]">
          <thead>
            <tr className="border-b border-line text-left">
              <th className="label px-4 py-3 font-normal">{tt('Команда')}</th>
              <th className="label hidden px-2 py-3 font-normal md:table-cell">{tt('Тег')}</th>
              <th className="label hidden px-2 py-3 font-normal md:table-cell">{tt('Регион')}</th>
              {hasRank && <th className="label px-2 py-3 font-normal">{tt('Место в рейтинге Valve')}</th>}
              <th className="label hidden px-2 py-3 font-normal md:table-cell">{tt('Логотип')}</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {list.map((t) => (
              <tr key={t.id} className="border-b border-line/50 last:border-0">
                <td className="px-3 py-2 sm:px-4">
                  <div className="flex items-center gap-3">
                    <TeamLogo team={t} size={32} />
                    <span className="min-w-0">
                      <span className="block font-semibold text-white">{t.name}</span>
                      <span className="block font-mono text-xs text-fog md:hidden">{t.tag} · {t.region}</span>
                      {!!t.roster?.length && <span className="block text-xs text-mute">{t.roster.join(', ')}</span>}
                    </span>
                  </div>
                </td>
                <td className="hidden px-2 py-2 font-mono text-fog md:table-cell">{t.tag}</td>
                <td className="hidden px-2 py-2 text-fog md:table-cell">{t.region}</td>
                {hasRank && <td className="num px-2 py-2 text-fog">{t.rank_date && t.world_rank != null ? `#${t.world_rank}` : '–'}</td>}
                <td className="hidden max-w-[200px] truncate px-2 py-2 text-xs text-mute md:table-cell">
                  {t.logo_url ? (t.logo_url.startsWith('data:') ? tt('загружен (демо)') : t.logo_url) : localLogo(t) ? <span className="text-emerald">{tt('файл проекта')}</span> : tt('щит с тегом')}
                </td>
                <td className="px-2 py-2 text-right sm:whitespace-nowrap sm:px-4">
                  <Button size="sm" variant="ghost" onClick={() => openForm(t)}>{tt('Изменить')}</Button>
                  <Button size="sm" variant="ghost" className="text-red-300" onClick={() => remove(t)}>{tt('Удалить')}</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!list.length && <p className="px-4 py-6 text-center text-sm text-mute">{q ? tt('Таких команд нет') : tt('Команд пока нет')}</p>}
      </Panel>

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? tt('Редактировать команду') : tt('Новая команда')} dirty={!same}>
        {edit && (
          <div className="space-y-3">
            <div className="flex items-center gap-4 rounded-md border border-line bg-ink p-3">
              <TeamLogo team={{ name: edit.name || '?', tag: (edit.tag || '??').toUpperCase(), color: COLOR.test(edit.color ?? '') ? edit.color! : '#F59E0B', logo_url: edit.logo_url || null }} size={56} />
              <div>
                <div className="font-bold text-white">{edit.name || tt('Название')}</div>
                <div className="font-mono text-xs text-mute">{(edit.tag || 'TAG').toUpperCase()}</div>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={tt('Название')}>
                <input className="field" maxLength={40} value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
              </Field>
              <Field label={tt('Короткий тег')} hint={tt('2–6 символов A-Z/0-9')}>
                <input className="field font-mono uppercase" maxLength={6} value={edit.tag ?? ''} onChange={(e) => setEdit({ ...edit, tag: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} />
              </Field>
              <Field label={tt('Регион')}>
                <select className="field" value={edit.region} onChange={(e) => setEdit({ ...edit, region: e.target.value as Region })}>
                  {REGIONS.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </Field>
              <Field label={tt('Цвет')}>
                <div className="flex gap-2">
                  <input type="color" className="h-11 w-14 rounded-lg border border-line bg-ink" value={COLOR.test(edit.color ?? '') ? edit.color : '#F59E0B'} onChange={(e) => setEdit({ ...edit, color: e.target.value.toUpperCase() })} aria-label={tt('Выбрать цвет')} />
                  <input className={clsx('field min-w-0 font-mono', !COLOR.test(edit.color ?? '') && 'border-ruby/70')} maxLength={7} value={edit.color ?? ''} aria-invalid={!COLOR.test(edit.color ?? '')} onChange={(e) => setEdit({ ...edit, color: e.target.value.trim() })} aria-label={tt('Цвет')} />
                </div>
                {!COLOR.test(edit.color ?? '') && <span className="mt-1 block text-xs text-red-300">{tt('Цвет — решётка и 6 знаков, например #F59E0B')}</span>}
              </Field>
              {hasRank && (
                <Field
                  label={tt('Название в рейтинге Valve')}
                  hint={edit.world_rank != null ? tt('Сейчас: #{rank}. Пусто — поиск по нашему названию.', { rank: edit.world_rank }) : tt('Пусто — поиск по нашему названию.')}
                >
                  <input className="field" list="valve-names" maxLength={60} value={edit.vrs_name ?? ''} onChange={(e) => setEdit({ ...edit, vrs_name: e.target.value })} />
                  <datalist id="valve-names">{rk?.names.map((n) => <option key={n} value={n} />)}</datalist>
                </Field>
              )}
            </div>
            <Field
              label={tt('Эмблема: путь или URL')}
              hint={
                edit.logo_url
                  ? tt('Задана вручную — имеет приоритет над файлом проекта.')
                  : edit.tag && localLogo({ tag: edit.tag, name: edit.name ?? '' })
                    ? tt('Используется файл проекта src/assets/team-logos ({toLowerCase}).', { toLowerCase: edit.tag.toLowerCase() })
                    : tt('Пусто — берётся файл проекта по тегу/названию, иначе щит с тегом.')
              }
            >
              <div className="flex gap-2">
                <input
                  className={clsx('field min-w-0 flex-1', badLogo && 'border-ruby/70')}
                  aria-invalid={badLogo}
                  value={edit.logo_url?.startsWith('data:') ? tt('встроенный файл (демо)') : edit.logo_url ?? ''}
                  readOnly={!!edit.logo_url?.startsWith('data:')}
                  onChange={(e) => setEdit({ ...edit, logo_url: e.target.value })}
                  placeholder={tt('https://…/logo.svg или /logos/navi.svg')}
                />
                <label className={clsx('inline-flex h-11 shrink-0 cursor-pointer items-center rounded border border-line-2 bg-carbon-2 px-3 text-xs font-bold uppercase tracking-wider text-fog hover:border-gold/60', uploading && 'pointer-events-none opacity-50')}>
                  {uploading ? tt('Загружаем…') : tt('Файл')}
                  <input
                    type="file"
                    accept={LOGO_ACCEPT}
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) void upload(file, edit);
                    }}
                  />
                </label>
                {edit.logo_url && (
                  <Button variant="ghost" size="sm" className="h-11" onClick={() => setEdit({ ...edit, logo_url: '' })}>{tt('Сбросить')}</Button>
                )}
              </div>
              {logoError ? (
                <span role="alert" className="mt-1 block text-xs text-red-300">{errorText(logoError, true)}</span>
              ) : badLogo ? (
                <span className="mt-1 block text-xs text-red-300">{tt('Адрес должен начинаться с https:// или с /')}</span>
              ) : (
                <span className="mt-1 block text-xs text-mute">{tt('Файл: SVG, PNG, WebP, AVIF или JPEG до {n} КБ.', { n: Math.round(LOGO_MAX_BYTES / 1024) })}</span>
              )}
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={() => (same || ask(tt('Закрыть без сохранения? Введённое пропадёт.'))) && setEdit(null)}>{tt('Отмена')}</Button>
              <Button loading={busy} disabled={uploading || badLogo || !Object.keys(patch).length || (edit.name?.trim().length ?? 0) < 2 || (edit.tag?.length ?? 0) < 2 || !COLOR.test(edit.color ?? '')} onClick={save}>{tt('Сохранить')}</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
