import { useEffect } from 'react';
import { useLang } from '../i18n';
import { siteUrl, URL_ROUTING } from './config';
import { applyHead, buildMeta, headTags, type SeoRoute } from './meta';
import { trackPageView } from '../analytics';

/**
 * Мета-теги текущей страницы. Обновляет только теги с data-seo (пререндер не дублируется),
 * работает после отрисовки и не трогает загрузку данных. В песочнице (MemoryRouter) — только <title>.
 */
export function useSeo(route: SeoRoute | null) {
  const { lang } = useLang();
  const key = route ? JSON.stringify(route) : '';
  useEffect(() => {
    if (!route) return;
    const site = siteUrl();
    const meta = buildMeta(route, lang, site);
    if (!URL_ROUTING) {
      document.title = meta.title;
      return;
    }
    applyHead(meta, headTags(meta, lang, site));
    trackPageView(location.pathname, meta.title, lang);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, lang]);
}
