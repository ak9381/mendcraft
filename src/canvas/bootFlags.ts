// What a /canvas.html open runs on, from its address and the build. Pure, so
// the choice is tested without booting the canvas.
//
// - ?tour=1 (any build, production too): the judges tour. Replay engines
//   answer from the prepared replies bundled for the tour, the devices and
//   phones are simulated, no live model is asked and no relay is joined.
// - ?sim=1 (test builds only): the e2e's replay engines and SIM fixtures.
//   In production ?sim is an ordinary address (final review I12).
// - ?record=1&sim=1 (test builds only): the live models, every reply kept.

export interface CanvasBootFlags {
  /** The self-playing judges tour. */
  tour: boolean;
  recordOn: boolean;
  /** Replay engines answer every model turn. */
  replayOn: boolean;
  /** No live model (no Nano, no Gemini, no warm-up). */
  noLiveModel: boolean;
  /** Simulated devices and phones, no WiZ discovery, no Spotify, no relay. */
  simRun: boolean;
}

export function canvasBootFlags(search: string, testBuild: boolean): CanvasBootFlags {
  const p = new URLSearchParams(search);
  const recordOn = testBuild && p.get('record') === '1' && p.get('sim') === '1';
  const tour = p.get('tour') === '1' && !recordOn;
  const testSim = testBuild && p.has('sim') && !recordOn;
  return {
    tour,
    recordOn,
    replayOn: tour || (testBuild && p.get('sim') === '1' && !recordOn),
    noLiveModel: tour || testSim,
    simRun: tour || (testBuild && (p.has('sim') || recordOn)),
  };
}

/** Where the judges link goes: the tour. */
export const JUDGES_TOUR_URL = '/canvas.html?tour=1';
/** The tour's "Try it live": the canvas as it really runs. */
export const LIVE_CANVAS_URL = '/canvas.html';
