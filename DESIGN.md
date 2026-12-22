---
name: "CS2 Pick'Em — ezpick.pro"
description: "Турнирный оверлей: графит, сталь и золото Major"
colors:
  ink: "#090C10"
  carbon: "#11161F"
  carbon-2: "#171E2B"
  steel: "#1F2836"
  line: "#232D3D"
  line-2: "#2E3A4E"
  mute: "#7D8899"
  fog: "#C3CAD6"
  text: "#E7EBF1"
  gold: "#F59E0B"
  ember: "#D97706"
  emerald: "#10B981"
  ruby: "#EF4444"
  sky: "#60A5FA"
typography:
  display:
    fontFamily: "Oswald, Arial Narrow, sans-serif"
    fontSize: "1.1875rem"
    fontWeight: 600
    lineHeight: 1.2
  body:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  lead:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.45
  small:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.4
  caption:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.4
  label:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.3
  num:
    fontFamily: "JetBrains Mono, monospace"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.3
rounded:
  field: "4px"
  panel: "6px"
---

# Design System: CS2 Pick'Em — ezpick.pro

## Overview
Строгая техническая панель в духе турнирной трансляции. Источник значений: блок `@theme` в `src/index.css`.

## Colors
Золото — статус Major, выбор игрока и чемпион. Изумруд — проход и деньги к получению. Красный — корзина 0-3, блокировка и ошибка. Синий — выслуга и подсказки.

## Typography
Семейства и размеры заданы выше. Новых шрифтов не добавлять. Заголовок страницы — Oswald 20px на телефоне, 26–30px на ПК; на главной, в клубе и на Кубке — крупнее (40–128px). Подписи полей (`.label`) — обычный регистр, без разрядки. Надзаголовков над заголовками нет.

## Layout
- **Турнир.** Сверху все команды (8 × 2), под ними корзины одной линией: 3:0 → 3:1/3:2 → 0:3. На телефоне 3:0 и 0:3 рядом, 3:1/3:2 — на всю ширину. Матчи по раундам — отдельный вид «Сетка раундов».
- **Действие.** От 1280px — колонка справа: срок, заполнение, сохранение, затем приз. Уже — полоса под доской. Таймер и кнопка «Зафиксировать» всегда рядом и ничем не закрыты: кнопка чата на узком и низком экране турнира, а на телефоне и в клубе с оплатой, скрыта (поддержка есть в подвале).
- **Главная.** Слева турнир, куш, срок и кнопка; справа живая доска. Ниже расписание строками и таблица призов.
- **Клуб.** Лестница стажа: ширина ступени — месяцы. Цена и кнопка справа, на телефоне закреплены снизу.
- **Рейтинг и Кубок.** Одна таблица на всех ширинах, после призовых мест — черта.
- **Телефон.** Экран занимает 100dvh, длинные списки листаются внутри `.phone-scroll`, снизу панель вкладок.
- Однородные записи — строки с линией, а не карточки в карточках.

## Elevation & Depth
Плоские панели `.panel` с рамкой 1px и тонким бликом сверху. Уровень показывает фон, а не тень.

## Shapes
Скругления: `field` 4px, `panel` 6px. Других радиусов не вводить.

## Components
`.panel`, `.board`, `.field`, `.label`, `.num`, `.tac-corners`, `.press` в `src/index.css`; остальное в `src/components/ui.tsx`. Значки — `Glyph` и `CheckMark` из `src/components/icons.tsx`, символы вроде ✓ ✕ → вместо значков не ставить. `.tac-corners` — на одной панели экрана, где принимают решение.

## Motion
Кривые — `--ease-out`, `--ease-in-out`, `--ease-drawer` в `@theme`. Нажатие `.press` — 140 мс, постановка в слот `.slot-in` — 160 мс, окна — до 260 мс. Двигаются только transform и opacity. Доска целиком, таймер, суммы и ввод с клавиатуры не анимируются. При `prefers-reduced-motion` движение отключается, смена цвета остаётся.

## Drafts
Несохранённая сетка хранится в браузере 7 дней (`src/features/pickem/draft.ts`): переживает вход и переходит с главной на страницу турнира. Прогнозом она становится только после «Зафиксировать».

## Do's and Don'ts
- **Do:** Суммы, таймеры и счёт — `.num`.
- **Do:** Капс Oswald — для названий и вкладок.
- **Do:** Держать таймер блокировки рядом с действием.
- **Don't:** Не красить золотом то, что не связано с Major, выбором или победой.
- **Don't:** Не делать текст мельче 11px. Контраст текста — от 4,5:1.
- **Don't:** Не добавлять декоративные координаты и номера сверх существующих.
