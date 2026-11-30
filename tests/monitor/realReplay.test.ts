// @vitest-environment happy-dom
// "Replay the real run" on the AI monitor: our shoot's screen recordings of
// this monitor, played in order with a caption each, labelled as the real run.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { REAL_MONITOR_CLIPS, REPLAY_BUTTON, REPLAY_END, REPLAY_URL } from '../../src/canvas/realMonitorClips';
import { mountRealReplay, wantsReplay } from '../../src/monitor/realReplay';

describe('Replay the real run', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('a top bar button opens the clips in order, each labelled with its shoot day, then says it was the real run', () => {
    const host = document.createElement('div');
    const slot = document.createElement('div');
    host.append(slot); document.body.append(host);
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    const r = mountRealReplay(document, host, slot);
    expect(slot.firstElementChild).toBe(r.button);
    expect(r.button.textContent).toBe(REPLAY_BUTTON);
    expect(r.panel.hidden).toBe(true);
    r.button.click();
    expect(r.panel.hidden).toBe(false);
    const seen: string[] = [];
    const v = r.panel.querySelector('video')!;
    expect(v.muted).toBe(true);
    for (let i = 0; i < REAL_MONITOR_CLIPS.length; i++) {
      const c = REAL_MONITOR_CLIPS[i]!;
      seen.push(r.panel.dataset.clip!);
      expect(r.panel.querySelector('.mon-replay-label')?.textContent).toBe(`Real run · our AI monitor, ${c.date}`);
      expect(r.panel.querySelector('.mon-replay-caption')?.textContent).toBe(c.caption);
      expect(r.panel.querySelector('.mon-replay-count')?.textContent).toBe(`${i + 1} of ${REAL_MONITOR_CLIPS.length}`);
      expect([...v.querySelectorAll('source')].map((s) => s.getAttribute('src'))).toEqual([`/tour/${c.id}.webm`, `/tour/${c.id}.mp4`]);
      v.dispatchEvent(new Event('ended'));
    }
    expect(seen).toEqual(REAL_MONITOR_CLIPS.map((c) => c.id));
    expect(r.panel.querySelector('.mon-replay-caption')?.textContent).toBe(REPLAY_END);
    expect(play).toHaveBeenCalled();
    // Play again, Previous, Escape closes.
    r.panel.querySelector<HTMLButtonElement>('.mon-replay-next')!.click();
    expect(r.index()).toBe(0);
    expect(r.panel.querySelector<HTMLButtonElement>('.mon-replay-prev')!.disabled).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(r.index()).toBe(1);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(r.panel.hidden).toBe(true);
    expect(v.querySelector('source')).toBeNull();
    play.mockRestore();
  });

  it('?replay=1 opens it (the tour links there); every clip file exists', () => {
    expect(REPLAY_URL).toBe('/monitor.html?replay=1');
    expect(wantsReplay('?replay=1')).toBe(true);
    expect(wantsReplay('?device=iphone&replay=1')).toBe(true);
    expect(wantsReplay('?replay=10')).toBe(false);
    expect(wantsReplay('')).toBe(false);
    for (const c of REAL_MONITOR_CLIPS) for (const ext of ['mp4', 'webm', 'jpg']) expect(existsSync(`public/tour/${c.id}.${ext}`), `${c.id}.${ext}`).toBe(true);
    const main = readFileSync('src/monitor/monitorMain.ts', 'utf8');
    expect(main).toContain('mountRealReplay(document, mon.el');
    expect(main).toContain('if (wantsReplay(location.search)) replay.open();');
  });
});
