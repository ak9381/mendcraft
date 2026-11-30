// The judges tour with the camera on: the judge's own camera view (face box and
// green hand lines, the canvas's own preview) docked in the tour panel, and
// "hands any time = pause": the moment the real hand pipeline reports the judge
// using the canvas (palm cursor moving over it, a fist tap or grab on it, a
// board moved, a two fist zoom), the tour pauses; after a few quiet seconds
// with no board held it resumes where it was. The thumbs up for Next is a
// 'gesture' event, never an interaction here.

import type { HandPracticeEvent } from './canvasApp';

export const SELF_VIEW_LABEL = 'Your camera · tracked in this browser';
export const HANDS_PAUSED_LINE = 'Paused while you use your hands';
export const HANDS_RESUMING_LINE = 'Resuming…';
/** Quiet this long (no board held): the "Resuming…" chip shows. */
export const HANDS_IDLE_MS = 5000;
/** …and this long after that the tour plays on. */
export const HANDS_RESUME_SHOW_MS = 1000;
/** A palm cursor that moved less than this (px) since the last frame is a hand at rest. */
export const PALM_MOVE_PX = 8;

export interface Pt { x: number; y: number }

/** Is this hand event the judge using the canvas (before where it happened is checked)? */
export function isHandInteraction(ev: HandPracticeEvent): boolean {
  switch (ev.kind) {
    case 'palmCursor': return ev.cursors > 0 && !ev.locked;
    case 'fistTap': case 'fistGrab': case 'boardMove': case 'twoFistZoom': return true;
    default: return false;
  }
}

/** The palm cursor's centre on screen (the first visible one), or null. */
export function handCursorPoint(doc: Document): Pt | null {
  for (const c of doc.querySelectorAll<HTMLElement>('.mc-hand-cursor')) {
    if (c.hidden || typeof c.getBoundingClientRect !== 'function') continue;
    const r = c.getBoundingClientRect();
    if (!r.width && !r.height && !r.left && !r.top) continue;
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  return null;
}

export const inside = (p: Pt, els: readonly (HTMLElement | null | undefined)[]): boolean => els.some((e) => {
  if (!e || e.hidden || typeof e.getBoundingClientRect !== 'function') return false;
  const r = e.getBoundingClientRect();
  return p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;
});
