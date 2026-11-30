// @vitest-environment happy-dom
// The judges tour's optional "try it with your hands" step: consent first (the
// camera starts only on its button), a checklist the REAL hand pipeline ticks
// (here a fake recognizer emitting CanvasHandle.hands events), a finish card,
// and the camera off again whenever the step is left.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type { HandPracticeEvent } from '../../src/canvas/canvasApp';
import {
  createPractice, HANDS_FIRST_PRIVACY, HANDS_FIRST_TEXT, HANDS_TITLE, PRACTICE_CONSENT, PRACTICE_FINISH, PRACTICE_ITEMS, PRACTICE_LOOK, PRACTICE_NO_CAMERA, PRACTICE_TITLE,
  type PracticeHands,
} from '../../src/canvas/tourPractice';
import { APPROVE_POP_LINE, createTourPlayer, NEXT_POP_LINE, PRACTICE_REVIEW_ASK, SETUP_LINE, TOUR_END_LINE, type TourStep } from '../../src/canvas/tour';
import { GUIDE_STEPS } from '../../src/canvas/tourGuide';
import { LAPTOP_GESTURES, TOUR_NEXT } from '../../src/canvas/gestureBindings';
import { HAND_PRESS, INTERACTIVE } from '../../src/canvas/handPointer';

/** A fake recognizer: the hands API the canvas gives, driven by the test. */
function fakeHands(start: { ok: boolean; why?: string } = { ok: true }) {
  let on = false;
  const subs = new Set<(ev: HandPracticeEvent) => void>();
  const set = vi.fn(async (want: boolean) => {
    if (want && !start.ok) return start;
    on = want;
    return { ok: true };
  });
  const hands: PracticeHands = {
    isOn: () => on,
    set,
    onEvent: (cb) => { subs.add(cb); return () => { subs.delete(cb); }; },
  };
  return { hands, set, emit: (ev: HandPracticeEvent) => { for (const cb of subs) cb(ev); }, subs, isOn: () => on };
}

const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const flush = () => new Promise((r) => setTimeout(r, 0));
const ticked = () => [...document.querySelectorAll<HTMLElement>('.mc-practice-item.is-done')].map((li) => li.dataset.item);

afterEach(() => { document.body.innerHTML = ''; });

describe('the practice step', () => {
  it('asks first: no camera until "Turn on camera"; Skip never starts it', async () => {
    const f = fakeHands();
    const p = createPractice({ doc: document, hands: f.hands, openReview: vi.fn(async () => {}), reviewOpen: () => false });
    const run = p.run();
    expect(q('.mc-practice-title')?.textContent).toBe(PRACTICE_TITLE);
    expect(q('.mc-practice-text')?.textContent).toBe('Turn on your camera to try hand control. Hand tracking runs in your browser. No video leaves your computer.');
    expect(PRACTICE_CONSENT).toContain('No video leaves your computer');
    expect(q('.mc-practice-on')?.textContent).toBe('Turn on camera');
    expect(q('.mc-practice-skip')?.textContent).toBe('Skip');
    await flush();
    expect(f.set).not.toHaveBeenCalled();
    q<HTMLButtonElement>('.mc-practice-skip')!.click();
    expect(await run).toBe('skipped');
    await p.leave();
    expect(f.set).not.toHaveBeenCalled();
    expect(q('.mc-practice')).toBeNull();
  });

  it('each gesture ticks only when the real recognizer fires it; all five finish; leaving turns the camera off', async () => {
    const f = fakeHands();
    const openReview = vi.fn(async () => {});
    const p = createPractice({ doc: document, hands: f.hands, openReview, reviewOpen: () => false, reducedMotion: () => false });
    const run = p.run();
    q<HTMLButtonElement>('.mc-practice-on')!.click();
    await flush(); await flush();
    expect(f.set).toHaveBeenCalledWith(true);
    expect(f.isOn()).toBe(true);
    expect([...document.querySelectorAll<HTMLElement>('.mc-practice-item')].map((li) => li.dataset.item)).toEqual(['point', 'click', 'approve', 'drag', 'zoom']);
    expect(PRACTICE_ITEMS.map((i) => i.label)).toEqual(['Palm to point', 'Point and thumbs up to press', 'Right thumbs up to approve', 'Hold a fist to move a board', 'Two fists to zoom']);
    // Point: a palm cursor while the hands are locked (not facing) does not count, and says why.
    f.emit({ kind: 'palmCursor', cursors: 1, locked: true });
    expect(ticked()).toEqual([]);
    expect(q('.mc-practice-look')?.hidden).toBe(false);
    expect(q('.mc-practice-look')?.textContent).toBe(PRACTICE_LOOK);
    f.emit({ kind: 'palmCursor', cursors: 1, locked: false });
    expect(ticked()).toEqual(['point']);
    expect(q('.mc-practice-look')?.hidden).toBe(true);
    // Press: a fist tap, a thumbs up that pressed something else, or a mouse
    // click on "Tap me" does not count …
    f.emit({ kind: 'fistTap', target: 'Tap me' });
    f.emit({ kind: 'gesture', key: 'R:thumbsUp', label: 'Press Tools' });
    await new Promise((r) => setTimeout(r, 900));
    q<HTMLButtonElement>('.mc-practice-tap')!.click();
    expect(ticked()).toEqual(['point']);
    await new Promise((r) => setTimeout(r, 900));
    // … the right thumbs up pressing the highlighted "Tap me" does (its click, then the gesture event).
    q<HTMLButtonElement>('.mc-practice-tap')!.click();
    f.emit({ kind: 'gesture', key: 'R:thumbsUp', label: 'Press Tap me' });
    expect(ticked()).toEqual(['point', 'click']);
    // Point + click done: the tour opens the prepared review for the thumbs up.
    expect(openReview).toHaveBeenCalledOnce();
    expect(q('.mc-practice-note')?.hidden).toBe(false);
    // A right thumbs up that only pressed a highlighted button is not the approve.
    await new Promise((r) => setTimeout(r, 900));
    f.emit({ kind: 'gesture', key: 'R:thumbsUp', label: 'Press' });
    f.emit({ kind: 'gesture', key: 'L:thumbsUp', label: 'Save' });
    expect(ticked()).toEqual(['point', 'click']);
    f.emit({ kind: 'gesture', key: 'R:thumbsUp', label: 'Approve' });
    f.emit({ kind: 'fistGrab', target: null });
    expect(ticked()).toEqual(['point', 'click', 'approve']);
    f.emit({ kind: 'boardMove', frameId: 'f1' });
    expect(ticked()).toEqual(['point', 'click', 'approve', 'drag']);
    f.emit({ kind: 'twoFistZoom' });
    expect(await run).toBe('finished');
    expect(p.done().size).toBe(5);
    await p.leave();
    expect(f.set).toHaveBeenLastCalledWith(false);
    expect(f.isOn()).toBe(false);
    expect(f.subs.size).toBe(0);
  });

  it('the approve tick is the real binding: R thumbs up → Approve in LAPTOP_GESTURES', () => {
    expect(LAPTOP_GESTURES.find((b) => b.key === 'R:thumbsUp')).toMatchObject({ label: 'Approve', targets: ['.mc-review-approve', '.mc-proposal-keep'] });
    const app = readFileSync('src/canvas/canvasApp.ts', 'utf8');
    // The events come from the real pipeline's own callbacks.
    expect(app).toContain("handPractice(ev.type === 'click' ? { kind: 'fistTap'");
    expect(app).toContain("handPractice({ kind: 'boardMove', frameId: ev.frameId })");
    expect(app).toContain("handPractice({ kind: 'twoFistZoom' })");
    expect(app).toContain("handPractice({ kind: 'gesture', key: ev.key, label: ev.label })");
    expect(app).toContain("handPractice({ kind: 'palmCursor'");
  });

  it('camera busy, then freed: Try again starts the practice from the same card', async () => {
    const start = { ok: false, why: 'Camera is busy in another app or tab.' };
    const f = fakeHands(start);
    const p = createPractice({ doc: document, hands: f.hands, openReview: async () => {}, reviewOpen: () => false });
    const run = p.run();
    q<HTMLButtonElement>('.mc-practice-on')!.click();
    expect(await run).toBe('no-camera');
    start.ok = true;
    q<HTMLButtonElement>('.mc-practice-retry')!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(f.isOn()).toBe(true);
    expect(f.subs.size).toBe(1);
    expect(q('.mc-practice-off')).toBeNull();
    await p.leave();
    expect(f.isOn()).toBe(false);
  });

  it('camera denied or missing: says so, and the tour can still be watched', async () => {
    const f = fakeHands({ ok: false, why: 'Camera blocked — allow it in the address bar.' });
    const p = createPractice({ doc: document, hands: f.hands, openReview: async () => {}, reviewOpen: () => false });
    const run = p.run();
    q<HTMLButtonElement>('.mc-practice-on')!.click();
    expect(await run).toBe('no-camera');
    expect(q('.mc-practice-off')?.textContent).toBe('Camera is off. You can still watch the tour.');
    expect(PRACTICE_NO_CAMERA).toBe('Camera is off. You can still watch the tour.');
    expect(q('.mc-practice-why')?.textContent).toBe('Camera blocked — allow it in the address bar.');
    expect(q<HTMLButtonElement>('.mc-practice-retry')?.textContent).toBe('Try again');
    await p.leave();
    expect(f.set).toHaveBeenCalledTimes(1);
    expect(q('.mc-practice-off')).toBeTruthy();
  });

  it('reduced motion: the hints stay still', () => {
    const f = fakeHands();
    const p = createPractice({ doc: document, hands: f.hands, openReview: async () => {}, reviewOpen: () => false, reducedMotion: () => true });
    void p.run();
    expect(q('.mc-practice')?.classList.contains('is-still')).toBe(true);
    const css = readFileSync('src/canvas/canvas.css', 'utf8');
    expect(css).toContain('.mc-practice.is-still .mc-practice-hint { animation: none !important; }');
  });
});

const tick = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.min(ms, 20)));

describe('the practice in the tour player', () => {
  function steps(log: string[]): TourStep[] {
    return [
      { caption: 'one', async run(c) { log.push('1'); await c.hold(60_000); } },
      { caption: 'two', async run(c) { log.push('2'); await c.hold(10); } },
    ];
  }

  it('the normal tour never starts the camera; at its end the consent card waits; Skip ends the tour', async () => {
    const f = fakeHands();
    const root = document.createElement('div'); document.body.append(root);
    const log: string[] = [];
    const p = createTourPlayer({ root, steps: [{ caption: 'one', async run(c) { log.push('1'); await c.hold(10); } }], badge: 'b', paired: () => true, sleep: tick, hands: f.hands });
    expect(q('.mc-tour-hands')?.textContent).toBe('Try with your hands');
    const run = p.start();
    await vi.waitFor(() => expect(q('.mc-practice-on')).toBeTruthy());
    expect(q('.mc-tour-caption')?.textContent).toBe(`Optional · ${PRACTICE_TITLE}`);
    expect(f.set).not.toHaveBeenCalled();
    // Her hands never pause the tour in the practice.
    root.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(p.isPaused()).toBe(false);
    q<HTMLButtonElement>('.mc-practice-skip')!.click();
    await run;
    expect(f.set).not.toHaveBeenCalled();
    expect(q('.mc-tour-end-line')?.textContent).toBe(TOUR_END_LINE);
    expect(log).toEqual(['1']);
  });

  it('"Try with your hands" jumps there; the finish card; the camera goes off', async () => {
    const f = fakeHands();
    const root = document.createElement('div'); document.body.append(root);
    // A review the prepared ask opens (the real one comes from the replay engine).
    const form = document.createElement('form'); form.className = 'mc-say';
    const input = document.createElement('input'); input.id = 'mc-say-in'; form.append(input); root.append(form);
    const asked: string[] = [];
    form.addEventListener('submit', (e) => {
      e.preventDefault(); asked.push(input.value);
      const d = document.createElement('div'); d.className = 'mc-review-dialog';
      const b = document.createElement('button'); b.className = 'mc-review-approve'; d.append(b); root.append(d);
    });
    const log: string[] = [];
    const restart = vi.fn();
    const p = createTourPlayer({ root, steps: steps(log), badge: 'b', paired: () => true, sleep: tick, typeMs: 1, hands: f.hands, restart });
    const run = p.start();
    await vi.waitFor(() => expect(log).toEqual(['1']));
    q<HTMLButtonElement>('.mc-tour-hands')!.click();
    await vi.waitFor(() => expect(q('.mc-practice-on')).toBeTruthy());
    expect(log).toEqual(['1']); // step two skipped
    expect(f.set).not.toHaveBeenCalled();
    q<HTMLButtonElement>('.mc-practice-on')!.click();
    await vi.waitFor(() => expect(q('.mc-practice-list')).toBeTruthy());
    f.emit({ kind: 'palmCursor', cursors: 1, locked: false });
    q<HTMLButtonElement>('.mc-practice-tap')!.click();
    f.emit({ kind: 'gesture', key: 'R:thumbsUp', label: 'Press Tap me' });
    await vi.waitFor(() => expect(asked).toEqual([PRACTICE_REVIEW_ASK]));
    f.emit({ kind: 'gesture', key: 'R:thumbsUp', label: 'Approve' });
    f.emit({ kind: 'boardMove', frameId: 'f1' });
    f.emit({ kind: 'twoFistZoom' });
    await run;
    expect(q('.mc-tour-end-line')?.textContent).toBe('You just used Mendcraft without touching anything.');
    expect(PRACTICE_FINISH).toBe('You just used Mendcraft without touching anything.');
    expect(q<HTMLAnchorElement>('.mc-tour-end .mc-tour-live')?.getAttribute('href')).toBe('/canvas.html');
    q<HTMLButtonElement>('.mc-tour-end-restart')!.click();
    expect(restart).toHaveBeenCalledOnce();
    expect(f.set).toHaveBeenLastCalledWith(false);
    expect(f.isOn()).toBe(false);
    expect(q('.mc-practice')).toBeNull();
  });

  it('Next or leaving mid-practice turns the camera off; no hands, no practice', async () => {
    const f = fakeHands();
    const root = document.createElement('div'); document.body.append(root);
    const p = createTourPlayer({ root, steps: [], badge: 'b', paired: () => true, sleep: tick, hands: f.hands });
    const run = p.start();
    await vi.waitFor(() => expect(q('.mc-practice-on')).toBeTruthy());
    q<HTMLButtonElement>('.mc-practice-on')!.click();
    await vi.waitFor(() => expect(f.isOn()).toBe(true));
    q<HTMLButtonElement>('.mc-tour-next')!.click();
    await run;
    expect(f.isOn()).toBe(false);
    expect(q('.mc-tour-end-line')?.textContent).toBe(TOUR_END_LINE);
    p.destroy();

    // Destroyed mid-practice (Restart reloads; a test tears down): camera off.
    const g = fakeHands();
    const p2 = createTourPlayer({ root, steps: [], badge: 'b', paired: () => true, sleep: tick, hands: g.hands });
    void p2.start();
    await vi.waitFor(() => expect(q('.mc-practice-on')).toBeTruthy());
    q<HTMLButtonElement>('.mc-practice-on')!.click();
    await vi.waitFor(() => expect(g.isOn()).toBe(true));
    p2.destroy();
    await vi.waitFor(() => expect(g.isOn()).toBe(false));

    // Without the hands: no button, no practice.
    const p3 = createTourPlayer({ root, steps: [], badge: 'b', paired: () => true, sleep: tick });
    expect(q('.mc-tour-hands')).toBeNull();
    await p3.start();
    expect(q('.mc-practice')).toBeNull();
    expect(q('.mc-tour-end-line')?.textContent).toBe(TOUR_END_LINE);
  });

  it('canvasMain hands the tour the real hands; the tour itself never auto-starts them', () => {
    const main = readFileSync('src/canvas/canvasMain.ts', 'utf8');
    expect(main).toContain('hands: h.hands,');
    expect(main).toMatch(/autoHands: phoneShell \|\| tourOn \? false/);
  });

  it('practice with the camera already on: no second consent, and it leaves the camera on', async () => {
    const f = fakeHands();
    await f.hands.set(true);
    f.set.mockClear();
    const p = createPractice({ doc: document, hands: f.hands, openReview: async () => {}, reviewOpen: () => false });
    const run = p.run();
    expect(q('.mc-practice-on')).toBeNull();
    expect(q('.mc-practice-list')).toBeTruthy();
    expect(q('.mc-practice-done')?.textContent).toBe('Done');
    f.emit({ kind: 'palmCursor', cursors: 1, locked: false });
    expect(ticked()).toEqual(['point']);
    q<HTMLButtonElement>('.mc-practice-done')!.click();
    expect(await run).toBe('skipped');
    await p.leave();
    expect(f.set).not.toHaveBeenCalled();
    expect(f.isOn()).toBe(true);
  });
});

describe('"Use my hands": hand control at any point in the tour', () => {
  const mini = (log: string[]): TourStep[] => [
    { caption: 'one', async run(c) { log.push('1'); await c.hold(60_000); log.push('1 done'); } },
    { caption: 'two', async run(c) { log.push('2'); await c.hold(60_000); } },
  ];

  it('asks with the practice consent; the camera starts only on its button; Not now leaves it off', async () => {
    const f = fakeHands();
    const root = document.createElement('div'); document.body.append(root);
    const p = createTourPlayer({ root, steps: mini([]), badge: 'b', paired: () => true, sleep: tick, hands: f.hands });
    void p.start();
    const use = q<HTMLButtonElement>('.mc-tour-use-hands')!;
    expect(use.textContent).toBe('Use my hands');
    use.click();
    expect(q('.mc-hands-consent .mc-practice-title')?.textContent).toBe(HANDS_TITLE);
    expect(q('.mc-hands-consent .mc-practice-text')?.textContent).toBe(PRACTICE_CONSENT);
    expect(q('.mc-hands-consent .mc-practice-on')?.textContent).toBe('Turn on camera');
    await flush();
    expect(f.set).not.toHaveBeenCalled();
    q<HTMLButtonElement>('.mc-hands-consent .mc-practice-skip')!.click();
    await flush();
    expect(q('.mc-hands-consent')).toBeNull();
    expect(f.set).not.toHaveBeenCalled();
    expect(use.textContent).toBe('Use my hands');
    p.destroy();
  });

  it('on: Hands off turns it off; Restart and leaving turn it off', async () => {
    const f = fakeHands();
    const root = document.createElement('div'); document.body.append(root);
    const restart = vi.fn();
    const p = createTourPlayer({ root, steps: mini([]), badge: 'b', paired: () => true, sleep: tick, hands: f.hands, restart });
    void p.start();
    const use = q<HTMLButtonElement>('.mc-tour-use-hands')!;
    const turnOn = async () => {
      use.click();
      q<HTMLButtonElement>('.mc-hands-consent .mc-practice-on')!.click();
      await vi.waitFor(() => expect(f.isOn()).toBe(true));
      await vi.waitFor(() => expect(use.textContent).toBe('Hands off'));
      expect(q('.mc-hands-consent')).toBeNull();
    };
    await turnOn();
    use.click();
    await vi.waitFor(() => expect(f.isOn()).toBe(false));
    await vi.waitFor(() => expect(use.textContent).toBe('Use my hands'));
    await turnOn();
    q<HTMLButtonElement>('.mc-tour-restart')!.click();
    expect(restart).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(f.isOn()).toBe(false));
    await turnOn();
    p.destroy();
    await vi.waitFor(() => expect(f.isOn()).toBe(false));
  });

  it('a fist tap on a tour button presses it and never pauses the tour; the bar stays reachable by the palm', async () => {
    const f = fakeHands();
    const root = document.createElement('div'); document.body.append(root);
    const log: string[] = [];
    const p = createTourPlayer({ root, steps: mini(log), badge: 'b', paired: () => true, sleep: tick, hands: f.hands });
    void p.start();
    await vi.waitFor(() => expect(log).toEqual(['1']));
    const bar = q('.mc-tour')!;
    // Reachable: every tour control is a control the hand pointer collects,
    // and a dialog that scopes the hands never hides the bar.
    expect(bar.hasAttribute('data-hand-always')).toBe(true);
    for (const s of ['.mc-tour-pause', '.mc-tour-next', '.mc-tour-restart', '.mc-tour-all', '.mc-tour-use-hands', '.mc-tour-live']) expect(q(s)!.matches(INTERACTIVE), s).toBe(true);
    // What handPointer does on a fist tap: announce the press, then click.
    const next = q<HTMLButtonElement>('.mc-tour-next')!;
    next.dispatchEvent(new CustomEvent(HAND_PRESS, { bubbles: true, composed: true }));
    next.click();
    await vi.waitFor(() => expect(log).toEqual(['1', '1 done', '2']));
    expect(p.isPaused()).toBe(false);
    const pause = q<HTMLButtonElement>('.mc-tour-pause')!;
    pause.dispatchEvent(new CustomEvent(HAND_PRESS, { bubbles: true, composed: true }));
    pause.click();
    expect(p.isPaused()).toBe(true);
    pause.click();
    expect(p.isPaused()).toBe(false);
    p.destroy();
  });

  it('Show all boards from the practice leaves it cleanly (camera off) and runs the steps it skipped', async () => {
    const f = fakeHands();
    const root = document.createElement('div'); document.body.append(root);
    const log: string[] = [];
    const frameAll = vi.fn();
    const p = createTourPlayer({ root, steps: mini(log), badge: 'b', paired: () => true, sleep: tick, hands: f.hands, frameAll });
    const run = p.start();
    await vi.waitFor(() => expect(log).toEqual(['1']));
    q<HTMLButtonElement>('.mc-tour-hands')!.click();
    await vi.waitFor(() => expect(q('.mc-practice-on')).toBeTruthy());
    q<HTMLButtonElement>('.mc-practice-on')!.click();
    await vi.waitFor(() => expect(f.isOn()).toBe(true));
    q<HTMLButtonElement>('.mc-tour-all')!.click();
    await run;
    expect(log).toEqual(['1', '1 done', '2']);
    expect(f.isOn()).toBe(false);
    expect(q('.mc-practice')).toBeNull();
    expect(p.ended()).toBe(true);
    expect(frameAll).toHaveBeenCalledOnce();
    expect(q('.mc-tour-end-line')?.textContent).toBe(TOUR_END_LINE);
  });
});

describe('hands first: the tour opens on the hands setup card', () => {
  /** The fake hands plus the canvas's Register scan. */
  function regHands(opts: { start?: { ok: boolean; why?: string }; registered?: boolean } = {}) {
    const f = fakeHands(opts.start);
    let reg = !!opts.registered;
    let finishScan: ((ok: boolean) => void) | null = null;
    const register = vi.fn(() => new Promise<boolean>((r) => { finishScan = (ok) => { reg = ok; r(ok); }; }));
    const hands: PracticeHands = { ...f.hands, registered: () => reg, register };
    return { ...f, hands, register, scanDone: (ok = true) => finishScan?.(ok) };
  }
  const three = (log: string[]): TourStep[] => [
    { caption: 'one', async run(c) { log.push('1'); await c.hold(10); log.push('1 done'); } },
    { caption: 'two', async run(c) { log.push('2'); await c.hold(10); log.push('2 done'); } },
    { caption: 'three', async run(c) { log.push('3'); await c.hold(10); } },
  ];
  const pop = () => q('.mc-tour-pop');
  /** Every warm up step, by what the real pipeline would report. */
  async function passGuide(f: ReturnType<typeof regHands>): Promise<void> {
    const at = (id: string) => vi.waitFor(() => expect(q('.mc-guide')?.dataset.step).toBe(id));
    await at('register');
    f.emit({ kind: 'gesture', key: '2:peace', label: 'Register' });
    await vi.waitFor(() => expect(f.register).toHaveBeenCalled());
    f.scanDone(true);
    await at('point');
    q('.mc-guide-tap')!.classList.add('hand-hover'); // the cursor is on Tap me
    f.emit({ kind: 'palmCursor', cursors: 1, locked: false, hands: 1 });
    await at('press');
    q<HTMLButtonElement>('.mc-guide-tap')!.click();
    f.emit({ kind: 'gesture', key: 'R:thumbsUp', label: 'Press Tap me' });
    await at('drag');
    f.emit({ kind: 'boardMove', frameId: 'practice' });
    await at('zoom');
    f.emit({ kind: 'twoFistZoom' });
    await at('ready');
    q<HTMLButtonElement>('.mc-guide-start')!.click();
    await vi.waitFor(() => expect(q('.mc-guide')).toBeNull());
  }
  async function skipGuide(): Promise<void> {
    for (const st of GUIDE_STEPS) {
      // Already registered: the Register step ticks by itself and moves on.
      if (st.id === 'register') { await vi.waitFor(() => expect(['register', 'point']).toContain(q('.mc-guide')?.dataset.step)); if (q('.mc-guide')?.dataset.step === 'point') continue; }
      await vi.waitFor(() => expect(q('.mc-guide')?.dataset.step).toBe(st.id));
      if (st.id === 'ready') q<HTMLButtonElement>('.mc-guide-start')!.click();
      else if (!q('.mc-guide')!.classList.contains('is-seen')) q<HTMLButtonElement>('.mc-guide-skip')!.click();
    }
    await vi.waitFor(() => expect(q('.mc-guide')).toBeNull());
  }

  it('consent first, nothing plays; "Watch without camera" plays it with buttons and never starts the camera', async () => {
    const f = regHands();
    const root = document.createElement('div'); document.body.append(root);
    const log: string[] = [];
    const p = createTourPlayer({ root, steps: three(log), badge: 'Demo · prepared AI answers · simulated devices', paired: () => true, sleep: tick, hands: f.hands, handsFirst: true });
    const run = p.start();
    expect(q('.mc-tour-caption')?.textContent).toBe(SETUP_LINE);
    expect(q('.mc-hands-consent .mc-practice-text')?.textContent).toBe(HANDS_FIRST_TEXT);
    expect(q('.mc-hands-consent .mc-practice-how-line')?.textContent).toBe(HANDS_FIRST_PRIVACY);
    expect(q('.mc-hands-consent .mc-practice-on')?.textContent).toBe('Turn on camera');
    expect(q('.mc-hands-consent .mc-practice-skip')?.textContent).toBe('Watch without camera');
    // One big button; watching without the camera is a quiet link under it.
    expect(q('.mc-hands-consent .mc-practice-skip')?.classList.contains('mc-hands-link')).toBe(true);
    expect(q('.mc-hands-consent .mc-practice-skip')?.classList.contains('mc-btn')).toBe(false);
    expect(q('.mc-hands-consent .mc-practice-on')?.classList.contains('primary')).toBe(true);
    expect(q('.mc-tour-badge')?.textContent).toBe('Demo · prepared AI answers · simulated devices');
    await new Promise((r) => setTimeout(r, 100));
    expect(log).toEqual([]);
    expect(f.set).not.toHaveBeenCalled();
    q<HTMLButtonElement>('.mc-hands-consent .mc-practice-skip')!.click();
    await vi.waitFor(() => expect(q('.mc-practice-on')).toBeTruthy()); // the end practice's own consent
    expect(log).toEqual(['1', '1 done', '2', '2 done', '3']);
    expect(pop()?.hidden).toBe(true);
    expect(f.set).not.toHaveBeenCalled();
    q<HTMLButtonElement>('.mc-practice-skip')!.click();
    await run;
    expect(f.set).not.toHaveBeenCalled();
  });

  it('camera on, then the hand warm up (its Register step runs the real scan), then the walkthrough; the Next popup stays up through each step and a thumbs up moves on; camera off at the end', async () => {
    const f = regHands();
    const root = document.createElement('div'); document.body.append(root);
    const log: string[] = [];
    const p = createTourPlayer({ root, steps: three(log), badge: 'b', paired: () => true, sleep: tick, hands: f.hands, handsFirst: true });
    const run = p.start();
    q<HTMLButtonElement>('.mc-hands-consent .mc-practice-on')!.click();
    await vi.waitFor(() => expect(q('.mc-guide')?.dataset.step).toBe('register'));
    expect(f.isOn()).toBe(true);
    expect(q('.mc-tour')!.classList.contains('is-guide')).toBe(true);
    expect(document.querySelector(TOUR_NEXT.selector)).toBeNull(); // the thumbs up is the guide's, not the bar's
    await passGuide(f);
    expect(f.register).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(log).toEqual(['1', '1 done']));
    // The popup asks for the thumbs up, and the tour waits.
    await vi.waitFor(() => expect(pop()?.hidden).toBe(false));
    expect(q('.mc-tour-pop-line')?.textContent).toBe(NEXT_POP_LINE);
    expect(q('.mc-tour-pop-glyph')?.textContent).toBe('👍');
    expect(q('.mc-tour-pop-next')?.textContent).toBe('Next step');
    expect(q('.mc-tour-hint')?.hidden).toBe(false);
    await new Promise((r) => setTimeout(r, 150));
    expect(log).toEqual(['1', '1 done']);
    // R thumbs up resolves to the tour bar's Next step (LAPTOP_GESTURES, TOUR_NEXT) and clicks it.
    const target = document.querySelector<HTMLButtonElement>(TOUR_NEXT.selector);
    expect(target).toBe(q('.mc-tour-controls .mc-tour-next'));
    target!.dispatchEvent(new CustomEvent(HAND_PRESS, { bubbles: true, composed: true }));
    target!.click();
    expect(p.isPaused()).toBe(false);
    await vi.waitFor(() => expect(log).toEqual(['1', '1 done', '2', '2 done']));
    await vi.waitFor(() => expect(pop()?.hidden).toBe(false));
    // The popup's own button is the fallback.
    q<HTMLButtonElement>('.mc-tour-pop-next')!.click();
    await vi.waitFor(() => expect(log).toEqual(['1', '1 done', '2', '2 done', '3']));
    await vi.waitFor(() => expect(pop()?.hidden).toBe(false));
    target!.click();
    // Warmed up and on hands the whole way: the finish card, no end practice.
    await run;
    expect(q('.mc-practice-list')).toBeNull();
    expect(p.ended()).toBe(true);
    expect(q('.mc-tour-end-line')?.textContent).toBe(PRACTICE_FINISH);
    await vi.waitFor(() => expect(f.isOn()).toBe(false));
    expect(pop()?.hidden).toBe(true);
  });

  it('the Next popup is up during a step too (not only after it), with hands driving', async () => {
    const f = regHands({ registered: true });
    const root = document.createElement('div'); document.body.append(root);
    const log: string[] = [];
    const p = createTourPlayer({ root, steps: [{ caption: 'long', async run(c) { log.push('1'); await c.hold(60_000); } }], badge: 'b', paired: () => true, sleep: tick, hands: f.hands, handsFirst: true });
    void p.start();
    q<HTMLButtonElement>('.mc-hands-consent .mc-practice-on')!.click();
    await vi.waitFor(() => expect(q('.mc-guide')).toBeTruthy());
    await skipGuide();
    await vi.waitFor(() => expect(log).toEqual(['1']));
    await vi.waitFor(() => expect(pop()?.hidden).toBe(false));
    expect(q('.mc-tour-pop-line')?.textContent).toBe(NEXT_POP_LINE);
    p.destroy();
  });

  it('a review open when the step is done: the popup says thumbs up approves, and approving moves on', async () => {
    const f = regHands({ registered: true });
    const root = document.createElement('div'); document.body.append(root);
    const d = document.createElement('div'); d.className = 'mc-review-dialog'; d.hidden = true;
    const approve = document.createElement('button'); approve.className = 'mc-review-approve'; d.append(approve); root.append(d);
    approve.addEventListener('click', () => { d.hidden = true; });
    const log: string[] = [];
    const steps: TourStep[] = [
      { caption: 'ask', async run(c) { d.hidden = false; await c.review(); log.push('asked'); } },
      { caption: 'approve', async run(c) { await c.approve(); log.push('after'); } },
    ];
    const p = createTourPlayer({ root, steps, badge: 'b', paired: () => true, sleep: tick, hands: f.hands, handsFirst: true });
    void p.start();
    q<HTMLButtonElement>('.mc-hands-consent .mc-practice-on')!.click();
    await vi.waitFor(() => expect(q('.mc-guide')).toBeTruthy());
    await skipGuide();
    await vi.waitFor(() => expect(log).toEqual(['asked']));
    expect(f.register).not.toHaveBeenCalled(); // already registered
    await vi.waitFor(() => expect(q('.mc-tour-pop-line')?.textContent).toBe(APPROVE_POP_LINE));
    expect(q<HTMLElement>('.mc-tour-pop-next')!.hidden).toBe(true);
    approve.click(); // what her held thumbs up presses while a review is open
    await vi.waitFor(() => expect(log).toEqual(['asked', 'after']));
    p.destroy();
    await vi.waitFor(() => expect(f.isOn()).toBe(false));
  });

  it('no camera: the tour starts with buttons at once and the card offers Try again; no choice at all waits for one', async () => {
    const f = regHands({ start: { ok: false, why: 'Camera blocked.' } });
    const root = document.createElement('div'); document.body.append(root);
    const log: string[] = [];
    const p = createTourPlayer({ root, steps: [{ caption: 'long', async run(c) { log.push('1'); await c.hold(60_000); } }], badge: 'b', paired: () => true, sleep: tick, hands: f.hands, handsFirst: true });
    void p.start();
    q<HTMLButtonElement>('.mc-hands-consent .mc-practice-on')!.click();
    await vi.waitFor(() => expect(log.length).toBeGreaterThan(0));
    expect(q('.mc-hands-consent .mc-practice-off')?.textContent).toBe(PRACTICE_NO_CAMERA);
    expect(q('.mc-hands-consent .mc-practice-retry')?.textContent).toBe('Try again');
    p.destroy();
    document.body.innerHTML = '';

    // No choice at all: the modal waits (no timer); nothing plays, no camera.
    const g = regHands();
    const root2 = document.createElement('div'); document.body.append(root2);
    const log2: string[] = [];
    const p2 = createTourPlayer({ root: root2, steps: three(log2), badge: 'b', paired: () => true, sleep: tick, hands: g.hands, handsFirst: true });
    void p2.start();
    await new Promise((r) => setTimeout(r, 300));
    expect(log2).toEqual([]);
    expect(q('.mc-hands-modal.is-modal')).toBeTruthy();
    expect(g.set).not.toHaveBeenCalled();
    p2.destroy();
  });

  it('Show all boards from the setup card runs it all without the camera', async () => {
    const f = regHands();
    const root = document.createElement('div'); document.body.append(root);
    const log: string[] = [];
    const p = createTourPlayer({ root, steps: three(log), badge: 'b', paired: () => true, sleep: tick, hands: f.hands, handsFirst: true, frameAll: () => undefined });
    const run = p.start();
    q<HTMLButtonElement>('.mc-tour-all')!.click();
    await run;
    expect(log).toEqual(['1', '1 done', '2', '2 done', '3']);
    expect(q('.mc-hands-consent')).toBeNull();
    expect(f.set).not.toHaveBeenCalled();
    expect(p.ended()).toBe(true);
  });

  it('the setup card is a centred modal judges cannot miss: dialog, big glyph, focused Turn on camera; Escape watches without camera', async () => {
    const f = regHands();
    const root = document.createElement('div'); document.body.append(root);
    const log: string[] = [];
    const p = createTourPlayer({ root, steps: three(log), badge: 'b', paired: () => true, sleep: tick, hands: f.hands, handsFirst: true });
    const run = p.start();
    // At once, no wait: the modal is up the moment the tour starts.
    const modal = q('.mc-hands-modal.is-modal');
    expect(modal).toBeTruthy();
    expect(modal!.contains(q('.mc-hands-consent'))).toBe(true);
    const card = q('.mc-hands-consent')!;
    expect(card.getAttribute('role')).toBe('dialog');
    expect(card.getAttribute('aria-modal')).toBe('true');
    expect(card.getAttribute('aria-labelledby')).toBeTruthy();
    expect(q('.mc-hands-consent .mc-hands-glyph')?.textContent).toBe('✋');
    expect(q('.mc-hands-consent .mc-practice-text')?.textContent).toBe(HANDS_FIRST_TEXT);
    expect(document.activeElement).toBe(q('.mc-hands-consent .mc-practice-on'));
    card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await vi.waitFor(() => expect(q('.mc-practice-on')).toBeTruthy()); // the end practice's own consent
    expect(q('.mc-hands-modal')).toBeNull();
    expect(log).toEqual(['1', '1 done', '2', '2 done', '3']);
    expect(f.set).not.toHaveBeenCalled();
    q<HTMLButtonElement>('.mc-practice-skip')!.click();
    await run;
  });

  it('"Use my hands" mid-tour keeps the small corner card (not the modal); a failed camera drops the modal so the tour can be seen', async () => {
    const f = regHands({ start: { ok: false, why: 'Camera blocked.' } });
    const root = document.createElement('div'); document.body.append(root);
    const p = createTourPlayer({ root, steps: [{ caption: 'long', async run(c) { await c.hold(60_000); } }], badge: 'b', paired: () => true, sleep: tick, hands: f.hands, handsFirst: true });
    void p.start();
    q<HTMLButtonElement>('.mc-hands-consent .mc-practice-on')!.click();
    await vi.waitFor(() => expect(q('.mc-hands-consent .mc-practice-retry')).toBeTruthy());
    expect(q('.mc-hands-modal.is-modal')).toBeNull();
    expect(q('.mc-hands-consent')?.getAttribute('aria-modal')).toBeNull();
    p.destroy();
  });

  it('canvasMain starts the tour right after first paint (the setup modal is never held back)', () => {
    const main = readFileSync('src/canvas/canvasMain.ts', 'utf8');
    expect(main).not.toMatch(/setTimeout\(\(\) => \{ void player\.start\(\); \}, \d+\)/);
    expect(main).toContain('settleMs: 1200,');
  });

  it('canvasMain starts the tour hands first, with the canvas Register scan; the tour gets a real scan', () => {
    const main = readFileSync('src/canvas/canvasMain.ts', 'utf8');
    expect(main).toContain('handsFirst: true,');
    const app = readFileSync('src/canvas/canvasApp.ts', 'utf8');
    expect(app).toContain('const simScan = !!opts.sim && !opts.tour;');
    expect(app).toContain('register(): Promise<boolean> {');
  });
});

describe('tour copy: plain sentences, no dashes', () => {
  it('no em dash, en dash or spaced hyphen in any line the tour shows', async () => {
    const tour = await import('../../src/canvas/tour');
    const practice = await import('../../src/canvas/tourPractice');
    const lines: string[] = [
      ...tour.TOUR_STEPS.map((s) => s.caption),
      tour.TOUR_END_LINE, tour.SHOW_ALL_LINE, tour.SETUP_LINE, tour.REGISTER_LINE,
      tour.NEXT_POP_LINE, tour.NEXT_POP_SUB, tour.APPROVE_POP_LINE, tour.APPROVE_POP_SUB,
      practice.PRACTICE_TITLE, practice.PRACTICE_CONSENT, practice.PRACTICE_FINISH, practice.PRACTICE_NO_CAMERA,
      practice.PRACTICE_LOOK, practice.PRACTICE_REVIEW_NOTE, practice.HANDS_TITLE, practice.HANDS_HOW, practice.HANDS_BAR_HINT,
      ...practice.PRACTICE_ITEMS.flatMap((i) => [i.label, i.how]),
    ];
    for (const l of lines) expect(l, l).not.toMatch(/[\u2014\u2013]| - /);
    expect(tour.TOUR_END_LINE).toBe('That’s Mendcraft. Try it live.');
    expect(practice.PRACTICE_CONSENT).toBe('Turn on your camera to try hand control. Hand tracking runs in your browser. No video leaves your computer.');
    // The strings the code builds inline.
    const src = readFileSync('src/canvas/tourPractice.ts', 'utf8') + readFileSync('src/canvas/tour.ts', 'utf8');
    expect(src).not.toContain('Done — camera off');
  });
});
