import { Link } from 'react-router-dom';
import { useMemo, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Button, Field, Loader, Modal, Panel, SectionTitle } from '../components/ui';
import { TeamLogo } from '../components/TeamLogo';
import { REGIONS } from '../lib/constants';
import { ask } from '../lib/format';
import type { Region, Team } from '../lib/types';

const blank: Partial<Team> = { name: '', tag: '', region: 'EU', color: '#F59E0B', logo_url: '' };

export function AdminTeams() {
  const { toast, fail } = useApp();
  const teams = useAsync(() => api.listTeams(), []);
  const [edit, setEdit] = useState<Partial<Team> | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);

  const list = useMemo(
    () => (teams.data ?? []).filter((t) => !q || `${t.name} ${t.tag} ${t.region}`.toLowerCase().includes(q.toLowerCase())),
    [teams.data, q],
  );

  const save = async () => {
    if (!edit) return;
    setBusy(true);
    try {
      await api.admin.saveTeam({ ...edit, tag: edit.tag?.toUpperCase().trim(), name: edit.name?.trim(), logo_url: edit.logo_url?.trim() || null });
      toast('Команда сохранена', 'success');
      setEdit(null);
      await teams.reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (t: Team) => {
    if (!ask(`Удалить ${t.name}?`)) return;
    try {
      await api.admin.deleteTeam(t.id);
      toast('Команда удалена', 'success');
      await teams.reload();
    } catch (e) {
      fail(e);
    }
  };

  if (teams.loading && !teams.data) return <Loader />;

  return (
    <div className="space-y-3">
      <SectionTitle
        kicker="Турниры / Pick'Em · справочник"
        title="База команд"
        right={
          <div className="flex gap-2">
            <Link to="/admin/tournaments" className="inline-flex h-10 items-center rounded-sm border border-line px-3 text-xs font-bold uppercase tracking-wider text-fog hover:border-gold/60">
              ← К турнирам
            </Link>
            <input className="field w-56" placeholder="Поиск" value={q} onChange={(e) => setQ(e.target.value)} />
            <Button onClick={() => setEdit({ ...blank })}>+ Команда</Button>
          </div>
        }
      />
      <Panel className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-line text-left">
              <th className="label px-4 py-3 font-normal">Команда</th>
              <th className="label px-2 py-3 font-normal">Тег</th>
              <th className="label px-2 py-3 font-normal">Регион</th>
              <th className="label px-2 py-3 font-normal">Логотип</th>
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
                <td className="max-w-[200px] truncate px-2 py-2 text-xs text-mute">{t.logo_url || 'генерируется'}</td>
                <td className="whitespace-nowrap px-4 py-2 text-right">
                  <Button size="sm" variant="ghost" onClick={() => setEdit(t)}>
                    Изменить
                  </Button>
                  <Button size="sm" variant="ghost" className="text-ruby" onClick={() => remove(t)}>
                    Удалить
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Редактировать команду' : 'Новая команда'}>
        {edit && (
          <div className="space-y-3">
            <div className="flex items-center gap-4 rounded-md border border-line bg-ink p-3">
              <TeamLogo team={{ name: edit.name || '?', tag: (edit.tag || '??').toUpperCase(), color: edit.color || '#F59E0B', logo_url: edit.logo_url || null }} size={56} />
              <div>
                <div className="font-bold text-white">{edit.name || 'Название'}</div>
                <div className="font-mono text-xs text-mute">{(edit.tag || 'TAG').toUpperCase()}</div>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Название">
                <input className="field" value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
              </Field>
              <Field label="Короткий тег" hint="2–6 символов A-Z/0-9">
                <input className="field font-mono uppercase" maxLength={6} value={edit.tag ?? ''} onChange={(e) => setEdit({ ...edit, tag: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} />
              </Field>
              <Field label="Регион">
                <select className="field" value={edit.region} onChange={(e) => setEdit({ ...edit, region: e.target.value as Region })}>
                  {REGIONS.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </Field>
              <Field label="Цвет">
                <div className="flex gap-2">
                  <input type="color" className="h-11 w-14 rounded-lg border border-line bg-ink" value={edit.color} onChange={(e) => setEdit({ ...edit, color: e.target.value.toUpperCase() })} />
                  <input className="field font-mono" value={edit.color} onChange={(e) => setEdit({ ...edit, color: e.target.value })} />
                </div>
              </Field>
            </div>
            <Field label="URL логотипа" hint="Необязательно. Без него рисуется эмблема из тега и цвета.">
              <input className="field" value={edit.logo_url ?? ''} onChange={(e) => setEdit({ ...edit, logo_url: e.target.value })} placeholder="https://…/logo.svg" />
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={() => setEdit(null)}>
                Отмена
              </Button>
              <Button loading={busy} disabled={!edit.name || !edit.tag || edit.tag.length < 2} onClick={save}>
                Сохранить
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
