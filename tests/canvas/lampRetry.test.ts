import { describe, expect, it, vi } from 'vitest';
import { createDeviceStore } from '../../src/canvas/deviceActions';

describe('a lamp that misses one message gets one more try', () => {
  it('first try times out, second answers: no error on the tile', async () => {
    vi.useFakeTimers();
    let n = 0;
    const connector = { run: vi.fn(() => { n++; return n === 1 ? new Promise<never>(() => {}) : Promise.resolve({ on: true, brightness: 40 }); }) };
    const store = createDeviceStore({ lamp: { cls: 'lamp', on: false, brightness: 40 } } as never, connector as never, () => {}, () => null);
    const p = store.act({ deviceId: 'lamp', on: true } as never);
    await vi.advanceTimersByTimeAsync(3100);
    const s = await p;
    expect(connector.run).toHaveBeenCalledTimes(2);
    expect(s.error).toBe('');
    expect(s.on).toBe(true);
    vi.useRealTimers();
  });
});
