// @vitest-environment happy-dom
// "connect my phones" after a reload (nothing focused) pairs on a board already
// there: it never opens a surprise empty "Board 3" (seen live on 29 Nov).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountCanvas, type CanvasHandle } from '../../src/canvas/canvasApp';
import { joinCanvasDoc } from '../../src/canvas/canvasPersistence';
import { board as sampleBoard } from '../artifacts/sample';
import type { CanvasDoc } from '../../src/canvas/frames';

let handle: CanvasHandle | null = null;
afterEach(() => { handle?.destroy(); handle = null; document.body.innerHTML = ''; try { localStorage.clear(); } catch { /* none */ } });

describe('pairing with nothing focused', () => {
  it('uses an existing board and makes no new one', async () => {
    if (!globalThis.matchMedia) (globalThis as { matchMedia?: unknown }).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    const doc = { ...(joinCanvasDoc(null, [sampleBoard('f1'), sampleBoard('f2', { title: 'Notes' })]) as CanvasDoc), focusId: null };
    const root = document.createElement('div');
    document.body.append(root);
    handle = mountCanvas(root, { autoHands: false, reducedMotion: true, sim: true, connector: { run: async () => ({}) }, doc, artifactBy: () => 'gemini' });
    const h = handle;
    expect(h.frames()).toHaveLength(2);
    h.run('connect my phones');
    await vi.waitFor(() => expect(h.edgeLayout().right).toBeTruthy(), { timeout: 18000 });
    expect(h.frames().map((f) => f.id)).toEqual(['f1', 'f2']);
  }, 30000);
});
