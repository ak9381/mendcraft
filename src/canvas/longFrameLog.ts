// A page freeze leaves a note: Chrome's long-animation-frame entries name the
// script that held the main thread (invoker, function, file, character
// position). Any frame of 2 s or more is kept in localStorage (last 10), so a
// freeze that ends can be traced to the exact line afterwards.

export const LONG_FRAMES_KEY = 'mc.longFrames';
const MIN_MS = 2000;
const KEEP = 10;

interface ScriptTiming { invoker?: string; sourceFunctionName?: string; sourceURL?: string; sourceCharPosition?: number; duration?: number }
interface FrameTiming { duration: number; startTime: number; scripts?: readonly ScriptTiming[] }
type Store = Pick<Storage, 'getItem' | 'setItem'>;

export function recordLongFrames(entries: readonly FrameTiming[], store: Store, now: () => number = Date.now): void {
  const long = entries.filter((e) => e.duration >= MIN_MS);
  if (!long.length) return;
  try {
    const kept: unknown[] = JSON.parse(store.getItem(LONG_FRAMES_KEY) ?? '[]');
    for (const e of long) {
      kept.push({
        at: now(), ms: Math.round(e.duration),
        scripts: (e.scripts ?? []).map((s) => ({ invoker: s.invoker, fn: s.sourceFunctionName, url: s.sourceURL, pos: s.sourceCharPosition, ms: Math.round(s.duration ?? 0) })),
      });
    }
    store.setItem(LONG_FRAMES_KEY, JSON.stringify(kept.slice(-KEEP)));
  } catch { /* no storage: nothing kept */ }
}

export function startLongFrameLog(store: Store = localStorage): void {
  try {
    if (typeof PerformanceObserver === 'undefined' || !PerformanceObserver.supportedEntryTypes?.includes('long-animation-frame')) return;
    new PerformanceObserver((list) => recordLongFrames(list.getEntries() as unknown as FrameTiming[], store))
      .observe({ type: 'long-animation-frame', buffered: true });
  } catch { /* not supported */ }
}

/** The swarm pill text minus its "· … to cloud" tail (linear; the regex it
 *  replaces backtracked cubically on long blank text). */
export function stripCloudTail(text: string): string {
  const i = text.lastIndexOf('·');
  if (i < 0 || !/to cloud\s*$/.test(text.slice(i))) return text;
  return text.slice(0, i).trimEnd();
}
