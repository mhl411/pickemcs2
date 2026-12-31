import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { withSecurityMeta } from './scripts/seo/csp.ts';
import { findSecrets } from './scripts/secrets.ts';

/**
 * Политика безопасности в готовых страницах и защита от публикации серверного ключа.
 * Только сборка: сервер разработки сам вставляет встроенные скрипты и стили.
 */
function pageSecurity(): Plugin {
  let env: Record<string, unknown> = {};
  return {
    name: 'page-security',
    apply: 'build',
    configResolved(config) {
      env = config.env;
      for (const [k, v] of Object.entries(env)) {
        const found = findSecrets(String(v));
        if (found.length) throw new Error(`${k} — это секрет (${found.join('; ')}), а всё из VITE_* видно в коде сайта. Нужен открытый ключ: anon или sb_publishable_…`);
      }
    },
    transformIndexHtml: {
      order: 'post',
      // сборка для песочниц (iframe без своего адреса): там 'self' не совпадает ни с чем
      handler: (html) => (env.VITE_ROUTER === 'memory' ? html : withSecurityMeta(html, env)),
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), pageSecurity()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          motion: ['framer-motion'],
        },
      },
    },
  },
});
