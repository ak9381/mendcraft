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
/** iPhone: its player isn't connected and no laptop is linked to play instead. */
export const LAPTOP_LINK_LINE = 'Connect the laptop to control music. Nothing played.';
/** iPhone: the laptop got the press but did not answer in time. */
export const LAPTOP_NO_ANSWER_LINE = "The laptop didn't answer. Check that Mendcraft is open on the laptop. Nothing changed.";
/** Laptop: a phone's press, but the laptop has no Spotify speaker. */
export const LAPTOP_NO_SPEAKER_LINE = "Spotify isn't connected on the laptop. Connect it there, then try again. Nothing played.";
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
export async function runMusicOnPlugin(plugin: NativeSpotifyPlugin | null, ask: MusicAsk, clientId: string | null, opts: { connect?: boolean } = {}): Promise<MusicResult> {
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
    // A press never signs in: that jumps to Spotify (and drops the camera).
    if (!opts.connect) return fail(NATIVE_NOT_CONNECTED_LINE, st);
    if (!clientId) return fail(NO_CLIENT_ID_LINE, st);
    let c: NativeMusicState;
    try { c = coerceNativeState(await plugin.connect({ clientId })); } catch { return fail(NATIVE_NOT_CONNECTED_LINE, st); }
    if (!c.connected) {
      if (c.error && /not installed/i.test(c.error)) return fail(NO_SPOTIFY_APP_LINE, c);
      if (c.authorizing) {
        // A second trip to Spotify that still brought no token: say what came back.
        const d = c as NativeMusicState & { callback?: string; lastError?: string; hasToken?: boolean };
        const seen = d.callback && d.callback !== 'none' ? ` (last reply from Spotify: ${d.callback}${d.lastError ? `; ${d.lastError}` : ''})` : d.lastError ? ` (${d.lastError})` : ' (no reply from Spotify reached Mendcraft yet)';
        return fail(`${NATIVE_CONNECTING_LINE}${seen}`, c);
      }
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
    playingOn: r.on ?? (r.connected ? IPHONE_PLAYER_NAME : ''),
    sim: false,
    // A real answer: any older refusal on the tile is gone.
    error: '',
    ...(r.volume !== undefined ? { volume: r.volume } : {}),
  };
}

export interface NativeMusicConnectorDeps {
  inner: DeviceConnector;
  /** true: this press goes to the iPhone's player now. */
  route(ask: MusicAsk): boolean;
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
      if (!isSpeakerDevice(intent.deviceId)) return deps.inner.run(intent);
      const ask = musicAskFor(intent);
      if (!ask || !deps.route(ask)) return deps.inner.run(intent);
      const r = await deps.exec(ask);
      // Volume is the iPhone's own output volume: it says nothing about what
      // plays, so only the volume changes on the tile.
      if (ask.op === 'volume') {
        if (!r.ok) { const line = r.line || NATIVE_NO_ANSWER_LINE; deps.say(line); throw new DeviceError(line); }
        return { volume: r.volume ?? ask.volume, error: '' };
      }
      if (deps.status) { deps.status.spotify = r.connected; deps.status.target = r.connected ? (r.on ?? IPHONE_PLAYER_NAME) : ''; }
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

/** A press on the wire, before the sender stamps its session. */
export type OutgoingPress = { id: string; op: MusicOp; volume?: number; uri?: string; query?: string };
export interface MusicRelayDeps {
  /** Publish the press to the other side; false = not sent (no link). */
  send(press: OutgoingPress): Promise<boolean>;
  newId(): string;
  timeoutMs?: number;
  /** Lines for "not sent" / "no answer" (defaults: laptop → iPhone). */
  notSentLine?: string;
  noAnswerLine?: string;
  /** Carry "play <words>" to the other side (the laptop can search; the
   *  iPhone player cannot, so laptop → iPhone leaves it off and says so). */
  carryQuery?: boolean;
}

/** Presses out over the relay, the other side's answers matched back by id
 *  (laptop → iPhone 'musicPress'/'musicReply', iPhone → laptop
 *  'musicAsk'/'musicAnswer'). */
export function createMusicRelayClient(deps: MusicRelayDeps) {
  const pending = new Map<string, { resolve(r: MusicResult): void; timer: ReturnType<typeof setTimeout> }>();
  return {
    request(ask: MusicAsk): Promise<MusicResult> {
      const id = deps.newId();
      const carry = !!deps.carryQuery && !!ask.query;
      const press: OutgoingPress = { id, op: ask.op, ...(ask.volume !== undefined ? { volume: ask.volume } : {}), ...(ask.uri ? { uri: ask.uri } : {}), ...(carry ? { query: ask.query } : {}) };
      const notSent = deps.notSentLine ?? IPHONE_NOT_PAIRED_LINE;
      return new Promise<MusicResult>((resolve) => {
        const timer = setTimeout(() => { pending.delete(id); resolve(fail(deps.noAnswerLine ?? IPHONE_NO_ANSWER_LINE)); }, deps.timeoutMs ?? MUSIC_REPLY_MS);
        pending.set(id, { resolve, timer });
        deps.send(press).then((sent) => {
          if (sent) return;
          clearTimeout(timer); pending.delete(id); resolve(fail(notSent));
        }, () => { clearTimeout(timer); pending.delete(id); resolve(fail(notSent)); });
      }).then((r) => (ask.query && !carry && r.ok && r.line && !r.line.startsWith(NO_SEARCH_NOTE) ? { ...r, line: `${NO_SEARCH_NOTE} ${r.line}` } : r));
    },
    /** A phone 'musicReply' (cmd.text). True when it answered a press of ours. */
    handleReply(text: string | MusicReply): boolean {
      const r = typeof text === 'string' ? parseMusicReply(text) : text;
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
/** Laptop: send speaker presses to the iPhone? Only while the paired iPhone's
 *  App Remote player is CONNECTED ('ready'). Not connected ('off'): never,
 *  even when the laptop has no sign-in of its own — getting it connected
 *  means a sign-in that jumps the iPhone to Spotify (dropping its camera),
 *  and Spotify's App Remote sign-in currently fails anyway; a press must
 *  never do that. The laptop's Web API sees the iPhone as a Spotify device
 *  while Spotify plays there, and its device pick prefers it. */
export function routeToIphone(music: IphoneMusicState | null, paired: boolean, _laptopSpotify: boolean): boolean {
  return paired && music === 'ready';
}

/** iPhone: one speaker press. Its own player when that is connected; otherwise
 *  the laptop plays it (its Spotify Web API sign-in, over the relay). Never
 *  signs in to Spotify here. */
export async function phoneMusicExec(plugin: NativeSpotifyPlugin | null, ask: MusicAsk, toLaptop: (ask: MusicAsk) => Promise<MusicResult>): Promise<MusicResult> {
  let own: NativeMusicState | null = null;
  if (plugin) {
    try { own = coerceNativeState(await plugin.state()); } catch { own = null; }
    if (own && own.available === false) own = null;
    // Volume is this iPhone's system output volume (the Bluetooth speaker
    // follows): the plugin sets it with or without a Spotify connection.
    if (own && (own.connected || ask.op === 'volume')) return runMusicOnPlugin(plugin, ask, null);
  }
  const r = await toLaptop(ask);
  // What plays comes from the laptop's Spotify; the volume is this iPhone's own.
  return own?.volume !== undefined && ask.op === 'state' ? { ...r, volume: own.volume } : r;
}

/** The device intent a phone's press asks the laptop's speaker for (null: 'state'). */
export function intentForAsk(ask: MusicAsk, deviceId: string): DeviceIntent | null {
  if (ask.op === 'play') return { deviceId, playing: true, ...(ask.query ? { query: ask.query } : {}) };
  if (ask.op === 'pause') return { deviceId, playing: false };
  if (ask.op === 'next') return { deviceId, next: true };
  if (ask.op === 'previous') return { deviceId, previous: true };
  if (ask.op === 'volume' && ask.volume !== undefined) return { deviceId, volume: ask.volume };
  return null;
}

export interface PhoneAskDeps {
  /** The laptop's speaker device id, or null when it has none (no sign-in). */
  speakerId(): string | null;
  /** The laptop's own device lane (actQueue.act): the tile and rows follow. */
  act(intent: DeviceIntent): Promise<DeviceState>;
  /** The speaker's state now, read fresh from Spotify's current player. */
  read(id: string): Promise<(DeviceState & { artist?: string }) | undefined>;
  where(): MusicWhere;
}

/** Laptop: run a phone's press on its own speaker and say what came of it. */
export async function answerPhoneMusicAsk(ask: MusicAsk, deps: PhoneAskDeps): Promise<MusicResult> {
  const id = deps.speakerId();
  if (!id) return fail(LAPTOP_NO_SPEAKER_LINE);
  const intent = intentForAsk(ask, id);
  let st: (DeviceState & { artist?: string }) | undefined;
  try { st = intent ? await deps.act(intent) : await deps.read(id); } catch { st = undefined; }
  if (!st) return fail(LAPTOP_NO_ANSWER_LINE);
  const where = deps.where();
  const base = { connected: where.spotify, playing: !!st.playing, track: st.trackTitle ?? '', artist: st.artist ?? '', ...(typeof st.volume === 'number' ? { volume: st.volume } : {}), ...(st.playingOn || where.target ? { on: st.playingOn || where.target } : {}) };
  // A state read is fresh: an old refusal still on the laptop's tile is not
  // this answer (it would pop up on the iPhone again).
  if (st.error && intent) return { ok: false, ...base, line: st.error };
  const line = ask.op === 'play' && st.playing ? `${st.trackTitle ? `Playing ${st.trackTitle}` : 'Playing'} on ${st.playingOn || where.target || 'Spotify'} via Spotify.` : undefined;
  return { ok: true, ...base, ...(line ? { line } : {}) };
}
