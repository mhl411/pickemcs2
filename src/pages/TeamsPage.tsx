import clsx from 'clsx';
import { motion } from 'framer-motion';
import { useMemo, useState } from 'react';
import { api } from '../lib/api';
import { useAsync } from '../hooks/useAsync';
import { Loader, SectionTitle, Tabs } from '../components/ui';
import { TeamLogo } from '../components/TeamLogo';
import { REGIONS } from '../lib/constants';

export function TeamsPage() {
  const teams = useAsync(() => api.listTeams(), []);
  const [region, setRegion] = useState<string>('ALL');
  const [q, setQ] = useState('');

  const list = useMemo(
    () =>
      (teams.data ?? []).filter(
        (t) => (region === 'ALL' || t.region === region) && (!q || `${t.name} ${t.tag}`.toLowerCase().includes(q.toLowerCase())),
      ),
    [teams.data, region, q],
  );

  if (teams.loading && !teams.data) return <Loader />;

  return (
    <div className="space-y-5">
      <SectionTitle kicker="Teams database" title="Команды и база" right={<span className="font-mono text-sm text-mute">{teams.data?.length ?? 0} команд</span>} />
      <div className="flex flex-wrap items-center gap-3">
        <Tabs
          value={region}
          onChange={setRegion}
          items={[{ key: 'ALL', label: 'Все' }, ...REGIONS.map((r) => ({ key: r, label: r }))]}
          className="flex-1"
        />
        <input className="field sm:w-64" placeholder="Поиск по названию или тегу" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
        {list.map((t, i) => (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: Math.min(i, 18) * 0.02 }}
            className={clsx('relative overflow-hidden rounded-2xl border border-line bg-carbon p-4 text-center')}
          >
            <div className="absolute inset-x-0 top-0 h-0.5" style={{ background: t.color }} />
            <TeamLogo team={t} size={64} className="mx-auto" />
            <div className="mt-2 truncate font-bold text-white">{t.name}</div>
            <div className="mt-1 font-mono text-[11px] tracking-widest text-mute">
              {t.tag} · {t.region}
            </div>
          </motion.div>
        ))}
      </div>
    </div>
  );
}
