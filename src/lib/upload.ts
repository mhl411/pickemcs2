/** Проверка файла эмблемы перед загрузкой: тип по содержимому, размер, SVG без скриптов. Такие же пределы стоят в хранилище (миграция 0023) */
export const LOGO_MAX_BYTES = 150 * 1024;
/** Что предлагать в окне выбора файла; решает всё равно checkLogo */
export const LOGO_ACCEPT = 'image/svg+xml,image/png,image/webp,image/avif,image/jpeg';
/** Сигнатуры картинок: имя файла и заявленный браузером тип легко подделать */
const SIGNATURES: [ext: string, type: string, test: (b: Uint8Array, head: string) => boolean][] = [
  ['png', 'image/png', (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  ['jpg', 'image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['webp', 'image/webp', (_, h) => h.startsWith('RIFF') && h.slice(8, 12) === 'WEBP'],
  ['avif', 'image/avif', (_, h) => h.slice(4, 8) === 'ftyp' && /avi[fs]/.test(h.slice(8, 32))],
];

/** Можно ли загрузить файл как эмблему. SVG с кодом, внешними ссылками или встроенным HTML не принимаем */
export async function checkLogo(file: Blob): Promise<{ type: string; ext: string }> {
  if (file.size > LOGO_MAX_BYTES) throw new Error('LOGO_TOO_LARGE');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const head = String.fromCharCode(...bytes.slice(0, 32));
  const image = SIGNATURES.find(([, , ok]) => ok(bytes, head));
  if (image) return { ext: image[0], type: image[1] };

  const text = new TextDecoder().decode(bytes);
  if (!/^\uFEFF?\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(text)) throw new Error('LOGO_BAD_TYPE');
  const danger = /<!DOCTYPE|<!ENTITY|<\s*([^\s<>/:]+:)?(script|foreignObject|iframe|object|embed|animate|set|handler)\b|[\s"'/]on[a-z]+\s*=|(java|vb)script\s*:|&#|@import|(href|src)\s*=\s*["']?\s*(?!#|data:image\/(png|jpe?g|webp);)[^"'\s>]|url\(\s*["']?\s*(?!#)[^"')\s]/i;
  if (danger.test(text)) throw new Error('LOGO_UNSAFE_SVG');
  return { ext: 'svg', type: 'image/svg+xml' };
}
