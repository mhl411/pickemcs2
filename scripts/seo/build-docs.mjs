// Продакшн-сборка статики в /docs: реальные URL /{язык}/…, пререндер мета-тегов, sitemap.xml, robots.txt, 404.html.
// Домен: SITE_URL (по умолчанию ezpick.pro). Папка: OUT_DIR (по умолчанию docs) — для пробной сборки, не задевая сайт.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { loadEnv } from 'vite';

// те же файлы .env*, что читает Vite, и поверх них переменные окружения — чтобы пререндер видел ту же базу, что и сайт
const env = loadEnv('production', process.cwd(), '');
const site = (env.SITE_URL || 'https://ezpick.pro').replace(/\/+$/, '');
const out = env.OUT_DIR || 'docs';
if (out === 'docs' && !(env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY)) {
  console.error('Нет VITE_SUPABASE_URL или VITE_SUPABASE_ANON_KEY: в docs/ попала бы демо-версия вместо сайта.\nСоздайте .env по образцу .env.example. Демо-версию можно собрать в другую папку: OUT_DIR=demo');
  process.exit(1);
}
Object.assign(env, { SITE_URL: site, VITE_SITE_URL: site, OUT_DIR: out });
const run = (cmd) => execSync(cmd, { stdio: 'inherit', env });

run(`npx vite build --base ${new URL(site + '/').pathname} --outDir "${out}" --emptyOutDir`);
run('npx tsx scripts/seo/prerender.ts');
fs.writeFileSync(`${out}/.nojekyll`, '');
