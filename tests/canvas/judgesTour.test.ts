// @vitest-environment happy-dom
// The judges tour (/judges → /canvas.html?tour=1): the real canvas plays
// itself on prepared replies and simulated devices, says so the whole time,
// asks no live model and joins no relay, and reaches its last step.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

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
import { createReplayEngines, fixtureDevices, REPLAY_ROUTE, WRITTEN_ROUTE } from '../../src/canvas/replayEngine';
import { canvasBootFlags, JUDGES_TOUR_URL, LIVE_CANVAS_URL } from '../../src/canvas/bootFlags';
import { createTourPlayer, loadTourReplies, pacedEngines, TOUR_DEVICES, TOUR_END_LINE, TOUR_STEPS, tourAllRecorded, tourBadgeText, type TourStep } from '../../src/canvas/tour';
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
  });
});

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
    const p = createTourPlayer({
      root, badge: tourBadgeText(r), sleep: tick, typeMs: 1,
      paired: () => !!h.edgeLayout().right,
      onError: (i, e) => errors.push(`${i + 1}: ${e instanceof Error ? e.message : String(e)}`),
    });
    expect(document.querySelector('.mc-tour-badge')?.textContent).toBe('Demo · prepared AI answers · simulated devices');
    const engines: string[] = [];
    const langs = new Set<string>();
    const watch = setInterval(() => {
      reached.push(p.step());
      langs.add(document.documentElement.lang);
      const chip = root.querySelector('.mc-review-dialog:not([hidden]) .mc-review-engine')?.textContent;
      if (chip && !engines.includes(chip)) engines.push(chip);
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
    // (c) the plan, its edit, 3D; (d) Kannada and back.
    expect(h.frames().map((f) => f.title)).toContain('Floor plan');
    expect(said).toMatch(/Study/);
    expect(said).toMatch(/3D view/);
    expect(langs.has('kn')).toBe(true);
    expect(document.documentElement.lang).toBe('en');
    expect(said).not.toMatch(/No recorded reply|Nothing was generated/);
    // Board headers: prepared replies are never called recorded.
    const heads = [...root.querySelectorAll<HTMLElement>('.mc-frame-by:not([hidden])')].map((e) => e.textContent ?? '');
    expect(heads.length).toBeGreaterThan(0);
    for (const t of heads) expect(t).toMatch(/^Demo · prepared reply · /);
    expect(root.textContent).not.toContain('Replay · recorded reply');
    // (e) the end.
    expect(document.querySelector('.mc-tour-end-line')?.textContent).toBe(TOUR_END_LINE);
    // No model, relay or device call left the page.
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(wsSpy).not.toHaveBeenCalled();
  }, 180_000);
});
