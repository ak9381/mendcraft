import { describe, expect, it } from 'vitest';
import { LONG_FRAMES_KEY, recordLongFrames, stripCloudTail } from '../../src/canvas/longFrameLog';

const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
};

describe('long frame log', () => {
  it('keeps frames of 2 s or more with the scripts that ran, newest last, at most 10', () => {
    const s = store();
    const frame = (ms: number, i: number) => ({ duration: ms, startTime: i, scripts: [{ invoker: 'MutationObserver callback', sourceFunctionName: 'x', sourceURL: 'https://mendcraft.web.app/assets/canvas-abc.js', sourceCharPosition: 1234 + i, duration: ms - 5 }] });
    recordLongFrames([frame(500, 0)], s, () => 1);
    expect(s.getItem(LONG_FRAMES_KEY)).toBeNull();
    for (let i = 0; i < 12; i++) recordLongFrames([frame(2500, i)], s, () => 100 + i);
    const kept = JSON.parse(s.getItem(LONG_FRAMES_KEY)!);
    expect(kept).toHaveLength(10);
    expect(kept.at(-1)).toMatchObject({ at: 111, ms: 2500, scripts: [{ invoker: 'MutationObserver callback', fn: 'x', url: 'https://mendcraft.web.app/assets/canvas-abc.js', pos: 1245, ms: 2495 }] });
  });
  it('never throws when storage is gone', () => {
    const bad = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } };
    expect(() => recordLongFrames([{ duration: 3000, startTime: 0 }], bad, () => 1)).not.toThrow();
  });
});

describe('stripCloudTail (the swarm pill minus its bytes tail)', () => {
  it('drops the last "· … to cloud" part only', () => {
    expect(stripCloudTail('3 agents · 2.1 KB to cloud')).toBe('3 agents');
    expect(stripCloudTail('Nano · drafting · 0 B to cloud  ')).toBe('Nano · drafting');
    expect(stripCloudTail('3 agents · drafting')).toBe('3 agents · drafting');
    expect(stripCloudTail('')).toBe('');
  });
  it('is linear on long blank text (the old regex was cubic)', () => {
    const t = `${' '.repeat(20000)}·${' '.repeat(20000)}`;
    const t0 = performance.now();
    stripCloudTail(t);
    expect(performance.now() - t0).toBeLessThan(50);
  });
});
