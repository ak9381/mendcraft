import { describe, expect, it } from 'vitest';
import { createSpeechGate } from '../../src/ai/speechGate';

describe('the Mac voice covering for Chrome shows no chip', () => {
  it('stuck + backup → no chip; stuck without backup → the stuck line', () => {
    const chips: (string | null)[] = [];
    const inner = { speak: () => true, enqueue: () => true, stop: () => {}, enabled: () => true, setStuck: () => {}, setBackup: () => {} } as never;
    const g = createSpeechGate(inner, { chip: (t: string | null) => chips.push(t), activated: () => true } as never) as unknown as { setStuck(b: boolean): void; setBackup(b: boolean): void };
    g.setStuck(true);
    expect(chips.at(-1)).toMatch(/stuck/i);
    g.setBackup(true);
    expect(chips.at(-1)).toBeNull();
  });
});
