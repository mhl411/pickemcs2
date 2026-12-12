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
      <SectionTitle kicker="Counter-Strike 2" title="Турниры / Pick’Em" right={<span className="text-sm text-mute">Швейцарка ×2 → Плей-офф → Чемпион</span>} />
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
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }} className={clsx(featured && 'md:col-span-2')}>
      <Link
        to={`/tournaments/${t.slug}`}
        className={clsx(
          'panel group relative block overflow-hidden p-5 transition hover:border-gold/60',
          featured && 'tac-corners sm:p-7',
          t.is_vip && 'border-gold/40',
        )}
      >
        <div className="grid-glow pointer-events-none absolute inset-0 opacity-40" aria-hidden />
        {featured && <div className="pointer-events-none absolute -right-20 -top-20 h-72 w-72 rounded-full bg-gold/10 blur-3xl" aria-hidden />}
        <div className="relative flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap gap-2">
              {t.is_vip && <Badge className="border-gold bg-gold text-ink">VIP</Badge>}
              <Badge>{dateShort(t.starts_at)}</Badge>
              {t.location && <Badge>{t.location}</Badge>}
            </div>
            <h3 className={clsx('mt-3 font-display leading-none text-white', featured ? 'text-3xl sm:text-5xl' : 'text-2xl')}>{t.name}</h3>
            <div className="mt-3 flex flex-wrap gap-2 font-mono text-[10px] font-bold uppercase tracking-widest text-mute">
              <span className="rounded border border-line px-1.5 py-0.5">Stage 1: Opening</span>
              <span className="rounded border border-line px-1.5 py-0.5">Stage 2: Elimination</span>
              <span className="rounded border border-line px-1.5 py-0.5">Stage 3: Playoffs</span>
            </div>
          </div>
          <div className="text-right">
            <div className="label">Базовый фонд</div>
            <div className="font-display text-2xl text-gold">{money(t.base_prize_cents)}</div>
            {t.status !== 'finished' && (
              <div className="mt-2">
                <LockTimer lockAt={t.starts_at} compact />
              </div>
            )}
          </div>
        </div>
        <div className="relative mt-5 flex items-center justify-between text-sm">
          <span className="text-mute">{t.status === 'finished' ? 'Итоги и призы' : 'Собрать сетку'}</span>
          <span className="font-bold text-gold transition group-hover:translate-x-1">→</span>
        </div>
      </Link>
    </motion.div>
  );
}
