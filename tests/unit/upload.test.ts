/*
 * Загрузка эмблемы: тип определяется по содержимому, размер ограничен, SVG с кодом не проходит.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { checkLogo, LOGO_MAX_BYTES } from '../../src/lib/upload';

const file = (body: string | Uint8Array, type = '') => new Blob([body as BlobPart], { type });
const svg = (inner: string, attrs = '') => file(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9" ${attrs}>${inner}</svg>`, 'image/svg+xml');

test('картинки узнаются по содержимому, а не по имени', async () => {
  const png = new Uint8Array(40);
  png.set([0x89, 0x50, 0x4e, 0x47]);
  assert.deepEqual(await checkLogo(file(png, 'text/html')), { type: 'image/png', ext: 'png' });
  assert.deepEqual(await checkLogo(file('RIFF\0\0\0\0WEBPVP8 ')), { type: 'image/webp', ext: 'webp' });
  assert.deepEqual(await checkLogo(file('\0\0\0\u001cftypavif\0\0\0\0avifmif1')), { type: 'image/avif', ext: 'avif' });
  for (const body of ['<html><script>alert(1)</script></html>', 'GIF89a', '', '#!/bin/sh', '%PDF-1.7']) await assert.rejects(checkLogo(file(body, 'image/png')), /LOGO_BAD_TYPE/);
});

test('слишком большой файл не принимается', async () => {
  await assert.rejects(checkLogo(file(new Uint8Array(LOGO_MAX_BYTES + 1), 'image/png')), /LOGO_TOO_LARGE/);
});

test('SVG: обычный проходит, с кодом и внешними ссылками — нет', async () => {
  const good = [
    svg('<path d="M0 0h9v9z" fill="url(#g)"/><defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs>'),
    svg('<use href="#a"/><image href="data:image/png;base64,AAAA"/>'),
    file('<?xml version="1.0" encoding="UTF-8"?>\n<!-- Generator -->\n<svg xmlns="http://www.w3.org/2000/svg"><g/></svg>'),
  ];
  for (const f of good) assert.equal((await checkLogo(f)).type, 'image/svg+xml');
  const bad = [
    svg('<script>alert(1)</script>'), svg('<svg:script>1</svg:script>'), svg('<a-b:script>1</a-b:script>'), svg('<ё:script>1</ё:script>'), svg('< x.y-z:handler>1</x.y-z:handler>'), svg('<foreignObject><body/></foreignObject>'),
    svg('', 'onload="alert(1)"'), svg('<g\nonclick=alert(1) />'), svg('<path/onmouseover="x"/>'),
    svg('<a href="javascript:alert(1)"><g/></a>'), svg('<a xlink:href="https://evil.test"><g/></a>'), svg('<a href="java&#115;cript:alert(1)"/>'),
    svg('<image href="https://evil.test/pixel.png"/>'), svg('<style>@import "//evil.test"</style>'), svg('<rect style="fill:url(https://evil.test/x)"/>'),
    svg('<set attributeName="href" to="javascript:alert(1)"/>'), svg('<use href="data:image/svg+xml;base64,AAAA#x"/>'),
    file('<!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg"/>'),
  ];
  for (const f of bad) await assert.rejects(checkLogo(f), /LOGO_/, await f.text());
});

test('эмблемы, которые уже лежат в проекте, проходят проверку', async () => {
  const dir = path.resolve(import.meta.dirname, '../../src/assets/team-logos');
  for (const f of fs.readdirSync(dir).filter((x) => /\.(svg|png|webp|avif|jpe?g)$/.test(x))) {
    const body = fs.readFileSync(path.join(dir, f));
    if (body.length > LOGO_MAX_BYTES) continue;
    await checkLogo(file(new Uint8Array(body))).catch((e) => assert.fail(`${f}: ${e.message}`));
  }
});
