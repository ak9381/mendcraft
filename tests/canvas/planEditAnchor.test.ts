import { describe, expect, it } from 'vitest';
import { anchorFromWords, type RoomBox } from '../../src/canvas/planEdit';

const box = (name: string): RoomBox => ({ id: name, name, x: 0, y: 0, w: 3000, h: 3000 });
const ROOMS = ['Living room', 'Kitchen', 'Bathroom', 'Bedroom 1', 'Bedroom 2'].map(box);

describe('anchorFromWords: the room she named for an add', () => {
  it.each([
    ['add a study next to bedroom 2', 'Bedroom 2'],
    ['Add a study next to Bedroom 2.', 'Bedroom 2'],
    ['put a laundry beside the kitchen', 'Kitchen'],
    ['add a balcony off the living room please', 'Living room'],
  ])('%s → %s', (t, want) => { expect(anchorFromWords(t, ROOMS)).toBe(want); });
  it.each(['add a study', 'add a study next to bedroom 3', 'add a study next to the bedroom', 'make the kitchen bigger'])('none: %s', (t) => {
    expect(anchorFromWords(t, ROOMS)).toBeNull();
  });
});
