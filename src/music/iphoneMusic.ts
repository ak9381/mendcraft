// The iPhone is the music player. Spotify on the iPhone (App Remote, the
// MendcraftSpotify plugin) plays to the Bluetooth speaker paired with the
// iPhone; the laptop never plays audio.
//
//   iPhone: the speaker tile's connector runs each press on the plugin
//           (runMusicOnPlugin).
//   Laptop: while the paired iPhone reports its player, the speaker's presses
//           ride the relay to it ('musicPress'), the iPhone runs them on the
//           plugin and answers with what Spotify reports ('musicReply'); the
//           tile shows that answer. Otherwise the laptop keeps the Web API.
//
// Only music intents (play / pause / next / previous / volume) ever go to
// the iPhone. Nothing here claims playback the player did not report.

import { DeviceError, type DeviceConnector, type DeviceIntent } from '../canvas/deviceActions';
import type { DeviceState } from '../canvas/surfacePlan';
import { isSpeakerDevice, spotifyPlayingLine, type MusicWhere } from '../canvas/spotifyConnector';
import { parseMusicReply, type MusicOp, type MusicPress, type MusicReply } from '../relay/protocol';
import { coerceNativeState, type NativeMusicState, type NativeSpotifyPlugin } from './nativeSpotify';

/** Where the tile says the music plays ("Spotify · iPhone"). */
export const IPHONE_PLAYER_NAME = 'iPhone';
/** The plugin is not in this app build. */
export const NATIVE_MISSING_LINE = 'This iPhone app has no Spotify player yet. Update the Mendcraft app on the iPhone. Nothing played.';
/** connect() opened Spotify for the one-time permission. */
export const NATIVE_CONNECTING_LINE = 'Spotify opened on the iPhone to connect. Come back to Mendcraft on the iPhone, then press play again. Nothing played yet.';
export const NATIVE_NOT_CONNECTED_LINE = "Spotify on the iPhone isn't connected. Open Spotify on the iPhone, then press play again. Nothing played.";
export const NO_SPOTIFY_APP_LINE = "Spotify isn't installed on the iPhone. Install it and sign in, then try again. Nothing played.";
export const NO_CLIENT_ID_LINE = 'Spotify is not set up in this build (no client ID). Nothing played.';
export const NATIVE_NO_ANSWER_LINE = "Spotify on the iPhone didn't respond. Nothing changed.";
/** Laptop: the relayed press got no answer in time. */
export const IPHONE_NO_ANSWER_LINE = "The iPhone didn't answer. Keep Mendcraft open on the iPhone and try again. Nothing changed.";
export const IPHONE_NOT_PAIRED_LINE = "The iPhone isn't paired right now. Pair it again, then try. Nothing changed.";
/** "play <words>": App Remote cannot search, so it resumes what Spotify had. */
export const NO_SEARCH_NOTE = "The iPhone player can't search yet, so it resumed what Spotify had.";
/** How long the laptop waits for the iPhone's reply: under the device
 *  store's 3 s press timeout, so the tile says the iPhone didn't answer. */
export const MUSIC_REPLY_MS = 9500;

/** One press for the player, without the relay envelope. */
export type MusicAsk = { op: MusicOp; volume?: number; uri?: string; query?: string };
/** What the player reported after a press (a reply without its id). */
export type MusicResult = Omit<MusicReply, 'id'>;

const SPOTIFY_URI = /^spotify:[a-z]+:[A-Za-z0-9]{1,64}$/;

/** The player press for a speaker intent, or null when it is not a music
 *  intent (a lamp field, or nothing at all): those are never relayed. */
export function musicAskFor(intent: DeviceIntent): MusicAsk | null {
  // (The device store fills `brightness` on every intent, so lamp fields are
  // not a reason to refuse; only the music fields below are ever relayed.)
  if (intent.next) return { op: 'next' };
  if (intent.previous) return { op: 'previous' };
  if (intent.playing === false) return { op: 'pause' };
  if (intent.volume !== undefined) {
    if (typeof intent.volume !== 'number' || !Number.isFinite(intent.volume)) return null;
    return { op: 'volume', volume: Math.max(0, Math.min(100, Math.round(intent.volume))) };
  }
  if (intent.query !== undefined) {
    const q = intent.query.trim();
    return SPOTIFY_URI.test(q) ? { op: 'play', uri: q } : { op: 'play', query: q };
  }
  if (intent.playing === true) return { op: 'play' };
  return null;
}

const fail = (line: string, s?: NativeMusicState): MusicResult => ({ ok: false, connected: !!s?.connected, playing: !!s?.playing, track: s?.track ?? '', artist: s?.artist ?? '', ...(s?.volume !== undefined ? { volume: s.volume } : {}), line });
const done = (s: NativeMusicState, line?: string): MusicResult => ({ ok: true, connected: s.connected, playing: s.playing, track: s.track, artist: s.artist, ...(s.volume !== undefined ? { volume: s.volume } : {}), ...(line ? { line } : {}) });

/** Run one press on the iPhone's plugin (null = not in this build). Never
 *  throws: every failure comes back as ok:false with the line to say. */
export async function runMusicOnPlugin(plugin: NativeSpotifyPlugin | null, ask: MusicAsk, clientId: string | null): Promise<MusicResult> {
  if (!plugin) return fail(NATIVE_MISSING_LINE);
  let st: NativeMusicState;
  try { st = coerceNativeState(await plugin.state()); } catch { return fail(NATIVE_MISSING_LINE); }
  if (st.available === false) return fail(NATIVE_MISSING_LINE);
  if (ask.op === 'state') return done(st);
  if (ask.op === 'volume') {
    // The iPhone's own output volume: needs no Spotify connection.
    try {
      const r = await plugin.setVolume({ percent: ask.volume ?? 0 });
      const v = typeof r?.volume === 'number' && Number.isFinite(r.volume) ? Math.round(r.volume) : ask.volume;
      return done({ ...st, ...(v !== undefined ? { volume: v } : {}) });
    } catch { return fail(NATIVE_NO_ANSWER_LINE, st); }
  }
  if (!st.connected) {
    if (!clientId) return fail(NO_CLIENT_ID_LINE, st);
    let c: NativeMusicState;
    try { c = coerceNativeState(await plugin.connect({ clientId })); } catch { return fail(NATIVE_NOT_CONNECTED_LINE, st); }
    if (!c.connected) {
      if (c.error && /not installed/i.test(c.error)) return fail(NO_SPOTIFY_APP_LINE, c);
      if (c.authorizing) return fail(NATIVE_CONNECTING_LINE, c);
      return fail(c.error ? `Spotify on the iPhone didn't connect: ${c.error}. Nothing played.` : NATIVE_NOT_CONNECTED_LINE, c);
    }
    st = c;
  }
  try {
    const raw = ask.op === 'pause' ? await plugin.pause()
      : ask.op === 'next' ? await plugin.next()
        : ask.op === 'previous' ? await plugin.previous()
          : ask.uri ? await plugin.play({ uri: ask.uri })
            : await plugin.resume();
    const after = coerceNativeState(raw);
    if (ask.op === 'play') {
      const line = after.playing ? spotifyPlayingLine(after.track, after.artist || undefined, IPHONE_PLAYER_NAME) : NATIVE_NO_ANSWER_LINE;
      if (!after.playing) return fail(line, after);
      return done(after, ask.query ? `${NO_SEARCH_NOTE} ${line}` : line);
    }
    return done(after);
  } catch {
    return fail(NATIVE_NO_ANSWER_LINE, st);
  }
}

/** The tile's state from what the player reported (never invented). */
export function musicPatch(r: MusicResult): Partial<DeviceState> {
  return {
    playing: r.playing,
    trackTitle: r.track,
    source: 'spotify',
    playingOn: r.connected ? IPHONE_PLAYER_NAME : '',
    sim: false,
    ...(r.volume !== undefined ? { volume: r.volume } : {}),
  };
}

export interface NativeMusicConnectorDeps {
  inner: DeviceConnector;
  /** true: this speaker's presses go to the iPhone's player now. */
  route(): boolean;
  /** Run one press on the iPhone player (here, or over the relay). */
  exec(ask: MusicAsk): Promise<MusicResult>;
  say(text: string): void;
  status?: MusicWhere;
}

/** Speaker presses → the iPhone's Spotify player while `route()` says so;
 *  everything else (and every press when it doesn't) → `inner`. A press the
 *  player could not run is said and thrown (the store restores the tile and
 *  shows why). */
export function createNativeMusicConnector(deps: NativeMusicConnectorDeps): DeviceConnector {
  return {
    async run(intent) {
      if (!isSpeakerDevice(intent.deviceId) || !deps.route()) return deps.inner.run(intent);
      const ask = musicAskFor(intent);
      if (!ask) return deps.inner.run(intent);
      const r = await deps.exec(ask);
      if (deps.status) { deps.status.spotify = r.connected; deps.status.target = r.connected ? IPHONE_PLAYER_NAME : ''; }
      if (!r.ok) {
        const line = r.line || NATIVE_NO_ANSWER_LINE;
        deps.say(line);
        throw new DeviceError(line);
      }
      if (r.line) deps.say(r.line);
      return musicPatch(r);
    },
  };
}

export interface MusicRelayDeps {
  /** Publish the press to the paired iPhone; false = not sent (not paired). */
  send(press: Omit<MusicPress, 'sid'>): Promise<boolean>;
  newId(): string;
  timeoutMs?: number;
}

/** Laptop: presses out over the relay, the iPhone's replies matched back by id. */
export function createMusicRelayClient(deps: MusicRelayDeps) {
  const pending = new Map<string, { resolve(r: MusicResult): void; timer: ReturnType<typeof setTimeout> }>();
  return {
    request(ask: MusicAsk): Promise<MusicResult> {
      const id = deps.newId();
      const press: Omit<MusicPress, 'sid'> = { id, op: ask.op, ...(ask.volume !== undefined ? { volume: ask.volume } : {}), ...(ask.uri ? { uri: ask.uri } : {}) };
      return new Promise<MusicResult>((resolve) => {
        const timer = setTimeout(() => { pending.delete(id); resolve(fail(IPHONE_NO_ANSWER_LINE)); }, deps.timeoutMs ?? MUSIC_REPLY_MS);
        pending.set(id, { resolve, timer });
        deps.send(press).then((sent) => {
          if (sent) return;
          clearTimeout(timer); pending.delete(id); resolve(fail(IPHONE_NOT_PAIRED_LINE));
        }, () => { clearTimeout(timer); pending.delete(id); resolve(fail(IPHONE_NOT_PAIRED_LINE)); });
      }).then((r) => (ask.query && r.ok && r.line && !r.line.startsWith(NO_SEARCH_NOTE) ? { ...r, line: `${NO_SEARCH_NOTE} ${r.line}` } : r));
    },
    /** A phone 'musicReply' (cmd.text). True when it answered a press of ours. */
    handleReply(text: string): boolean {
      const r = parseMusicReply(text);
      const wait = r ? pending.get(r.id) : undefined;
      if (!r || !wait) return false;
      clearTimeout(wait.timer);
      pending.delete(r.id);
      const { id: _id, ...rest } = r;
      wait.resolve(rest);
      return true;
    },
    pendingCount: () => pending.size,
  };
}

/** iPhone: run a press the laptop relayed and send back what the player says. */
export async function answerMusicPress(press: MusicPress, exec: (ask: MusicAsk) => Promise<MusicResult>, reply: (text: string) => void | Promise<void>): Promise<MusicResult> {
  const r = await exec({ op: press.op, ...(press.volume !== undefined ? { volume: press.volume } : {}), ...(press.uri ? { uri: press.uri } : {}) });
  await reply(JSON.stringify({ id: press.id, ...r }));
  return r;
}

/** The iPhone's announce field: 'ready' = connected to Spotify, 'off' = the
 *  player is in the app but not connected yet. Absent: no player. */
export type IphoneMusicState = 'ready' | 'off';
export function coerceIphoneMusic(v: unknown): IphoneMusicState | null {
  return v === 'ready' || v === 'off' ? v : null;
}
/** Laptop: send speaker presses to the iPhone? Whenever the paired iPhone has
 *  the player, connected or not: the iPhone is the player (it plays to the
 *  speaker on its Bluetooth) and connects on the first press. The laptop's
 *  own Spotify sign-in is only used when no iPhone player is there. */
export function routeToIphone(music: IphoneMusicState | null, paired: boolean, _laptopSpotify: boolean): boolean {
  return paired && !!music;
}
