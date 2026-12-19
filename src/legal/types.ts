/** Юридические тексты: по файлу на язык, грузятся только при открытии страницы.
 * Подстановки: {entity} — оператор (VITE_LEGAL_ENTITY), {support} — ссылка на техподдержку сайта (Профиль → «Поддержка»), {site} — адрес сайта. */
export interface LegalSection {
  h: string;
  p?: string[];
  list?: string[];
}
export interface LegalDoc {
  title: string;
  intro: string;
  sections: LegalSection[];
}
export interface LegalContent {
  updatedLabel: string;
  tocLabel: string;
  privacy: LegalDoc;
  terms: LegalDoc;
}
export const LEGAL_UPDATED = '2026-12-19';
