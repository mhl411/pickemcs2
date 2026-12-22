import { Link } from 'react-router-dom';
import { useMemo, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Button, Field, Loader, Modal, Panel, SectionTitle } from '../components/ui';
import { TeamLogo } from '../components/TeamLogo';
import { localLogo, localLogoCount } from '../lib/team-logos';
import clsx from 'clsx';
import { REGIONS } from '../lib/constants';
import { ask } from '../lib/format';
import type { Region, Team } from '../lib/types';
import { t as tt } from '../i18n';

const blank: Partial<Team> = { name: '', tag: '', region: 'EU', color: '#F59E0B', logo_url: '' };

export function AdminTeams() {
  const { toast, fail } = useApp();
  const teams = useAsync(() => api.listTeams(), []);
  const [edit, setEdit] = useState<Partial<Team> | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  // поле рейтинга появляется, когда база знает колонку (миграция 0020)
  const hasRank = !!teams.data?.some((t) => t.world_rank !== undefined);

  const list = useMemo(
    () => (teams.data ?? []).filter((t) => !q || `${t.name} ${t.tag} ${t.region}`.toLowerCase().includes(q.toLowerCase())),
    [teams.data, q],
  );

  const save = async () => {
    if (!edit) return;
    setBusy(true);
    try {
      await api.admin.saveTeam({ ...edit, tag: edit.tag?.toUpperCase().trim(), name: edit.name?.trim(), logo_url: edit.logo_url?.trim() || null });
      toast(tt('Команда сохранена'), 'success');
      setEdit(null);
      await teams.reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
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

  if (teams.loading && !teams.data) return <Loader />;

  return (
    <div className="space-y-3">
      <SectionTitle
        kicker={tt('Турниры / Pick\'Em · справочник · эмблем в проекте: {localLogoCount}', { localLogoCount })}
        title={tt('База команд')}
        right={
          <div className="flex gap-2">
            <Link to="/admin/tournaments" className="inline-flex h-10 items-center rounded-sm border border-line px-3 text-xs font-bold uppercase tracking-wider text-fog hover:border-gold/60">{tt('← К турнирам')}</Link>
            <input className="field w-56" placeholder={tt('Поиск')} value={q} onChange={(e) => setQ(e.target.value)} />
            <Button onClick={() => setEdit({ ...blank })}>{tt('+ Команда')}</Button>
          </div>
        }
      />
      <Panel className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-line text-left">
              <th className="label px-4 py-3 font-normal">{tt('Команда')}</th>
              <th className="label px-2 py-3 font-normal">{tt('Тег')}</th>
              <th className="label px-2 py-3 font-normal">{tt('Регион')}</th>
              {hasRank && <th className="label px-2 py-3 font-normal">{tt('Место в мировом рейтинге')}</th>}
              <th className="label px-2 py-3 font-normal">{tt('Логотип')}</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {list.map((t) => (
              <tr key={t.id} className="border-b border-line/50 last:border-0">
                <td className="px-4 py-2">
                  <div className="flex items-center gap-3">
                    <TeamLogo team={t} size={32} />
                    <span className="font-semibold text-white">{t.name}</span>
                  </div>
                </td>
                <td className="px-2 py-2 font-mono text-fog">{t.tag}</td>
                <td className="px-2 py-2 text-fog">{t.region}</td>
                {hasRank && <td className="num px-2 py-2 text-fog">{t.world_rank != null ? `#${t.world_rank}` : '–'}</td>}
                <td className="max-w-[200px] truncate px-2 py-2 text-xs text-mute">
                  {t.logo_url ? (t.logo_url.startsWith('data:') ? tt('загружен (демо)') : t.logo_url) : localLogo(t) ? <span className="text-emerald">{tt('файл проекта')}</span> : tt('щит с тегом')}
                </td>
                <td className="whitespace-nowrap px-4 py-2 text-right">
                  <Button size="sm" variant="ghost" onClick={() => setEdit(t)}>{tt('Изменить')}</Button>
                  <Button size="sm" variant="ghost" className="text-ruby" onClick={() => remove(t)}>{tt('Удалить')}</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? tt('Редактировать команду') : tt('Новая команда')}>
        {edit && (
          <div className="space-y-3">
            <div className="flex items-center gap-4 rounded-md border border-line bg-ink p-3">
              <TeamLogo team={{ name: edit.name || '?', tag: (edit.tag || '??').toUpperCase(), color: edit.color || '#F59E0B', logo_url: edit.logo_url || null }} size={56} />
              <div>
                <div className="font-bold text-white">{edit.name || tt('Название')}</div>
                <div className="font-mono text-xs text-mute">{(edit.tag || 'TAG').toUpperCase()}</div>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={tt('Название')}>
                <input className="field" value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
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
                  <input type="color" className="h-11 w-14 rounded-lg border border-line bg-ink" value={edit.color} onChange={(e) => setEdit({ ...edit, color: e.target.value.toUpperCase() })} />
                  <input className="field font-mono" value={edit.color} onChange={(e) => setEdit({ ...edit, color: e.target.value })} />
                </div>
              </Field>
              {hasRank && (
                <Field label={tt('Место в мировом рейтинге')} hint={tt('по HLTV; по нему стоят команды в таблице турнира')}>
                  <input
                    className="field num"
                    inputMode="numeric"
                    value={edit.world_rank ?? ''}
                    onChange={(e) => {
                      const v = e.target.value.replace(/\D/g, '').slice(0, 3);
                      setEdit({ ...edit, world_rank: Number(v) || null });
                    }}
                  />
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
                  className="field min-w-0 flex-1"
                  value={edit.logo_url?.startsWith('data:') ? tt('встроенный файл (демо)') : edit.logo_url ?? ''}
                  readOnly={!!edit.logo_url?.startsWith('data:')}
                  onChange={(e) => setEdit({ ...edit, logo_url: e.target.value })}
                  placeholder={tt('https://…/logo.svg или /logos/navi.svg')}
                />
                <label className={clsx('inline-flex h-11 shrink-0 cursor-pointer items-center rounded border border-line-2 bg-carbon-2 px-3 text-xs font-bold uppercase tracking-wider text-fog hover:border-gold/60', uploading && 'pointer-events-none opacity-50')}>
                  {uploading ? tt('Загрузка…') : tt('Файл')}
                  <input
                    type="file"
                    accept="image/svg+xml,image/png,image/webp,image/avif,image/jpeg"
                    className="sr-only"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      setUploading(true);
                      try {
                        const url = await api.admin.uploadTeamLogo(file, edit.tag || edit.name || 'team');
                        setEdit((x) => (x ? { ...x, logo_url: url } : x));
                        toast(tt('Эмблема загружена — сохраните команду'), 'success');
                      } catch (err) {
                        fail(err);
                      } finally {
                        setUploading(false);
                      }
                    }}
                  />
                </label>
                {edit.logo_url && (
                  <Button variant="ghost" size="sm" className="h-11" onClick={() => setEdit({ ...edit, logo_url: '' })}>{tt('Сбросить')}</Button>
                )}
              </div>
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={() => setEdit(null)}>{tt('Отмена')}</Button>
              <Button loading={busy} disabled={!edit.name || !edit.tag || edit.tag.length < 2} onClick={save}>{tt('Сохранить')}</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
