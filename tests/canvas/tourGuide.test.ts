// @vitest-environment happy-dom
// The judges tour's hand warm up: one popup per gesture, advancing only on
// what the real hand pipeline reports (a fake recognizer here), never a timer.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HandPracticeEvent } from '../../src/canvas/canvasApp';
import { createGuide, GUIDE_NOT_REGISTERED, GUIDE_REGISTERED, GUIDE_SKIP, GUIDE_STEPS } from '../../src/canvas/tourGuide';
import { PRACTICE_LOOK, type PracticeHands } from '../../src/canvas/tourPractice';

function fake(o: { registered?: boolean } = {}) {
  const subs = new Set<(ev: HandPracticeEvent) => void>();
  let reg = !!o.registered;
  let scanDone: ((ok: boolean) => void) | null = null;
  const board = { remove: vi.fn() };
  const hands: PracticeHands & { practiceBoard(): { remove(): void } } = {
    isOn: () => true,
    set: vi.fn(async () => ({ ok: true })),
    onEvent: (cb) => { subs.add(cb); return () => { subs.delete(cb); }; },
    registered: () => reg,
    register: vi.fn(() => new Promise<boolean>((r) => { scanDone = (ok) => { reg = ok; r(ok); }; })),
    practiceBoard: vi.fn(() => board),
  };
  return { hands, board, emit: (ev: HandPracticeEvent) => { for (const cb of subs) cb(ev); }, subs, scan: (ok: boolean) => scanDone?.(ok) };
}
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const at = (id: string) => vi.waitFor(() => expect(q('.mc-guide')?.dataset.step).toBe(id));
const fast = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.min(ms, 10)));

afterEach(() => { document.body.innerHTML = ''; });

describe('the hand warm up', () => {
  it('eight popups in order, plain words, no dashes', () => {
    expect(GUIDE_STEPS.map((s) => s.id)).toEqual(['hands', 'register', 'point', 'click', 'thumb', 'drag', 'zoom', 'ready']);
    for (const s of GUIDE_STEPS) for (const l of [s.title, s.how]) expect(l, l).not.toMatch(/[—–]| - /);
    expect(GUIDE_STEPS[0]!.title).toBe('Hold up both hands so the camera can see them');
    expect(GUIDE_STEPS[7]!.title).toBe('You’re ready. Thumbs up to start the tour.');
  });

  it('never moves on by itself: only the real detection (or Skip this step) advances', async () => {
    const f = fake();
    const g = createGuide({ doc: document, hands: f.hands, sleep: fast });
    void g.run();
    await at('hands');
    expect(q('.mc-guide-title')?.textContent).toBe(GUIDE_STEPS[0]!.title);
    expect(q('.mc-guide-skip')?.textContent).toBe(GUIDE_SKIP);
    await new Promise((r) => setTimeout(r, 200));
    expect(g.current()).toBe('hands');
    // One hand, or two while looking away: not yet; the look line shows.
    for (let i = 0; i < 6; i++) f.emit({ kind: 'palmCursor', cursors: 1, locked: false, hands: 1 });
    for (let i = 0; i < 6; i++) f.emit({ kind: 'palmCursor', cursors: 2, locked: true, hands: 2 });
    expect(q('.mc-guide-look')?.hidden).toBe(false);
    expect(q('.mc-guide-look')?.textContent).toBe(PRACTICE_LOOK);
    await new Promise((r) => setTimeout(r, 50));
    expect(g.current()).toBe('hands');
    for (let i = 0; i < 4; i++) f.emit({ kind: 'palmCursor', cursors: 2, locked: false, hands: 2 });
    expect(q('.mc-guide-look')?.hidden).toBe(true);
    expect(q('.mc-guide-seen')?.textContent).toBe('Seen it ✓');
    await at('register');
    expect(g.seen().has('hands')).toBe(true);
    // Skip this step: on, but not counted as seen.
    q<HTMLButtonElement>('.mc-guide-skip')!.click();
    await at('point');
    expect(g.seen().has('register')).toBe(false);
    g.leave();
  });

  it('both hands peace runs the real Register scan once; the popup hides meanwhile; a cancelled scan says so', async () => {
    const f = fake();
    const g = createGuide({ doc: document, hands: f.hands, sleep: fast });
    void g.run();
    await at('hands');
    q<HTMLButtonElement>('.mc-guide-skip')!.click();
    await at('register');
    // The gesture presses the Register button AND reports itself: one scan.
    f.emit({ kind: 'gesture', key: '2:peace', label: 'Register' });
    q<HTMLButtonElement>('.mc-guide-register')!.click();
    expect(f.hands.register).toHaveBeenCalledOnce();
    expect(q('.mc-guide')?.hidden).toBe(true);
    f.scan(false);
    await vi.waitFor(() => expect(q('.mc-guide')?.hidden).toBe(false));
    expect(q('.mc-guide-seen')?.textContent).toBe(GUIDE_NOT_REGISTERED);
    expect(g.current()).toBe('register');
    q<HTMLButtonElement>('.mc-guide-register')!.click();
    f.scan(true);
    await at('point');
    expect(g.seen().has('register')).toBe(true);
    g.leave();
  });

  it('already registered: the Register step says so and moves on', async () => {
    const f = fake({ registered: true });
    const g = createGuide({ doc: document, hands: f.hands, sleep: fast });
    void g.run();
    q<HTMLButtonElement>('.mc-guide-skip')!.click();
    await at('point');
    expect(f.hands.register).not.toHaveBeenCalled();
    g.leave();
    expect(GUIDE_REGISTERED).toBe('You are already registered.');
  });

  it('click needs the fist tap on Tap me; thumbs up, drag on a practice board (then removed), zoom; ready starts the tour', async () => {
    const f = fake({ registered: true });
    const g = createGuide({ doc: document, hands: f.hands, sleep: fast });
    const done = g.run();
    q<HTMLButtonElement>('.mc-guide-skip')!.click();
    await at('point');
    f.emit({ kind: 'palmCursor', cursors: 1, locked: false, hands: 1 });
    await at('click');
    f.emit({ kind: 'fistTap', target: 'Tools' }); // a tap elsewhere: no tick
    await new Promise((r) => setTimeout(r, 900));
    expect(g.current()).toBe('click');
    f.emit({ kind: 'fistTap', target: 'Tap me' });
    q<HTMLButtonElement>('.mc-guide-tap')!.click();
    await at('thumb');
    expect(q('.mc-guide-thumb')).toBeTruthy(); // the gesture's target (TOUR_GUIDE_THUMB)
    f.emit({ kind: 'gesture', key: 'L:thumbsUp', label: 'Save' });
    expect(g.current()).toBe('thumb');
    f.emit({ kind: 'gesture', key: 'R:thumbsUp', label: 'Next step' });
    await at('drag');
    expect(f.hands.practiceBoard).toHaveBeenCalledOnce();
    expect(q('.mc-guide')!.classList.contains('is-top')).toBe(true);
    f.emit({ kind: 'boardMove', frameId: 'p' });
    await at('zoom');
    expect(f.board.remove).toHaveBeenCalledOnce();
    f.emit({ kind: 'twoFistZoom' });
    await at('ready');
    expect(q('.mc-guide-skip')?.hidden).toBe(true);
    q<HTMLButtonElement>('.mc-guide-start')!.click();
    await expect(done).resolves.toBe('done');
    expect(q('.mc-guide')).toBeNull();
    expect(f.subs.size).toBe(0);
    expect([...g.seen()]).toEqual(['register', 'point', 'click', 'thumb', 'drag', 'zoom']);
  });

  it('leaving mid-way removes the popup, the practice board and the listener', async () => {
    const f = fake({ registered: true });
    const g = createGuide({ doc: document, hands: f.hands, sleep: fast });
    const done = g.run();
    for (const id of ['hands', 'register', 'point', 'click', 'thumb']) { await at(id); if (!q('.mc-guide')!.classList.contains('is-seen')) q<HTMLButtonElement>('.mc-guide-skip')!.click(); }
    await at('drag');
    g.leave();
    await expect(done).resolves.toBe('left');
    expect(f.board.remove).toHaveBeenCalledOnce();
    expect(q('.mc-guide')).toBeNull();
    expect(f.subs.size).toBe(0);
  });
});
