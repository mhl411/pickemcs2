// Собирает каталог сообщений: первые аргументы tt()/tr() + русские строки демо-сида (api.demo.ts).
const ts = require('typescript');
const fs = require('fs');
const path = require('path');
const CYR = /[А-Яа-яЁё]/;
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const files = walk('src').filter((f) => /\.(ts|tsx)$/.test(f) && !f.startsWith(path.join('src', 'i18n')));
const map = new Map();
const add = (s, f) => {
  const core = s.trim();
  if (!core || !CYR.test(core)) return;
  if (!map.has(core)) map.set(core, new Set());
  map.get(core).add(path.basename(f));
};
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  const sf = ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const demo = f.endsWith('api.demo.ts') || f.endsWith('demo-catalog.ts');
  const visit = (n) => {
    if (ts.isCallExpression(n) && ['tt', 'tr', 't'].includes(n.expression.getText(sf)) && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])) add(n.arguments[0].text, f);
    if (demo && ts.isStringLiteralLike(n)) add(n.text, f);
    ts.forEachChild(n, visit);
  };
  visit(sf);
}
const list = [...map.keys()];
const out = list.map((src, i) => ({ id: i + 1, src, files: [...map.get(src)] }));
fs.writeFileSync('scripts/i18n/catalog.json', JSON.stringify(out, null, 1));
fs.writeFileSync('scripts/i18n/catalog.txt', out.map((x) => `${x.id}\t${x.src.replace(/\n/g, '\\n')}`).join('\n') + '\n');
console.log('messages:', out.length, 'chars:', list.join('').length);
