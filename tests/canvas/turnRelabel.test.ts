import { describe, expect, it } from 'vitest';
import { createTurns, doneLine } from '../../src/canvas/turns';

describe('a turn can be relabelled (connect the gimbal → "Done: gimbal", not "dashboard")', () => {
  it('first route wins unless replaced', () => {
    const turns = createTurns();
    const t = turns.begin('connect the gimbal');
    t.ranRoute('connectRoom');
    t.ranRoute('other');
    expect(t.route()).toBe('connectRoom');
    t.ranRoute('gimbal', { replace: true });
    expect(doneLine(t.route()!)).toBe('Done: gimbal. Say something else.');
  });
});
