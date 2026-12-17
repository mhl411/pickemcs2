// Продакшн-сборка статики в /docs: реальные URL /{язык}/…, пререндер мета-тегов, sitemap.xml, robots.txt, 404.html.
// Домен: SITE_URL (по умолчанию GitHub Pages репозитория). Пример: SITE_URL=https://pickem.gg npm run build:docs
import { execSync } from 'node:child_process';
import fs from 'node:fs';

const site = (process.env.SITE_URL || 'https://mhl411.github.io/pickemcs2').replace(/\/+$/, '');
const base = new URL(site + '/').pathname;
const env = { ...process.env, SITE_URL: site, VITE_SITE_URL: site };
const run = (cmd) => execSync(cmd, { stdio: 'inherit', env });

run(`npx vite build --base ${base} --outDir docs --emptyOutDir`);
run('npx tsx scripts/seo/prerender.ts');
fs.writeFileSync('docs/.nojekyll', '');
