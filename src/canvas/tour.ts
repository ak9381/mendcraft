// The judges tour (/judges → /canvas.html?tour=1): the real canvas, driven
// step by step through the same paths she uses — words typed into the input
// and sent, the review's Approve button, the tiles' own buttons. Every model
// turn is answered by the replay engines from prepared replies bundled for
// the tour (tests/fixtures/replies/, model outputs only); the lamp, speaker,
// gimbal and phones are simulated. No live model and no relay. The camera
// starts only when the visitor presses Turn on camera (hand warm up and hand
// control, tracked in the browser). A badge says so the whole time, and
// "Try it live" opens the real canvas.
import type { EngineId, SurfaceEngine } from './aiTurn';
import type { TurnKind } from './replayEngine';
import { LIVE_CANVAS_URL } from './bootFlags';
import { createRealRoomCard, type RealRoomCard, type RealRoomClipId } from './tourRealRoom';
import { createGuide, type Guide } from './tourGuide';
import type { HandPracticeEvent } from './canvasApp';
import {
  handCursorPoint, HANDS_IDLE_MS, HANDS_PAUSED_LINE, HANDS_RESUME_SHOW_MS, HANDS_RESUMING_LINE, inside, isHandInteraction,
  PALM_MOVE_PX, SELF_VIEW_LABEL, type Pt,
} from './tourLiveHands';
import { askForHands, createPractice, HANDS_BAR_HINT, PRACTICE_FINISH, PRACTICE_TITLE, type HandsConsent, type Practice, type PracticeHands, type PracticeResult } from './tourPractice';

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
  /** How many phones have joined (the second, the iPhone, carries the stand). */
  phones(): number;
  root: HTMLElement;
}

export interface TourStep {
  caption: string;
  /** A model answers in this step: the AI activity drawer shows it. */
  models?: boolean;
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
    // Both phones, even when rushed: the gimbal tile needs the iPhone's stand.
    await c.until(() => c.phones() >= 2, 6000);
    await c.hold(2500);
  } },
  { caption: 'Ask for a dashboard. Nano drafts it on this device (0 B sent), then Gemini refines it.', realRoom: 'monitor-dashboard', models: true, async run(c) {
    await c.type('Build me a dashboard to control all my devices');
    await c.review();
  } },
  { caption: 'Nothing changes until you approve. The review shows the plan and a receipt of what left the device.', realRoom: 'desk', models: true, async run(c) {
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
  { caption: '“Draw the floor plan.” Gemini drafts checked geometry, and you review it.', realRoom: 'monitor-floorplan', models: true, async run(c) {
    await c.type('Draw the floor plan');
    await c.review();
    await c.hold(3000);
    await c.approve();
    await c.until(() => !!c.root.querySelector('mc-plan-board svg, .mc-plan-board svg'), 6000);
    await c.hold(2500);
  } },
  { caption: '“Add a study next to bedroom 2.” One edit, decided on this device.', realRoom: 'monitor-study', models: true, async run(c) {
    await c.type('Add a study next to bedroom 2');
    await c.review();
    await c.hold(3000);
    await c.approve();
    await c.hold(2500);
  } },
  { caption: '“Make it 3D.” The same plan, now in 3D.', async run(c) {
    await c.type('Make it 3D');
    await c.hold(3500);
  } },
];

export const TOUR_END_LINE = 'That’s Mendcraft. Try it live.';
/** The tour's caption while "Show all boards" runs the rest of the steps. */
export const SHOW_ALL_LINE = 'Laying out every board';
/** The tour's caption while its hands setup card waits for a choice. */
export const SETUP_LINE = 'Turn on your camera to drive the tour with your hands, or watch without it.';
/** The caption while the canvas's Register scan runs. */
export const REGISTER_LINE = 'Register your face and hands: follow the card on screen.';
/** The caption while the hand warm up runs. */
export const GUIDE_LINE = 'Hand warm up: follow the card on screen.';
/** The Next popup (hands on): the gesture, one line, the button fallback. */
export const NEXT_POP_LINE = 'Thumbs up for the next step';
export const NEXT_POP_SUB = 'Hold a right thumbs up still, or press Next step.';
export const APPROVE_POP_LINE = 'Thumbs up to approve';
export const APPROVE_POP_SUB = 'Hold a right thumbs up still, or press Approve.';
/** The AI monitor: Nano on this device and Gemini in the cloud, side by side,
 *  fed live by this tab over a BroadcastChannel (aiFeed.ts). */
export const MONITOR_URL = '/monitor.html';
export const MONITOR_BUTTON = 'Open AI monitor';
export const MONITOR_POP_LINE = 'Watch both models work: open the AI monitor';
export const MONITOR_POP_SUB = 'Nano on this device, Gemini in the cloud, and what crosses between them. It opens in a new tab.';
export const MONITOR_OPENED = 'The AI monitor opened in a new tab.';
/** A hand press is not a real click to the browser, so it cannot open a tab. */
export const MONITOR_WAIT = 'Your browser opens a new tab only on a real click. Click anywhere or press a key and the AI monitor opens.';
export const MONITOR_BLOCKED = 'Your browser blocked the new tab. Allow pop ups for this site, then press Open AI monitor again.';
/** The step that first asks a model (the dashboard): the monitor prompt shows here. */
export const MONITOR_STEP = 1;
/** The prepared review the hand practice opens for the thumbs up. */
export const PRACTICE_REVIEW_ASK = 'Build me a dashboard to control all my devices';

// ---- the player ----

export interface TourPlayerOptions {
  root: HTMLElement;
  steps?: readonly TourStep[];
  badge: string;
  /** The SIM phones have joined (the canvas's edge layout has a phone). */
  paired: () => boolean;
  /** Phones joined so far (default: 2 once paired). */
  phones?: () => number;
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
  /** The tour opens on the hands setup modal (it waits for a choice), then
   *  the hand warm up (tourGuide.ts, its Register step is the canvas's own
   *  scan); with hands on, each step waits for a right thumbs up (or Next
   *  step). "Watch without camera" or a camera that fails: the tour plays
   *  with buttons. */
  handsFirst?: boolean;
  /** The first step starts at least this long after start() (the canvas
   *  settles); the setup card itself shows at once. */
  settleMs?: number;
  /** Open the AI monitor tab (default: window.open on MONITOR_URL). Returns
   *  the tab, or null when the browser blocked it. */
  openMonitor?: () => unknown;
  /** The press that asks for the monitor is a real one (the browser lets it
   *  open a tab). Default: navigator.userActivation, true where unknown. */
  userActive?: () => boolean;
  /** Show the canvas's AI activity drawer (model steps, not Show all boards). */
  showAiActivity?: () => void;
  /** Clock for the hands pause (tests pass a fake one). */
  now?: () => number;
  /** Where the palm cursor is on screen (default: the canvas's hand cursor). */
  handCursor?: () => Pt | null;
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
  /** Next was pressed (button or thumbs up) since this step began. */
  let advance = false;
  /** The Register scan is on screen: the tour waits. */
  let scanning = false;
  /** The setup card is waiting (resolve: the tour starts). */
  let setupDone: (() => void) | null = null;
  /** The hand warm up on screen (tourGuide.ts). */
  let guide: Guide | null = null;
  /** The warm up ran to its end: the walkthrough's end needs no practice. */
  let guided = false;

  const el = doc.createElement('div');
  el.className = 'mc-tour';
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', 'Judges tour');
  // Reachable by the palm cursor even when a dialog scopes the hands.
  el.dataset.handAlways = '';
  el.innerHTML = `
    <div class="mc-tour-badge" title="This tour replays prepared model answers and simulated devices. Nothing is sent to a model and no real device moves."></div>
    <p class="mc-tour-handchip" role="status" aria-live="polite" hidden></p>
    <figure class="mc-tour-cam" hidden><figcaption class="mc-tour-cam-label"></figcaption><div class="mc-tour-cam-view"></div></figure>
    <p class="mc-tour-caption" aria-live="polite"></p>
    <p class="mc-tour-note" role="status" aria-live="polite" hidden></p>
    <p class="mc-tour-hint" hidden><span class="mc-tour-hint-glyph" aria-hidden="true">✋ ✊</span> <span class="mc-tour-hint-text"></span></p>
    <div class="mc-tour-controls">
      <button type="button" class="mc-btn mc-tour-pause">Pause</button>
      <button type="button" class="mc-btn mc-tour-next">Next step</button>
      <button type="button" class="mc-btn mc-tour-restart">Restart</button>
      <button type="button" class="mc-btn mc-tour-all">Show all boards</button>
      <button type="button" class="mc-btn mc-tour-monitor">${MONITOR_BUTTON}</button>
      ${o.hands ? '<button type="button" class="mc-btn mc-tour-use-hands" aria-pressed="false">Use my hands</button>' : ''}
      ${o.hands ? '<button type="button" class="mc-btn mc-tour-hands">Try with your hands</button>' : ''}
      <a class="mc-btn primary mc-tour-live" href="${LIVE_CANVAS_URL}">Try it live</a>
    </div>`;
  el.querySelector('.mc-tour-badge')!.textContent = o.badge;
  const caption = el.querySelector<HTMLElement>('.mc-tour-caption')!;
  const pauseBtn = el.querySelector<HTMLButtonElement>('.mc-tour-pause')!;
  const nextBtn = el.querySelector<HTMLButtonElement>('.mc-tour-next')!;
  const useHandsBtn = el.querySelector<HTMLButtonElement>('.mc-tour-use-hands');
  const hint = el.querySelector<HTMLElement>('.mc-tour-hint')!;
  hint.querySelector('.mc-tour-hint-text')!.textContent = HANDS_BAR_HINT;
  const handChip = el.querySelector<HTMLElement>('.mc-tour-handchip')!;
  const cam = el.querySelector<HTMLElement>('.mc-tour-cam')!;
  const camView = el.querySelector<HTMLElement>('.mc-tour-cam-view')!;
  el.querySelector('.mc-tour-cam-label')!.textContent = SELF_VIEW_LABEL;
  doc.body.append(el);
  // The Next popup: hard to miss, over the canvas, never over the tour bar.
  const pop = doc.createElement('div');
  pop.className = 'mc-tour-pop';
  pop.setAttribute('role', 'status');
  pop.hidden = true;
  pop.innerHTML = `<span class="mc-tour-pop-glyph" aria-hidden="true">👍</span><span class="mc-tour-pop-body"><span class="mc-tour-pop-line"></span><span class="mc-tour-pop-sub"></span></span><button type="button" class="mc-btn primary mc-tour-pop-next">Next step</button>`;
  try { if (doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches || o.reducedMotion?.()) pop.classList.add('is-still'); } catch { /* no matchMedia */ }
  doc.body.append(pop);
  pop.querySelector('.mc-tour-pop-next')!.addEventListener('click', () => nextBtn.click());
  const realRoom = o.realRoom ?? createRealRoomCard(doc);

  // ---- the AI monitor (a new tab) ----
  const note = el.querySelector<HTMLElement>('.mc-tour-note')!;
  const say = (t: string): void => { note.textContent = t; note.hidden = !t; };
  /** The monitor prompt: big, at the first build step, until opened or waved off. */
  const monPop = doc.createElement('div');
  monPop.className = 'mc-tour-pop mc-tour-monpop is-top';
  monPop.setAttribute('role', 'status');
  monPop.dataset.handAlways = '';
  monPop.hidden = true;
  monPop.innerHTML = `<span class="mc-tour-pop-glyph mc-tour-monpop-glyph" aria-hidden="true">⇄</span><span class="mc-tour-pop-body"><span class="mc-tour-pop-line"></span><span class="mc-tour-pop-sub"></span></span><span class="mc-tour-monpop-actions"><button type="button" class="mc-btn primary mc-tour-monpop-open"></button><button type="button" class="mc-btn mc-tour-monpop-later">Not now</button></span>`;
  monPop.querySelector('.mc-tour-pop-line')!.textContent = MONITOR_POP_LINE;
  monPop.querySelector('.mc-tour-pop-sub')!.textContent = MONITOR_POP_SUB;
  monPop.querySelector('.mc-tour-monpop-open')!.textContent = MONITOR_BUTTON;
  doc.body.append(monPop);
  /** Opened once, or waved off: the prompt does not come back. */
  let monitorAsked = false;
  /** A hand press asked for it: the next real click or key opens it. */
  let monitorArmed = false;
  /** The real input that opened the monitor (it does not also pause the tour). */
  let monitorEvent: Event | null = null;
  const userActive = o.userActive ?? ((): boolean => {
    const ua = (doc.defaultView?.navigator as { userActivation?: { isActive?: boolean } } | undefined)?.userActivation;
    return ua && typeof ua.isActive === 'boolean' ? ua.isActive : true;
  });
  const openTab = o.openMonitor ?? ((): unknown => doc.defaultView?.open(MONITOR_URL, 'mendcraft-monitor') ?? null);
  function openMonitor(): void {
    monitorAsked = true;
    monPop.hidden = true;
    if (!userActive()) { armMonitor(); return; }
    let tab: unknown = null;
    try { tab = openTab(); } catch { tab = null; }
    say(tab ? MONITOR_OPENED : MONITOR_BLOCKED);
  }
  const onRealInput = (e: Event): void => {
    if (!e.isTrusted || !monitorArmed) return;
    if (e.type === 'keydown' && ['Escape', 'Shift', 'Control', 'Alt', 'Meta'].includes((e as KeyboardEvent).key)) return;
    monitorArmed = false;
    monitorEvent = e;
    doc.removeEventListener('pointerdown', onRealInput, true);
    doc.removeEventListener('keydown', onRealInput, true);
    openMonitor();
  };
  function armMonitor(): void {
    say(MONITOR_WAIT);
    if (monitorArmed) return;
    monitorArmed = true;
    doc.addEventListener('pointerdown', onRealInput, true);
    doc.addEventListener('keydown', onRealInput, true);
  }
  el.querySelector('.mc-tour-monitor')!.addEventListener('click', openMonitor);
  monPop.querySelector('.mc-tour-monpop-open')!.addEventListener('click', openMonitor);
  monPop.querySelector('.mc-tour-monpop-later')!.addEventListener('click', () => { monitorAsked = true; monPop.hidden = true; });
  /** Shown from the first build step through its review; never during Show all boards. */
  function showMonPop(i: number): void {
    monPop.hidden = monitorAsked || done || showingAll || i < MONITOR_STEP || i > MONITOR_STEP + 1;
  }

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
    hint.hidden = !handsOn || done || !!practice;
    handChip.hidden = !handPaused;
    syncCam();
    realRoom.setPaused(paused);
  }
  // ---- the judge's own camera view, docked in the tour panel ----
  /** Where the canvas keeps its camera preview (it goes back there). */
  let camHome: { el: HTMLElement; parent: Node } | null = null;
  function syncCam(): void {
    const want = !!o.hands && o.hands.isOn() && !done && !gone;
    const all = [...doc.querySelectorAll<HTMLElement>('.mc-face-preview')];
    const preview = all[all.length - 1] ?? null;
    if (want && preview && preview.parentNode !== camView) {
      if (camHome && camHome.el !== preview && camHome.el.parentNode === camView) camHome.parent.appendChild(camHome.el);
      camHome = { el: preview, parent: preview.parentNode ?? o.root };
      camView.append(preview);
    } else if (!want && camHome && camHome.el.parentNode === camView) {
      camHome.parent.appendChild(camHome.el);
    }
    const docked = camView.firstElementChild as HTMLElement | null;
    cam.hidden = !want || !docked || docked.hidden;
  }

  // ---- hands any time = pause ----
  const now = o.now ?? ((): number => Date.now());
  const cursorAt = o.handCursor ?? ((): Pt | null => handCursorPoint(doc));
  /** The judge's hands paused the tour (it resumes itself after a quiet spell). */
  let handPaused = false;
  let lastHandAt = 0;
  let lastPalm: Pt | null = null;
  /** The walkthrough is playing with the camera on (not the warm up, practice or Show all). */
  const handsLive = (): boolean => !!o.hands && o.hands.isOn() && !done && !gone && !practice && !scanning && !showingAll && index >= 0;
  // The tour's own panels and an open review (pressing Approve moves the tour on, it is not a detour).
  const overTourUi = (p: Pt | null): boolean => !!p && inside(p, [el, pop, monPop, realRoom.el, o.root.querySelector<HTMLElement>('.mc-review-dialog:not([hidden])')]);
  function handUsed(): void {
    lastHandAt = now();
    if (handPaused) { if (handChip.textContent !== HANDS_PAUSED_LINE) handChip.textContent = HANDS_PAUSED_LINE; return; }
    // Paused by hand already (Pause, her mouse): that pause is hers to end.
    if (paused) return;
    handPaused = true;
    handChip.textContent = HANDS_PAUSED_LINE;
    paused = true;
    render();
  }
  function clearHandPause(): void {
    if (!handPaused) return;
    handPaused = false;
    render();
  }
  function onHandEvent(ev: HandPracticeEvent): void {
    if (!handsLive() || !isHandInteraction(ev)) return;
    const at = cursorAt();
    if (ev.kind === 'palmCursor') {
      // A hand resting still, or a cursor on the tour's own controls, is not using the canvas.
      const moved = !!at && !!lastPalm && Math.hypot(at.x - lastPalm.x, at.y - lastPalm.y) >= PALM_MOVE_PX;
      lastPalm = at;
      if (!moved || overTourUi(at)) return;
    } else if (overTourUi(at)) return;
    handUsed();
  }
  /** Called from every waiting loop: quiet long enough, no board held: play on. */
  function checkHandResume(): void {
    if (!handPaused) return;
    if (!paused || !handsLive()) { clearHandPause(); return; }
    let holding = false;
    try { holding = !!o.hands?.holding?.(); } catch { holding = false; }
    if (holding) { lastHandAt = now(); if (handChip.textContent !== HANDS_PAUSED_LINE) handChip.textContent = HANDS_PAUSED_LINE; return; }
    const idle = now() - lastHandAt;
    if (idle >= HANDS_IDLE_MS + HANDS_RESUME_SHOW_MS) { handPaused = false; paused = false; render(); return; }
    if (idle >= HANDS_IDLE_MS && handChip.textContent !== HANDS_RESUMING_LINE) handChip.textContent = HANDS_RESUMING_LINE;
  }
  const offHands = o.hands ? o.hands.onEvent(onHandEvent) : null;
  /** "next": waiting for Next; "approve": a review is open (thumbs up approves it). */
  function showPop(mode: 'next' | 'approve' | null): void {
    if (!mode) { if (!pop.hidden) pop.hidden = true; return; }
    const wasHidden = pop.hidden;
    if (pop.dataset.mode !== mode) {
      pop.dataset.mode = mode;
      pop.querySelector('.mc-tour-pop-line')!.textContent = mode === 'next' ? NEXT_POP_LINE : APPROVE_POP_LINE;
      pop.querySelector('.mc-tour-pop-sub')!.textContent = mode === 'next' ? NEXT_POP_SUB : APPROVE_POP_SUB;
      pop.querySelector<HTMLElement>('.mc-tour-pop-next')!.hidden = mode !== 'next';
    }
    pop.hidden = false;
    if (wasHidden) placePop();
  }
  /** Bottom centre or top centre, whichever covers less of the open review,
   *  the board in focus and the tour bar (it is compact either way). */
  function placePop(): void {
    pop.classList.remove('is-top');
    if (!monPop.hidden || typeof pop.getBoundingClientRect !== 'function') return;
    const blocks = [
      o.root.querySelector<HTMLElement>('.mc-review-dialog:not([hidden])'),
      o.root.querySelector<HTMLElement>('.mc-frame.focused'),
      el,
    ].filter((x): x is HTMLElement => !!x).map((x) => x.getBoundingClientRect());
    const cover = (): number => {
      const p = pop.getBoundingClientRect();
      let a = 0;
      for (const r of blocks) a += Math.max(0, Math.min(p.right, r.right) - Math.max(p.left, r.left)) * Math.max(0, Math.min(p.bottom, r.bottom) - Math.max(p.top, r.top));
      return a;
    };
    const bottom = cover();
    if (!bottom) return;
    pop.classList.add('is-top');
    if (cover() >= bottom) pop.classList.remove('is-top');
  }
  const handsDriving = (): boolean => !!o.hands && o.hands.isOn() && !practice && !done && !showingAll;
  /** With hands on, a step that finished waits here for the judge's Next. */
  async function waitForNext(): Promise<void> {
    while (!gone && !advance && handsDriving()) {
      checkHandResume();
      syncCam();
      if (scanning) { await sleep(80); continue; }
      // A review open: her thumbs up approves it, and that moves the tour on.
      const review = reviewOpen();
      showPop(review ? 'approve' : 'next');
      await sleep(80);
      if (review && !reviewOpen()) break;
    }
    showPop(null);
  }
  // Show all boards runs straight through: nothing pauses it.
  const setPaused = (p: boolean): void => { if (p && showingAll && !done) return; if (paused !== p) { paused = p; render(); } };
  pauseBtn.addEventListener('click', () => { const was = paused; clearHandPause(); setPaused(!was); });
  nextBtn.addEventListener('click', () => {
    clearHandPause();
    if (practice) { practice.skip(); return; }
    rush = true; advance = true; showPop(null); setPaused(false);
  });
  /** The camera "Use my hands" turned on goes off (Restart, leaving). */
  async function handsOff(): Promise<void> {
    handsCard?.close(); handsCard = null;
    guide?.leave(); guide = null;
    showPop(null);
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
    openHandsCard('Not now');
  });
  /** The consent card; once the camera is on, the canvas's Register scan
   *  (skipped when already registered), then the Next popup. */
  function openHandsCard(skipLabel: string, modal = false): HandsConsent {
    const card = handsCard = askForHands({ doc, hands: o.hands!, skipLabel, modal, onOn: () => { void handsCameOn(); } });
    void card.result.then((c) => {
      if (handsCard === card && c !== 'no-camera') handsCard = null;
      // No camera: the tour starts with buttons (the card offers Try again).
      if (c !== 'on') setupDone?.();
      render();
    });
    return card;
  }
  async function handsCameOn(): Promise<void> {
    handsCard = null;
    handsMine = true;
    // Gone meanwhile: the camera it started goes off again.
    if (gone || done) { void handsOff(); return; }
    render();
    // The hand warm up, one gesture at a time (its Register step runs the
    // canvas's real scan). The walkthrough waits meanwhile.
    scanning = true;
    const said = caption.textContent;
    el.classList.add('is-guide');
    showPop(null);
    realRoom.show(null);
    const g = guide = createGuide({
      doc, hands: o.hands!, sleep, reducedMotion: o.reducedMotion,
      onStep: (_i, st) => { caption.textContent = st.id === 'register' ? REGISTER_LINE : GUIDE_LINE; },
    });
    const r = await g.run();
    if (guide === g) guide = null;
    el.classList.remove('is-guide');
    scanning = false;
    if (r === 'done') guided = true;
    if (caption.textContent === REGISTER_LINE || caption.textContent === GUIDE_LINE) caption.textContent = said;
    if (gone || done) { void handsOff(); return; }
    render();
    setupDone?.();
  }
  // Leaving for the live app: the tour's camera goes off first.
  for (const a of el.querySelectorAll('.mc-tour-live')) a.addEventListener('click', () => { void handsOff(); });
  // Her own press or key on the canvas pauses the tour. The tour itself
  // never sends either (it clicks and fills the input), so they are hers.
  const userInput = (e: Event): void => {
    // In the practice her hands are the point: they never pause anything.
    if (done || practice) return;
    if (e === monitorEvent) return;
    if (el.contains(e.target as Node) || monPop.contains(e.target as Node)) return;
    // A press the hands made (a fist tap is not a real click): the hands pause,
    // which plays on by itself. Her own mouse or key: paused until she plays.
    if (!e.isTrusted && handsLive()) { handUsed(); return; }
    clearHandPause();
    setPaused(true);
  };
  o.root.addEventListener('pointerdown', userInput, true);
  o.root.addEventListener('keydown', userInput, true);
  render();

  async function hold(ms: number): Promise<void> {
    let waited = 0;
    while (!gone) {
      syncCam();
      if ((paused || scanning) && !showingAll) { checkHandResume(); await sleep(80); continue; }
      // Hands drive the tour: the Next popup stays up the whole step.
      if (handsDriving() && !scanning) showPop(reviewOpen() ? 'approve' : 'next');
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
      checkHandResume();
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
    phones: () => { try { return o.phones ? o.phones() : o.paired() ? 2 : 0; } catch { return 0; } },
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
      // Steps open the review first (review()); closed by now means she
      // decided it herself (a thumbs up with hands on): nothing to press.
      const b = reviewOpen();
      if (!b) return;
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
    showPop(null);
    monPop.hidden = true;
    // From the setup card: watch it all without the camera.
    if (setupDone && !o.hands?.isOn()) { handsCard?.close(); handsCard = null; }
    guide?.leave(); guide = null;
    setupDone?.();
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
    monPop.hidden = true;
    // The tour is over: the camera it turned on goes off.
    void handsOff();
    realRoom.show(null);
    caption.textContent = '';
    const card = doc.createElement('div');
    card.className = 'mc-tour-end';
    card.setAttribute('role', 'status');
    card.innerHTML = `<p class="mc-tour-end-line"></p><div class="mc-tour-end-actions"><a class="mc-btn primary mc-tour-live" href="${LIVE_CANVAS_URL}">Try it live</a>${finished ? '<button type="button" class="mc-btn mc-tour-end-restart">Restart</button>' : ''}</div>`;
    card.querySelector('.mc-tour-end-line')!.textContent = finished ? PRACTICE_FINISH : TOUR_END_LINE;
    card.querySelector('.mc-tour-end-restart')?.addEventListener('click', restart);
    // With hands on, the camera stays on here so a hand press (the held right
    // thumbs up, or the backup fist tap) can press these.
    card.querySelector('.mc-tour-live')?.addEventListener('click', () => { void handsOff(); });
    el.prepend(card);
    el.classList.add('is-ended');
    render();
    o.onEnd?.();
  }

  return {
    el,
    async start() {
      const t0 = Date.now();
      // Hands first: the setup card, then (camera on) the Register scan.
      if (o.handsFirst && o.hands && !showingAll) {
        caption.textContent = SETUP_LINE;
        await new Promise<void>((resolve) => {
          setupDone = () => { setupDone = null; resolve(); };
          if (o.hands!.isOn()) { void handsCameOn(); return; }
          // The modal waits for a choice (no timer): only a camera that will
          // not start lets the tour play on with buttons.
          openHandsCard('Watch without camera', true);
        });
        if (gone) return;
      }
      const settle = (o.settleMs ?? 0) - (Date.now() - t0);
      if (settle > 0 && !showingAll) await sleep(settle);
      if (gone) return;
      let i = 0;
      for (;;) {
        for (; i < steps.length && !gone && !jump; i++) {
          index = i;
          rush = showingAll;
          advance = false;
          caption.textContent = showingAll
            ? `${SHOW_ALL_LINE} · step ${i + 1} of ${steps.length}`
            : `Step ${i + 1} of ${steps.length} · ${steps[i]!.caption}`;
          // The hands card (camera off, Try again) sits where the clip would.
          realRoom.show(showingAll || handsCard ? null : steps[i]!.realRoom ?? null);
          showMonPop(i);
          if (steps[i]!.models && !showingAll) { try { o.showAiActivity?.(); } catch { /* best effort */ } }
          try { await steps[i]!.run(ctx); } catch (err) { o.onError?.(i, err); }
          // A paused tour stays on this step until Play (or Next).
          while (paused && !rush && !gone) { checkHandResume(); await sleep(80); }
          // Hands on: the judge moves the tour on (thumbs up or Next step).
          await waitForNext();
        }
        if (gone) return;
        if (showingAll) {
          dropOpenReview();
          end();
          frameAll();
          return;
        }
        // Warmed up and still on hands: they used it the whole way, no practice.
        if (guided && o.hands?.isOn()) { end(true); return; }
        const r = await runPractice();
        if (gone) return;
        // Show all boards from the practice: the steps it jumped over run now.
        if (showingAll) { jump = false; dropOpenReview(); continue; }
        end(r === 'finished');
        return;
      }
    },
    pause: () => { clearHandPause(); setPaused(true); },
    play: () => { clearHandPause(); setPaused(false); },
    next: () => { clearHandPause(); rush = true; setPaused(false); },
    showAll,
    rushing: () => showingAll && !done,
    isPaused: () => paused,
    step: () => index,
    ended: () => done,
    destroy() {
      gone = true;
      offHands?.();
      if (camHome && camHome.el.parentNode === camView) camHome.parent.appendChild(camHome.el);
      o.root.removeEventListener('pointerdown', userInput, true);
      o.root.removeEventListener('keydown', userInput, true);
      realRoom.destroy();
      void practice?.leave();
      void handsOff();
      setupDone?.();
      pop.remove();
      monPop.remove();
      doc.removeEventListener('pointerdown', onRealInput, true);
      doc.removeEventListener('keydown', onRealInput, true);
      el.remove();
    },
  };
}
