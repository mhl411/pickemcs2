// Продакшн-сборка статики в /docs: реальные URL /{язык}/…, пререндер мета-тегов, sitemap.xml, robots.txt, 404.html.
// Домен: SITE_URL (по умолчанию ezpick.pro). Пример: SITE_URL=https://pickem.gg npm run build:docs
import { execSync } from 'node:child_process';
import fs from 'node:fs';

const site = (process.env.SITE_URL || 'https://ezpick.pro').replace(/\/+$/, '');
const base = new URL(site + '/').pathname;
// .env (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY и т.п.) — чтобы пререндер видел ту же базу, что и сайт
const dotenv = fs.existsSync('.env')
  ? Object.fromEntries(
      fs.readFileSync('.env', 'utf8').split(/\r?\n/)
        .map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)).filter(Boolean)
        .map((m) => [m[1], m[2].replace(/^["']|["']$/g, '')]),
    )
  : {};
const env = { ...dotenv, ...process.env, SITE_URL: site, VITE_SITE_URL: site };
const run = (cmd) => execSync(cmd, { stdio: 'inherit', env });

run(`npx vite build --base ${base} --outDir docs --emptyOutDir`);
run('npx tsx scripts/seo/prerender.ts');
fs.writeFileSync('docs/.nojekyll', '');
