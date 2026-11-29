// @vitest-environment happy-dom
// A bare "cancel" with nothing waiting says so (it used to go to chat:
// "Okay, I understand…"); one that ends pair-first says "Left pairing." only.
import { afterEach, describe, expect, it } from 'vitest';
import { createConversation, NOTHING_CANCEL_RE, NOTHING_TO_CANCEL } from '../../src/canvas/conversation';
import { hear } from '../../src/canvas/hearing';
import { mountCanvas, type CanvasHandle } from '../../src/canvas/canvasApp';

let handle: CanvasHandle | null = null;
afterEach(() => { handle?.destroy(); handle = null; document.body.innerHTML = ''; });

describe('nothing to cancel', () => {
  it('matches cancel / never mind / forget it, not stop', () => {
    for (const t of ['cancel', 'Cancel.', 'never mind', 'forget it', 'please cancel that']) expect(NOTHING_CANCEL_RE.test(t)).toBe(true);
    for (const t of ['stop', 'cancel the music', 'cancel my order please now']) expect(NOTHING_CANCEL_RE.test(t)).toBe(false);
  });
  it('handle() names the soft modal a line ended', () => {
    const said: string[] = [];
    const c = createConversation({ say: (l) => said.push(l) });
    let on = true;
    c.register({ id: 'pairFirst', kind: 'soft', priority: 20, endLine: 'Left pairing.', active: () => on, claim: () => { on = false; return 'end-and-pass'; }, prompt: () => '', cancel: () => undefined });
    expect(c.handle(hear('cancel'))).toEqual({ claimed: false, ended: 'pairFirst' });
    expect(said).toEqual(['Left pairing.']);
    expect(c.handle(hear('cancel'))).toEqual({ claimed: false });
  });
  it('on the canvas: no chat turn, one line', () => {
    if (!globalThis.matchMedia) (globalThis as { matchMedia?: unknown }).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    const root = document.createElement('div');
    document.body.append(root);
    handle = mountCanvas(root, { autoHands: false, reducedMotion: true, sim: true, connector: { run: async () => ({}) } });
    handle.run('cancel');
    expect(handle.statusSince(0).join('\n')).toContain(NOTHING_TO_CANCEL);
  });
});
