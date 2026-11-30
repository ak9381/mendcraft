// @vitest-environment happy-dom
// The judges tour's optional "try it with your hands" step: consent first (the
// camera starts only on its button), a checklist the REAL hand pipeline ticks
// (here a fake recognizer emitting CanvasHandle.hands events), a finish card,
// and the camera off again whenever the step is left.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type { HandPracticeEvent } from '../../src/canvas/canvasApp';
import {
  createPractice, HANDS_TITLE, PRACTICE_CONSENT, PRACTICE_FINISH, PRACTICE_ITEMS, PRACTICE_LOOK, PRACTICE_NO_CAMERA, PRACTICE_TITLE,
  type PracticeHands,
} from '../../src/canvas/tourPractice';
import { createTourPlayer, PRACTICE_REVIEW_ASK, TOUR_END_LINE, type TourStep } from '../../src/canvas/tour';
import { LAPTOP_GESTURES } from '../../src/canvas/gestureBindings';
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
    expect(q('.mc-practice-text')?.textContent).toBe('Turn on your camera to try hand control. Hand tracking runs in your browser — no video leaves your computer.');
    expect(PRACTICE_CONSENT).toContain('no video leaves your computer');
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
    expect(PRACTICE_ITEMS.map((i) => i.label)).toEqual(['Palm to point', 'Fist tap to click', 'Right thumbs up to approve', 'Hold a fist to move a board', 'Two fists to zoom']);
    // Point: a palm cursor while the hands are locked (not facing) does not count, and says why.
    f.emit({ kind: 'palmCursor', cursors: 1, locked: true });
    expect(ticked()).toEqual([]);
    expect(q('.mc-practice-look')?.hidden).toBe(false);
    expect(q('.mc-practice-look')?.textContent).toBe(PRACTICE_LOOK);
    f.emit({ kind: 'palmCursor', cursors: 1, locked: false });
    expect(ticked()).toEqual(['point']);
    expect(q('.mc-practice-look')?.hidden).toBe(true);
    // Click: a fist tap somewhere else, or a mouse click on "Tap me", does not count …
    f.emit({ kind: 'fistTap', target: 'Tools' });
    await new Promise((r) => setTimeout(r, 900));
    q<HTMLButtonElement>('.mc-practice-tap')!.click();
    expect(ticked()).toEqual(['point']);
    await new Promise((r) => setTimeout(r, 900));
    // … a fist tap that clicks "Tap me" does.
    f.emit({ kind: 'fistTap', target: 'Tap me' });
    q<HTMLButtonElement>('.mc-practice-tap')!.click();
    expect(ticked()).toEqual(['point', 'click']);
    // Point + click done: the tour opens the prepared review for the thumbs up.
    expect(openReview).toHaveBeenCalledOnce();
    expect(q('.mc-practice-note')?.hidden).toBe(false);
    // A right thumbs up that only pressed a highlighted button is not the approve.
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
    expect(q('.mc-practice-off')?.textContent).toBe('Camera is off — you can still watch the tour.');
    expect(PRACTICE_NO_CAMERA).toBe('Camera is off — you can still watch the tour.');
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
    f.emit({ kind: 'fistTap', target: 'Tap me' });
    q<HTMLButtonElement>('.mc-practice-tap')!.click();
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
