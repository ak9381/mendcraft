// @vitest-environment happy-dom
// The judges tour (/judges → /canvas.html?tour=1): the real canvas plays
// itself on prepared replies and simulated devices, says so the whole time,
// asks no live model and joins no relay, and reaches its last step.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';

// No WebGL in happy-dom: "make it 3D" gets a stand-in view.
vi.mock('../../src/plan/extrude3d', async (orig) => {
  const real = await orig<typeof import('../../src/plan/extrude3d')>();
  return {
    ...real,
    createExtrudeView: (host: HTMLElement) => {
      const el = document.createElement('div');
      el.className = 'mc-test-3d';
      host.append(el);
      return new Proxy({}, { get: (_t, p) => (p === 'is3D' ? () => true : p === 'dom' || p === 'el' ? el : () => undefined) });
    },
  };
});

import { mountCanvas, type CanvasHandle } from '../../src/canvas/canvasApp';
import { FEED_CHANNEL, isAiFeedMsg, type AiFeedMsg } from '../../src/canvas/aiFeed';
import { createReplayEngines, fixtureDevices, REPLAY_ROUTE, WRITTEN_ROUTE } from '../../src/canvas/replayEngine';
import { canvasBootFlags, JUDGES_TOUR_URL, LIVE_CANVAS_URL } from '../../src/canvas/bootFlags';
import { createTourPlayer, loadTourReplies, MONITOR_BLOCKED, MONITOR_BUTTON, MONITOR_OPENED, MONITOR_POP_LINE, MONITOR_STEP, MONITOR_URL, MONITOR_WAIT, pacedEngines, TOUR_DEVICES, TOUR_END_LINE, TOUR_STEPS, tourAllRecorded, tourBadgeText, type TourStep } from '../../src/canvas/tour';
import { createRealRoomCard, REAL_REPLAY_LINK, REAL_ROOM_CLIPS, REAL_ROOM_LABEL } from '../../src/canvas/tourRealRoom';
import { REAL_MONITOR_CLIPS, REPLAY_URL } from '../../src/canvas/realMonitorClips';
import { ENGINE_LABEL, makerLabel, PREPARED_REPLY_LABEL, setReplayPrepared } from '../../src/canvas/artifactsSheet';
// @ts-expect-error — a plain .mjs shared with the e2e scripts
import { JOURNEY_DEVICES } from '../../scripts/journey.lib.mjs';
// @ts-expect-error — a plain .mjs shared with the recorder
import { envSecrets, unsafeFixture } from '../../scripts/recordGuard.lib.mjs';

describe('tour mode: the address and the build', () => {
  it('/judges opens the tour, and the tour has a live way out', () => {
    expect(JUDGES_TOUR_URL).toBe('/canvas.html?tour=1');
    expect(LIVE_CANVAS_URL).toBe('/canvas.html');
    const boot = readFileSync('src/boot.ts', 'utf8');
    const judges = boot.slice(boot.indexOf('isJudgesRoute(window.location.pathname'));
    expect(judges.slice(0, 600)).toContain('window.location.replace(JUDGES_TOUR_URL)');
    expect(judges.slice(0, 600)).not.toContain("'/canvas.html?sim=1'");
  });

  it('replay engines run only in the tour, or in a test build with ?sim=1', () => {
    // Production
    expect(canvasBootFlags('?tour=1', false)).toEqual({ tour: true, recordOn: false, replayOn: true, noLiveModel: true, simRun: true });
    expect(canvasBootFlags('?sim=1', false)).toEqual({ tour: false, recordOn: false, replayOn: false, noLiveModel: false, simRun: false });
    expect(canvasBootFlags('', false)).toEqual({ tour: false, recordOn: false, replayOn: false, noLiveModel: false, simRun: false });
    expect(canvasBootFlags('?tour=0', false).replayOn).toBe(false);
    // Production never records, even with ?tour=1&record=1&sim=1.
    expect(canvasBootFlags('?tour=1&record=1&sim=1', false)).toMatchObject({ tour: true, recordOn: false, noLiveModel: true });
    // Test build: ?sim=1 unchanged.
    expect(canvasBootFlags('?sim=1', true)).toEqual({ tour: false, recordOn: false, replayOn: true, noLiveModel: true, simRun: true });
    expect(canvasBootFlags('?record=1&sim=1', true)).toEqual({ tour: false, recordOn: true, replayOn: false, noLiveModel: false, simRun: true });
    expect(canvasBootFlags('', true).replayOn).toBe(false);
  });

  it('canvasMain takes its engines, devices and storage from the flags', () => {
    const main = readFileSync('src/canvas/canvasMain.ts', 'utf8');
    expect(main).toContain('canvasBootFlags(location.search, testBuild)');
    expect(main).toMatch(/const cloud: CloudStream \| undefined = !noLiveModel && isEnabled\(\)/);
    expect(main).toMatch(/autoHands: phoneShell \|\| tourOn \? false/);
    expect(main).toMatch(/layoutStorage = tourOn \? null/);
    expect(main).toMatch(/tourOn \? \{ store: createMemoryArtifactStore\(\)/);
    expect(main).toContain('if (!noLiveModel) {\n  void prepareHybrid()');
  });
});

describe('the tour ships only prepared model output', () => {
  it('the devices are the journey fixtures', () => {
    expect(TOUR_DEVICES).toEqual(JOURNEY_DEVICES);
  });

  it('every bundled reply passes the recorder guard (no key, token, address, email, real device)', async () => {
    const r = await loadTourReplies();
    expect(Object.keys(r.replies).sort()).toEqual(['gemini.boardBetter', 'gemini.pack.kn', 'gemini.plan', 'nano.board', 'nano.planEdit', 'nano.steps']);
    const secrets = envSecrets('.env.local');
    for (const k of Object.keys(r.replies)) {
      const file = JSON.parse(readFileSync(`tests/fixtures/replies/${k}.json`, 'utf8'));
      expect(unsafeFixture(file, { devices: JOURNEY_DEVICES, secrets }), k).toBeNull();
    }
  });

  it('the badge says recorded only when every reply was recorded', () => {
    expect(tourBadgeText({ replies: { a: 'x', b: 'y' }, recorded: ['a', 'b'] })).toBe('Demo · recorded AI answers · simulated devices');
    expect(tourBadgeText({ replies: { a: 'x', b: 'y' }, recorded: ['a'] })).toBe('Demo · prepared AI answers · simulated devices');
  });

  it('board headers say "Demo · prepared reply" for a prepared reply, "recorded" otherwise', () => {
    try {
      expect(makerLabel({ by: 'replay' })).toBe('Replay · recorded reply');
      setReplayPrepared(true);
      expect(PREPARED_REPLY_LABEL).toBe('Demo · prepared reply');
      expect(makerLabel({ by: 'replay' })).toBe('Demo · prepared reply');
      expect(makerLabel({ by: 'replay', imported: true })).toBe('Imported · Demo · prepared reply');
      expect(makerLabel({ by: 'gemini' })).toBe(ENGINE_LABEL.gemini);
      setReplayPrepared(false);
      expect(makerLabel({ by: 'replay' })).toBe(ENGINE_LABEL.replay);
    } finally { setReplayPrepared(false); }
    expect(tourAllRecorded({ replies: { a: 'x' }, recorded: ['a'] })).toBe(true);
    expect(tourAllRecorded({ replies: { a: 'x' }, recorded: [] })).toBe(false);
    const main = readFileSync('src/canvas/canvasMain.ts', 'utf8');
    expect(main).toContain('setReplayPrepared(!tourMod.tourAllRecorded(tourReplies))');
  });

  it('pacing waits, then answers with the same reply and route', async () => {
    const waits: number[] = [];
    const e = pacedEngines(createReplayEngines({ 'nano.board': 'R' }, { recorded: ['nano.board'] }), { nano: 1600 }, async (ms) => { waits.push(ms); })
      .nano!('board')!;
    expect(e.routeLine).toBe(REPLAY_ROUTE);
    expect(await e.stream('p', () => undefined)).toBe('R');
    expect(waits).toEqual([1600]);
  });
});

/** A short real wait per tick: holds pass quickly, the canvas gets real time. */
const tick = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.min(ms, 30)));

describe('the player: Pause, Play, Next, Restart, her click', () => {
  afterEach(() => { document.body.innerHTML = ''; });
  function mini(log: string[]): TourStep[] {
    return [
      { caption: 'one', async run(c) { log.push('1'); await c.hold(60_000); log.push('1 done'); } },
      { caption: 'two', async run(c) { log.push('2'); await c.hold(10); } },
    ];
  }

  it('Next cuts a step short; the end shows the live button', async () => {
    const root = document.createElement('div'); document.body.append(root);
    const log: string[] = [];
    const p = createTourPlayer({ root, steps: mini(log), badge: 'Demo · prepared AI answers · simulated devices', paired: () => true, sleep: tick });
    expect(document.querySelector('.mc-tour-badge')?.textContent).toBe('Demo · prepared AI answers · simulated devices');
    expect(document.querySelector<HTMLAnchorElement>('.mc-tour-controls .mc-tour-live')?.getAttribute('href')).toBe('/canvas.html');
    const run = p.start();
    await vi.waitFor(() => expect(log).toEqual(['1']));
    expect(document.querySelector('.mc-tour-caption')?.textContent).toBe('Step 1 of 2 · one');
    document.querySelector<HTMLButtonElement>('.mc-tour-next')!.click();
    await run;
    expect(log).toEqual(['1', '1 done', '2']);
    expect(p.ended()).toBe(true);
    expect(document.querySelector('.mc-tour-end-line')?.textContent).toBe(TOUR_END_LINE);
    expect(document.querySelector<HTMLAnchorElement>('.mc-tour-end .mc-tour-live')?.getAttribute('href')).toBe('/canvas.html');
  });

  it('Show all boards runs every step left with no holds, even paused, then frames the boards; no camera', async () => {
    const root = document.createElement('div'); document.body.append(root);
    const log: string[] = [];
    const frameAll = vi.fn();
    const hands = { isOn: () => false, set: vi.fn(async () => ({ ok: true })), onEvent: () => () => undefined };
    const steps: TourStep[] = [
      { caption: 'one', async run(c) { log.push('1'); await c.hold(60_000); log.push('1 done'); } },
      { caption: 'two', async run(c) { log.push('2'); await c.hold(60_000); await c.type('x'); log.push('2 done'); } },
      { caption: 'three', async run(c) { log.push('3'); await c.hold(60_000); log.push('3 done'); } },
    ];
    const form = document.createElement('form'); form.className = 'mc-say';
    const input = document.createElement('input'); input.id = 'mc-say-in'; form.append(input); root.append(form);
    const p = createTourPlayer({ root, steps, badge: 'b', paired: () => true, sleep: tick, typeMs: 10_000, frameAll, hands });
    expect(document.querySelector('.mc-tour-all')?.textContent).toBe('Show all boards');
    const run = p.start();
    await vi.waitFor(() => expect(log).toEqual(['1']));
    p.pause();
    document.querySelector<HTMLButtonElement>('.mc-tour-all')!.click();
    expect(p.rushing()).toBe(true);
    // Nothing pauses it now (her click, the Pause button).
    root.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(p.isPaused()).toBe(false);
    expect(document.querySelector<HTMLButtonElement>('.mc-tour-pause')!.disabled).toBe(true);
    const t0 = Date.now();
    await run;
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(log).toEqual(['1', '1 done', '2', '2 done', '3', '3 done']);
    expect(p.ended()).toBe(true);
    expect(p.rushing()).toBe(false);
    expect(frameAll).toHaveBeenCalledOnce();
    expect(document.querySelector('.mc-tour-end-line')?.textContent).toBe(TOUR_END_LINE);
    expect(hands.set).not.toHaveBeenCalled();
    expect(document.querySelector('.mc-practice')).toBeNull();
    // Pressed again at the end: it frames the boards again.
    document.querySelector<HTMLButtonElement>('.mc-tour-all')!.click();
    expect(frameAll).toHaveBeenCalledTimes(2);
  });

  it('pacing skips the think time while Show all boards runs', async () => {
    const waits: number[] = [];
    let fast = true;
    const e = pacedEngines(createReplayEngines({ 'nano.board': 'R' }, {}), { nano: 1600 }, async (ms) => { waits.push(ms); }, () => fast).nano!('board')!;
    expect(await e.stream('p', () => undefined)).toBe('R');
    expect(waits).toEqual([]);
    fast = false;
    await e.stream('p', () => undefined);
    expect(waits).toEqual([1600]);
    const main = readFileSync('src/canvas/canvasMain.ts', 'utf8');
    expect(main).toContain('tourRushing = () => player.rushing();');
  });

  it('a click on the canvas pauses; Play resumes; Restart restarts', async () => {
    const root = document.createElement('div'); document.body.append(root);
    const log: string[] = [];
    const restart = vi.fn();
    const steps: TourStep[] = [{ caption: 'one', async run(c) { await c.hold(150); log.push('held'); } }];
    const p = createTourPlayer({ root, steps, badge: 'b', paired: () => true, sleep: tick, restart });
    const run = p.start();
    root.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(p.isPaused()).toBe(true);
    const pauseBtn = document.querySelector<HTMLButtonElement>('.mc-tour-pause')!;
    expect(pauseBtn.textContent).toBe('Play');
    await new Promise((r) => setTimeout(r, 400));
    expect(log).toEqual([]);
    pauseBtn.click();
    expect(p.isPaused()).toBe(false);
    await run;
    expect(log).toEqual(['held']);
    document.querySelector<HTMLButtonElement>('.mc-tour-restart')!.click();
    expect(restart).toHaveBeenCalledOnce();
    // A press on the tour's own controls never pauses it.
    p.play();
    pauseBtn.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(p.isPaused()).toBe(false);
  });});

describe('the AI monitor: a new tab beside the tour', () => {
  afterEach(() => { document.body.innerHTML = ''; });
  const steps = (n: number, log: number[]): TourStep[] => Array.from({ length: n }, (_, i) => ({ caption: `s${i}`, async run(c: TourCtxLike) { log.push(i); await c.hold(200); } }));
  type TourCtxLike = Parameters<TourStep['run']>[0];

  it('the tour bar has Open AI monitor; a real click opens /monitor.html in a new tab and says so', () => {
    const root = document.createElement('div'); document.body.append(root);
    const opened = vi.fn(() => ({}));
    createTourPlayer({ root, steps: [], badge: 'b', paired: () => true, sleep: tick, openMonitor: opened, userActive: () => true });
    const btn = document.querySelector<HTMLButtonElement>('.mc-tour-controls .mc-tour-monitor')!;
    expect(btn.textContent).toBe(MONITOR_BUTTON);
    btn.click();
    expect(opened).toHaveBeenCalledOnce();
    expect(document.querySelector('.mc-tour-note')?.textContent).toBe(MONITOR_OPENED);
    expect(MONITOR_URL).toBe('/monitor.html');
    // The default opener: window.open on the monitor, in a named tab.
    expect(readFileSync('src/canvas/tour.ts', 'utf8')).toContain("open(MONITOR_URL, 'mendcraft-monitor')");
  });

  it('a blocked tab says so; a hand press (no real click) waits for her next real click or key', () => {
    const root = document.createElement('div'); document.body.append(root);
    const opened = vi.fn(() => null);
    let active = true;
    createTourPlayer({ root, steps: [], badge: 'b', paired: () => true, sleep: tick, openMonitor: opened, userActive: () => active });
    const btn = document.querySelector<HTMLButtonElement>('.mc-tour-monitor')!;
    btn.click();
    expect(document.querySelector('.mc-tour-note')?.textContent).toBe(MONITOR_BLOCKED);
    opened.mockClear();
    active = false;
    btn.click();
    expect(opened).not.toHaveBeenCalled();
    expect(document.querySelector('.mc-tour-note')?.textContent).toBe(MONITOR_WAIT);
    // A synthesized press is not hers: still waiting.
    document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(opened).not.toHaveBeenCalled();
  });

  it('the big prompt shows at the first build step, through its review, then goes; Not now waves it off', async () => {
    const root = document.createElement('div'); document.body.append(root);
    const log: number[] = [];
    const seen = new Set<number>();
    const p = createTourPlayer({ root, steps: steps(4, log), badge: 'b', paired: () => true, sleep: tick, openMonitor: () => ({}), userActive: () => true });
    const pop = document.querySelector<HTMLElement>('.mc-tour-monpop')!;
    expect(pop.querySelector('.mc-tour-pop-line')?.textContent).toBe(MONITOR_POP_LINE);
    expect(pop.dataset.handAlways).toBe('');
    const watch = setInterval(() => { if (!pop.hidden) seen.add(p.step()); }, 10);
    try { await p.start(); } finally { clearInterval(watch); }
    expect([...seen].sort()).toEqual([MONITOR_STEP, MONITOR_STEP + 1]);
    expect(pop.hidden).toBe(true);
    p.destroy();
    document.body.innerHTML = '';
    // Not now: gone for good.
    const root2 = document.createElement('div'); document.body.append(root2);
    const p2 = createTourPlayer({ root: root2, steps: steps(4, []), badge: 'b', paired: () => true, sleep: tick, openMonitor: () => ({}), userActive: () => true });
    const pop2 = document.querySelector<HTMLElement>('.mc-tour-monpop')!;
    const run = p2.start();
    await vi.waitFor(() => expect(pop2.hidden).toBe(false));
    pop2.querySelector<HTMLButtonElement>('.mc-tour-monpop-later')!.click();
    expect(pop2.hidden).toBe(true);
    await run;
    expect(pop2.hidden).toBe(true);
  });
});

describe('the Real room card: our footage beside the simulated steps', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('the lamp, gimbal, phone and dashboard steps name their real clip; the others none', () => {
    const by = Object.fromEntries(TOUR_STEPS.map((s) => [s.caption, s.realRoom ?? null]));
    const find = (re: RegExp) => Object.entries(by).find(([c]) => re.test(c))?.[1];
    expect(find(/^The lamp tile: Power, then Full brightness/)).toBe('lamp');
    expect(find(/^The gimbal tile: Follow me/)).toBe('gimbal');
    expect(find(/^Two simulated phones join/)).toBe('phone-board');
    expect(find(/^Nothing changes until you approve/)).toBe('desk');
    expect(find(/^The speaker tile/)).toBeNull();
    // The model steps play the REAL AI monitor from the shoot.
    expect(find(/^Ask for a dashboard/)).toBe('monitor-dashboard');
    expect(find(/^“Draw the floor plan\.”/)).toBe('monitor-floorplan');
    expect(find(/^“Add a study next to bedroom 2\.”/)).toBe('monitor-study');
    // The tour ends in English: no Kannada step (the live app keeps "add Kannada").
    expect(find(/Kannada|English/)).toBeUndefined();
    expect(TOUR_STEPS.some((st) => st.realRoom === 'monitor-kannada')).toBe(false);
    expect(find(/^“Make it 3D\.”/)).toBeNull();
  });

  it('every clip ships as a small silent MP4 + WebM with a still poster, same origin', () => {
    const files = readdirSync('public/tour');
    for (const id of Object.keys(REAL_ROOM_CLIPS)) {
      for (const ext of ['mp4', 'webm', 'jpg']) {
        expect(files, `${id}.${ext}`).toContain(`${id}.${ext}`);
        expect(statSync(`public/tour/${id}.${ext}`).size, `${id}.${ext}`).toBeLessThanOrEqual(600 * 1024);
      }
    }
    // The real AI monitor clips: 1280×720 screen recordings, up to 1.5 MB each.
    for (const { id } of REAL_MONITOR_CLIPS) {
      for (const ext of ['mp4', 'webm', 'jpg']) {
        expect(files, `${id}.${ext}`).toContain(`${id}.${ext}`);
        expect(statSync(`public/tour/${id}.${ext}`).size, `${id}.${ext}`).toBeLessThanOrEqual(1.5 * 1024 * 1024);
      }
      // MP4 with faststart: the moov box comes before the media data.
      const head = readFileSync(`public/tour/${id}.mp4`).subarray(0, 64 * 1024).toString('latin1');
      expect(head.indexOf('moov'), `${id} faststart`).toBeGreaterThan(-1);
      expect(head.indexOf('moov'), `${id} faststart`).toBeLessThan(head.indexOf('mdat') === -1 ? Infinity : head.indexOf('mdat'));
    }
    // Nothing else in the folder ships (warmup/: the hand warm up's clips, tourGuide.test.ts).
    const ids = [...Object.keys(REAL_ROOM_CLIPS), ...REAL_MONITOR_CLIPS.map((c) => c.id)];
    expect(files.sort()).toEqual([...ids.flatMap((id) => [`${id}.jpg`, `${id}.mp4`, `${id}.webm`]), 'warmup'].sort());
    expect(readdirSync('public/tour/warmup').sort()).toEqual(['drag', 'point', 'press', 'register', 'zoom'].flatMap((id) => [`${id}.jpg`, `${id}.mp4`, `${id}.webm`]).sort());
    const csp = JSON.stringify(JSON.parse(readFileSync('firebase.json', 'utf8')));
    expect(csp).toMatch(/media-src 'self'/);
  });

  it('the card shows the right clip and label on the right steps, follows Pause, and goes at the end', async () => {
    const root = document.createElement('div'); document.body.append(root);
    const seen: (string | null)[] = [];
    const steps: TourStep[] = [
      { caption: 'plain', async run(c) { seen.push(document.querySelector<HTMLElement>('.mc-realroom:not([hidden])')?.dataset.clip ?? null); await c.hold(10); } },
      { caption: 'lamp', realRoom: 'lamp', async run(c) { seen.push(document.querySelector<HTMLElement>('.mc-realroom:not([hidden])')?.dataset.clip ?? null); await c.hold(150); } },
      { caption: 'gimbal', realRoom: 'gimbal', async run(c) { seen.push(document.querySelector<HTMLElement>('.mc-realroom:not([hidden])')?.dataset.clip ?? null); await c.hold(10); } },
    ];
    const card = createRealRoomCard(document, { reducedMotion: () => false });
    const p = createTourPlayer({ root, steps, badge: 'b', paired: () => true, sleep: tick, realRoom: card });
    const run = p.start();
    await vi.waitFor(() => expect(seen).toEqual([null, 'lamp']));
    const el = document.querySelector<HTMLElement>('.mc-realroom')!;
    expect(el.querySelector('.mc-realroom-label')?.textContent).toBe('Real room · our footage, 28–29 Nov');
    expect(REAL_ROOM_LABEL).toBe('Real room · our footage, 28–29 Nov');
    expect(el.querySelector('.mc-realroom-caption')?.textContent).toBe(REAL_ROOM_CLIPS.lamp.caption);
    const v = el.querySelector('video')!;
    expect(v.muted).toBe(true);
    for (const a of ['muted', 'playsinline', 'loop', 'autoplay']) expect(v.hasAttribute(a), a).toBe(true);
    expect(v.getAttribute('poster')).toBe('/tour/lamp.jpg');
    expect([...v.querySelectorAll('source')].map((s) => [s.getAttribute('src'), s.getAttribute('type')]))
      .toEqual([['/tour/lamp.webm', 'video/webm'], ['/tour/lamp.mp4', 'video/mp4']]);
    // The card sits outside the tour panel (never covers its controls), and a
    // click on it does nothing: the tour keeps playing.
    expect(document.querySelector('.mc-tour')!.contains(el)).toBe(false);
    el.click();
    el.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(p.isPaused()).toBe(false);
    const pause = vi.spyOn(v, 'pause');
    p.pause();
    expect(pause).toHaveBeenCalled();
    p.play();
    await run;
    expect(seen).toEqual([null, 'lamp', 'gimbal']);
    // The end: no card.
    expect(el.hidden).toBe(true);
    expect(el.querySelector('video')).toBeNull();
    p.destroy();
    expect(document.querySelector('.mc-realroom')).toBeNull();
  });

  it('the card steps aside when the button the tour presses is under it, and comes back next step', () => {
    const card = createRealRoomCard(document, { reducedMotion: () => true });
    card.show('lamp');
    const el = document.querySelector<HTMLElement>('.mc-realroom')!;
    el.getBoundingClientRect = () => ({ left: 16, top: 400, right: 252, bottom: 700, width: 236, height: 300 }) as DOMRect;
    card.avoid({ left: 600, top: 100, right: 700, bottom: 140 });
    expect(el.classList.contains('is-clear')).toBe(false);
    card.avoid({ left: 200, top: 500, right: 300, bottom: 540 });
    expect(el.classList.contains('is-clear')).toBe(true);
    card.show('gimbal');
    expect(el.classList.contains('is-clear')).toBe(false);
    card.destroy();
  });

  it('a real AI monitor clip: honest label with its shoot day, wide card, and a link to the whole real run', () => {
    const card = createRealRoomCard(document, { reducedMotion: () => false });
    card.show('monitor-floorplan');
    const el = document.querySelector<HTMLElement>('.mc-realroom')!;
    expect(el.classList.contains('is-monitor')).toBe(true);
    expect(el.querySelector('.mc-realroom-label')?.textContent).toBe('Real run · our AI monitor, 29 Nov');
    expect(el.getAttribute('aria-label')).toBe('Real run · our AI monitor, 29 Nov');
    expect(el.querySelector('.mc-realroom-caption')?.textContent).toMatch(/1\.5 KB prompt goes to Gemini/);
    const v = el.querySelector('video')!;
    expect([...v.querySelectorAll('source')].map((s) => s.getAttribute('src')))
      .toEqual(['/tour/monitor-floorplan.webm', '/tour/monitor-floorplan.mp4']);
    const a = el.querySelector<HTMLAnchorElement>('.mc-realroom-replay')!;
    expect(a.hidden).toBe(false);
    expect(a.textContent).toBe(REAL_REPLAY_LINK);
    expect(a.getAttribute('href')).toBe(REPLAY_URL);
    expect(a.getAttribute('target')).toBe('_blank');
    // Back to a room clip: the room label, no link, normal width.
    card.show('lamp');
    expect(el.querySelector('.mc-realroom-label')?.textContent).toBe(REAL_ROOM_LABEL);
    expect(el.classList.contains('is-monitor')).toBe(false);
    expect(a.hidden).toBe(true);
    card.destroy();
  });

  it('the real monitor clips: copy is plain (no dashes), dated to the shoot, and short', () => {
    expect(REAL_MONITOR_CLIPS.map((c) => c.id)).toEqual(
      ['monitor-board', 'monitor-photo', 'monitor-dashboard', 'monitor-floorplan', 'monitor-study', 'monitor-kannada']);
    for (const c of REAL_MONITOR_CLIPS) {
      expect(c.caption, c.id).not.toMatch(/[—–]| - /);
      expect(['28 Nov', '29 Nov']).toContain(c.date);
      expect(c.seconds).toBeGreaterThanOrEqual(4);
      expect(c.seconds).toBeLessThanOrEqual(8);
    }
    expect(REAL_REPLAY_LINK).not.toMatch(/[—–]/);
  });

  it('reduced motion: the still poster, no video', () => {
    const card = createRealRoomCard(document, { reducedMotion: () => true });
    card.show('gimbal');
    const el = document.querySelector<HTMLElement>('.mc-realroom')!;
    expect(el.hidden).toBe(false);
    expect(el.querySelector('video')).toBeNull();
    const img = el.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('/tour/gimbal.jpg');
    expect(img.getAttribute('alt')).toBe(REAL_ROOM_CLIPS.gimbal.caption);
    // The default reads the media query.
    const mm = vi.fn(() => ({ matches: true }));
    vi.stubGlobal('matchMedia', mm);
    try {
      card.destroy();
      const c2 = createRealRoomCard(document);
      c2.show('lamp');
      expect(document.querySelector('.mc-realroom video')).toBeNull();
      expect(document.querySelector('.mc-realroom img')?.getAttribute('src')).toBe('/tour/lamp.jpg');
      expect(mm).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
      c2.destroy();
    } finally { vi.unstubAllGlobals(); }
  });

  it('outside tour mode there is no card: only the tour chunk loads it', () => {
    const importers = (dir: string): string[] => readdirSync(dir, { recursive: true }).map(String)
      .filter((f) => /\.ts$/.test(f) && readFileSync(`${dir}/${f}`, 'utf8').includes('tourRealRoom'));
    expect(importers('src').filter((f) => f !== 'canvas/tourRealRoom.ts')).toEqual(['canvas/tour.ts']);
    const main = readFileSync('src/canvas/canvasMain.ts', 'utf8');
    expect(main).toContain("const tourMod = tourOn ? await import('./tour') : null;");
    expect(main).not.toMatch(/import .*from '\.\/tour'/);
  });
});

/** What a finished tour leaves on the canvas: the boards and the tiles. */
function boardState(root: HTMLElement, h: CanvasHandle): { boards: string[]; tiles: string[]; lamp: unknown; lang: string } {
  return {
    boards: h.frames().map((f) => f.title).sort(),
    tiles: [...root.querySelectorAll<HTMLElement>('[data-mc-tile]')].map((t) => t.dataset.mcTile!).sort(),
    lamp: h.store.get('wiz-lamp-1'),
    lang: document.documentElement.lang,
  };
}
let fullRun: ReturnType<typeof boardState> | null = null;

describe('the whole tour on the real canvas', () => {
  let handle: CanvasHandle | null = null;
  afterEach(() => { handle?.destroy(); handle = null; document.body.innerHTML = ''; vi.unstubAllGlobals(); setReplayPrepared(false); });

  it('plays every step from the prepared replies, with no model or relay call', async () => {
    if (!globalThis.matchMedia) (globalThis as { matchMedia?: unknown }).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    const fetchSpy = vi.fn(async () => { throw new Error('no network in the tour'); });
    const wsSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('WebSocket', class { constructor(url: string) { wsSpy(url); throw new Error('no relay in the tour'); } });
    vi.stubGlobal('EventSource', class { constructor(url: string) { wsSpy(url); throw new Error('no relay in the tour'); } });

    // What the AI monitor tab would hear (the same BroadcastChannel).
    const feedMsgs: AiFeedMsg[] = [];
    const monitorEnd = new BroadcastChannel(FEED_CHANNEL);
    monitorEnd.addEventListener('message', (e) => { if (isAiFeedMsg((e as MessageEvent).data)) feedMsgs.push((e as MessageEvent).data as AiFeedMsg); });
    const r = await loadTourReplies();
    setReplayPrepared(!tourAllRecorded(r));
    const sim = fixtureDevices(TOUR_DEVICES)!;
    const root = document.createElement('div'); document.body.append(root);
    const h = handle = mountCanvas(root, {
      autoHands: false, reducedMotion: true, sim: true, tour: true, fresh: true, simStand: true,
      engines: pacedEngines(createReplayEngines(r.replies, { recorded: r.recorded, liveShape: r.liveShape }), { nano: 300, gemini: 300 }),
      devices: sim.devices, deviceLabels: sim.labels, artifactBy: () => 'replay',
      artifactInfo: (id) => (h.snapshot().surfaces[id] ? { by: 'replay', at: Date.UTC(2026, 10, 29) } : undefined),
    });
    // Silent tour: read-aloud is off, so no "voice is stuck" chip on a self-playing demo.
    expect([...root.querySelectorAll('button')].some((b) => /Read aloud: Off/.test(b.textContent ?? ''))).toBe(true);
    const errors: string[] = [];
    const reached: number[] = [];
    const aiShown: number[] = [];
    let aiOpenSeen = false;
    const p = createTourPlayer({
      root, badge: tourBadgeText(r), sleep: tick, typeMs: 1,
      paired: () => !!h.edgeLayout().right, phones: () => h.pairedPhones(),
      showAiActivity: () => { aiShown.push(p.step()); h.showAiActivity(); },
      onError: (i, e) => errors.push(`${i + 1}: ${e instanceof Error ? e.message : String(e)}`),
    });
    expect(document.querySelector('.mc-tour-badge')?.textContent).toBe('Demo · prepared AI answers · simulated devices');
    const engines: string[] = [];
    const langs = new Set<string>();
    const clips = new Set<string>();
    const watch = setInterval(() => {
      reached.push(p.step());
      langs.add(document.documentElement.lang);
      const clip = document.querySelector<HTMLElement>('.mc-realroom:not([hidden])')?.dataset.clip;
      if (clip) clips.add(`${p.step()}:${clip}`);
      const chip = root.querySelector('.mc-review-dialog:not([hidden]) .mc-review-engine')?.textContent;
      if (chip && !engines.includes(chip)) engines.push(chip);
      if (root.querySelector<HTMLElement>('.mc-ai') && !root.querySelector<HTMLElement>('.mc-ai')!.hidden) aiOpenSeen = true;
    }, 50);
    try {
      await p.start();
    } finally { clearInterval(watch); }
    const said = h.statusSince(0).join(' | ');
    expect(errors, said).toEqual([]);
    expect(p.ended()).toBe(true);
    expect(new Set(reached).size).toBeGreaterThanOrEqual(TOUR_STEPS.length - 1);
    // (a) the dashboard: lamp, speaker and gimbal tiles, approved in the review.
    for (const k of ['lamp-wiz-lamp-1', 'music-speaker-sim', 'gimbal-tile']) expect(root.querySelector(`[data-mc-tile="${k}"]`), k).toBeTruthy();
    expect(engines.length).toBeGreaterThan(0);
    for (const c of engines) expect(c).toMatch(new RegExp(`${REPLAY_ROUTE}|${WRITTEN_ROUTE}`));
    // (b) the presses reached the simulated devices.
    expect(h.store.get('wiz-lamp-1')).toMatchObject({ on: true, brightness: 100 });
    expect(h.simRelayLog?.().some((m) => m.kind === 'gimbalMode' && m.text === 'face')).toBe(true);
    // (c) the plan, its edit, 3D; it stays in English the whole way.
    expect(h.frames().map((f) => f.title)).toContain('Floor plan');
    expect(said).toMatch(/Study/);
    expect(said).toMatch(/3D view/);
    expect(langs.has('kn')).toBe(false);
    expect(document.documentElement.lang).toBe('en');
    expect(said).not.toMatch(/No recorded reply|Nothing was generated/);
    // Board headers: prepared replies are never called recorded.
    const heads = [...root.querySelectorAll<HTMLElement>('.mc-frame-by:not([hidden])')].map((e) => e.textContent ?? '');
    expect(heads.length).toBeGreaterThan(0);
    for (const t of heads) expect(t).toMatch(/^Demo · prepared reply · /);
    expect(root.textContent).not.toContain('Replay · recorded reply');
    // The Real room card came up beside its steps (1 phones, 3 approve, 4 lamp,
    // 6 gimbal), and the real AI monitor beside the model steps (2 dashboard,
    // 7 floor plan, 8 study).
    expect([...clips].sort()).toEqual(['0:phone-board', '1:monitor-dashboard', '2:desk', '3:lamp', '5:gimbal',
      '6:monitor-floorplan', '7:monitor-study']);
    // (e) the end.
    expect(document.querySelector('.mc-tour-end-line')?.textContent).toBe(TOUR_END_LINE);
    fullRun = boardState(root, h);
    // The model steps opened the AI activity drawer (the hand off shows in this tab too).
    expect(aiShown).toEqual(TOUR_STEPS.flatMap((st, i) => (st.models ? [i] : [])));
    expect(aiShown).toEqual([1, 2, 6, 7]);
    expect(aiOpenSeen).toBe(true);
    // The AI monitor heard both models work, every message labelled a demo,
    // with the sizes the prepared requests would send (never real bytes).
    {
      await new Promise((res) => setTimeout(res, 50));
      monitorEnd.close();
      expect(feedMsgs.length).toBeGreaterThan(10);
      expect(feedMsgs.every((m) => m.demo === true && m.sim === true)).toBe(true);
      const logs = feedMsgs.filter((m): m is Extract<AiFeedMsg, { kind: 'log' }> => m.kind === 'log');
      expect(logs.some((m) => m.engine === 'nano')).toBe(true);
      expect(logs.some((m) => m.engine === 'gemini')).toBe(true);
      const bytes = feedMsgs.filter((m): m is Extract<AiFeedMsg, { kind: 'bytes' }> => m.kind === 'bytes');
      expect(bytes.every((m) => m.total === 0)).toBe(true);
      expect(Math.max(...bytes.map((m) => m.simTotal ?? 0))).toBeGreaterThan(0);
    }
    // No model, relay or device call left the page.
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(wsSpy).not.toHaveBeenCalled();
  }, 180_000);

  it('Show all boards, pressed paused on step 1, ends with the same boards as a full run, all in view; no camera', async () => {
    expect(fullRun, 'the full run above ran first').toBeTruthy();
    if (!globalThis.matchMedia) (globalThis as { matchMedia?: unknown }).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('no network in the tour'); }));
    const r = await loadTourReplies();
    setReplayPrepared(!tourAllRecorded(r));
    const sim = fixtureDevices(TOUR_DEVICES)!;
    const root = document.createElement('div'); document.body.append(root);
    let rushing = () => false;
    const h = handle = mountCanvas(root, {
      autoHands: false, reducedMotion: true, sim: true, tour: true, fresh: true, simStand: true,
      engines: pacedEngines(createReplayEngines(r.replies, { recorded: r.recorded, liveShape: r.liveShape }), { nano: 300, gemini: 300 }, undefined, () => rushing()),
      devices: sim.devices, deviceLabels: sim.labels, artifactBy: () => 'replay',
      artifactInfo: (id) => (h.snapshot().surfaces[id] ? { by: 'replay', at: Date.UTC(2026, 10, 29) } : undefined),
    });
    const set = vi.spyOn(h.hands, 'set');
    const errors: string[] = [];
    const langs = new Set<string>();
    const p = createTourPlayer({
      root, badge: tourBadgeText(r), sleep: tick, typeMs: 1, hands: h.hands,
      paired: () => !!h.edgeLayout().right, phones: () => h.pairedPhones(),
      onError: (i, e) => errors.push(`${i + 1}: ${e instanceof Error ? e.message : String(e)}`),
    });
    rushing = () => p.rushing();
    // The canvas's own Show everything frames the boards at the end.
    const everything = root.querySelector<HTMLElement>('[data-cmd=everything]')!;
    let framed = 0;
    everything.addEventListener('click', () => { framed++; });
    // The language never changes: watch the attribute itself.
    const langWatch = new MutationObserver(() => langs.add(document.documentElement.lang));
    langWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    const watch = setInterval(() => langs.add(document.documentElement.lang), 20);
    const run = p.start();
    await vi.waitFor(() => expect(p.step()).toBe(0));
    p.pause();
    document.querySelector<HTMLButtonElement>('.mc-tour-all')!.click();
    try { await run; } finally { clearInterval(watch); langWatch.disconnect(); }
    expect(errors, h.statusSince(0).join(' | ')).toEqual([]);
    expect(p.ended()).toBe(true);
    // The rushed run ends on 3D now: the simulated lamp's last ack may still be on its way.
    await vi.waitFor(() => expect((h.store.get('wiz-lamp-1') as { pending?: boolean } | undefined)?.pending).toBe(false), { timeout: 5000 });
    expect(boardState(root, h)).toEqual(fullRun);
    // The gimbal tile too: Show all waits for both phones (the iPhone has the stand).
    expect(fullRun!.tiles).toContain('gimbal-tile');
    expect(langs.has('kn')).toBe(false);
    expect(document.documentElement.lang).toBe('en');
    expect(framed).toBe(1);
    expect(root.dataset.mode).toBe('overview');
    expect(document.querySelector('.mc-tour-end-line')?.textContent).toBe(TOUR_END_LINE);
    expect(set).not.toHaveBeenCalled();
    expect(h.hands.isOn()).toBe(false);
  }, 180_000);
});
