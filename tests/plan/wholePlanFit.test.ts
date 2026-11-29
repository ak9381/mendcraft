// After a spoken or typed plan edit the whole plan shows, even in hand edit
// (which holds a zoom big enough to point at and let a 10 m plan run off the
// board: the new Study sat above the top edge on camera).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

describe('whole-plan fit after a kept edit', () => {
  const r = readFileSync('src/plan/renderer.ts', 'utf8');
  it('fitWhole skips the hand-edit zoom clamp', () => {
    expect(r).toContain('if (handFit && !o.whole) scale = Math.max(HAND_SCALE.min, Math.min(HAND_SCALE.max, scale));');
    expect(r).toMatch(/function fitWhole\(\): void \{\n\s+fitView\(\{ whole: true \}\);/);
    expect(r).toMatch(/fit,\n\s+fitWhole,/);
  });
  it('the canvas calls it once a plan edit is kept', () => {
    const c = readFileSync('src/canvas/canvasApp.ts', 'utf8');
    expect(c).toContain('if (ok) requestAnimationFrame(() => live.refitWhole?.());');
    expect(readFileSync('src/canvas/widgets.ts', 'utf8')).toContain('(this.view?.fitWhole ?? this.view?.fit)?.call(this.view);');
  });
});
