import { describe, expect, it } from 'vitest';
import { focusOnInsets, worldToScreen } from '../../src/canvas/camera';

describe('focusOnInsets', () => {
  it('centres a board 1:1 in the space left of a dock and below the bar', () => {
    const rect = { x: 0, y: 0, w: 1000, h: 680 };
    const vp = { w: 1440, h: 900 };
    const c = focusOnInsets(rect, vp, { top: 120, left: 300, right: 0 });
    expect(c.z).toBe(1);
    const centre = worldToScreen(c, { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 });
    expect(centre.x).toBeCloseTo(300 + (1440 - 300) / 2, 6);
    expect(centre.y).toBeCloseTo(120 + (900 - 120) / 2, 6);
  });

  it('pins a board wider/taller than the space to its top-left edge (narrow phone)', () => {
    const rect = { x: 0, y: 0, w: 900, h: 1200 };
    const vp = { w: 390, h: 844 }; // phone
    const c = focusOnInsets(rect, vp, { top: 96, left: 0, right: 0 }, 16);
    expect(c.z).toBe(1);
    const topLeft = worldToScreen(c, { x: rect.x, y: rect.y });
    expect(topLeft.x).toBeCloseTo(16, 6); // left edge just inside the left inset
    expect(topLeft.y).toBeCloseTo(96 + 16, 6); // top edge just below the bar
  });

  it('keeps centring an oversized EMPTY board (pinLarge=false) so its centred call-to-action stays on screen', () => {
    const rect = { x: 0, y: 0, w: 1000, h: 680 };
    const vp = { w: 393, h: 852 }; // iPhone 15
    const c = focusOnInsets(rect, vp, { top: 0 }, 16, false);
    const centre = worldToScreen(c, { x: 500, y: 340 });
    expect(Math.abs(centre.x - 393 / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs(centre.y - 852 / 2)).toBeLessThanOrEqual(1);
  });

  it('with no insets it centres like a plain focus', () => {
    const rect = { x: 50, y: 50, w: 800, h: 500 };
    const vp = { w: 1200, h: 800 };
    const c = focusOnInsets(rect, vp, { top: 0, left: 0, right: 0 });
    const centre = worldToScreen(c, { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 });
    expect(centre.x).toBeCloseTo(600, 6);
    expect(centre.y).toBeCloseTo(400, 6);
  });
});

describe('focusOnInsets bottom inset', () => {
  it('centres a board in the space above a bottom bar', () => {
    const rect = { x: 0, y: 0, w: 800, h: 400 };
    const vp = { w: 1400, h: 800 };
    const c = focusOnInsets(rect, vp, { top: 100, left: 0, right: 0, bottom: 92 });
    const centre = worldToScreen(c, { x: 400, y: 200 });
    expect(centre.y).toBeCloseTo(100 + (800 - 100 - 92) / 2, 0);
  });

  it('a board taller than the free height pins to the top edge', () => {
    const rect = { x: 0, y: 0, w: 800, h: 650 };
    const vp = { w: 1400, h: 800 };
    expect(focusOnInsets(rect, vp, { top: 100, bottom: 92 }, 16).y).toBe(-116); // 650 > 608
    expect(focusOnInsets(rect, vp, { top: 100 }, 16).y).not.toBe(-116); // 650 fits without the inset
  });
});

describe('fitRectsIn: every board inside the space the chrome leaves', () => {
  it('the bottom of the lowest board sits above the bottom chrome, the top below the top bar, the right clear of the side lane', async () => {
    const { fitRectsIn, worldToScreen } = await import('../../src/canvas/camera');
    // The judges tour's end at 1470x801: a tall dashboard (1193) beside a plan (680).
    const rects = [{ x: 0, y: 0, w: 1000, h: 1193 }, { x: 1160, y: 0, w: 1000, h: 680 }];
    const vp = { w: 1470, h: 801 };
    const ins = { top: 60, right: 380, bottom: 100, left: 0 };
    const c = fitRectsIn(rects, vp, ins, 24);
    const tl = worldToScreen(c, { x: 0, y: 0 });
    const br = worldToScreen(c, { x: 2160, y: 1193 });
    expect(tl.y).toBeGreaterThanOrEqual(60 + 24 - 0.5);
    expect(br.y).toBeLessThanOrEqual(801 - 100 - 24 + 0.5);
    expect(tl.x).toBeGreaterThanOrEqual(24 - 0.5);
    expect(br.x).toBeLessThanOrEqual(1470 - 380 - 24 + 0.5);
    expect(c.z).toBeLessThanOrEqual(1);
  });
  it('no insets: the same camera as fitRects', async () => {
    const { fitRectsIn, fitRects } = await import('../../src/canvas/camera');
    const rects = [{ x: 10, y: 20, w: 900, h: 700 }];
    expect(fitRectsIn(rects, { w: 1200, h: 800 }, {}, 48)).toEqual(fitRects(rects, { w: 1200, h: 800 }, 48));
  });
});
