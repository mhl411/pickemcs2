// Однократный кодмод: оборачивает русские строки/шаблоны/JSX-текст в t()/tr() из src/i18n.
const ts = require('typescript');
const fs = require('fs');
const path = require('path');
const CYR = /[А-Яа-яЁё]/;
const files = process.argv.slice(2);
const manual = [];

function cleanJsxText(raw) {
  const lines = raw.split(/\r\n|\n|\r/);
  let last = 0;
  lines.forEach((l, i) => { if (/[^ \t]/.test(l)) last = i; });
  let str = '';
  lines.forEach((line, i) => {
    let s = line.replace(/\t/g, ' ');
    if (i !== 0) s = s.replace(/^[ ]+/, '');
    if (i !== lines.length - 1) s = s.replace(/[ ]+$/, '');
    if (s) { if (i !== last) s += ' '; str += s; }
  });
  return str;
}

for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  if (!CYR.test(src)) continue;
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  let usedT = false, usedTr = false;

  const isFn = (n) => ts.isFunctionLike(n) && !ts.isFunctionTypeNode(n) && !ts.isMethodSignature(n) && !ts.isCallSignatureDeclaration(n);
  function inFunction(n) { for (let p = n.parent; p; p = p.parent) if (isFn(p)) return true; return false; }
  function skipLiteral(n) {
    for (let p = n.parent; p; p = p.parent) {
      if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isLiteralTypeNode(p) || ts.isTypeNode(p)) return true;
      if (ts.isCallExpression(p) && /^console\./.test(p.expression.getText(sf))) return true;
      if (ts.isCallExpression(p) && ['tt', 'tr'].includes(p.expression.getText(sf))) return true;
    }
    const par = n.parent;
    if ((ts.isPropertyAssignment(par) || ts.isPropertyDeclaration(par) || ts.isMethodDeclaration(par)) && par.name === n) return true;
    if (ts.isElementAccessExpression(par) && par.argumentExpression === n) return true;
    if (ts.isCaseClause(par)) return true;
    if (ts.isBinaryExpression(par) && /^(===|!==|==|!=)$/.test(par.operatorToken.getText(sf))) return true;
    return false;
  }
  const lit = (s) => "'" + s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n') + "'";

  function nameFor(expr, taken, code) {
    let base = 'v';
    let e = expr;
    while (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e)) e = e.expression;
    if (ts.isIdentifier(e)) base = e.text;
    else if (ts.isPropertyAccessExpression(e)) base = e.name.text;
    else if (ts.isCallExpression(e)) {
      const a = e.arguments[0];
      if (a && (ts.isIdentifier(a) || ts.isPropertyAccessExpression(a))) base = ts.isIdentifier(a) ? a.text : a.name.text;
      else base = e.expression.getText(sf).split('.').pop().replace(/\W/g, '') || 'v';
    }
    base = base.replace(/[^\w$]/g, '') || 'v';
    for (const [n, c] of taken) if (c === code) return n;
    let n = base, i = 2;
    while (taken.has(n)) n = base + i++;
    taken.set(n, code);
    return n;
  }

  function templateMsg(node) {
    const taken = new Map();
    let msg = node.head.text;
    for (const span of node.templateSpans) {
      const code = emit(span.expression);
      msg += '{' + nameFor(span.expression, taken, code) + '}' + span.literal.text;
    }
    const vars = [...taken].map(([n, c]) => (n === c ? n : `${n}: ${c}`)).join(', ');
    return { msg, vars };
  }

  function replacementFor(node) {
    // строки
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && CYR.test(node.text) && !skipLiteral(node)) {
      if (!inFunction(node) && !(ts.isPropertyAssignment(node.parent) && node.parent.initializer === node)) manual.push(`${file}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${node.text.slice(0, 50)}`);
      usedT = true;
      if (ts.isJsxAttribute(node.parent)) return `{tt(${lit(node.text)})}`;
      return `tt(${lit(node.text)})`;
    }
    if (ts.isTemplateExpression(node) && !ts.isTaggedTemplateExpression(node.parent) && (CYR.test(node.head.text) || node.templateSpans.some((s) => CYR.test(s.literal.text)))) {
      if (!inFunction(node) && !(ts.isPropertyAssignment(node.parent) && node.parent.initializer === node)) manual.push(`${file}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1} tpl ${node.getText(sf).slice(0, 50)}`);
      const { msg, vars } = templateMsg(node);
      usedT = true;
      return vars ? `tt(${lit(msg)}, { ${vars} })` : `tt(${lit(msg)})`;
    }
    // модульные объекты-константы: свойство → геттер (перевод при каждом чтении)
    if (ts.isPropertyAssignment(node) && !inFunction(node) && ts.isObjectLiteralExpression(node.parent)) {
      const init = node.initializer;
      const hit = ((ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) && CYR.test(init.text)) || (ts.isTemplateExpression(init) && CYR.test(init.getText(sf)));
      if (hit) return `get ${node.name.getText(sf)}() { return ${emit(init)}; }`;
    }
    // JSX-текст
    if ((ts.isJsxElement(node) || ts.isJsxFragment(node)) && node.children.some((c) => ts.isJsxText(c) && CYR.test(c.text))) {
      const taken = new Map();
      const els = [];
      const segs = (children) => {
        let m = '';
        for (const c of children) {
          if (ts.isJsxText(c)) m += cleanJsxText(c.text);
          else if (ts.isJsxExpression(c)) {
            if (!c.expression) continue;
            const e = c.expression;
            if (ts.isStringLiteral(e) && !CYR.test(e.text)) { m += e.text; continue; }
            const code = emit(e);
            m += '{' + nameFor(e, taken, code) + '}';
          } else if (ts.isJsxElement(c) && c.children.every((x) => ts.isJsxText(x) || ts.isJsxExpression(x)) && c.children.some((x) => ts.isJsxText(x) && x.text.trim())) {
            const o = c.openingElement;
            const attrs = emit(o.attributes);
            els.push(`<${o.tagName.getText(sf)}${attrs ? ' ' + attrs : ''} />`);
            const i = els.length - 1;
            m += `<${i}>` + segs(c.children) + `</${i}>`;
          } else {
            const code = emit(c);
            m += '{' + nameFor(c, taken, code) + '}';
          }
        }
        return m;
      };
      const msg = segs(node.children);
      const plain = msg.replace(/<\/?\d+\/?>/g, '').replace(/\{[\w$]+\}/g, '');
      if (!CYR.test(plain)) return undefined;
      const vars = [...taken].map(([n, c]) => (n === c ? n : `${n}: ${c}`)).join(', ');
      let call;
      if (!vars && !els.length) { usedT = true; call = `tt(${lit(msg)})`; }
      else { usedTr = true; call = `tr(${lit(msg)}, ${vars ? `{ ${vars} }` : "{}"}${els.length ? `, [${els.join(', ')}]` : ''})`; }
      if (ts.isJsxFragment(node)) return `<>{${call}}</>`;
      return `${emit(node.openingElement)}{${call}}${node.closingElement.getText(sf)}`;
    }
    return undefined;
  }

  function emit(node) {
    const text = src.slice(node.getStart(sf), node.end);
    if (!CYR.test(text)) return text;
    const r = replacementFor(node);
    if (r !== undefined) return r;
    let out = '';
    let cursor = node.getStart(sf);
    ts.forEachChild(node, (c) => {
      const s = c.getStart(sf);
      if (s < cursor) return;
      out += src.slice(cursor, s) + emit(c);
      cursor = c.end;
    });
    return out + src.slice(cursor, node.end);
  }

  let out = '';
  let cursor = 0;
  let impPos = 0;
  const lastImp = [...sf.statements].filter(ts.isImportDeclaration).pop();
  for (const st of sf.statements) {
    out += src.slice(cursor, st.getStart(sf)) + emit(st);
    cursor = st.end;
    if (st === lastImp) impPos = out.length + 1;
  }
  out += src.slice(cursor);
  if (out === src) continue;
  const rel = path.relative(path.dirname(file), 'src/i18n').replace(/\\/g, '/');
  const imp = `import { ${[usedT && 't as tt', usedTr && 'tr'].filter(Boolean).join(', ')} } from '${rel.startsWith('.') ? rel : './' + rel}';\n`;
  // вставить импорт после последнего import
  if (lastImp) out = out.slice(0, impPos) + imp + out.slice(impPos);
  else out = imp + out;
  fs.writeFileSync(file, out);
  console.log('ok', file);
}
console.log('MODULE-LEVEL (manual):\n' + manual.join('\n'));
