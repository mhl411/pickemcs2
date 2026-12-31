import { useEffect, useRef } from 'react';

/** Открытые окна: Escape и Tab достаются только верхнему */
const stack: symbol[] = [];
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Поведение окна: фокус входит внутрь, Tab не выходит наружу, Escape закрывает, после закрытия фокус возвращается.
 * Повесить ref на панель окна вместе с tabIndex={-1}.
 * modal: false — окно рядом со страницей (чат): страница прокручивается, Tab свободен.
 */
export function useDialog<E extends HTMLElement = HTMLDivElement>(open: boolean, onClose: () => void, modal = true) {
  const box = useRef<E>(null);
  const close = useRef(onClose);
  // запомнить до того, как autoFocus внутри окна заберёт фокус
  const opener = useRef<Element | null>(null);
  if (!open) opener.current = null;
  else opener.current ??= document.activeElement;

  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const me = Symbol();
    const from = opener.current;
    const panel = box.current;
    stack.push(me);
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== me || e.defaultPrevented) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        close.current();
      } else if (e.key === 'Tab' && modal && panel) {
        const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.getClientRects().length);
        const first = items[0] ?? panel;
        const last = items[items.length - 1] ?? panel;
        const at = document.activeElement;
        if (panel.contains(at) && at !== (e.shiftKey ? first : last) && !(e.shiftKey && at === panel)) return;
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener('keydown', onKey);
    const { overflow } = document.body.style;
    if (modal) document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      if (modal) document.body.style.overflow = overflow;
      stack.splice(stack.indexOf(me), 1);
      if (from instanceof HTMLElement && from.isConnected && (!document.activeElement || document.activeElement === document.body || panel?.contains(document.activeElement)))
        from.focus({ preventScroll: true });
    };
  }, [open, modal]);

  return box;
}
