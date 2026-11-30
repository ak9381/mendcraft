// Real AI monitor clips: short silent screen recordings of /monitor.html from
// our own 28 and 29 Nov shoot (real models, real sends), cut to 1280×720 and
// served from public/tour/. The judges tour plays one beside its matching
// simulated step, and the monitor's "Replay the real run" plays them in order.
// Data only, no DOM: the tour chunk and the monitor both import it.

export type RealMonitorClipId =
  | 'monitor-board'
  | 'monitor-photo'
  | 'monitor-dashboard'
  | 'monitor-floorplan'
  | 'monitor-study'
  | 'monitor-kannada';

export interface RealMonitorClip {
  id: RealMonitorClipId;
  /** The shoot day the recording comes from. */
  date: '28 Nov' | '29 Nov';
  /** One plain line under the clip. */
  caption: string;
  /** Length of the file in seconds. */
  seconds: number;
}

/** In story order: the replay plays them like this. */
export const REAL_MONITOR_CLIPS: readonly RealMonitorClip[] = [
  { id: 'monitor-board', date: '28 Nov', seconds: 8,
    caption: '“Build me a board.” Gemini gets the request (4.1 KB) and replies with 2 tiles.' },
  { id: 'monitor-photo', date: '28 Nov', seconds: 4,
    caption: 'The iPhone points at the speaker. Only a 41.5 KB photo crop goes to Gemini.' },
  { id: 'monitor-dashboard', date: '29 Nov', seconds: 8,
    caption: '“Build me a dashboard.” Gemini gets the request and fills 3 tiles in 2 groups. 8.0 KB left the laptop.' },
  { id: 'monitor-floorplan', date: '29 Nov', seconds: 4,
    caption: '“Draw the floor plan.” A 1.5 KB prompt goes to Gemini, and it replies with 5 rooms.' },
  { id: 'monitor-study', date: '29 Nov', seconds: 5,
    caption: 'Nano could not make the study edit, so Gemini made it. The red line is the real error.' },
  { id: 'monitor-kannada', date: '29 Nov', seconds: 6,
    caption: '“Add Kannada.” Nano hands off to Gemini, Gemini writes the pack, and Nano applies 24 label swaps here.' },
];

export const realMonitorClip = (id: RealMonitorClipId): RealMonitorClip =>
  REAL_MONITOR_CLIPS.find((c) => c.id === id)!;

/** The honest label over every real monitor clip. */
export const realMonitorLabel = (c: RealMonitorClip): string => `Real run · our AI monitor, ${c.date}`;

/** Frame size of the files. */
export const REAL_MONITOR_SIZE = { width: 1280, height: 720 } as const;

export const realMonitorSrc = (id: RealMonitorClipId, ext: 'mp4' | 'webm' | 'jpg'): string => `/tour/${id}.${ext}`;

export const REPLAY_BUTTON = 'Replay the real run';
export const REPLAY_TITLE = 'The real run, recorded on this monitor';
export const REPLAY_SUB = 'Screen recordings from our shoot. Real models and real sends, no sound.';
export const REPLAY_END = 'That was the real run.';
/** Opens the monitor with the replay already showing. */
export const REPLAY_URL = '/monitor.html?replay=1';
