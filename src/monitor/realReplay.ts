// "Replay the real run" on the AI monitor: the tour's feed is prepared replies,
// so this plays what this monitor actually showed during our 28 and 29 Nov shoot
// (screen recordings, realMonitorClips.ts), one clip after another with a
// caption each. A button in the top bar opens it; /monitor.html?replay=1 opens
// it at once (the tour's "Replay the whole real run" link).

import {
  realMonitorLabel, realMonitorSrc, REAL_MONITOR_CLIPS, REAL_MONITOR_SIZE,
  REPLAY_BUTTON, REPLAY_END, REPLAY_SUB, REPLAY_TITLE,
} from '../canvas/realMonitorClips';

export interface RealReplay {
  button: HTMLButtonElement;
  panel: HTMLElement;
  open(): void;
  close(): void;
  /** Index of the clip showing, or -1 when closed. At the end: the count. */
  index(): number;
  go(i: number): void;
}

export function mountRealReplay(doc: Document, host: HTMLElement, buttonSlot: HTMLElement | null = null): RealReplay {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'mon-replay-btn';
  button.textContent = REPLAY_BUTTON;
  (buttonSlot ?? host).prepend(button);

  const panel = doc.createElement('section');
  panel.className = 'mon-replay';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', REPLAY_TITLE);
  panel.innerHTML = `
    <div class="mon-replay-card">
      <header class="mon-replay-head">
        <div>
          <h2 class="mon-replay-title"></h2>
          <p class="mon-replay-sub"></p>
        </div>
        <button type="button" class="mon-replay-close">Close</button>
      </header>
      <p class="mon-replay-label"></p>
      <div class="mon-replay-media"></div>
      <p class="mon-replay-caption" aria-live="polite"></p>
      <footer class="mon-replay-foot">
        <button type="button" class="mon-replay-prev">Previous</button>
        <span class="mon-replay-count"></span>
        <button type="button" class="mon-replay-next">Next</button>
      </footer>
    </div>`;
  const q = <T extends HTMLElement>(c: string) => panel.querySelector<T>(c)!;
  q('.mon-replay-title').textContent = REPLAY_TITLE;
  q('.mon-replay-sub').textContent = REPLAY_SUB;
  const label = q('.mon-replay-label');
  const media = q('.mon-replay-media');
  const caption = q('.mon-replay-caption');
  const count = q('.mon-replay-count');
  const prev = q<HTMLButtonElement>('.mon-replay-prev');
  const next = q<HTMLButtonElement>('.mon-replay-next');
  const closeBtn = q<HTMLButtonElement>('.mon-replay-close');
  host.append(panel);

  const video = doc.createElement('video');
  video.className = 'mon-replay-video';
  video.muted = true; video.defaultMuted = true;
  for (const a of ['muted', 'playsinline', 'disablepictureinpicture', 'disableremoteplayback']) video.setAttribute(a, '');
  video.setAttribute('preload', 'auto');
  video.width = REAL_MONITOR_SIZE.width; video.height = REAL_MONITOR_SIZE.height;
  media.append(video);

  let at = -1;
  const total = REAL_MONITOR_CLIPS.length;

  const play = (): void => {
    try { const p = video.play() as Promise<void> | undefined; p?.catch?.(() => undefined); } catch { /* the poster stays */ }
  };

  function go(i: number): void {
    at = Math.max(0, Math.min(i, total));
    prev.disabled = at === 0;
    if (at === total) {
      try { video.pause(); } catch { /* fine */ }
      caption.textContent = REPLAY_END;
      count.textContent = `${total} of ${total}`;
      next.textContent = 'Play again';
      panel.dataset.clip = 'end';
      return;
    }
    const c = REAL_MONITOR_CLIPS[at]!;
    panel.dataset.clip = c.id;
    label.textContent = realMonitorLabel(c);
    caption.textContent = c.caption;
    count.textContent = `${at + 1} of ${total}`;
    next.textContent = 'Next';
    video.setAttribute('poster', realMonitorSrc(c.id, 'jpg'));
    video.replaceChildren();
    for (const [ext, type] of [['webm', 'video/webm'], ['mp4', 'video/mp4']] as const) {
      const s = doc.createElement('source');
      s.src = realMonitorSrc(c.id, ext);
      s.type = type;
      video.append(s);
    }
    try { video.load(); } catch { /* fine */ }
    play();
  }

  const onKey = (e: KeyboardEvent): void => {
    if (panel.hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); go(at >= total ? 0 : at + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(at - 1); }
    else return;
    e.stopPropagation();
  };

  function open(): void {
    panel.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    doc.addEventListener('keydown', onKey, true);
    go(0);
    try { next.focus(); } catch { /* fine */ }
  }

  function close(): void {
    panel.hidden = true;
    at = -1;
    button.setAttribute('aria-expanded', 'false');
    doc.removeEventListener('keydown', onKey, true);
    try { video.pause(); } catch { /* fine */ }
    video.replaceChildren();
    video.removeAttribute('poster');
    try { video.load(); } catch { /* fine */ }
    try { button.focus(); } catch { /* fine */ }
  }

  button.setAttribute('aria-expanded', 'false');
  button.addEventListener('click', open);
  closeBtn.addEventListener('click', close);
  prev.addEventListener('click', () => go(at - 1));
  next.addEventListener('click', () => go(at >= total ? 0 : at + 1));
  video.addEventListener('ended', () => { if (!panel.hidden) go(at + 1); });
  // A click on the dim backdrop (not the card) closes it.
  panel.addEventListener('click', (e) => { if (e.target === panel) close(); });

  return { button, panel, open, close, index: () => at, go };
}

/** `?replay=1` opens the replay at load. */
export const wantsReplay = (search: string): boolean => /[?&]replay=1(?:&|$)/.test(search);
