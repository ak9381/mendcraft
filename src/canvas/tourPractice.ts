// "Now try it with your hands": the judges tour's optional last step. After a
// consent card (the camera starts ONLY on its button), a short checklist of
// the gestures the canvas really implements, each ticked by the real hand
// pipeline (CanvasHandle.hands.onEvent, fed by handPointer.ts and
// gestureControl.ts) — never by a timer:
//   palm to point      — 'palmCursor' (the palm cursor is on screen, hands not locked)
//   point and press    — the open palm highlights "Tap me", a held right
//                        thumbs up presses it ('gesture' R:thumbsUp paired
//                        with the button's click), as every button is pressed
//   right thumbs up    — 'gesture' R:thumbsUp → Approve (LAPTOP_GESTURES), on a
//                        review the tour opens from its prepared reply
//   hold a fist, move  — 'boardMove' (a board dragged by a held fist)
//   two fists          — 'twoFistZoom'
// Leaving the step (done, skip, Next, Restart, destroy) turns the camera off.
// Part of the tour chunk: the normal canvas never loads it.
import type { HandPracticeEvent } from './canvasApp';

export type PracticeItemId = 'point' | 'click' | 'approve' | 'drag' | 'zoom';

export interface PracticeItem {
  id: PracticeItemId;
  /** What to do, in the words the canvas uses ("Palm to point · fist to click · hold a fist to move"). */
  label: string;
  /** One short line of how. */
  how: string;
  /** The hint's glyph (animated unless reduced motion). */
  glyph: string;
}

export const PRACTICE_ITEMS: readonly PracticeItem[] = [
  { id: 'point', label: 'Palm to point', how: 'Show an open palm: the cursor follows it.', glyph: '✋' },
  { id: 'click', label: 'Point and thumbs up to press', how: 'Open palm on “Tap me” until it lights up yellow, then hold a right thumbs up still for 2 s.', glyph: '👍' },
  { id: 'approve', label: 'Right thumbs up to approve', how: 'Hold a right thumbs up still for 2 s on the review.', glyph: '👍' },
  { id: 'drag', label: 'Hold a fist to move a board', how: 'Fist on a board, keep it closed and move.', glyph: '✊' },
  { id: 'zoom', label: 'Two fists to zoom', how: 'Both hands in fists, move them apart or together.', glyph: '✊✊' },
];

export const PRACTICE_TITLE = 'Now try it with your hands';
export const PRACTICE_CONSENT = 'Turn on your camera to try hand control. Hand tracking runs in your browser. No video leaves your computer.';
export const PRACTICE_FINISH = 'You just used Mendcraft without touching anything.';
export const PRACTICE_NO_CAMERA = 'Camera is off. You can still watch the tour.';
export const PRACTICE_LOOK = 'Look at the screen: the hands act only while you face it.';
export const PRACTICE_REVIEW_NOTE = 'Demo review from a prepared reply. Approving it adds a board.';
/** The tour's "Use my hands" card: the same consent, any time in the tour. */
export const HANDS_TITLE = 'Use your hands';
/** The tour's opening modal: two short lines. */
export const HANDS_FIRST_TEXT = 'Drive this tour with your hands. The camera turns on only when you press the button.';
export const HANDS_FIRST_PRIVACY = 'Hand tracking runs in your browser. No video leaves your computer.';
export const HANDS_HOW = 'Hold a right thumbs up for the next step. To press any other button, point at it with an open palm until it lights up yellow, then hold a right thumbs up.';
/** The tour bar's line while hands are on: how to press its other buttons. */
export const HANDS_BAR_HINT = 'Point at Show all boards or Try it live with an open palm until it lights up yellow, then hold a right thumbs up to press it.';

export interface PracticeHands {
  isOn(): boolean;
  set(on: boolean): Promise<{ ok: boolean; why?: string }>;
  onEvent(cb: (ev: HandPracticeEvent) => void): () => void;
  /** Someone registered their face and hands this session. */
  registered?(): boolean;
  /** The canvas's own Register scan; true once registered. */
  register?(): Promise<boolean>;
  /** A fist is holding a board right now (the tour waits for it to let go). */
  holding?(): boolean;
}

export interface PracticeOptions {
  doc: Document;
  hands: PracticeHands;
  /** Open the prepared review (the tour types its command and waits). */
  openReview(): Promise<void>;
  /** The review is on screen now. */
  reviewOpen(): boolean;
  reducedMotion?: () => boolean;
}

export type PracticeResult = 'finished' | 'skipped' | 'no-camera';

export interface Practice {
  el: HTMLElement;
  run(): Promise<PracticeResult>;
  /** Leave now (Next, Restart, the tour going away): resolves run as skipped. */
  skip(): void;
  /** Turn the camera off (if this step turned it on) and stop listening. */
  leave(): Promise<void>;
  done(): ReadonlySet<PracticeItemId>;
}

/** A right thumbs up press and the practice button's click this close together are one press. */
const TAP_PAIR_MS = 800;

export function createPractice(o: PracticeOptions): Practice {
  const { doc } = o;
  const reduced = o.reducedMotion ?? (() => { try { return !!doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches; } catch { return false; } });
  const done = new Set<PracticeItemId>();
  const el = doc.createElement('section');
  el.className = 'mc-practice';
  if (reduced()) el.classList.add('is-still');
  el.setAttribute('aria-label', PRACTICE_TITLE);
  doc.body.append(el);
  let finish: ((r: PracticeResult) => void) | null = null;
  let off: (() => void) | null = null;
  let weTurnedOn = false;
  let left = false;
  let reviewAsked = false;
  let lastThumb = -Infinity;
  let lastBtn = -Infinity;
  const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  const settle = (r: PracticeResult): void => { const f = finish; finish = null; f?.(r); };

  const button = (cls: string, text: string, primary = false): HTMLButtonElement => makeButton(doc, cls, text, primary);

  function consent(): void {
    renderConsent(el, PRACTICE_TITLE, (on) => { void start(on); }, () => settle('skipped'));
  }

  async function start(on: HTMLButtonElement): Promise<void> {
    const r = await startCamera(o.hands, on);
    if (left) { if (r.ok) await o.hands.set(false).catch(() => undefined); return; }
    if (!r.ok) { noCamera(r.why); return; }
    weTurnedOn = true;
    off = o.hands.onEvent(onEvent);
    checklist();
  }

  function noCamera(why?: string): void {
    el.innerHTML = `<h2 class="mc-practice-title"></h2><p class="mc-practice-text mc-practice-off"></p><p class="mc-practice-why"></p>`;
    el.querySelector('.mc-practice-title')!.textContent = PRACTICE_TITLE;
    el.querySelector('.mc-practice-off')!.textContent = PRACTICE_NO_CAMERA;
    const w = el.querySelector<HTMLElement>('.mc-practice-why')!;
    if (why) w.textContent = why; else w.remove();
    // A judge may close the tab or app holding the camera, then retry here:
    // the tour has moved on, but the practice can still start from this card.
    const actions = doc.createElement('div');
    actions.className = 'mc-practice-actions';
    const again = button('mc-practice-retry', 'Try again', true);
    again.addEventListener('click', () => { void start(again); });
    actions.append(again);
    el.append(actions);
    settle('no-camera');
  }

  function checklist(): void {
    el.innerHTML = `<h2 class="mc-practice-title"></h2><p class="mc-practice-look" hidden></p><ol class="mc-practice-list"></ol><p class="mc-practice-note" hidden></p><div class="mc-practice-actions"></div>`;
    el.querySelector('.mc-practice-title')!.textContent = PRACTICE_TITLE;
    el.querySelector('.mc-practice-look')!.textContent = PRACTICE_LOOK;
    el.querySelector('.mc-practice-note')!.textContent = PRACTICE_REVIEW_NOTE;
    const list = el.querySelector('.mc-practice-list')!;
    for (const it of PRACTICE_ITEMS) {
      const li = doc.createElement('li');
      li.className = 'mc-practice-item';
      li.dataset.item = it.id;
      li.innerHTML = `<span class="mc-practice-hint" aria-hidden="true"></span><span class="mc-practice-body"><span class="mc-practice-label"></span><span class="mc-practice-how"></span></span><span class="mc-practice-tick" aria-hidden="true"></span>`;
      li.querySelector('.mc-practice-hint')!.textContent = it.glyph;
      li.querySelector('.mc-practice-hint')!.classList.add(`is-${it.id}`);
      li.querySelector('.mc-practice-label')!.textContent = it.label;
      li.querySelector('.mc-practice-how')!.textContent = it.how;
      if (it.id === 'click') {
        const tap = button('mc-practice-tap', 'Tap me', true);
        tap.addEventListener('click', () => { lastBtn = now(); if (lastBtn - lastThumb <= TAP_PAIR_MS) tick('click'); });
        li.querySelector('.mc-practice-body')!.append(tap);
      }
      list.append(li);
    }
    // The camera stays on when the tour's "Use my hands" turned it on.
    const stop = button('mc-practice-done', weTurnedOn ? 'Done, camera off' : 'Done');
    el.querySelector('.mc-practice-actions')!.append(stop);
    stop.addEventListener('click', () => settle('skipped'));
    paint();
  }

  function paint(): void {
    for (const li of el.querySelectorAll<HTMLElement>('.mc-practice-item')) {
      const id = li.dataset.item as PracticeItemId;
      const ok = done.has(id);
      li.classList.toggle('is-done', ok);
      li.querySelector('.mc-practice-tick')!.textContent = ok ? '✓' : '';
      li.setAttribute('aria-label', `${PRACTICE_ITEMS.find((x) => x.id === id)!.label}${ok ? ', done' : ''}`);
    }
    // The next one to try is highlighted.
    const next = PRACTICE_ITEMS.find((x) => !done.has(x.id))?.id;
    for (const li of el.querySelectorAll<HTMLElement>('.mc-practice-item')) li.classList.toggle('is-next', li.dataset.item === next);
  }

  function tick(id: PracticeItemId): void {
    if (done.has(id) || finish === null) return;
    done.add(id);
    paint();
    // Point and click done: the tour opens the prepared review for the thumbs up.
    if (done.has('point') && done.has('click') && !reviewAsked && !done.has('approve')) {
      reviewAsked = true;
      el.querySelector<HTMLElement>('.mc-practice-note')!.hidden = false;
      void o.openReview().catch(() => { reviewAsked = false; });
    }
    if (done.size === PRACTICE_ITEMS.length) settle('finished');
  }

  function onEvent(ev: HandPracticeEvent): void {
    if (finish === null) return;
    switch (ev.kind) {
      case 'palmCursor': {
        const look = el.querySelector<HTMLElement>('.mc-practice-look');
        if (look) look.hidden = !ev.locked;
        if (ev.cursors > 0 && !ev.locked) tick('point');
        break;
      }
      case 'boardMove': tick('drag'); break;
      case 'twoFistZoom': tick('zoom'); break;
      case 'gesture':
        if (ev.key === 'R:thumbsUp' && ev.label === 'Approve') tick('approve');
        else if (ev.key === 'R:thumbsUp') { lastThumb = now(); if (lastThumb - lastBtn <= TAP_PAIR_MS) tick('click'); }
        break;
      default: break;
    }
  }

  return {
    el,
    run() {
      return new Promise<PracticeResult>((resolve) => {
        finish = resolve;
        // The camera is already on ("Use my hands" in the tour): no second
        // consent; the hands stay on when the practice ends (not ours to stop).
        if (o.hands.isOn()) { off = o.hands.onEvent(onEvent); checklist(); } else consent();
      });
    },
    skip: () => settle('skipped'),
    async leave() {
      left = true;
      off?.(); off = null;
      settle('skipped');
      if (weTurnedOn && o.hands.isOn()) { weTurnedOn = false; await o.hands.set(false).catch(() => undefined); }
      // The consent / checklist goes; a "camera is off" note stays until the tour ends.
      if (!el.querySelector('.mc-practice-off')) el.remove();
    },
    done: () => done,
  };
}

function makeButton(doc: Document, cls: string, text: string, primary = false): HTMLButtonElement {
  const b = doc.createElement('button');
  b.type = 'button';
  b.className = `mc-btn${primary ? ' primary' : ''} ${cls}`;
  b.textContent = text;
  return b;
}

/** The consent card (practice and "Use my hands" share it): the camera
 *  starts only from its "Turn on camera" button. */
function renderConsent(el: HTMLElement, title: string, onOn: (b: HTMLButtonElement) => void, onSkip: () => void, how?: string, skipLabel = 'Skip', glyph?: string, text = PRACTICE_CONSENT): HTMLButtonElement {
  const doc = el.ownerDocument;
  el.innerHTML = `${glyph ? '<span class="mc-hands-glyph" aria-hidden="true"></span>' : ''}<h2 class="mc-practice-title"></h2><p class="mc-practice-text"></p>${how ? '<p class="mc-practice-how-line"></p>' : ''}<div class="mc-practice-actions"></div>`;
  if (glyph) el.querySelector('.mc-hands-glyph')!.textContent = glyph;
  el.querySelector('.mc-practice-title')!.textContent = title;
  el.querySelector('.mc-practice-text')!.textContent = text;
  if (how) el.querySelector('.mc-practice-how-line')!.textContent = how;
  const on = makeButton(doc, 'mc-practice-on', 'Turn on camera', true);
  // The modal's way out is a quiet link under the one big button.
  const skip = glyph ? doc.createElement('button') : makeButton(doc, 'mc-practice-skip', skipLabel);
  if (glyph) { skip.type = 'button'; skip.className = 'mc-practice-skip mc-hands-link'; skip.textContent = skipLabel; }
  el.querySelector('.mc-practice-actions')!.append(on, skip);
  on.addEventListener('click', () => onOn(on));
  skip.addEventListener('click', onSkip);
  return on;
}

async function startCamera(hands: PracticeHands, on: HTMLButtonElement): Promise<{ ok: boolean; why?: string }> {
  on.disabled = true;
  on.textContent = 'Starting camera…';
  try { return await hands.set(true); } catch (err) { return { ok: false, why: err instanceof Error ? err.message : String(err) }; }
}

export type HandsChoice = 'on' | 'skip' | 'no-camera';

export interface HandsConsent {
  el: HTMLElement;
  /** The first outcome: the camera is on, the judge chose to watch without
   *  it, or it would not start (the card then stays with Try again). */
  result: Promise<HandsChoice>;
  /** Close the card (the camera is left as it is). */
  close(): void;
}

export interface HandsConsentOptions {
  doc: Document;
  hands: PracticeHands;
  /** The skip button's words (default "Not now"). */
  skipLabel?: string;
  /** The camera came on (first try, or a later Try again). */
  onOn?: () => void;
  /** A centred modal over the canvas (the tour's opening card), focused,
   *  Escape = the skip button. Otherwise the small card bottom left. A camera
   *  that would not start drops the modal: the tour plays on behind it. */
  modal?: boolean;
}

let consentIds = 0;

/** "Use your hands": the practice's consent card, at the start of the tour
 *  or any time in it. The camera starts only on its button; a camera that
 *  would not start says so and offers Try again. */
export function askForHands(o: HandsConsentOptions): HandsConsent {
  const el = o.doc.createElement('section');
  el.className = 'mc-practice mc-hands-consent';
  // The modal's backdrop (below the tour bar, so its buttons stay usable).
  const shell = o.modal ? o.doc.createElement('div') : null;
  const unModal = (): void => {
    if (!shell) return;
    shell.classList.remove('is-modal');
    el.classList.remove('is-modal');
    el.removeAttribute('role'); el.removeAttribute('aria-modal'); el.removeAttribute('aria-labelledby');
    el.setAttribute('aria-label', HANDS_TITLE);
  };
  if (shell) {
    shell.className = 'mc-hands-modal is-modal';
    el.classList.add('is-modal');
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    shell.append(el);
    o.doc.body.append(shell);
  } else {
    el.setAttribute('aria-label', HANDS_TITLE);
    o.doc.body.append(el);
  }
  const gone = (): void => { el.remove(); shell?.remove(); };
  let settle: (c: HandsChoice) => void = () => undefined;
  const result = new Promise<HandsChoice>((r) => { settle = (c) => { settle = () => undefined; r(c); }; });
  let closed = false;
  const close = (): void => { if (closed) return; closed = true; gone(); settle('skip'); };
  async function start(on: HTMLButtonElement): Promise<void> {
    const r = await startCamera(o.hands, on);
    if (closed) { if (r.ok) await o.hands.set(false).catch(() => undefined); return; }
    if (r.ok) { closed = true; gone(); settle('on'); o.onOn?.(); return; }
    unModal();
    el.innerHTML = `<h2 class="mc-practice-title"></h2><p class="mc-practice-text mc-practice-off"></p><p class="mc-practice-why"></p><div class="mc-practice-actions"></div>`;
    el.querySelector('.mc-practice-title')!.textContent = HANDS_TITLE;
    el.querySelector('.mc-practice-off')!.textContent = PRACTICE_NO_CAMERA;
    const w = el.querySelector<HTMLElement>('.mc-practice-why')!;
    if (r.why) w.textContent = r.why; else w.remove();
    const again = makeButton(o.doc, 'mc-practice-retry', 'Try again', true);
    const shut = makeButton(o.doc, 'mc-practice-skip', 'Close');
    again.addEventListener('click', () => { void start(again); });
    shut.addEventListener('click', close);
    el.querySelector('.mc-practice-actions')!.append(again, shut);
    settle('no-camera');
  }
  const on = o.modal
    ? renderConsent(el, HANDS_TITLE, (b) => { void start(b); }, close, HANDS_FIRST_PRIVACY, o.skipLabel ?? 'Not now', '✋', HANDS_FIRST_TEXT)
    : renderConsent(el, HANDS_TITLE, (b) => { void start(b); }, close, HANDS_HOW, o.skipLabel ?? 'Not now');
  if (shell) {
    const title = el.querySelector<HTMLElement>('.mc-practice-title')!;
    title.id = `mc-hands-title-${++consentIds}`;
    el.setAttribute('aria-labelledby', title.id);
    // Escape is the skip button ("Watch without camera"), while it is a modal.
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !el.classList.contains('is-modal')) return;
      e.preventDefault();
      el.querySelector<HTMLButtonElement>('.mc-practice-skip')?.click();
    });
    try { on.focus({ preventScroll: true }); } catch { /* not focusable here */ }
  }
  return { el, result, close };
}
