// The judges tour (/judges → /canvas.html?tour=1): the real canvas, driven
// step by step through the same paths she uses — words typed into the input
// and sent, the review's Approve button, the tiles' own buttons. Every model
// turn is answered by the replay engines from prepared replies bundled for
// the tour (tests/fixtures/replies/, model outputs only); the lamp, speaker,
// gimbal and phones are simulated. No live model, no relay, no camera.
// A badge says so the whole time, and "Try it live" opens the real canvas.
import type { EngineId, SurfaceEngine } from './aiTurn';
import type { TurnKind } from './replayEngine';
import { LIVE_CANVAS_URL } from './bootFlags';
import { createRealRoomCard, type RealRoomCard, type RealRoomClipId } from './tourRealRoom';
import { askForHands, createPractice, PRACTICE_FINISH, PRACTICE_TITLE, type HandsConsent, type Practice, type PracticeHands, type PracticeResult } from './tourPractice';

/** The simulated devices of the tour: the journey's SIM fixtures
 *  (scripts/journey.lib.mjs JOURNEY_DEVICES; a test keeps them equal), so
 *  every prepared reply names a device that is here. */
export const TOUR_DEVICES = [
  { id: 'wiz-lamp-1', cls: 'lamp', label: 'Lamp' },
  { id: 'speaker-sim', cls: 'music', label: 'Speaker', volume: 50 },
  { id: 'gimbal', cls: 'gimbal', label: 'Gimbal' },
] as const;

/** The replies the tour's turns take, by fixture key (nothing else ships). */
const TOUR_REPLY_FILES = import.meta.glob<{ reply?: unknown; source?: unknown; shape?: unknown }>([
  '../../tests/fixtures/replies/nano.board.json',
  '../../tests/fixtures/replies/gemini.boardBetter.json',
  '../../tests/fixtures/replies/nano.steps.json',
  '../../tests/fixtures/replies/gemini.plan.json',
  '../../tests/fixtures/replies/nano.planEdit.json',
  '../../tests/fixtures/replies/gemini.pack.kn.json',
], { import: 'default' });

export interface TourReplies { replies: Record<string, string>; recorded: string[]; liveShape: string[] }

/** The bundled replies, loaded (a separate chunk) only when the tour runs. */
export async function loadTourReplies(): Promise<TourReplies> {
  const out: TourReplies = { replies: {}, recorded: [], liveShape: [] };
  for (const [path, load] of Object.entries(TOUR_REPLY_FILES)) {
    const key = path.split('/').pop()!.replace(/\.json$/, '');
    const f = await load();
    if (typeof f?.reply !== 'string') continue;
    out.replies[key] = f.reply;
    if (f.source === 'recorded') out.recorded.push(key);
    if (f.source === 'recorded' || f.shape === 'live') out.liveShape.push(key);
  }
  return out;
}

/** The badge line: "recorded" only when every reply was captured from a live
 *  run; prepared (hand-written) replies are never passed off as recordings. */
export function tourBadgeText(r: Pick<TourReplies, 'replies' | 'recorded'>): string {
  return `Demo · ${tourAllRecorded(r) ? 'recorded' : 'prepared'} AI answers · simulated devices`;
}

/** Every bundled reply was captured from a live run (the badge and the
 *  board headers say "recorded" only then). */
export function tourAllRecorded(r: Pick<TourReplies, 'replies' | 'recorded'>): boolean {
  const keys = Object.keys(r.replies);
  return keys.length > 0 && keys.every((k) => r.recorded.includes(k));
}

type EngineFactory = (kind: TurnKind, sub?: string) => SurfaceEngine | undefined;

/** Replay engines with a readable think time: a replay answers at once, so
 *  the lanes would only flash. The reply itself is unchanged. */
export function pacedEngines(
  engines: Partial<Record<EngineId, EngineFactory>>,
  ms: Partial<Record<EngineId, number>>,
  sleep: (ms: number) => Promise<void> = (t) => new Promise((r) => setTimeout(r, t)),
  /** No think time now ("Show all boards" rushes through the steps). */
  skip: () => boolean = () => false,
): Partial<Record<EngineId, EngineFactory>> {
  const out: Partial<Record<EngineId, EngineFactory>> = {};
  for (const id of ['nano', 'gemini'] as const) {
    const make = engines[id];
    if (!make) continue;
    out[id] = (kind, sub) => {
      const e = make(kind, sub);
      if (!e) return e;
      // The getters (routeLine, liveShape) stay live: wrap, don't spread.
      return new Proxy(e, {
        get(t, p, r) {
          if (p === 'stream') return async (...a: Parameters<SurfaceEngine['stream']>) => { if (!skip()) await sleep(ms[id] ?? 0); return t.stream(...a); };
          return Reflect.get(t, p, r);
        },
      });
    };
  }
  return out;
}

// ---- the script ----

/** What a step can do: the same inputs she has. */
export interface TourCtx {
  /** Type `text` into the command input, then send it (the form's submit). */
  type(text: string): Promise<void>;
  /** Wait until the review window is open. */
  review(): Promise<void>;
  /** Point at Approve, then press it. */
  approve(): Promise<void>;
  /** Press a tile's button (by its text or aria-label). */
  press(tileKey: string, label: string): Promise<void>;
  /** Hold for `ms` (Pause holds longer; Next cuts it short). */
  hold(ms: number): Promise<void>;
  /** Wait until `cond` is true (at most `ms`). */
  until(cond: () => boolean, ms?: number): Promise<boolean>;
  /** The SIM phones have joined. */
  paired(): boolean;
  root: HTMLElement;
}

export interface TourStep {
  caption: string;
  run(c: TourCtx): Promise<void>;
  /** The real moment this simulated step stands for: a clip of our footage
   *  shown in the "Real room" card while the step runs. */
  realRoom?: RealRoomClipId;
}

const LAMP = 'lamp-wiz-lamp-1';
const SPEAKER = 'music-speaker-sim';
const GIMBAL = 'gimbal-tile';
const tileOn = (root: HTMLElement, key: string): boolean => !!root.querySelector(`[data-mc-tile="${key}"]`);

export const TOUR_STEPS: readonly TourStep[] = [
  { caption: 'Two simulated phones join the laptop (one has a gimbal stand).', realRoom: 'phone-board', async run(c) {
    await c.type('connect devices');
    await c.until(() => c.paired(), 15000);
    await c.hold(2500);
  } },
  { caption: 'Ask for a dashboard. Nano drafts it on this device (0 B sent), then Gemini refines it.', async run(c) {
    await c.type('Build me a dashboard to control all my devices');
    await c.review();
  } },
  { caption: 'Nothing changes until you approve. The review shows the plan and a receipt of what left the device.', realRoom: 'desk', async run(c) {
    await c.hold(3500);
    await c.approve();
    await c.until(() => tileOn(c.root, GIMBAL), 8000);
    await c.hold(2500);
  } },
  { caption: 'The lamp tile: Power, then Full brightness (simulated lamp).', realRoom: 'lamp', async run(c) {
    await c.press(LAMP, 'Power');
    await c.hold(1800);
    await c.press(LAMP, 'Full');
    await c.hold(2200);
  } },
  { caption: 'The speaker tile: Next track (simulated speaker).', async run(c) {
    await c.press(SPEAKER, 'Next');
    await c.hold(2800);
  } },
  { caption: 'The gimbal tile: Follow me (asks the simulated iPhone on its stand).', realRoom: 'gimbal', async run(c) {
    await c.press(GIMBAL, 'Follow me');
    await c.hold(2800);
  } },
  { caption: '“Draw the floor plan” — Gemini drafts checked geometry; you review it.', async run(c) {
    await c.type('Draw the floor plan');
    await c.review();
    await c.hold(3000);
    await c.approve();
    await c.until(() => !!c.root.querySelector('mc-plan-board svg, .mc-plan-board svg'), 6000);
    await c.hold(2500);
  } },
  { caption: '“Add a study next to bedroom 2” — one edit, decided on device.', async run(c) {
    await c.type('Add a study next to bedroom 2');
    await c.review();
    await c.hold(3000);
    await c.approve();
    await c.hold(2500);
  } },
  { caption: '“Make it 3D” — the same plan, extruded.', async run(c) {
    await c.type('Make it 3D');
    await c.hold(3500);
  } },
  { caption: '“Add Kannada” — Gemini writes a language pack; it is checked, then you approve it.', async run(c) {
    await c.type('Add Kannada');
    await c.review();
    await c.hold(3000);
    await c.approve();
    await c.until(() => document.documentElement.lang === 'kn', 5000);
    await c.hold(3500);
  } },
  { caption: 'And back to English.', async run(c) {
    await c.type('switch to English');
    await c.until(() => document.documentElement.lang !== 'kn', 5000);
    await c.hold(2500);
  } },
];

export const TOUR_END_LINE = 'That’s Mendcraft — try it live';
/** The tour's caption while "Show all boards" runs the rest of the steps. */
export const SHOW_ALL_LINE = 'Laying out every board';
/** The prepared review the hand practice opens for the thumbs up. */
export const PRACTICE_REVIEW_ASK = 'Build me a dashboard to control all my devices';

// ---- the player ----

export interface TourPlayerOptions {
  root: HTMLElement;
  steps?: readonly TourStep[];
  badge: string;
  /** The SIM phones have joined (the canvas's edge layout has a phone). */
  paired: () => boolean;
  /** Restart (default: reload this page — the tour keeps nothing). */
  restart?: () => void;
  /** Typing speed, ms per character. */
  typeMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Called once the last step finished. */
  onEnd?: () => void;
  /** A step failed (its error); the tour moves on. */
  onError?: (step: number, err: unknown) => void;
  /** The "Real room" card (default: a new one; tests pass their own). */
  realRoom?: RealRoomCard;
  /** The laptop hands (CanvasHandle.hands): with them the tour ends on an
   *  optional "try it with your hands" practice, and its controls get a
   *  button that jumps there. The camera starts only on the practice's own
   *  consent button. */
  hands?: PracticeHands;
  /** prefers-reduced-motion (the practice's hint animations). */
  reducedMotion?: () => boolean;
  /** Frame every board in view (default: the canvas's own Show everything
   *  button, the same path she has). */
  frameAll?: () => void;
}

export interface TourPlayer {
  start(): Promise<void>;
  pause(): void;
  play(): void;
  next(): void;
  /** Run every remaining step now, with no holds, then frame all boards. */
  showAll(): void;
  /** "Show all boards" is running the rest of the steps. */
  rushing(): boolean;
  isPaused(): boolean;
  step(): number;
  ended(): boolean;
  el: HTMLElement;
  destroy(): void;
}

export function createTourPlayer(o: TourPlayerOptions): TourPlayer {
  const steps = o.steps ?? TOUR_STEPS;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const typeMs = o.typeMs ?? 45;
  const doc = o.root.ownerDocument;
  let paused = false;
  /** Next was pressed: the rest of this step runs without its holds. */
  let rush = false;
  let index = -1;
  let done = false;
  let gone = false;
  /** "Try with your hands" was pressed: the steps end, the practice starts. */
  let jump = false;
  let practice: Practice | null = null;
  /** "Show all boards" was pressed: every step left runs with no holds. */
  let showingAll = false;
  /** "Use my hands" turned the camera on (the tour turns it off when it goes). */
  let handsMine = false;
  let handsCard: HandsConsent | null = null;

  const el = doc.createElement('div');
  el.className = 'mc-tour';
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', 'Judges tour');
  // Reachable by the palm cursor even when a dialog scopes the hands.
  el.dataset.handAlways = '';
  el.innerHTML = `
    <div class="mc-tour-badge" title="This tour replays prepared model answers and simulated devices. Nothing is sent to a model and no real device moves."></div>
    <p class="mc-tour-caption" aria-live="polite"></p>
    <div class="mc-tour-controls">
      <button type="button" class="mc-btn mc-tour-pause">Pause</button>
      <button type="button" class="mc-btn mc-tour-next">Next step</button>
      <button type="button" class="mc-btn mc-tour-restart">Restart</button>
      <button type="button" class="mc-btn mc-tour-all">Show all boards</button>
      ${o.hands ? '<button type="button" class="mc-btn mc-tour-use-hands" aria-pressed="false">Use my hands</button>' : ''}
      ${o.hands ? '<button type="button" class="mc-btn mc-tour-hands">Try with your hands</button>' : ''}
      <a class="mc-btn primary mc-tour-live" href="${LIVE_CANVAS_URL}">Try it live</a>
    </div>`;
  el.querySelector('.mc-tour-badge')!.textContent = o.badge;
  const caption = el.querySelector<HTMLElement>('.mc-tour-caption')!;
  const pauseBtn = el.querySelector<HTMLButtonElement>('.mc-tour-pause')!;
  const nextBtn = el.querySelector<HTMLButtonElement>('.mc-tour-next')!;
  const useHandsBtn = el.querySelector<HTMLButtonElement>('.mc-tour-use-hands');
  doc.body.append(el);
  const realRoom = o.realRoom ?? createRealRoomCard(doc);

  function render(): void {
    pauseBtn.textContent = paused ? 'Play' : 'Pause';
    pauseBtn.setAttribute('aria-pressed', String(paused));
    nextBtn.disabled = done || showingAll;
    pauseBtn.disabled = showingAll && !done;
    const handsOn = !!o.hands && o.hands.isOn();
    if (useHandsBtn) {
      useHandsBtn.textContent = handsOn ? 'Hands off' : 'Use my hands';
      useHandsBtn.setAttribute('aria-pressed', String(handsOn));
    }
    el.classList.toggle('is-paused', paused);
    el.classList.toggle('is-showing-all', showingAll && !done);
    el.classList.toggle('is-hands', handsOn);
    realRoom.setPaused(paused);
  }
  // Show all boards runs straight through: nothing pauses it.
  const setPaused = (p: boolean): void => { if (p && showingAll && !done) return; if (paused !== p) { paused = p; render(); } };
  pauseBtn.addEventListener('click', () => setPaused(!paused));
  nextBtn.addEventListener('click', () => { if (practice) { practice.skip(); return; } rush = true; setPaused(false); });
  /** The camera "Use my hands" turned on goes off (Restart, leaving). */
  async function handsOff(): Promise<void> {
    handsCard?.close(); handsCard = null;
    if (handsMine && o.hands?.isOn()) { handsMine = false; await o.hands.set(false).catch(() => undefined); }
    handsMine = false;
    render();
  }
  const restart = (): void => { void practice?.leave(); void handsOff(); (o.restart ?? (() => location.reload()))(); };
  el.querySelector('.mc-tour-restart')!.addEventListener('click', restart);
  el.querySelector('.mc-tour-hands')?.addEventListener('click', () => { handsCard?.close(); handsCard = null; jump = true; rush = true; setPaused(false); });
  el.querySelector('.mc-tour-all')!.addEventListener('click', () => showAll());
  useHandsBtn?.addEventListener('click', () => {
    const hands = o.hands!;
    if (hands.isOn()) { handsMine = true; void handsOff(); return; }
    if (handsCard) { handsCard.close(); handsCard = null; return; }
    const card = handsCard = askForHands({ doc, hands });
    void card.result.then((on) => {
      if (handsCard === card) handsCard = null;
      if (on) handsMine = true;
      // Gone meanwhile: the camera it started goes off again.
      if (on && gone) { void handsOff(); return; }
      render();
    });
  });
  // Leaving for the live app: the tour's camera goes off first.
  for (const a of el.querySelectorAll('.mc-tour-live')) a.addEventListener('click', () => { void handsOff(); });
  // Her own press or key on the canvas pauses the tour. The tour itself
  // never sends either (it clicks and fills the input), so they are hers.
  const userInput = (e: Event): void => {
    // In the practice her hands are the point: they never pause anything.
    if (done || practice) return;
    if (el.contains(e.target as Node)) return;
    setPaused(true);
  };
  o.root.addEventListener('pointerdown', userInput, true);
  o.root.addEventListener('keydown', userInput, true);
  render();

  async function hold(ms: number): Promise<void> {
    let waited = 0;
    while (!gone) {
      if (paused) { await sleep(80); continue; }
      if (rush || waited >= ms) return;
      const t = Math.min(80, ms - waited);
      await sleep(t);
      waited += t;
    }
  }
  async function until(cond: () => boolean, ms = 10000): Promise<boolean> {
    let waited = 0;
    while (!gone) {
      try { if (cond()) return true; } catch { /* not there yet */ }
      if (waited >= ms) return false;
      await sleep(80);
      if (!paused) waited += 80;
    }
    return false;
  }
  /** Ring a button for a moment before the tour presses it. Inline styles:
   *  tile buttons sit in shadow roots the page's CSS does not reach. */
  async function point(b: HTMLElement, ms: number): Promise<void> {
    if (typeof b.getBoundingClientRect === 'function') realRoom.avoid(b.getBoundingClientRect());
    const was = { outline: b.style.outline, offset: b.style.outlineOffset, shadow: b.style.boxShadow };
    b.classList.add('mc-tour-point');
    b.style.outline = '3px solid #E8A33C';
    b.style.outlineOffset = '3px';
    b.style.boxShadow = '0 0 0 8px rgb(232 163 60 / 0.25)';
    await hold(ms);
    b.classList.remove('mc-tour-point');
    b.style.outline = was.outline;
    b.style.outlineOffset = was.offset;
    b.style.boxShadow = was.shadow;
  }
  /** A tile below the fold (a tall dashboard): move the canvas the way her
   *  wheel would, so the press happens where she can see it. */
  async function bringIntoView(b: HTMLElement, tile: HTMLElement | null): Promise<void> {
    const win = doc.defaultView;
    if (!win || typeof b.getBoundingClientRect !== 'function') return;
    const r = b.getBoundingClientRect();
    const vh = win.innerHeight;
    if (!r.height || (r.top >= 90 && r.bottom <= vh - 200)) return;
    const dy = Math.round(r.top + r.height / 2 - vh * 0.4);
    const Wheel = (win as unknown as { WheelEvent?: typeof WheelEvent }).WheelEvent;
    if (!Wheel) return;
    // On the tile itself: its buttons sit in a shadow root.
    tile?.dispatchEvent(new Wheel('wheel', { deltaY: dy, deltaMode: 0, bubbles: true, cancelable: true, composed: true }));
    await hold(700);
  }
  const reviewOpen = (): HTMLButtonElement | null => {
    const d = o.root.querySelector<HTMLElement>('.mc-review-dialog');
    return d && !d.hidden ? d.querySelector<HTMLButtonElement>('.mc-review-approve') : null;
  };
  const ctx: TourCtx = {
    root: o.root,
    paired: () => { try { return o.paired(); } catch { return false; } },
    hold,
    until,
    async type(text) {
      const input = o.root.querySelector<HTMLInputElement>('#mc-say-in');
      const form = o.root.querySelector<HTMLFormElement>('.mc-say');
      if (!input || !form) throw new Error('no command input');
      input.value = '';
      input.classList.add('mc-tour-typing');
      for (const ch of text) {
        input.value += ch;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        if (!rush) await hold(typeMs);
      }
      await hold(500);
      input.classList.remove('mc-tour-typing');
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    },
    async review() {
      if (!(await until(() => !!reviewOpen(), 20000))) throw new Error('the review did not open');
    },
    async approve() {
      const b = await until(() => !!reviewOpen(), 20000) ? reviewOpen() : null;
      if (!b) throw new Error('no review to approve');
      await point(b, 1400);
      b.click();
    },
    async press(tileKey, label) {
      const find = (): HTMLButtonElement | undefined => {
        const t = o.root.querySelector<HTMLElement>(`[data-mc-tile="${tileKey}"]`);
        return [...(t?.shadowRoot?.querySelectorAll<HTMLButtonElement>('button') ?? t?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
          .find((x) => x.textContent?.trim() === label || x.getAttribute('aria-label') === label);
      };
      if (!(await until(() => !!find(), 6000))) throw new Error(`no ${label} on ${tileKey}`);
      const b = find()!;
      await bringIntoView(b, o.root.querySelector<HTMLElement>(`[data-mc-tile="${tileKey}"]`));
      await point(b, 900);
      b.click();
    },
  };

  /** "Show all boards": leave the practice (if it runs), then every step left
   *  runs at once through the same paths, then all boards are framed. */
  function showAll(): void {
    if (done) { frameAll(); return; }
    if (showingAll) return;
    showingAll = true;
    rush = true;
    jump = false;
    paused = false;
    realRoom.show(null);
    practice?.skip();
    render();
  }
  function frameAll(): void {
    try {
      if (o.frameAll) o.frameAll();
      else o.root.querySelector<HTMLElement>('[data-cmd=everything]')?.click();
    } catch (err) { o.onError?.(index, err); }
  }
  /** A review the practice opened and nobody decided: rejected, nothing added. */
  function dropOpenReview(): void {
    const d = o.root.querySelector<HTMLElement>('.mc-review-dialog');
    if (d && !d.hidden) d.querySelector<HTMLButtonElement>('.mc-review-reject')?.click();
  }

  /** The optional last step: consent, then the checklist the real hands tick. */
  async function runPractice(): Promise<PracticeResult> {
    if (!o.hands) return 'skipped';
    handsCard?.close(); handsCard = null;
    rush = false;
    realRoom.show(null);
    el.classList.add('is-practice');
    caption.textContent = `Optional · ${PRACTICE_TITLE}`;
    const p = practice = createPractice({
      doc,
      hands: o.hands,
      reducedMotion: o.reducedMotion,
      reviewOpen: () => !!reviewOpen(),
      openReview: async () => { if (!reviewOpen()) await ctx.type(PRACTICE_REVIEW_ASK); await ctx.review(); },
    });
    const r = await p.run();
    await p.leave();
    practice = null;
    el.classList.remove('is-practice');
    return r;
  }

  function end(finished = false): void {
    done = true;
    realRoom.show(null);
    caption.textContent = '';
    const card = doc.createElement('div');
    card.className = 'mc-tour-end';
    card.setAttribute('role', 'status');
    card.innerHTML = `<p class="mc-tour-end-line"></p><div class="mc-tour-end-actions"><a class="mc-btn primary mc-tour-live" href="${LIVE_CANVAS_URL}">Try it live</a>${finished ? '<button type="button" class="mc-btn mc-tour-end-restart">Restart</button>' : ''}</div>`;
    card.querySelector('.mc-tour-end-line')!.textContent = finished ? PRACTICE_FINISH : TOUR_END_LINE;
    card.querySelector('.mc-tour-end-restart')?.addEventListener('click', restart);
    // With hands on, the camera stays on here so a fist tap can press these.
    card.querySelector('.mc-tour-live')?.addEventListener('click', () => { void handsOff(); });
    el.prepend(card);
    el.classList.add('is-ended');
    render();
    o.onEnd?.();
  }

  return {
    el,
    async start() {
      let i = 0;
      for (;;) {
        for (; i < steps.length && !gone && !jump; i++) {
          index = i;
          rush = showingAll;
          caption.textContent = showingAll
            ? `${SHOW_ALL_LINE} · step ${i + 1} of ${steps.length}`
            : `Step ${i + 1} of ${steps.length} · ${steps[i]!.caption}`;
          realRoom.show(showingAll ? null : steps[i]!.realRoom ?? null);
          try { await steps[i]!.run(ctx); } catch (err) { o.onError?.(i, err); }
          // A paused tour stays on this step until Play (or Next).
          while (paused && !rush && !gone) await sleep(80);
        }
        if (gone) return;
        if (showingAll) {
          dropOpenReview();
          end();
          frameAll();
          return;
        }
        const r = await runPractice();
        if (gone) return;
        // Show all boards from the practice: the steps it jumped over run now.
        if (showingAll) { jump = false; dropOpenReview(); continue; }
        end(r === 'finished');
        return;
      }
    },
    pause: () => setPaused(true),
    play: () => setPaused(false),
    next: () => { rush = true; setPaused(false); },
    showAll,
    rushing: () => showingAll && !done,
    isPaused: () => paused,
    step: () => index,
    ended: () => done,
    destroy() {
      gone = true;
      o.root.removeEventListener('pointerdown', userInput, true);
      o.root.removeEventListener('keydown', userInput, true);
      realRoom.destroy();
      void practice?.leave();
      void handsOff();
      el.remove();
    },
  };
}
