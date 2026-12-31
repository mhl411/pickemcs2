import { Button, SectionTitle, Panel } from '../components/ui';
import { openWelcome, useGuideChapters } from '../components/guide';
import { t as tt, tr } from '../i18n';

/** Зеркало вкладки «Как играть»: предпросмотр всех глав и приветствия. Цифры в тексте берутся из базы (тарифы, стаж, сезон). */
export function AdminGuide() {
  const chapters = useGuideChapters();
  return (
    <div className="space-y-3">
      <SectionTitle
        kicker={tt('Как играть · предпросмотр')}
        title={tt('Гид и приветствие')}
        right={
          <Button size="sm" variant="outline" className="h-10" onClick={openWelcome}>{tt('Открыть приветствие')}</Button>
        }
      />
      <p className="text-sm text-mute">{tt('Цена подписки, бонусы стажа, фонд сезона и приз за 1-е место подставляются из настроек «Клубная подписка» и «Сезонный рейтинг» — меняйте их там. Приветствие показывается при входе, пока игрок не отметит «Больше не показывать».')}</p>
      <div className="grid gap-3 lg:grid-cols-2">
        {chapters.map((c, i) => (
          <Panel key={c.id} className="p-4 text-sm leading-relaxed text-fog">
            <div className="label mb-1 text-gold">{tr('Глава {v}', { v: i + 1 })}</div>
            <h3 className="mb-2 font-display text-lg text-white">{c.title}</h3>
            {c.body}
          </Panel>
        ))}
      </div>
    </div>
  );
}
