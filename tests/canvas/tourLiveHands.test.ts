// @vitest-environment happy-dom
// The judges tour with the camera on: the judge's own camera view sits in the
// tour panel, and using the hands on the canvas pauses the tour, which plays on
// by itself after a quiet spell (never while a board is held). The thumbs up
// for Next is not "using the canvas".
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HandPracticeEvent } from '../../src/canvas/canvasApp';
import { createTourPlayer, type TourStep } from '../../src/canvas/tour';
import {
  HANDS_IDLE_MS, HANDS_PAUSED_LINE, HANDS_RESUME_SHOW_MS, HANDS_RESUMING_LINE, isHandInteraction, SELF_VIEW_LABEL, type Pt,
} from '../../src/canvas/tourLiveHands';

const tick = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.min(ms, 5)));

const players: { destroy(): void }[] = [];
function setup(o: { on?: boolean; cursor?: () => Pt | null } = {}) {
  const root = document.createElement('div');
  root.className = 'mc-canvas';
  document.body.append(root);
  // The canvas's own camera preview (faceOverlay compact): face box + green hand lines.
  const preview = document.createElement('div');
  preview.className = 'mc-face-preview';
  root.append(preview);
  let t = 1_000_000;
  let held = false;
  const subs = new Set<(ev: HandPracticeEvent) => void>();
  const hands = {
    on: o.on ?? true,
    isOn() { return this.on; },
    async set(on: boolean) { this.on = on; return { ok: true }; },
    onEvent(cb: (ev: HandPracticeEvent) => void) { subs.add(cb); return () => { subs.delete(cb); }; },
    registered: () => true,
    holding: () => held,
  };
  const steps: TourStep[] = [
    { caption: 'one', async run(c) { await c.hold(60_000); } },
    { caption: 'two', async run(c) { await c.hold(60_000); } },
  ];
  const p = createTourPlayer({
    root, steps, badge: 'b', paired: () => true, sleep: tick, hands, realRoom: undefined,
    now: () => t, handCursor: o.cursor ?? (() => ({ x: 500 + Math.random() * 100, y: 300 })),
  });
  players.push(p);
  const emit = (ev: HandPracticeEvent) => subs.forEach((f) => f(ev));
  const chip = () => document.querySelector<HTMLElement>('.mc-tour-handchip')!;
  return {
    root, preview, p, emit, chip, hands,
    advance: (ms: number) => { t += ms; },
    hold: (h: boolean) => { held = h; },
    subs,
  };
}

const settle = () => new Promise<void>((r) => setTimeout(r, 40));

describe('the judges tour: hands any time pause it', () => {
  afterEach(() => { players.splice(0).forEach((p) => p.destroy()); document.body.innerHTML = ''; });

  it('what counts as using the canvas: palm cursor, fist tap, grab, board move, two fist zoom; never the thumbs up', () => {
    expect(isHandInteraction({ kind: 'palmCursor', cursors: 1, locked: false })).toBe(true);
    expect(isHandInteraction({ kind: 'palmCursor', cursors: 0, locked: false })).toBe(false);
    expect(isHandInteraction({ kind: 'palmCursor', cursors: 1, locked: true })).toBe(false);
    for (const ev of [{ kind: 'fistTap', target: null }, { kind: 'fistGrab', target: 'Board' }, { kind: 'boardMove', frameId: 'f' }, { kind: 'twoFistZoom' }] as const) {
      expect(isHandInteraction(ev), ev.kind).toBe(true);
    }
    expect(isHandInteraction({ kind: 'gesture', key: 'R:thumbsUp', label: 'Next step' })).toBe(false);
    for (const s of [SELF_VIEW_LABEL, HANDS_PAUSED_LINE, HANDS_RESUMING_LINE]) expect(s).not.toMatch(/[—–]| - /);
  });

  it('a board moved by hand pauses the tour with a chip; 5 s quiet shows Resuming, then it plays on from the same step', async () => {
    const s = setup();
    void s.p.start();
    await vi.waitFor(() => expect(s.p.step()).toBe(0));
    expect(s.chip().hidden).toBe(true);
    s.emit({ kind: 'boardMove', frameId: 'f1' });
    expect(s.p.isPaused()).toBe(true);
    expect(s.chip().hidden).toBe(false);
    expect(s.chip().textContent).toBe(HANDS_PAUSED_LINE);
    s.advance(HANDS_IDLE_MS - 100);
    await settle();
    expect(s.p.isPaused()).toBe(true);
    expect(s.chip().textContent).toBe(HANDS_PAUSED_LINE);
    s.advance(200);
    await settle();
    expect(s.chip().textContent).toBe(HANDS_RESUMING_LINE);
    expect(s.p.isPaused()).toBe(true);
    // More hands meanwhile: back to paused, the clock starts over.
    s.emit({ kind: 'twoFistZoom' });
    await settle();
    expect(s.chip().textContent).toBe(HANDS_PAUSED_LINE);
    s.advance(HANDS_IDLE_MS + HANDS_RESUME_SHOW_MS);
    await settle();
    expect(s.p.isPaused()).toBe(false);
    expect(s.chip().hidden).toBe(true);
    expect(s.p.step()).toBe(0);
    s.p.destroy();
  });

  it('no resume while a board is held, however long; after letting go it waits the quiet spell again', async () => {
    const s = setup();
    void s.p.start();
    await vi.waitFor(() => expect(s.p.step()).toBe(0));
    s.emit({ kind: 'fistGrab', target: 'Dashboard' });
    s.hold(true);
    for (let i = 0; i < 4; i++) { s.advance(HANDS_IDLE_MS); await settle(); }
    expect(s.p.isPaused()).toBe(true);
    expect(s.chip().textContent).toBe(HANDS_PAUSED_LINE);
    s.hold(false);
    await settle();
    s.advance(HANDS_IDLE_MS - 500);
    await settle();
    expect(s.p.isPaused()).toBe(true);
    s.advance(HANDS_RESUME_SHOW_MS + 600);
    await settle();
    expect(s.p.isPaused()).toBe(false);
    s.p.destroy();
  });

  it('a palm at rest, a palm over the tour panel and the thumbs up do not pause; a moving palm on the canvas does', async () => {
    let at: Pt | null = { x: 400, y: 300 };
    const s = setup({ cursor: () => at });
    void s.p.start();
    await vi.waitFor(() => expect(s.p.step()).toBe(0));
    const palm: HandPracticeEvent = { kind: 'palmCursor', cursors: 1, locked: false, hands: 1 };
    s.emit(palm); // first sample
    s.emit(palm); // same spot: a hand at rest
    s.emit({ kind: 'gesture', key: 'R:thumbsUp', label: 'Next step' });
    expect(s.p.isPaused()).toBe(false);
    // Over the tour panel (pressing Next step by hand): not the canvas.
    const panel = document.querySelector<HTMLElement>('.mc-tour')!;
    panel.getBoundingClientRect = () => ({ left: 900, top: 500, right: 1230, bottom: 900, width: 330, height: 400, x: 900, y: 500, toJSON() {} }) as DOMRect;
    at = { x: 1000, y: 600 }; s.emit(palm);
    at = { x: 1050, y: 650 }; s.emit(palm);
    s.emit({ kind: 'fistTap', target: 'Next step' });
    expect(s.p.isPaused()).toBe(false);
    at = { x: 300, y: 200 }; s.emit(palm);
    expect(s.p.isPaused()).toBe(true);
    s.p.destroy();
  });

  it('while paused by hands, the thumbs up (Next step) still moves the tour on and plays', async () => {
    const s = setup();
    void s.p.start();
    await vi.waitFor(() => expect(s.p.step()).toBe(0));
    s.emit({ kind: 'fistTap', target: 'Lamp' });
    expect(s.p.isPaused()).toBe(true);
    // The thumbs up binding presses this button (gestureBindings TOUR_NEXT).
    document.querySelector<HTMLButtonElement>('.mc-tour-next')!.click();
    expect(s.p.isPaused()).toBe(false);
    expect(s.chip().hidden).toBe(true);
    await vi.waitFor(() => expect(s.p.step()).toBe(1));
    s.p.destroy();
  });

  it('a pause she chose (Pause button) is hers: her hands do not resume it', async () => {
    const s = setup();
    void s.p.start();
    await vi.waitFor(() => expect(s.p.step()).toBe(0));
    s.p.pause();
    s.emit({ kind: 'boardMove', frameId: 'f1' });
    s.advance(HANDS_IDLE_MS * 3);
    await settle();
    expect(s.p.isPaused()).toBe(true);
    expect(s.chip().hidden).toBe(true);
    s.p.destroy();
  });
});

describe('the judges tour: her own camera view', () => {
  afterEach(() => { players.splice(0).forEach((p) => p.destroy()); document.body.innerHTML = ''; });

  it('camera on: the canvas preview (face box, green hand lines) docks in the tour panel, labelled; it goes back when the tour goes', async () => {
    const s = setup();
    void s.p.start();
    await vi.waitFor(() => expect(s.p.step()).toBe(0));
    const cam = document.querySelector<HTMLElement>('.mc-tour .mc-tour-cam')!;
    expect(cam.hidden).toBe(false);
    expect(cam.querySelector('.mc-tour-cam-label')?.textContent).toBe(SELF_VIEW_LABEL);
    expect(cam.contains(s.preview)).toBe(true);
    s.p.destroy();
    expect(s.root.contains(s.preview)).toBe(true);
  });

  it('Watch without camera: no camera view anywhere, the preview stays where the canvas put it', async () => {
    const s = setup({ on: false });
    void s.p.start();
    await vi.waitFor(() => expect(s.p.step()).toBe(0));
    const cam = document.querySelector<HTMLElement>('.mc-tour .mc-tour-cam')!;
    expect(cam.hidden).toBe(true);
    expect(cam.contains(s.preview)).toBe(false);
    // And no hand pause without the camera.
    s.emit({ kind: 'boardMove', frameId: 'f1' });
    expect(s.p.isPaused()).toBe(false);
    s.p.destroy();
  });

  it('camera turned off mid tour: the view hides and the preview goes home', async () => {
    const s = setup();
    void s.p.start();
    await vi.waitFor(() => expect(s.p.step()).toBe(0));
    expect(document.querySelector<HTMLElement>('.mc-tour-cam')!.hidden).toBe(false);
    s.hands.on = false;
    await settle();
    expect(document.querySelector<HTMLElement>('.mc-tour-cam')!.hidden).toBe(true);
    expect(s.root.contains(s.preview)).toBe(true);
    s.p.destroy();
  });
});
