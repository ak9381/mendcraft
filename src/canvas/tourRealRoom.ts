// The judges tour's "Real room" card: the tour drives SIMULATED devices, so at
// the steps that have a real counterpart a small card plays a short silent clip
// of that moment from our own footage (28–29 Nov; public/tour/, faces, brand
// names and logos cropped or blurred). Part of the tour chunk: the normal app
// never loads it, and a clip is fetched only when its step comes up.
// At the model steps the same card plays the REAL AI monitor instead (a screen
// recording of /monitor.html from the shoot, realMonitorClips.ts), wider, with
// its own label and a link to the whole replay.

import {
  realMonitorClip, realMonitorLabel, realMonitorSrc, REAL_MONITOR_CLIPS, REAL_MONITOR_SIZE, REPLAY_URL,
  type RealMonitorClipId,
} from './realMonitorClips';

export type RealRoomClipId = 'desk' | 'lamp' | 'gimbal' | 'phone-board' | RealMonitorClipId;

const isMonitorClip = (id: RealRoomClipId): id is RealMonitorClipId => REAL_MONITOR_CLIPS.some((c) => c.id === id);

/** The link under a real monitor clip: the whole real run, in the monitor tab. */
export const REAL_REPLAY_LINK = 'Replay the whole real run';

export const REAL_ROOM_LABEL = 'Real room · our footage, 28–29 Nov';

export interface RealRoomClip {
  /** One line under the clip. */
  caption: string;
  /** Frame size of the files (for the box before the first frame arrives). */
  width: number;
  height: number;
}

export const REAL_ROOM_CLIPS: Readonly<Record<'desk' | 'lamp' | 'gimbal' | 'phone-board', RealRoomClip>> = {
  desk: { caption: 'The real desk: laptop, lit lamp, iPhone on its gimbal.', width: 480, height: 544 },
  lamp: { caption: 'The real lamp switching on from the dashboard.', width: 480, height: 632 },
  gimbal: { caption: 'The real iPhone on its gimbal turning with my hand (2 s apart).', width: 480, height: 744 },
  'phone-board': { caption: 'A board arriving on the real Android phone.', width: 520, height: 452 },
};

/** Where the files are served (same origin, public/tour/). */
export const realRoomSrc = (id: RealRoomClipId, ext: 'mp4' | 'webm' | 'jpg'): string =>
  isMonitorClip(id) ? realMonitorSrc(id, ext) : `/tour/${id}.${ext}`;

/** What the card shows for a clip: its label, caption and frame size. */
export function realRoomInfo(id: RealRoomClipId): RealRoomClip & { label: string; monitor: boolean } {
  if (isMonitorClip(id)) {
    const c = realMonitorClip(id);
    return { label: realMonitorLabel(c), caption: c.caption, ...REAL_MONITOR_SIZE, monitor: true };
  }
  return { label: REAL_ROOM_LABEL, ...REAL_ROOM_CLIPS[id], monitor: false };
}

export interface RealRoomCard {
  el: HTMLElement;
  /** Show this clip (from its start), or hide the card. */
  show(id: RealRoomClipId | null): void;
  /** The tour paused or resumed: the clip follows. */
  setPaused(paused: boolean): void;
  shown(): RealRoomClipId | null;
  /** The tour is about to press something here: if the card covers it, the
   *  card steps aside until the next step (null: nothing to avoid). */
  avoid(r: { left: number; top: number; right: number; bottom: number } | null): void;
  destroy(): void;
}

export interface RealRoomOptions {
  /** prefers-reduced-motion: show the still poster instead of the clip. */
  reducedMotion?: () => boolean;
}

function prefersReducedMotion(doc: Document): boolean {
  try { return !!doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

export function createRealRoomCard(doc: Document, o: RealRoomOptions = {}): RealRoomCard {
  const reduced = o.reducedMotion ?? (() => prefersReducedMotion(doc));
  const el = doc.createElement('figure');
  el.className = 'mc-realroom';
  el.hidden = true;
  el.setAttribute('aria-label', REAL_ROOM_LABEL);
  el.innerHTML = `<p class="mc-realroom-label"></p><div class="mc-realroom-media"></div><figcaption class="mc-realroom-caption"></figcaption><a class="mc-realroom-replay" target="_blank" rel="noopener" hidden></a>`;
  const label = el.querySelector<HTMLElement>('.mc-realroom-label')!;
  label.textContent = REAL_ROOM_LABEL;
  const media = el.querySelector<HTMLElement>('.mc-realroom-media')!;
  const caption = el.querySelector<HTMLElement>('.mc-realroom-caption')!;
  const replay = el.querySelector<HTMLAnchorElement>('.mc-realroom-replay')!;
  replay.textContent = REAL_REPLAY_LINK;
  replay.setAttribute('href', REPLAY_URL);
  doc.body.append(el);
  let current: RealRoomClipId | null = null;
  let paused = false;
  let video: HTMLVideoElement | null = null;

  const play = (): void => {
    if (!video || paused) return;
    try { const p = video.play() as Promise<void> | undefined; p?.catch?.(() => undefined); } catch { /* the poster stays */ }
  };

  function clear(): void {
    if (video) {
      try { video.pause(); } catch { /* fine */ }
      video.removeAttribute('src');
      video.replaceChildren();
      try { video.load(); } catch { /* fine */ }
    }
    video = null;
    media.replaceChildren();
  }

  return {
    el,
    show(id) {
      el.classList.remove('is-clear');
      if (id === current) return;
      clear();
      current = id;
      if (!id) { el.hidden = true; return; }
      const clip = realRoomInfo(id);
      caption.textContent = clip.caption;
      label.textContent = clip.label;
      el.setAttribute('aria-label', clip.label);
      el.classList.toggle('is-monitor', clip.monitor);
      replay.hidden = !clip.monitor;
      el.dataset.clip = id;
      if (reduced()) {
        const img = doc.createElement('img');
        img.className = 'mc-realroom-poster';
        img.src = realRoomSrc(id, 'jpg');
        img.alt = clip.caption;
        img.width = clip.width; img.height = clip.height;
        img.decoding = 'async';
        media.append(img);
      } else {
        const v = doc.createElement('video');
        v.className = 'mc-realroom-video';
        // Silent, inline, looping; muted as a property too (autoplay needs it).
        v.muted = true; v.defaultMuted = true;
        for (const a of ['muted', 'playsinline', 'loop', 'autoplay', 'disablepictureinpicture', 'disableremoteplayback']) v.setAttribute(a, '');
        v.setAttribute('preload', 'auto');
        v.setAttribute('aria-hidden', 'true');
        v.tabIndex = -1;
        v.setAttribute('poster', realRoomSrc(id, 'jpg'));
        v.width = clip.width; v.height = clip.height;
        for (const [ext, type] of [['webm', 'video/webm'], ['mp4', 'video/mp4']] as const) {
          const s = doc.createElement('source');
          s.src = realRoomSrc(id, ext);
          s.type = type;
          v.append(s);
        }
        media.append(v);
        video = v;
        play();
      }
      el.hidden = false;
    },
    setPaused(p) {
      paused = p;
      if (!video) return;
      if (p) { try { video.pause(); } catch { /* fine */ } } else play();
    },
    shown: () => current,
    avoid(r) {
      if (!r || el.hidden || typeof el.getBoundingClientRect !== 'function') return;
      const c = el.getBoundingClientRect();
      if (!c.width || !c.height) return;
      const m = 12;
      const hit = r.left < c.right + m && r.right > c.left - m && r.top < c.bottom + m && r.bottom > c.top - m;
      if (hit) el.classList.add('is-clear');
    },
    destroy() { clear(); current = null; el.remove(); },
  };
}
