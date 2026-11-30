// @vitest-environment happy-dom
// The judges tour's hand warm up: one popup per gesture, advancing only on
// what the real hand pipeline reports (a fake recognizer here), never a timer.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HandPracticeEvent } from '../../src/canvas/canvasApp';
import { existsSync, statSync } from 'node:fs';
import { createGuide, GUIDE_CLIP_LABEL, GUIDE_NOT_REGISTERED, GUIDE_REGISTERED, GUIDE_SKIP, GUIDE_STEPS } from '../../src/canvas/tourGuide';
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
  it('five gesture popups then ready, in order, plain words, no dashes, each with a clip of real hands', () => {
    expect(GUIDE_STEPS.map((s) => s.id)).toEqual(['register', 'point', 'press', 'drag', 'zoom', 'ready']);
    for (const s of GUIDE_STEPS) for (const l of [s.title, s.how]) expect(l, l).not.toMatch(/[—–]| - /);
    expect(GUIDE_STEPS.map((s) => s.title)).toEqual([
      'Raise both hands and make a peace sign to register',
      'Open your palm and point: the cursor follows your hand',
      'Hold a right thumbs up to press what’s highlighted',
      'Make a fist on the board and move it',
      'Two fists, move them apart to zoom',
      'You’re ready. Thumbs up to start the tour.',
    ]);
    // Nothing teaches a fist tap as the press.
    for (const s of GUIDE_STEPS) expect(`${s.title} ${s.how}`).not.toMatch(/close (your hand|and open)|fist tap/i);
    for (const s of GUIDE_STEPS.slice(0, 5)) {
      expect(s.clip).toBe(s.id);
      for (const ext of ['webm', 'mp4', 'jpg']) {
        const f = `public/tour/warmup/${s.clip}.${ext}`;
        expect(existsSync(f), f).toBe(true);
        expect(statSync(f).size, f).toBeLessThanOrEqual(300 * 1024);
      }
    }
  });

  it('each popup loops its clip (muted, inline), labelled; reduced motion shows the poster only', async () => {
    const f = fake({ registered: false });
    const g = createGuide({ doc: document, hands: f.hands, sleep: fast, reducedMotion: () => false });
    void g.run();
    await at('register');
    const v = q<HTMLVideoElement>('.mc-guide-clip video')!;
    expect(q('.mc-guide-clip')!.hidden).toBe(false);
    expect(v.muted).toBe(true);
    expect(v.loop).toBe(true);
    expect(v.hasAttribute('playsinline')).toBe(true);
    expect([...v.querySelectorAll('source')].map((s) => s.getAttribute('src'))).toEqual(['/tour/warmup/register.webm', '/tour/warmup/register.mp4']);
    expect(q('.mc-guide-clip figcaption')?.textContent).toBe(GUIDE_CLIP_LABEL);
    expect(q('.mc-guide-glyph')!.hidden).toBe(true);
    g.leave();
    const g2 = createGuide({ doc: document, hands: f.hands, sleep: fast, reducedMotion: () => true });
    void g2.run();
    await at('register');
    expect(q<HTMLImageElement>('.mc-guide-clip img')!.hidden).toBe(false);
    expect(q<HTMLImageElement>('.mc-guide-clip img')!.getAttribute('src')).toBe('/tour/warmup/register.jpg');
    expect(q('.mc-guide-clip video')!.hidden).toBe(true);
    g2.leave();
  });

  it('never moves on by itself: only the real detection (or Skip this step) advances', async () => {
    const f = fake();
    const g = createGuide({ doc: document, hands: f.hands, sleep: fast });
    void g.run();
    await at('register');
    expect(q('.mc-guide-title')?.textContent).toBe(GUIDE_STEPS[0]!.title);
    expect(q('.mc-guide-skip')?.textContent).toBe(GUIDE_SKIP);
    q<HTMLButtonElement>('.mc-guide-skip')!.click();
    await at('point');
    expect(g.seen().has('register')).toBe(false);
    await new Promise((r) => setTimeout(r, 200));
    expect(g.current()).toBe('point');
    // A cursor not on Tap me, or on it while looking away: not yet; the look line shows.
    f.emit({ kind: 'palmCursor', cursors: 1, locked: false, hands: 1 });
    q('.mc-guide-tap')!.classList.add('hand-hover');
    f.emit({ kind: 'palmCursor', cursors: 1, locked: true, hands: 1 });
    expect(q('.mc-guide-look')?.hidden).toBe(false);
    expect(q('.mc-guide-look')?.textContent).toBe(PRACTICE_LOOK);
    await new Promise((r) => setTimeout(r, 50));
    expect(g.current()).toBe('point');
    f.emit({ kind: 'palmCursor', cursors: 1, locked: false, hands: 1 });
    expect(q('.mc-guide-look')?.hidden).toBe(true);
    expect(q('.mc-guide-seen')?.textContent).toBe('Seen it ✓');
    await at('press');
    expect(g.seen().has('point')).toBe(true);
    g.leave();
  });

  it('both hands peace runs the real Register scan once; the popup hides meanwhile; a cancelled scan says so', async () => {
    const f = fake();
    const g = createGuide({ doc: document, hands: f.hands, sleep: fast });
    void g.run();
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
    expect(q('.mc-guide-seen')?.textContent).toContain(GUIDE_REGISTERED);
    await at('point');
    expect(f.hands.register).not.toHaveBeenCalled();
    g.leave();
    expect(GUIDE_REGISTERED).toBe('You are already registered.');
  });

  it('press needs the right thumbs up pressing Tap me; drag on a practice board (then removed), zoom; ready starts the tour', async () => {
    const f = fake({ registered: true });
    const g = createGuide({ doc: document, hands: f.hands, sleep: fast });
    const done = g.run();
    await at('point');
    q('.mc-guide-tap')!.classList.add('hand-hover');
    f.emit({ kind: 'palmCursor', cursors: 1, locked: false, hands: 1 });
    await at('press');
    expect(q('.mc-guide-tap')?.textContent).toBe('Tap me');
    // A fist tap, a thumbs up that pressed something else, a left thumbs up or a mouse click: no tick.
    f.emit({ kind: 'fistTap', target: 'Tap me' });
    f.emit({ kind: 'gesture', key: 'R:thumbsUp', label: 'Press Tools' });
    f.emit({ kind: 'gesture', key: 'L:thumbsUp', label: 'Save' });
    await new Promise((r) => setTimeout(r, 900));
    q<HTMLButtonElement>('.mc-guide-tap')!.click();
    await new Promise((r) => setTimeout(r, 900));
    expect(g.current()).toBe('press');
    // The real press: gestureControl clicks the highlighted Tap me, then reports R thumbs up.
    q<HTMLButtonElement>('.mc-guide-tap')!.click();
    f.emit({ kind: 'gesture', key: 'R:thumbsUp', label: 'Press Tap me' });
    await at('drag');
    expect(f.hands.practiceBoard).toHaveBeenCalledOnce();
    expect(q('.mc-guide')!.classList.contains('is-top')).toBe(true);
    f.emit({ kind: 'boardMove', frameId: 'p' });
    await at('zoom');
    expect(f.board.remove).toHaveBeenCalledOnce();
    f.emit({ kind: 'twoFistZoom' });
    await at('ready');
    expect(q('.mc-guide-skip')?.hidden).toBe(true);
    expect(q('.mc-guide-thumb')).toBeTruthy(); // the thumbs up's target (TOUR_GUIDE_THUMB)
    q<HTMLButtonElement>('.mc-guide-start')!.click();
    await expect(done).resolves.toBe('done');
    expect(q('.mc-guide')).toBeNull();
    expect(f.subs.size).toBe(0);
    expect([...g.seen()]).toEqual(['register', 'point', 'press', 'drag', 'zoom']);
  });

  it('leaving mid-way removes the popup, the practice board and the listener', async () => {
    const f = fake({ registered: true });
    const g = createGuide({ doc: document, hands: f.hands, sleep: fast });
    const done = g.run();
    for (const id of ['register', 'point', 'press']) { await at(id); if (!q('.mc-guide')!.classList.contains('is-seen')) q<HTMLButtonElement>('.mc-guide-skip')!.click(); }
    await at('drag');
    g.leave();
    await expect(done).resolves.toBe('left');
    expect(f.board.remove).toHaveBeenCalledOnce();
    expect(q('.mc-guide')).toBeNull();
    expect(f.subs.size).toBe(0);
  });
});
