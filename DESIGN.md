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
    fontSize: "0.6875rem"
    fontWeight: 600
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
Семейства и размеры заданы выше. Новых шрифтов не добавлять.

## Layout
ПК: доска и колонка справа. Телефон: экран занимает 100dvh, длинные списки листаются внутри `.phone-scroll`, снизу панель вкладок.

## Elevation & Depth
Плоские панели `.panel` с рамкой 1px и тонким бликом сверху. Уровень показывает фон, а не тень.

## Shapes
Скругления: `field` 4px, `panel` 6px. Других радиусов не вводить.

## Components
`.panel`, `.field`, `.label`, `.num`, `.tac-corners`, `.warm-board` в `src/index.css`; остальное в `src/components/ui.tsx`.

## Do's and Don'ts
- **Do:** Суммы, таймеры и счёт — `.num`.
- **Do:** Капс Oswald — для названий и вкладок.
- **Do:** Держать таймер блокировки рядом с действием.
- **Don't:** Не красить золотом то, что не связано с Major, выбором или победой.
- **Don't:** Не делать новый текст мельче 11px: 9–10px уже есть и плохо читается.
- **Don't:** Не добавлять декоративные координаты и номера сверх существующих.
