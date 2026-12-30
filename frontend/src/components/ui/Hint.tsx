'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { clamp } from '@/lib/plot';
import type { Explanation } from '@/lib/glossary';

const OPEN_MS = 180;
/** A control is there to be used, so its explanation waits until the pointer rests on it. */
const OPEN_OVER_CONTROL_MS = 550;
const CLOSE_MS = 120;
const EDGE = 10;
/** Moving along a row of names shows each one at once after the first. */
const WARM_MS = 400;
let lastOpen = -Infinity;

interface HintProps {
  about: Explanation;
  /** What the figure says at this moment, in a sentence. */
  now?: string | null;
  children: ReactNode;
}

function useHint(trigger: RefObject<HTMLElement | null>, { about, now }: Omit<HintProps, 'children'>, openAfter: number) {
  const id = useId();
  const card = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [open, setOpen] = useState(false);

  const later = (next: boolean, wait: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(next), wait);
  };
  const set = (next: boolean | ((shown: boolean) => boolean)) => {
    clearTimeout(timer.current);
    setOpen(next);
  };
  // A finger has nothing to rest with, so touch opens the card with a tap instead.
  const onPointerEnter = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') later(true, performance.now() - lastOpen < WARM_MS ? 0 : openAfter);
  };
  const onPointerLeave = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') later(false, CLOSE_MS);
  };
  const hover = { onPointerEnter, onPointerLeave };

  useEffect(() => () => clearTimeout(timer.current), []);

  useLayoutEffect(() => {
    // A wrapper takes up no room of its own, so what it wraps is measured.
    const target = trigger.current?.classList.contains('hint-over') ? trigger.current.firstElementChild : trigger.current;
    if (!open || !target || !card.current) return;
    const from = target.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height, style } = card.current;
    const below = from.bottom + 6;
    const fits = below + height + EDGE <= window.innerHeight || from.top - height - 6 < EDGE;
    style.left = `${clamp(from.left - 14, EDGE, Math.max(EDGE, window.innerWidth - width - EDGE))}px`;
    style.top = `${fits ? Math.max(EDGE, Math.min(below, window.innerHeight - height - EDGE)) : from.top - height - 6}px`;
  }, [open, now, trigger]);

  useEffect(() => {
    if (!open) return;
    // The pointer may be about to open the card again
    const close = () => { clearTimeout(timer.current); setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    const onPress = (event: Event) => {
      const at = event.target as Node;
      if (!trigger.current?.contains(at) && !card.current?.contains(at)) close();
    };
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPress);
    return () => {
      lastOpen = performance.now();
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPress);
    };
  }, [open, trigger]);

  return {
    hover, later, set, describedBy: open ? id : undefined,
    card: open && createPortal(<div ref={card} id={id} role="tooltip" className="hint-card" {...hover}>
      <strong>{about.title}</strong>
      <p>{about.plain}</p>
      {now && <p className="now">{now}</p>}
      {about.pro && <p className="pro">{about.pro}</p>}
    </div>, document.body),
  };
}

/** A name that explains itself: on hover, on keyboard focus, and on a tap. */
export function Hint({ about, now, children }: HintProps) {
  const trigger = useRef<HTMLButtonElement>(null);
  const { hover, later, set, describedBy, card } = useHint(trigger, { about, now }, OPEN_MS);
  return <>
    <button ref={trigger} type="button" className="hint" aria-describedby={describedBy} {...hover}
      onFocus={(event) => { if (event.currentTarget.matches(':focus-visible')) later(true, 0); }} onBlur={() => later(false, 0)}
      onClick={() => set((shown) => !shown)}>{children}</button>
    {card}
  </>;
}

/** The same card for something that already has a job, such as a tab, a menu or the label of a field. A tap does that job. */
export function HintOver({ about, now, children }: HintProps) {
  const trigger = useRef<HTMLSpanElement>(null);
  const { hover, later, set, describedBy, card } = useHint(trigger, { about, now }, OPEN_OVER_CONTROL_MS);
  useEffect(() => {
    const control = trigger.current?.querySelector('a, button, select');
    if (!control || !describedBy) return;
    control.setAttribute('aria-describedby', describedBy);
    return () => control.removeAttribute('aria-describedby');
  }, [describedBy]);
  return <>
    <span ref={trigger} className="hint-over" {...hover} onPointerDown={() => set(false)}
      onFocus={(event) => { if (event.target.matches(':focus-visible')) later(true, OPEN_OVER_CONTROL_MS); }} onBlur={() => later(false, 0)}>{children}</span>
    {card}
  </>;
}
