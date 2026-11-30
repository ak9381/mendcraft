// @vitest-environment happy-dom
// The judges tour's hand warm up, with a real camera: the palm cursor (and
// every hand overlay: target frame, open-palm highlight ring, gesture badges,
// scroll hints) must draw ABOVE every tour layer (opening modal, warm-up
// popup, Next popup, monitor popup, tour panel, real-room card), never take
// a hit test, and a fist tap on "Tap me" inside the popup must tick the step.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HandPracticeEvent } from '../../src/canvas/canvasApp';
import { createGuide } from '../../src/canvas/tourGuide';
import type { PracticeHands } from '../../src/canvas/tourPractice';
import { createHandPointer } from '../../src/canvas/handPointer';
import { createPalmHighlight } from '../../src/canvas/palmHighlight';
import { createGestureControl } from '../../src/canvas/gestureControl';
import { createScrollDriver } from '../../src/canvas/gestureScroll';
import { LAPTOP_GESTURES, resolveGesture } from '../../src/canvas/gestureBindings';
import { synthHand } from '../helpers/synthHands';
import { fakeButton, fakeHandDoc } from '../helpers/fakeHandDoc';

const css = readFileSync('src/canvas/canvas.css', 'utf8') + '\n' + readFileSync('src/style.css', 'utf8');

/** Every rule whose selector list names `sel` exactly; their declarations joined. */
function decls(sel: string): string {
  const out: string[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css))) {
    const sels = m[1]!.replace(/\/\*[\s\S]*?\*\//g, '').split(',').map((s) => s.trim());
    if (sels.includes(sel)) out.push(m[2]!);
  }
  return out.join(';');
}
function z(sel: string): number {
  const all = [...decls(sel).matchAll(/z-index:\s*(\d+)/g)].map((m) => Number(m[1]));
  expect(all.length, `${sel} has a z-index`).toBeGreaterThan(0);
  return all[all.length - 1]!;
}

const HAND_LAYERS = ['.mc-hand-cursor', '.mc-hand-frame', '.mc-hand-confirm', '.mc-hand-away-hint',
  '.mc-highlight-layer', '.mc-gesture-layer', '.mc-scroll-layer', '.mc-hand-tooltip'];
const TOUR_LAYERS = ['.mc-tour', '.mc-tour-pop', '.mc-tour-pop.mc-tour-monpop', '.mc-guide', '.mc-hands-modal.is-modal',
  '.mc-practice', '.mc-realroom', '.mc-hand-select'];

afterEach(() => { document.body.innerHTML = ''; });

describe('hand overlays sit on top of every tour layer', () => {
  it('every hand overlay z-index is above the highest tour layer, and none takes pointer input', () => {
    const tourTop = Math.max(...TOUR_LAYERS.map(z));
    expect(tourTop).toBeGreaterThanOrEqual(10061);
    for (const s of HAND_LAYERS) {
      expect(z(s), s).toBeGreaterThan(tourTop);
      expect(decls(s), s).toMatch(/pointer-events:\s*none/);
    }
  });

  it('the canvas root is position: fixed (its own stacking context), so the ring, badge and scroll layers live on <body>', () => {
    const root = document.createElement('div');
    root.className = 'mc-canvas';
    document.body.append(root);
    const hl = createPalmHighlight({ root });
    const gc = createGestureControl({ root, bindings: LAPTOP_GESTURES });
    const sd = createScrollDriver({ root });
    for (const cls of ['mc-highlight-layer', 'mc-gesture-layer', 'mc-scroll-layer']) {
      const el = document.querySelector(`.${cls}`);
      expect(el, cls).not.toBeNull();
      expect(el!.parentElement, cls).toBe(document.body);
    }
    hl.destroy(); gc.destroy(); sd.destroy();
    expect(document.querySelector('.mc-highlight-layer, .mc-gesture-layer, .mc-scroll-layer')).toBeNull();
  });
});

describe('the warm-up press: point at Tap me, hold a right thumbs up', () => {
  function guide() {
    const subs = new Set<(ev: HandPracticeEvent) => void>();
    const hands: PracticeHands = {
      isOn: () => true,
      set: vi.fn(async () => ({ ok: true })),
      onEvent: (cb) => { subs.add(cb); return () => { subs.delete(cb); }; },
      registered: () => true,
    };
    const emit = (ev: HandPracticeEvent) => { for (const cb of subs) cb(ev); };
    const g = createGuide({ doc: document, hands, sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))) });
    void g.run();
    return { g, emit };
  }
  const at = (g: { current(): string | null }, id: string) => vi.waitFor(() => expect(g.current()).toBe(id));

  it('the real hand pointer, palm at the centre of Tap me, makes it the target (.hand-hover): the point step ticks', async () => {
    const W = 1000, H = 800;
    (globalThis as Record<string, unknown>).innerWidth = W;
    (globalThis as Record<string, unknown>).innerHeight = H;
    const { g, emit } = guide();
    await at(g, 'point');
    const tapMe = document.querySelector<HTMLButtonElement>('.mc-guide-tap')!;
    // Tap me hit-tested by rect at its centre (the cursor is pointer-events:
    // none, so it is never what elementFromPoint returns); its classList is real.
    const rect = { left: 450, top: 370, width: 100, height: 60 };
    const btn = fakeButton(rect);
    (btn as unknown as { classList: DOMTokenList }).classList = tapMe.classList;
    const hp = createHandPointer(fakeHandDoc([btn], []), { dwellClick: () => false });
    let t = 0;
    for (let i = 0; i < 6; i++) { t += 33; hp.update([synthHand(500, 400, false, W, H)], t); }
    expect(tapMe.classList.contains('hand-hover')).toBe(true);
    emit({ kind: 'palmCursor', cursors: 1, locked: false, hands: 1 });
    await at(g, 'press');
    hp.destroy(); g.leave();
    delete (globalThis as Record<string, unknown>).innerWidth;
    delete (globalThis as Record<string, unknown>).innerHeight;
  });

  it('R thumbs up with Tap me highlighted resolves to pressing Tap me (the real binding); the press ticks the step', async () => {
    const { g, emit } = guide();
    await at(g, 'point');
    document.querySelector('.mc-guide-skip')!.dispatchEvent(new MouseEvent('click'));
    await at(g, 'press');
    const tapMe = document.querySelector<HTMLButtonElement>('.mc-guide-tap')!;
    const bind = LAPTOP_GESTURES.find((b) => b.key === 'R:thumbsUp')!;
    const env = { visible: (s: string) => document.querySelector<HTMLElement>(s), any: () => null, highlighted: () => tapMe, closer: () => null };
    const a = resolveGesture(bind, env);
    expect(a.kind).toBe('click');
    expect(a.kind === 'click' && a.el).toBe(tapMe);
    // gestureControl: the click, then the 'gesture' event.
    tapMe.click();
    emit({ kind: 'gesture', key: 'R:thumbsUp', label: 'Press Tap me' });
    await at(g, 'drag');
    expect(g.seen().has('press')).toBe(true);
    g.leave();
  });

  it('a fist tap on Tap me does not tick the press step', async () => {
    const { g, emit } = guide();
    await at(g, 'point');
    document.querySelector('.mc-guide-skip')!.dispatchEvent(new MouseEvent('click'));
    await at(g, 'press');
    emit({ kind: 'fistTap', target: 'mc-guide-tap' });
    document.querySelector<HTMLButtonElement>('.mc-guide-tap')!.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(g.current()).toBe('press');
    g.leave();
  });

  it('in the walkthrough, a highlighted Show all boards / Open AI monitor / Try it live takes the thumbs up ahead of Next', () => {
    document.body.innerHTML = `<section class="mc-tour is-hands"><button class="mc-btn mc-tour-next">Next step</button>
      <button class="mc-btn mc-tour-all">Show all boards</button><button class="mc-btn mc-tour-monitor">Open AI monitor</button>
      <a class="mc-btn primary mc-tour-live">Try it live</a><button class="mc-btn mc-tour-pause">Pause</button></section>`;
    const bind = LAPTOP_GESTURES.find((b) => b.key === 'R:thumbsUp')!;
    const pick = (hl: string | null) => {
      const h = hl ? document.querySelector<HTMLElement>(hl) : null;
      const a = resolveGesture(bind, { visible: (s: string) => document.querySelector<HTMLElement>(s), any: () => null, highlighted: () => h, closer: () => null });
      return a.kind === 'click' ? a.el.className : a.kind;
    };
    expect(pick('.mc-tour-all')).toContain('mc-tour-all');
    expect(pick('.mc-tour-monitor')).toContain('mc-tour-monitor');
    expect(pick('.mc-tour-live')).toContain('mc-tour-live');
    expect(pick('.mc-tour-pause')).toContain('mc-tour-next'); // anything else: Next
    expect(pick(null)).toContain('mc-tour-next');
  });
});
