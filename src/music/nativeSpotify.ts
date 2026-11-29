// Webview side of the iPhone's own Spotify player: the Capacitor plugin
// MendcraftSpotify (ios-src/plugins/MendcraftSpotifyPlugin.swift, Spotify App
// Remote). Same pattern as devices/native.ts: read the runtime
// `window.Capacitor.Plugins` registry, so the hosted web bundle is unchanged
// and the web (and the laptop) report "no native player".

import { isIosShell } from '../devices/native';

/** What the plugin reports. `available: false` = built without SpotifyiOS. */
export interface NativeMusicState {
  available?: boolean;
  connected: boolean;
  playing: boolean;
  track: string;
  artist: string;
  /** The iPhone's system output volume, 0–100. */
  volume?: number;
  /** connect(): Spotify was opened for the sign-in; it returns by URL. */
  authorizing?: boolean;
  error?: string;
}

export interface NativeSpotifyPlugin {
  connect(opts: { clientId: string }): Promise<NativeMusicState>;
  resume(): Promise<NativeMusicState>;
  pause(): Promise<NativeMusicState>;
  next(): Promise<NativeMusicState>;
  previous(): Promise<NativeMusicState>;
  play(opts: { uri: string }): Promise<NativeMusicState>;
  state(): Promise<NativeMusicState>;
  setVolume(opts: { percent: number }): Promise<{ volume?: number }>;
  addListener?(event: 'playerState', fn: (s: NativeMusicState) => void): Promise<{ remove(): unknown }> | { remove(): unknown };
}

interface CapacitorGlobal {
  Capacitor?: { Plugins?: { MendcraftSpotify?: NativeSpotifyPlugin } };
}

/** The plugin, only inside the iOS app (null on the web, the laptop, Android). */
export function getNativeSpotify(w: unknown = globalThis): NativeSpotifyPlugin | null {
  if (!isIosShell(w)) return null;
  return (w as CapacitorGlobal).Capacitor?.Plugins?.MendcraftSpotify ?? null;
}

/** True only on iOS native when the plugin is registered. */
export function nativeSpotifyAvailable(w: unknown = globalThis): boolean {
  return getNativeSpotify(w) !== null;
}

/** Coerce an untrusted plugin answer (an older build may leave fields out). */
export function coerceNativeState(raw: unknown): NativeMusicState {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const s: NativeMusicState = {
    connected: o.connected === true,
    playing: o.connected === true && o.playing === true,
    track: typeof o.track === 'string' ? o.track.slice(0, 200) : '',
    artist: typeof o.artist === 'string' ? o.artist.slice(0, 200) : '',
  };
  if (typeof o.available === 'boolean') s.available = o.available;
  if (typeof o.volume === 'number' && Number.isFinite(o.volume)) s.volume = Math.max(0, Math.min(100, Math.round(o.volume)));
  if (o.authorizing === true) s.authorizing = true;
  if (typeof o.error === 'string' && o.error) s.error = o.error.slice(0, 200);
  // Diagnosis of the Spotify sign-in round trip (never the token itself).
  const d = s as NativeMusicState & { callback?: string; lastError?: string; hasToken?: boolean };
  if (typeof o.callback === 'string') d.callback = o.callback.slice(0, 160);
  if (typeof o.lastError === 'string' && o.lastError) d.lastError = o.lastError.slice(0, 200);
  if (typeof o.hasToken === 'boolean') d.hasToken = o.hasToken;
  return s;
}
