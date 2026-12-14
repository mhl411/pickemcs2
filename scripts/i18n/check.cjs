// Проверка словарей: каждый ключ каталога (node scripts/i18n/extract.cjs) есть во всех 4 locales/*.json,
// плейсхолдеры {x} и теги <n> совпадают. Новые строки добавляйте прямо в src/i18n/locales/*.json.
const fs = require('fs');
const cat = JSON.parse(fs.readFileSync('scripts/i18n/catalog.json', 'utf8'));
const sig = (s) => [...(s.match(/\{[\w$]+\}|<\/?\d+\/?>/g) || [])].sort().join(' ');
let bad = 0;
for (const lang of ['en', 'pt-BR', 'zh-CN', 'pl']) {
  const d = JSON.parse(fs.readFileSync(`src/i18n/locales/${lang}.json`, 'utf8'));
  const miss = cat.filter((m) => !(m.src in d));
  const wrong = cat.filter((m) => m.src in d && sig(d[m.src]) !== sig(m.src));
  for (const m of miss) console.log(`${lang} MISSING: ${m.src}`);
  for (const m of wrong) console.log(`${lang} PLACEHOLDERS: ${m.src} → ${d[m.src]}`);
  bad += miss.length + wrong.length;
  console.log(`${lang}: ${cat.length - miss.length}/${cat.length}`);
}
process.exit(bad ? 1 : 0);
