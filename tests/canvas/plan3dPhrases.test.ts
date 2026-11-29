import { describe, expect, it } from 'vitest';
import { parsePlanExtra } from '../../src/canvas/planExtras';

describe('3D by voice', () => {
  it.each(['3D', 'show 3d', 'make it 3D', 'make the 2D into 3D', 'make the fan from 2D to 3D 3D', 'show it in 3D', 'turn the plan into 3D', 'can you make the floor plan 3D'])('%s → 3d', (t) => {
    expect(parsePlanExtra(t)).toBe('3d');
  });
  it.each(['add a study next to bedroom 2', 'draw the floor plan', 'what is a 3D printer used for in a long sentence that just mentions it'])('%s → not 3d', (t) => {
    expect(parsePlanExtra(t)).not.toBe('3d');
  });
});
