// The judges tour's hand warm up: once the camera is on, one large popup per
// gesture, in order, each advancing ONLY when the real hand pipeline reports
// it (CanvasHandle.hands.onEvent, fed by handPointer.ts / gestureControl.ts),
// never on a timer. A small "Skip this step" link on each keeps it usable for
// anyone the camera cannot read. Each popup loops a short silent clip of the
// builder's own hands doing it (public/tour/warmup/, from our shoot).
//   register  both hands peace (LAPTOP_GESTURES 2:peace → the Register button
//             here) runs the canvas's REAL Register scan
//   point     the open palm moves the cursor onto "Tap me" ('palmCursor' with
//             Tap me the pointer's target, its .hand-hover)
//   press     a held right thumbs up presses the highlighted Tap me
//             (gestureControl: 'gesture' R:thumbsUp paired with the button's
//             click), exactly how every button is pressed by hand
//   drag      'boardMove' on a small practice board (removed afterwards)
//   zoom      'twoFistZoom'
//   ready     a right thumbs up (or the button) starts the walkthrough
// Looking away locks the hands: the popup says so (the canvas's own
// "Not facing" state, handsLocked).
import type { HandPracticeEvent } from './canvasApp';
import { PRACTICE_LOOK, type PracticeHands } from './tourPractice';

export type GuideStepId = 'register' | 'point' | 'press' | 'drag' | 'zoom' | 'ready';

export interface GuideStep {
  id: GuideStepId;
  /** Shown only for a step with no clip (ready). */
  glyph: string;
  /** The looping clip of the builder's hands: /tour/warmup/<clip>.{webm,mp4,jpg}. */
  clip?: string;
  /** The one instruction, big. */
  title: string;
  /** One short line under it. */
  how: string;
  /** The popup sits at the top so the canvas below stays free (drag, zoom). */
  top?: boolean;
}

export const GUIDE_STEPS: readonly GuideStep[] = [
  { id: 'register', glyph: '✌️✌️', clip: 'register', title: 'Raise both hands and make a peace sign to register', how: 'A short scan reads your face, then your left hand, then your right.' },
  { id: 'point', glyph: '✋', clip: 'point', title: 'Open your palm and point: the cursor follows your hand', how: 'Move it onto Tap me so it lights up yellow.' },
  { id: 'press', glyph: '👍', clip: 'press', title: 'Hold a right thumbs up to press what’s highlighted', how: 'Keep it still for 2 seconds. This presses Tap me, moves the tour on and approves changes.' },
  { id: 'drag', glyph: '✊', clip: 'drag', title: 'Make a fist on the board and move it', how: 'Keep your hand closed while you move it. Open it to let go.', top: true },
  { id: 'zoom', glyph: '✊✊', clip: 'zoom', title: 'Two fists, move them apart to zoom', how: 'Move them together again to zoom out.', top: true },
  { id: 'ready', glyph: '👍', title: 'You’re ready. Thumbs up to start the tour.', how: 'Each step waits for your thumbs up.' },
];

/** The small label under each clip. */
export const GUIDE_CLIP_LABEL = 'My hands, from our shoot';
export const GUIDE_SEEN = 'Seen it';
/** The point and press steps' "Tap me" button id. */
export const GUIDE_TAP_ID = 'mc-guide-tap';
export const GUIDE_SKIP = 'Skip this step';
export const GUIDE_REGISTERED = 'You are already registered.';
export const GUIDE_NOT_REGISTERED = 'The scan did not finish. Make the peace signs again, or press Register.';

/** A right thumbs up press and the Tap me click this close together are one press. */
const TAP_PAIR_MS = 800;
/** How long "Seen it" shows before the next popup (after the real detection). */
export const SEEN_MS = 800;

export interface GuideOptions {
  doc: Document;
  hands: PracticeHands & { practiceBoard?(): { remove(): void } };
  sleep?: (ms: number) => Promise<void>;
  reducedMotion?: () => boolean;
  /** A step became current (the tour's caption follows it). */
  onStep?: (index: number, step: GuideStep) => void;
}

export interface Guide {
  el: HTMLElement;
  /** Every step done (or skipped): 'done'; the guide was left: 'left'. */
  run(): Promise<'done' | 'left'>;
  /** Leave now (Show all boards, Restart, the tour going away). */
  leave(): void;
  /** The steps the hand pipeline really saw (not skipped). */
  seen(): ReadonlySet<GuideStepId>;
  current(): GuideStepId | null;
}

export function createGuide(o: GuideOptions): Guide {
  const { doc } = o;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const seen = new Set<GuideStepId>();
  const el = doc.createElement('section');
  el.className = 'mc-guide';
  // Not aria-modal: the palm cursor must reach the canvas (drag, zoom).
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-labelledby', 'mc-guide-title');
  el.dataset.handAlways = '';
  try { if (o.reducedMotion?.() || doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches) el.classList.add('is-still'); } catch { /* no matchMedia */ }
  el.innerHTML = `
    <p class="mc-guide-count"></p>
    <span class="mc-guide-glyph" aria-hidden="true"></span>
    <figure class="mc-guide-clip" hidden><video muted loop playsinline preload="auto" aria-hidden="true"></video><img alt="" hidden><figcaption></figcaption></figure>
    <h2 class="mc-guide-title" id="mc-guide-title"></h2>
    <p class="mc-guide-how"></p>
    <p class="mc-guide-look" hidden></p>
    <div class="mc-guide-action"></div>
    <p class="mc-guide-seen" aria-live="polite"></p>
    <button type="button" class="mc-guide-skip mc-hands-link"></button>`;
  el.querySelector('.mc-guide-look')!.textContent = PRACTICE_LOOK;
  const still = el.classList.contains('is-still');
  const clipFig = el.querySelector<HTMLElement>('.mc-guide-clip')!;
  const clipVideo = clipFig.querySelector('video')!;
  const clipImg = clipFig.querySelector('img')!;
  clipFig.querySelector('figcaption')!.textContent = GUIDE_CLIP_LABEL;
  function showClip(s: GuideStep): void {
    const g = el.querySelector<HTMLElement>('.mc-guide-glyph')!;
    g.hidden = !!s.clip;
    clipFig.hidden = !s.clip;
    if (!s.clip) { try { clipVideo.pause(); } catch { /* none */ } return; }
    const base = `/tour/warmup/${s.clip}`;
    clipFig.dataset.clip = s.clip;
    if (still) {
      // Reduced motion: the poster only.
      clipVideo.hidden = true;
      clipImg.hidden = false;
      clipImg.src = `${base}.jpg`;
      return;
    }
    clipImg.hidden = true;
    clipVideo.hidden = false;
    clipVideo.poster = `${base}.jpg`;
    clipVideo.innerHTML = `<source src="${base}.webm" type="video/webm"><source src="${base}.mp4" type="video/mp4">`;
    clipVideo.muted = true;
    clipVideo.autoplay = true;
    try { clipVideo.load(); const p = clipVideo.play() as Promise<void> | undefined; p?.catch?.(() => undefined); } catch { /* no media here */ }
  }
  const skipBtn = el.querySelector<HTMLButtonElement>('.mc-guide-skip')!;
  skipBtn.textContent = GUIDE_SKIP;
  const seenLine = el.querySelector<HTMLElement>('.mc-guide-seen')!;
  const action = el.querySelector<HTMLElement>('.mc-guide-action')!;
  doc.body.append(el);

  let index = -1;
  let left = false;
  let finish: ((r: 'done' | 'left') => void) | null = null;
  let advancing = false;
  let registering = false;
  let lastThumb = -Infinity;
  let lastBtn = -Infinity;
  let board: { remove(): void } | null = null;
  let off: (() => void) | null = null;
  const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const step = (): GuideStep | null => GUIDE_STEPS[index] ?? null;

  const button = (cls: string, text: string, primary = true): HTMLButtonElement => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = `mc-btn${primary ? ' primary' : ''} ${cls}`;
    b.textContent = text;
    return b;
  };

  function show(i: number): void {
    index = i;
    advancing = false;
    const s = GUIDE_STEPS[i]!;
    el.dataset.step = s.id;
    el.classList.toggle('is-top', !!s.top);
    el.querySelector('.mc-guide-count')!.textContent = s.id === 'ready' ? 'Hand warm up done' : `Hand warm up · ${i + 1} of ${GUIDE_STEPS.length - 1}`;
    const g = el.querySelector<HTMLElement>('.mc-guide-glyph')!;
    g.textContent = s.glyph;
    g.className = `mc-guide-glyph is-${s.id}`;
    showClip(s);
    el.querySelector('.mc-guide-title')!.textContent = s.title;
    el.querySelector('.mc-guide-how')!.textContent = s.how;
    seenLine.textContent = '';
    el.classList.remove('is-seen');
    action.replaceChildren();
    skipBtn.hidden = s.id === 'ready';
    if (s.id === 'register') {
      const reg = button('mc-guide-register', 'Register');
      reg.addEventListener('click', () => { void register(); });
      action.append(reg);
    } else if (s.id === 'point' || s.id === 'press') {
      const tap = button('mc-guide-tap', 'Tap me');
      tap.id = GUIDE_TAP_ID;
      // Ticked only when the real right thumbs up pressed it (the
      // gestureControl click comes just before its 'gesture' event).
      tap.addEventListener('click', () => { lastBtn = now(); if (lastBtn - lastThumb <= TAP_PAIR_MS) tick('press'); });
      action.append(tap);
    } else if (s.id === 'ready') {
      const go = button('mc-guide-thumb mc-guide-start', 'Start the tour');
      go.addEventListener('click', () => { if (!advancing) { advancing = true; settle('done'); } });
      action.append(go);
    }
    if (s.id === 'drag' && !board) board = o.hands.practiceBoard?.() ?? null;
    if (s.id !== 'drag' && board) { board.remove(); board = null; }
    o.onStep?.(i, s);
    if (s.id === 'register' && (o.hands.registered?.() ?? false)) {
      seenLine.textContent = GUIDE_REGISTERED;
      tick('register');
      return;
    }
    if (s.id === 'register' && !o.hands.register) { tick('register'); return; }
    // Focus the step's own control (keyboard users), else the skip link.
    const f = action.querySelector<HTMLButtonElement>('button') ?? skipBtn;
    try { f.focus({ preventScroll: true }); } catch { /* not focusable */ }
  }

  async function register(): Promise<void> {
    if (step()?.id !== 'register' || advancing || registering || !o.hands.register) return;
    registering = true;
    // The scan is aria-modal and centred: the popup steps aside meanwhile.
    el.hidden = true;
    let ok = false;
    try { ok = await o.hands.register(); } catch { ok = false; }
    registering = false;
    if (left) return;
    el.hidden = false;
    if (ok) tick('register');
    else seenLine.textContent = GUIDE_NOT_REGISTERED;
  }

  async function next(): Promise<void> {
    const i = index + 1;
    if (left) return;
    if (i >= GUIDE_STEPS.length) { settle('done'); return; }
    show(i);
  }

  function tick(id: GuideStepId): void {
    if (left || advancing || step()?.id !== id) return;
    advancing = true;
    seen.add(id);
    el.classList.add('is-seen');
    if (!seenLine.textContent) seenLine.textContent = `${GUIDE_SEEN} ✓`;
    else seenLine.textContent = `${seenLine.textContent} ✓`;
    void sleep(SEEN_MS).then(() => next());
  }

  skipBtn.addEventListener('click', () => {
    if (left || advancing) return;
    advancing = true;
    void next();
  });

  function onEvent(ev: HandPracticeEvent): void {
    const s = step();
    if (!s || left) return;
    switch (ev.kind) {
      case 'palmCursor': {
        el.querySelector<HTMLElement>('.mc-guide-look')!.hidden = !ev.locked;
        el.classList.toggle('is-away', ev.locked);
        // The cursor is on Tap me: the hand pointer's target (.hand-hover).
        if (s.id === 'point' && ev.cursors > 0 && !ev.locked && action.querySelector('.mc-guide-tap.hand-hover')) tick('point');
        break;
      }
      case 'gesture':
        if (ev.key === 'R:thumbsUp' && s.id === 'press') {
          lastThumb = now();
          if (lastThumb - lastBtn <= TAP_PAIR_MS) tick('press');
          break;
        }
        if (ev.key === '2:peace' && s.id === 'register') void register();
        break;
      case 'boardMove': tick('drag'); break;
      case 'twoFistZoom': tick('zoom'); break;
      default: break;
    }
  }

  function settle(r: 'done' | 'left'): void {
    off?.(); off = null;
    if (board) { board.remove(); board = null; }
    el.remove();
    const f = finish; finish = null; f?.(r);
  }

  return {
    el,
    run() {
      return new Promise((resolve) => {
        finish = resolve;
        off = o.hands.onEvent(onEvent);
        show(0);
      });
    },
    leave() { if (left) return; left = true; settle('left'); },
    seen: () => seen,
    current: () => step()?.id ?? null,
  };
}
