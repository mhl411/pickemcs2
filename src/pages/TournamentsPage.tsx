import clsx from 'clsx';
import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useAsync } from '../hooks/useAsync';
import { Badge, Empty, Loader, SectionTitle } from '../components/ui';
import { LockTimer } from '../components/LockTimer';
import { dateShort, money } from '../lib/format';
import type { Tournament } from '../lib/types';

export function TournamentsPage() {
  const list = useAsync(() => api.listTournaments(), []);
  if (list.loading && !list.data) return <Loader />;
  const items = (list.data ?? []).filter((t) => t.status !== 'draft');
  const active = items.filter((t) => t.status !== 'finished');
  const done = items.filter((t) => t.status === 'finished');

  return (
    <div className="space-y-8">
      <SectionTitle kicker="Counter-Strike 2 · Major" title="Турниры / Pick’Em" right={<span className="text-sm text-mute">Opening → Elimination → Playoffs → Major Champion</span>} />
      {!items.length && <Empty title="Пока нет турниров">Администратор скоро опубликует ближайший турнир.</Empty>}
      {active.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          {active.map((t, i) => (
            <Card key={t.id} t={t} i={i} featured={i === 0} />
          ))}
        </div>
      )}
      {done.length > 0 && (
        <div>
          <div className="label mb-3">Завершённые</div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {done.map((t, i) => (
              <Card key={t.id} t={t} i={i} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Card({ t, i, featured }: { t: Tournament; i: number; featured?: boolean }) {
  const stages = ['Stage 1: Opening', 'Stage 2: Elimination', 'Stage 3: Playoffs'];
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }} className={clsx(featured && 'md:col-span-2')}>
      <Link
        to={`/tournaments/${t.slug}`}
        className={clsx('panel group block overflow-hidden transition hover:border-line-2', featured && 'tac-corners grid-glow', t.is_vip && 'border-gold/40')}
      >
        <div className={clsx('flex flex-wrap items-start gap-4 p-5', featured && 'sm:p-7')}>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-[0.2em] text-gold">CS2 Major</span>
              {t.is_vip && <Badge className="border-gold bg-gold text-ink">VIP</Badge>}
              <Badge>{dateShort(t.starts_at)}</Badge>
              {t.location && <Badge>{t.location}</Badge>}
            </div>
            <h3 className={clsx('mt-3 font-display leading-[0.95] text-white', featured ? 'text-4xl sm:text-6xl' : 'text-3xl')}>{t.name}</h3>
          </div>
          <div className="text-right">
            <div className="label">Вклад VIP · RTP</div>
            <div className="num text-2xl font-bold text-gold">
              {money(t.vip_entry_contribution_cents)} · {t.rtp_bps / 100}%
            </div>
            {t.status !== 'finished' && (
              <div className="mt-2">
                <LockTimer lockAt={t.starts_at} compact />
              </div>
            )}
          </div>
        </div>
        <div className="grid grid-cols-3 border-t border-line text-[11px]">
          {stages.map((s, k) => (
            <div key={s} className={clsx('px-3 py-2.5 sm:px-5', k > 0 && 'border-l border-line')}>
              <div className="font-bold uppercase tracking-[0.12em] text-mute">Stage {k + 1}</div>
              <div className="truncate font-display text-sm text-fog">{s.replace(/^Stage \d: /, '')}</div>
            </div>
          ))}
        </div>
        <div className="flex items-center justify-between border-t border-line bg-ink/40 px-5 py-3 text-sm">
          <span className="text-mute">{t.status === 'finished' ? 'Итоги и призы' : 'Собрать Pick’Em'}</span>
          <span className="font-display text-gold transition group-hover:translate-x-1">Открыть →</span>
        </div>
      </Link>
    </motion.div>
  );
}
