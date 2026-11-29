// A row of device tiles inside a card: each tile gets an equal share. Live on
// 29 Nov the lamp and speaker tiles in "Lighting & Audio" shrank to 0 px and
// drew on top of each other (a device tile has no width of its own).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

describe('mc-row children share the row', () => {
  it('has a flex basis and may shrink below content', () => {
    const css = readFileSync('src/canvas/canvas.css', 'utf8');
    expect(css).toContain('mc-row > * { flex: 1 1 280px; min-width: 0; }');
    // The phone keeps its one-column override (more specific, !important).
    expect(css).toContain('.mc-phone-simple mc-row > * { flex: 0 0 auto !important; width: 100% !important;');
  });
});
