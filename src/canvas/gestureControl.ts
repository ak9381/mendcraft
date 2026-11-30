// BUTTON GESTURES on screen: hand frames → shape classifier → 2 s hold engine →
// the bound button (gestureBindings) lights up while the hold runs and is
// pressed (a real click, the same path as the mouse) when it completes.
// Also draws the yellow hand badges on the bound buttons while Hands is on.
//
// Laptop canvas and phone shells both use this; each passes its own binding
// table. Nothing here acts on its own: every press is `el.click()` on a real
// button, or a line for the app's run() router where no button exists.

import type { Pt } from '../input/handLogic';
import { classifyHandShape, createHandPolarity, isFixedShape, stampShape, type HandShape, type HandSide, type LabelPolarity } from './handShape';
import { createHoldEngine, createPairGrace, keyShapes, keySide, type GestureHand, type GestureKey, type HoldState } from './gestureHold';
import {
  CLOSER_SELECTORS, badgeSelectors, gestureName, resolveGesture,
  type GestureAction, type GestureBinding, type GestureEnv,
} from './gestureBindings';
import { handIconSvg, sideMark } from './gestureIcons';
import { handScale, palmCenter, type ReachBox } from './handFeel';
import { mapToScreen, REACH } from './handPointer';
import { createPeaceScroll, type ScrollHand } from './peaceScroll';
import { createScrollDriver } from './gestureScroll';

export interface GestureFrameContext {
  /** The hand gate: false = not facing (no gestures), null = unknown (allowed). */
  facing: boolean | null;
  /** Operator face centre x in the same (selfie) space as the hands. */
  faceX?: number | null;
  /** A fist grab / pan / zoom is running, or the hands are locked. */
  blocked?: boolean;
  cameraAspect?: number;
  /** Finger counts (1 / 2 / 3) are off: a point-at-device step is armed or
   *  just ended — a natural pointing hand must never press a chip. */
  suppressCounts?: boolean;
  /** The control directly under the hand pointer's raw point (if any): the
   *  highlight adopts it so the ring and the cursor never disagree. */
  direct?: HTMLElement | null;
  /** This hand's peace sign is doing something else (a plan resize by
   *  peace-and-move): it is no button gesture and does not move the highlight. */
  claimedPeace?: (side: HandSide) => boolean;
  /** This hand's peace must not SCROLL (a plan resize has armed on it or is
   *  running). Wider than claimedPeace: it holds from the moment the peace
   *  appears over a resizable plan element, so the scroll never starts first. */
  noScrollPeace?: (side: HandSide) => boolean;
}

/** The open-palm highlight (palmHighlight.ts) as the controller sees it. */
export interface HighlightHook {
  /** Feed the open palm (selfie-space landmarks) or null (no open palm this frame). */
  update(palm: readonly Pt[] | null, now: number, ctx: { blocked: boolean; anyHand: boolean; open: boolean; direct?: HTMLElement | null }): void;
  current(): HTMLElement | null;
  lost(): void;
  setActive(on: boolean): void;
  destroy(): void;
}

export interface GestureControlOptions {
  root: HTMLElement;
  bindings: readonly GestureBinding[];
  /** The app's command router, for bindings with no button. */
  run?: (text: string) => void;
  /** A status line ("Nothing open to close."). */
  say?: (text: string) => void;
  /** Activity line after a gesture pressed something. */
  onFire?: (ev: { key: GestureKey; name: string; label: string; target: string | null }) => void;
  highlight?: HighlightHook | null;
  /** The gesture layer turned on or off (Hands on / off). */
  onActive?: (on: boolean) => void;
  /** Reach box (camera → screen) for the peace-scroll hand point; default laptop. */
  reach?: () => ReachBox;
  /** Peace-and-move over nothing scrollable: pan the canvas (screen px). */
  onCanvasScroll?: (dx: number, dy: number) => void;
  onCanvasScrollEnd?: () => void;
  /** Canvas-scrolled areas that run past the screen (see gestureScroll). */
  canvasScrollAreas?: () => HTMLElement[];
  /** A level control stepped by the peace gesture. */
  onLevel?: (el: HTMLElement, dir: 1 | -1, readout: string) => void;
  /** Tick sound on level steps (off by default). */
  levelTick?: () => boolean;
}

export interface GestureControl {
  /** The frame's ONE shape read: classifies each selfie-space hand and
   *  stamps `.shape` / `.side` on its array (the hand pointer reuses it, so a
   *  thumbs-up is never also a fist). frame() reads it again if not stamped. */
  read(hands: readonly (readonly Pt[])[], ctx: Pick<GestureFrameContext, 'faceX' | 'cameraAspect'>): void;
  /** Selfie-space hands (each array may carry MediaPipe's `.label`). Empty
   *  frames matter: they cancel holds and clear the overlays. */
  frame(hands: readonly (readonly Pt[])[], now: number, ctx: GestureFrameContext): HoldState;
  /** A fixed hold is running, or a hand shows a fixed shape right now (the
   *  taught-gesture matcher stands down). */
  busy(): boolean;
  debug(): { polarity: LabelPolarity; polarityScore: number; shapes: { shape: HandShape; hand: HandSide }[]; key: GestureKey | null; progress: number };
  setActive(on: boolean): void;
  isActive(): boolean;
  /** Re-place the badges now (layout changed). */
  refresh(): void;
  /** Hands gone (camera stop): cancel any hold, clear the light-up. */
  lost(): void;
  readonly env: GestureEnv;
  /** The last shapes read (debug / tests). */
  lastShapes(): { shape: HandShape; hand: 'L' | 'R' }[];
  destroy(): void;
}

const PRESSED_MS = 220;
/** No frame for this long (wall clock) = the hands are gone. */
export const GESTURE_STALE_MS = 500;
/** While a review is open (it is modal) only these act. */
const REVIEW_KEYS: readonly GestureKey[] = ['R:thumbsUp', 'R:thumbsDown', 'L:thumbsDown'];
const COUNT_SHAPES: readonly HandShape[] = ['one', 'peace', 'three'];
/** Two peaces must persist this long (the hold grace) before they clear a
 *  scroll latch and the two-hand Register hold takes over. */
const TWO_PEACE_CLEAR_MS = 150;
const BADGE_REFRESH_MS = 300;

function isVisible(el: HTMLElement): boolean {
  if (!el.isConnected || el.closest('[hidden]')) return false;
  const c = (el as HTMLElement & { checkVisibility?: (o?: object) => boolean }).checkVisibility;
  if (typeof c === 'function' && !c.call(el, { visibilityProperty: true })) return false;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return false;
  const w = typeof innerWidth === 'number' ? innerWidth : Infinity;
  const h = typeof innerHeight === 'number' ? innerHeight : Infinity;
  return r.right > 0 && r.bottom > 0 && r.left < w && r.top < h;
}
const isEnabled = (el: HTMLElement) => !(el as HTMLButtonElement).disabled && el.getAttribute('aria-disabled') !== 'true';

export function createDomGestureEnv(root: HTMLElement, highlight: () => HTMLElement | null): GestureEnv {
  const doc = root.ownerDocument;
  const all = (sel: string) => Array.from(doc.querySelectorAll<HTMLElement>(sel));
  const visible = (sel: string) => all(sel).find((el) => isEnabled(el) && isVisible(el)) ?? null;
  return {
    visible,
    any: (sel) => all(sel).find(isEnabled) ?? null,
    highlighted: () => { const h = highlight(); return h && h.isConnected && isEnabled(h) ? h : null; },
    closer: () => { for (const s of CLOSER_SELECTORS) { const el = visible(s); if (el) return el; } return null; },
  };
}

/** The same "nothing to press" hint is said at most once in this long. */
export const HINT_QUIET_MS = 10_000;

export function createGestureControl(opts: GestureControlOptions): GestureControl {
  const { root, bindings } = opts;
  const doc = root.ownerDocument;
  const engine = createHoldEngine();
  // Peace-and-move: scroll what is under the hand, or step a level control.
  const scroll = createPeaceScroll();
  /** Two peace hands seen continuously since (for clearing the scroll latches). */
  let twoPeaceSince: number | null = null;
  const pairGrace = createPairGrace(bindings.map((b) => b.key));
  const scroller = createScrollDriver({
    root, onCanvasScroll: opts.onCanvasScroll, onCanvasScrollEnd: opts.onCanvasScrollEnd, canvasScrollAreas: opts.canvasScrollAreas,
    onLevel: opts.onLevel, tickSound: opts.levelTick,
  });
  const byKey = new Map<GestureKey, GestureBinding>(bindings.map((b) => [b.key, b]));
  const env = createDomGestureEnv(root, () => opts.highlight?.current() ?? null);
  let active = false;
  let shapes: { shape: HandShape; hand: HandSide }[] = [];
  const polarity = createHandPolarity();
  let staleTimer: ReturnType<typeof setTimeout> | null = null;

  // ---- layers: badges + the hold HUD
  const layer = doc.createElement('div');
  layer.className = 'mc-gesture-layer';
  layer.setAttribute('aria-hidden', 'true');
  layer.hidden = true;
  const hud = doc.createElement('div');
  hud.className = 'mc-gesture-hud';
  hud.hidden = true;
  hud.innerHTML = '<span class="mc-gesture-hud-icon"></span><span class="mc-gesture-hud-text"></span><span class="mc-gesture-hud-bar"><span></span></span>';
  layer.append(hud);
  // On <body>, not the canvas root: the root is position: fixed (its own
  // stacking context), so a layer inside it always drew under the tour's
  // popups and panel. Its z-index (canvas.css) puts it on top of them.
  (doc?.body ?? root).append(layer);
  const badges = new Map<GestureKey, HTMLElement>();
  /** The L / R / L+R tags: separate from the hand, at the button's top-left. */
  const tags = new Map<GestureKey, HTMLElement>();
  for (const b of bindings) {
    if (!b.targets.length && !b.when?.length) continue;
    const side = keySide(b.key);
    const shapes = keyShapes(b.key);
    const el = doc.createElement('div');
    el.className = shapes.length > 1 ? 'mc-gesture-badge is-pair' : 'mc-gesture-badge';
    el.dataset.key = b.key;
    el.dataset.shape = shapes.join('+');
    el.title = `${gestureName(b.key)}: ${b.label}`;
    el.innerHTML = shapes.map(handIconSvg).join('');
    el.hidden = true;
    const tag = doc.createElement('div');
    tag.className = 'mc-gesture-side';
    tag.dataset.key = b.key;
    tag.textContent = sideMark(side);
    tag.hidden = true;
    layer.append(el, tag);
    badges.set(b.key, el);
    tags.set(b.key, tag);
  }

  // ---- light-up on the bound button
  let lit: HTMLElement | null = null;
  function light(el: HTMLElement | null, progress: number): void {
    if (lit && lit !== el) { lit.classList.remove('mc-gesture-target'); lit.style.removeProperty('--mc-gesture-progress'); }
    lit = el;
    if (!el) return;
    el.classList.add('mc-gesture-target');
    el.style.setProperty('--mc-gesture-progress', progress.toFixed(3));
  }
  function pressedFeedback(el: HTMLElement): void {
    el.classList.add('mc-gesture-pressed');
    setTimeout(() => el.classList.remove('mc-gesture-pressed'), PRESSED_MS);
  }

  function placeBadges(holding: GestureKey | null): void {
    if (!active) return;
    for (const b of bindings) {
      const badge = badges.get(b.key);
      if (!badge) continue;
      let el: HTMLElement | null = null;
      for (const s of badgeSelectors(b)) { el = env.visible(s); if (el) break; }
      const tag = tags.get(b.key);
      if (!el || !onTop(el)) { badge.hidden = true; if (tag) tag.hidden = true; continue; }
      const r = el.getBoundingClientRect();
      badge.hidden = false;
      // The hand sits on the button's TOP-RIGHT corner (8 px outside it);
      // its L / R / L+R tag on the TOP-LEFT corner. Neither covers the label
      // (and the layer never takes clicks).
      const w = badge.classList.contains('is-pair') ? 40 : 24;
      badge.style.transform = `translate(${Math.round(r.right - w + 8)}px, ${Math.round(r.top - 8)}px)`;
      if (tag) {
        tag.hidden = false;
        // 4 px in from the left edge, straddling the top edge: clear of the
        // neighbour's hand in a toolbar (10 px gaps) and above the label.
        tag.style.transform = `translate(${Math.round(r.left + 4)}px, ${Math.round(r.top - 8)}px)`;
        tag.classList.toggle('is-holding', holding === b.key);
      }
      badge.classList.toggle('is-holding', holding === b.key);
    }
  }
  let badgeTimer: ReturnType<typeof setInterval> | null = null;

  function hudShow(key: GestureKey | null, action: GestureAction | null, progress: number): void {
    if (!key || !action) { hud.hidden = true; return; }
    hud.hidden = false;
    const shapes = keyShapes(key);
    const icon = hud.querySelector<HTMLElement>('.mc-gesture-hud-icon')!;
    if (icon.dataset.shape !== shapes.join('+')) { icon.dataset.shape = shapes.join('+'); icon.innerHTML = shapes.map(handIconSvg).join(''); }
    const what = action.kind === 'click' ? `${action.label === 'Press' ? `Press ${nameOf(action.el)}` : action.label}`
      : action.kind === 'say' ? action.label : action.why;
    hud.querySelector('.mc-gesture-hud-text')!.textContent = `${gestureName(key)} · ${what}`;
    hud.classList.toggle('is-none', action.kind === 'none');
    (hud.querySelector('.mc-gesture-hud-bar > span') as HTMLElement).style.width = `${Math.round(progress * 100)}%`;
  }

  /** Covered by a dialog (a chip behind the review): no badge on it. */
  function onTop(el: HTMLElement): boolean {
    if (typeof doc.elementFromPoint !== 'function') return true;
    const r = el.getBoundingClientRect();
    const hit = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !hit || el === hit || el.contains(hit) || hit.contains(el);
  }
  /** The review is modal: while it is open only Approve / Reject (close) /
   *  Undo act — Save, New, Tools, chips, Register… wait behind it. */
  function resolve(b: GestureBinding): GestureAction {
    if (!REVIEW_KEYS.includes(b.key) && env.visible('.mc-review-approve')) {
      return { kind: 'none', label: b.label, why: 'Finish the review first: thumbs up to approve, thumbs down to reject.' };
    }
    return resolveGesture(b, env);
  }

  // A hold that has nothing to press says why ONCE: a resting hand misread
  // as the same shape re-fires every hold, and its hint used to be re-said
  // (and read aloud) on every repeat. The HUD still shows it each time.
  let lastWhy: { text: string; at: number } | null = null;
  function act(key: GestureKey, now: number): void {
    const b = byKey.get(key);
    if (!b) return;
    const a = resolve(b);
    if (a.kind === 'none') {
      if (lastWhy && lastWhy.text === a.why && now - lastWhy.at < HINT_QUIET_MS) return;
      lastWhy = { text: a.why, at: now };
      opts.say?.(a.why);
      return;
    }
    if (a.kind === 'say') {
      opts.run?.(a.text);
      opts.onFire?.({ key, name: gestureName(key), label: a.label, target: null });
      return;
    }
    pressedFeedback(a.el);
    const target = nameOf(a.el);
    if (typeof a.el.click === 'function') a.el.click();
    else a.el.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, cancelable: true }));
    opts.onFire?.({ key, name: gestureName(key), label: a.label === 'Press' ? `Press ${target}` : a.label, target });
  }

  type Read = { shape: HandShape; side: HandSide };
  /** The frame's shape read: one polarity observation for the frame, then
   *  each hand classified with the corrected label. */
  function readAll(hands: readonly (readonly Pt[])[], ctx: Pick<GestureFrameContext, 'faceX' | 'cameraAspect'>): (Read | null)[] {
    const label = (h: readonly Pt[]) => (h as { label?: string }).label;
    polarity.observeFrame(hands.filter((h) => h && h.length >= 21).map((h) => ({ lm: h, label: label(h) })), ctx.faceX ?? null, true);
    return hands.map((h) => {
      if (!h || h.length < 21) return null;
      const r = classifyHandShape(h, polarity.correct(label(h)), ctx.faceX ?? null, { mirrored: true, cameraAspect: ctx.cameraAspect });
      return { shape: r.shape, side: r.hand };
    });
  }
  function read(hands: readonly (readonly Pt[])[], ctx: Pick<GestureFrameContext, 'faceX' | 'cameraAspect'>): void {
    readAll(hands, ctx).forEach((r, i) => {
      if (!r) return;
      stampShape(hands[i] as Pt[], r.shape);
      (hands[i] as { side?: HandSide }).side = r.side;
    });
  }
  /** Stamped reads (from read()), or read now when the caller skipped read(). */
  function readsFor(hands: readonly (readonly Pt[])[], ctx: GestureFrameContext): (Read | null)[] {
    const all = hands.every((h) => !h || h.length < 21 || ((h as { shape?: HandShape }).shape && (h as { side?: HandSide }).side));
    if (all) return hands.map((h) => (!h || h.length < 21 ? null : { shape: (h as { shape?: HandShape }).shape!, side: (h as { side?: HandSide }).side! }));
    return readAll(hands, ctx);
  }

  function clearOverlays(): void {
    light(null, 0);
    hudShow(null, null, 0);
  }
  function armStale(): void {
    if (staleTimer) clearTimeout(staleTimer);
    // Belt and braces: if frames simply stop (camera stall, tab hidden), the
    // hold cancels and the overlays clear on their own.
    staleTimer = setTimeout(() => { staleTimer = null; if (active) api.lost(); }, GESTURE_STALE_MS);
  }

  function frame(hands: readonly (readonly Pt[])[], now: number, ctx: GestureFrameContext): HoldState {
    if (!active) return engine.state;
    armStale();
    const handsRead: GestureHand[] = [];
    shapes = [];
    let palm: readonly Pt[] | null = null;
    let palmOpen = false;
    let palmRank = -1;
    const reads = readsFor(hands, ctx);
    for (let k = 0; k < hands.length; k++) {
      const h = hands[k];
      const rd = reads[k];
      if (!h || !rd) continue;
      let { shape } = rd;
      const { side } = rd;
      if (ctx.suppressCounts && COUNT_SHAPES.includes(shape)) shape = 'other';
      if (shape === 'peace' && ctx.claimedPeace?.(side)) {
        shapes.push({ shape: 'other', hand: side });
        handsRead.push({ shape: 'other', hand: side, palm: palmCenter(h), scale: handScale(h) });
        continue; // not a hold, and the highlight stays where it was
      }
      shapes.push({ shape, hand: side });
      handsRead.push({ shape, hand: side, palm: palmCenter(h), scale: handScale(h) });
      // The highlight follows an open palm (or a loose, unclassified hand);
      // only a fixed shape or a fist freezes it. Open beats other; R beats L.
      if (shape === 'open' || shape === 'other') {
        const rank = (shape === 'open' ? 2 : 0) + (side === 'R' ? 1 : 0);
        if (rank > palmRank) { palm = h; palmOpen = shape === 'open'; palmRank = rank; }
      }
    }
    const blocked = !!ctx.blocked || ctx.facing === false;
    // Peace-and-move first: a peace that started scrolling (or stepping a
    // level) can't also fire its hold (R chip 2 / L Tools) until it changes shape.
    const scrollHands: ScrollHand[] = [];
    const reach = opts.reach?.() ?? REACH;
    for (let k = 0; k < hands.length; k++) {
      const rd = reads[k];
      if (!rd || !hands[k]) continue;
      const pc = palmCenter(hands[k]);
      // A peace the plan resize has taken never scrolls or steps a level.
      const taken = rd.shape === 'peace' && !!(ctx.noScrollPeace?.(rd.side) || ctx.claimedPeace?.(rd.side));
      scrollHands.push({
        side: rd.side, shape: taken ? 'other' : rd.shape,
        point: mapToScreen({ x: 1 - pc.x, y: pc.y }, innerWidth, innerHeight, true, reach),
        scalePx: (handScale(hands[k]) / Math.max(1e-6, reach.y1 - reach.y0)) * innerHeight,
      });
    }
    // Finger-count suppression (a point capture armed or just ended) stops
    // scrolling too: a pointing hand must never scroll.
    const scrollBlocked = blocked || !!ctx.suppressCounts;
    const sc = scroll.update(scrollHands, now, scrollBlocked);
    scroller.frame(sc, now, scrollBlocked);
    // Two peace hands: the two-hand hold (Register) decides — never one
    // hand's peace hold with the other relabelled.
    // Only once two peaces have been seen CONTINUOUSLY for the hold grace — a
    // one-frame misread of the resting hand must not unlatch the scroller.
    const twoPeace = handsRead.filter((h) => h.shape === 'peace').length >= 2;
    if (!twoPeace) twoPeaceSince = null;
    else if (twoPeaceSince === null) twoPeaceSince = now;
    if (twoPeace && now - twoPeaceSince! >= TWO_PEACE_CLEAR_MS) scroll.clearLatches();
    else {
      for (const h of handsRead) if (h.shape === 'peace' && scroll.suppressed(h.hand)) h.shape = 'other';
      for (const x of shapes) if (x.shape === 'peace' && scroll.suppressed(x.hand)) x.shape = 'other';
    }
    opts.highlight?.update(blocked ? null : palm, now, { blocked, anyHand: handsRead.length > 0, open: palmOpen, direct: ctx.direct ?? null });
    // Pair grace: a one-hand hold that is half of a bound two-hand gesture
    // (R thumbs up vs both thumbs up, L thumbs up vs L-up + R-down…) waits
    // while the other hand is still changing — appearing, leaving, or
    // forming its shape.
    pairGrace.observe(handsRead, now);
    const defer = (key: GestureKey): boolean => pairGrace.defer(key, now);
    const s = engine.update({ hands: handsRead, facing: ctx.facing, now, blocked: ctx.blocked, defer });
    if (s.fired) {
      clearOverlays();
      act(s.fired, now);
    } else if (s.key) {
      const b = byKey.get(s.key);
      const a = b ? resolve(b) : null;
      light(a?.kind === 'click' ? a.el : null, s.progress);
      hudShow(b ? s.key : null, a, s.progress);
    } else {
      clearOverlays();
    }
    placeBadges(s.key);
    return s;
  }

  function setActive(on: boolean): void {
    if (on === active) return;
    active = on;
    layer.hidden = !on;
    root.classList.toggle('mc-gestures-on', on);
    opts.highlight?.setActive(on);
    opts.onActive?.(on);
    scroller.setActive(on);
    if (on) {
      placeBadges(null);
      badgeTimer = setInterval(() => placeBadges(engine.state.key), BADGE_REFRESH_MS);
    } else {
      if (badgeTimer) clearInterval(badgeTimer);
      badgeTimer = null;
      engine.reset();
      scroll.reset();
      shapes = [];
      clearOverlays();
      if (staleTimer) { clearTimeout(staleTimer); staleTimer = null; }
      for (const b of badges.values()) b.hidden = true;
      for (const tg of tags.values()) tg.hidden = true;
    }
  }

  const api: GestureControl = {
    read,
    frame,
    busy: () => !!engine.state.key || shapes.some((x) => isFixedShape(x.shape)) || scroller.busy(),
    debug: () => ({ polarity: polarity.polarity, polarityScore: polarity.score, shapes: shapes.slice(), key: engine.state.key, progress: engine.state.progress }),
    setActive,
    isActive: () => active,
    refresh: () => placeBadges(engine.state.key),
    lost() {
      engine.reset();
      scroll.reset();
      scroller.stop();
      shapes = [];
      clearOverlays();
      opts.highlight?.lost();
    },
    env,
    lastShapes: () => shapes.slice(),
    destroy() {
      setActive(false);
      opts.highlight?.destroy();
      scroller.destroy();
      layer.remove();
    },
  };
  return api;
}

/** A button's visible name, short. */
export function nameOf(el: Element | null): string {
  if (!el) return '';
  const h = el as HTMLElement;
  const t = (h.getAttribute?.('aria-label') || h.textContent || '').trim().replace(/\s+/g, ' ');
  return t.slice(0, 40);
}
