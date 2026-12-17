/** Юридические тексты: по файлу на язык, грузятся только при открытии страницы.
 * Подстановки: {entity} — оператор (VITE_LEGAL_ENTITY), {email} — контакт (VITE_CONTACT_EMAIL), {site} — адрес сайта. */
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
export const LEGAL_UPDATED = '2026-12-17';
