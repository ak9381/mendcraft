// The iPhone is the music player: the iOS app's speaker tile runs on its own
// Spotify player (a fake MendcraftSpotify plugin here), and the laptop relays
// speaker presses to the paired iPhone and shows its reply. No native code runs.
import { describe, expect, it, vi } from 'vitest';
import { createDeviceStore, DeviceError, type DeviceConnector } from '../../src/canvas/deviceActions';
import {
  answerMusicPress, createMusicRelayClient, createNativeMusicConnector, IPHONE_NO_ANSWER_LINE, musicAskFor,
  NATIVE_CONNECTING_LINE, NATIVE_MISSING_LINE, NO_SEARCH_NOTE, routeToIphone, runMusicOnPlugin, type MusicAsk,
} from '../../src/music/iphoneMusic';
import { getNativeSpotify, nativeSpotifyAvailable, type NativeMusicState, type NativeSpotifyPlugin } from '../../src/music/nativeSpotify';
import { parseMusicPress, parseMusicReply, validateCommand, type RandomBytes } from '../../src/relay/protocol';
import { createFakeTransport } from '../../src/relay/transport';
import { createGuestSession, createHostSession } from '../../src/relay/session';

const flush = () => new Promise((r) => setTimeout(r, 0));
const seqRandom = (start = 0): RandomBytes => (n) => Uint8Array.from({ length: n }, (_, i) => start + i);

function fakePlugin(over: Partial<NativeMusicState> = {}) {
  const calls: string[] = [];
  let s: NativeMusicState = { available: true, connected: true, playing: false, track: 'Blue in Green', artist: 'Miles Davis', volume: 40, ...over };
  const after = (name: string, patch: Partial<NativeMusicState>) => async () => { calls.push(name); s = { ...s, ...patch }; return s; };
  const plugin: NativeSpotifyPlugin = {
    connect: vi.fn(async ({ clientId }: { clientId: string }) => { calls.push(`connect:${clientId}`); return s.connected ? s : { ...s, authorizing: true }; }),
    resume: after('resume', { playing: true }),
    pause: after('pause', { playing: false }),
    next: after('next', { playing: true, track: 'So What' }),
    previous: after('previous', { playing: true, track: 'Freddie Freeloader' }),
    play: vi.fn(async ({ uri }: { uri: string }) => { calls.push(`play:${uri}`); s = { ...s, playing: true, track: 'From URI' }; return s; }),
    state: async () => s,
    setVolume: async ({ percent }: { percent: number }) => { calls.push(`volume:${percent}`); s = { ...s, volume: percent }; return { volume: percent }; },
  };
  return { plugin, calls };
}

const inner = (): DeviceConnector => ({ run: vi.fn(async () => ({ on: true })) });

describe('nativeSpotify: available only in the iOS app with the plugin', () => {
  it('iOS native + plugin: yes; web, Android, or no plugin: no', () => {
    const { plugin } = fakePlugin();
    const ios = (plugins: object) => ({ Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: plugins } });
    expect(getNativeSpotify(ios({ MendcraftSpotify: plugin }))).toBe(plugin);
    expect(nativeSpotifyAvailable(ios({}))).toBe(false);
    expect(nativeSpotifyAvailable({ Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { MendcraftSpotify: plugin } } })).toBe(false);
    expect(nativeSpotifyAvailable({})).toBe(false);
  });
});

describe('phone: the speaker connector runs on the iPhone player', () => {
  const phone = (plugin: NativeSpotifyPlugin | null, clientId: string | null = 'cid') => {
    const said: string[] = [];
    const inn = inner();
    const c = createNativeMusicConnector({ inner: inn, route: () => true, exec: (a: MusicAsk) => runMusicOnPlugin(plugin, a, clientId), say: (t) => { said.push(t); } });
    return { c, said, inn };
  };

  it('play / pause / next / previous / volume go to the plugin; the tile shows what Spotify reports', async () => {
    const f = fakePlugin();
    const r = phone(f.plugin);
    expect(await r.c.run({ deviceId: 'speaker-spotify', playing: true })).toMatchObject({ playing: true, trackTitle: 'Blue in Green', source: 'spotify', playingOn: 'iPhone', sim: false });
    expect(r.said).toEqual(['Playing Blue in Green by Miles Davis on iPhone via Spotify.']);
    expect(await r.c.run({ deviceId: 'speaker-spotify', playing: false })).toMatchObject({ playing: false });
    expect(await r.c.run({ deviceId: 'speaker-spotify', next: true })).toMatchObject({ trackTitle: 'So What' });
    expect(await r.c.run({ deviceId: 'speaker-spotify', previous: true })).toMatchObject({ trackTitle: 'Freddie Freeloader' });
    expect(await r.c.run({ deviceId: 'speaker-spotify', volume: 70 })).toMatchObject({ volume: 70 });
    expect(f.calls).toEqual(['resume', 'pause', 'next', 'previous', 'volume:70']);
    expect(r.inn.run).not.toHaveBeenCalled();
  });

  it('"play <words>" resumes (no search) and says so; a spotify: uri plays that uri', async () => {
    const f = fakePlugin();
    const r = phone(f.plugin);
    await r.c.run({ deviceId: 'speaker-spotify', playing: true, query: 'jazz' });
    expect(f.calls).toEqual(['resume']);
    expect(r.said[0]).toMatch(new RegExp(`^${NO_SEARCH_NOTE}`));
    await r.c.run({ deviceId: 'speaker-spotify', playing: true, query: 'spotify:track:abc123' });
    expect(f.calls).toContain('play:spotify:track:abc123');
  });

  it('plugin missing: the honest line on the tile, nothing plays', async () => {
    const r = phone(null);
    const store = createDeviceStore({ 'speaker-spotify': { cls: 'music', on: false, brightness: 0, playing: false, trackTitle: '' } }, r.c, () => {}, () => null);
    await expect(r.c.run({ deviceId: 'speaker-spotify', playing: true })).rejects.toThrow(DeviceError);
    expect(r.said).toEqual([NATIVE_MISSING_LINE]);
    await store.act({ deviceId: 'speaker-spotify', playing: true }).catch(() => undefined);
    expect(store.get('speaker-spotify')).toMatchObject({ playing: false, error: NATIVE_MISSING_LINE });
  });

  it('a build without SpotifyiOS (available:false) says the same line', async () => {
    const f = fakePlugin({ available: false, connected: false });
    expect((await runMusicOnPlugin(f.plugin, { op: 'play' }, 'cid')).line).toBe(NATIVE_MISSING_LINE);
  });

  it('not connected: connects with the client id; Spotify opened for the sign-in → says so, nothing claimed', async () => {
    const f = fakePlugin({ connected: false });
    const r = phone(f.plugin, 'the-client');
    await expect(r.c.run({ deviceId: 'speaker-spotify', playing: true })).rejects.toThrow(NATIVE_CONNECTING_LINE);
    expect(f.calls).toEqual(['connect:the-client']);
  });

  it('a lamp, or a non-music intent on the speaker, never reaches the player', async () => {
    const f = fakePlugin();
    const r = phone(f.plugin);
    await r.c.run({ deviceId: 'lamp-1', on: true });
    await r.c.run({ deviceId: 'speaker-spotify', on: true });
    expect(r.inn.run).toHaveBeenCalledTimes(2);
    expect(f.calls).toEqual([]);
  });
});

describe('relay: musicPress / musicReply are validated', () => {
  it('only allow-listed ops, a 0–100 volume, a spotify: uri on play', () => {
    const ok = JSON.stringify({ id: 'mabc123', sid: 'host1234', op: 'play' });
    expect(validateCommand({ kind: 'musicPress', text: ok })).toEqual({ kind: 'musicPress', text: ok });
    for (const bad of [
      { id: 'mabc123', sid: 'host1234', op: 'shuffle' },
      { id: 'mabc123', sid: 'host1234', op: 'volume', volume: 140 },
      { id: 'mabc123', sid: 'host1234', op: 'pause', uri: 'spotify:track:x' },
      { id: 'mabc123', sid: 'host1234', op: 'play', uri: 'https://evil.example' },
      { id: 'x', sid: 'host1234', op: 'play' },
    ]) expect(parseMusicPress(JSON.stringify(bad))).toBeNull();
    expect(parseMusicReply(JSON.stringify({ id: 'mabc123', ok: true, connected: false, playing: true }))).toMatchObject({ playing: false });
    expect(validateCommand({ kind: 'musicReply', text: '{' })).toBeNull();
  });
});

describe('laptop → iPhone over the relay', () => {
  async function rig(plugin: NativeSpotifyPlugin | null, opts: { iphoneAnswers?: boolean } = {}) {
    const tr = createFakeTransport();
    const host = await createHostSession(tr, seqRandom());
    const guest = await createGuestSession(tr, host.token);
    await flush();
    await guest.ping('n12345'); // the phone learns the host session id from the pong
    await flush();
    const iphoneRan: MusicAsk[] = [];
    if (opts.iphoneAnswers !== false) {
      guest.onMusicPress!((press) => {
        iphoneRan.push({ op: press.op });
        void answerMusicPress(press, (a) => runMusicOnPlugin(plugin, a, 'cid'), (text) => guest.sendCommand({ kind: 'musicReply', text }));
      });
    }
    let n = 0;
    const relay = createMusicRelayClient({ send: (p) => host.sendMusicPress(p), newId: () => `mid${++n}xx`, timeoutMs: 50 });
    host.onCommand((cmd) => { if (cmd.kind === 'musicReply') relay.handleReply(cmd.text ?? ''); });
    const said: string[] = [];
    const web = inner();
    let paired = true;
    const connector = createNativeMusicConnector({ inner: web, route: () => routeToIphone('ready', paired, true), exec: (a) => relay.request(a), say: (t) => { said.push(t); } });
    const store = createDeviceStore({ 'speaker-spotify': { cls: 'music', on: false, brightness: 0, playing: false, trackTitle: '' }, 'lamp-1': { cls: 'lamp', on: false, brightness: 50 } }, connector, () => {}, () => null);
    return { host, guest, store, said, web, iphoneRan, relay, setPaired: (p: boolean) => { paired = p; } };
  }

  it('a play press goes to the iPhone, which plays it; the laptop tile shows its reply', async () => {
    const f = fakePlugin();
    const r = await rig(f.plugin);
    await r.store.act({ deviceId: 'speaker-spotify', playing: true });
    expect(r.iphoneRan).toEqual([{ op: 'play' }]);
    expect(f.calls).toEqual(['resume']);
    expect(r.store.get('speaker-spotify')).toMatchObject({ playing: true, trackTitle: 'Blue in Green', playingOn: 'iPhone', source: 'spotify' });
    expect(r.said).toEqual(['Playing Blue in Green by Miles Davis on iPhone via Spotify.']);
    expect(r.web.run).not.toHaveBeenCalled();
    expect(r.relay.pendingCount()).toBe(0);
  });

  it('non-music intents are not relayed', async () => {
    const f = fakePlugin();
    const r = await rig(f.plugin);
    await r.store.act({ deviceId: 'lamp-1', on: true });
    await r.store.act({ deviceId: 'speaker-spotify', on: true });
    await flush();
    expect(r.iphoneRan).toEqual([]);
    expect(r.web.run).toHaveBeenCalledTimes(2);
  });

  it('the iPhone has no player: its honest line shows on the laptop tile', async () => {
    const r = await rig(null);
    await r.store.act({ deviceId: 'speaker-spotify', playing: true }).catch(() => undefined);
    expect(r.store.get('speaker-spotify')).toMatchObject({ playing: false, error: NATIVE_MISSING_LINE });
  });

  it('no answer from the iPhone: says so, nothing claimed', async () => {
    const r = await rig(fakePlugin().plugin, { iphoneAnswers: false });
    await r.store.act({ deviceId: 'speaker-spotify', playing: true }).catch(() => undefined);
    expect(r.store.get('speaker-spotify')).toMatchObject({ playing: false, error: IPHONE_NO_ANSWER_LINE });
  });

  it('no iPhone player (or not paired): the laptop keeps the Web API', async () => {
    const r = await rig(fakePlugin().plugin);
    r.setPaired(false);
    await r.store.act({ deviceId: 'speaker-spotify', playing: true });
    expect(r.iphoneRan).toEqual([]);
    expect(r.web.run).toHaveBeenCalledTimes(1);
    expect(routeToIphone(null, true, true)).toBe(false);
    expect(routeToIphone('off', true, true)).toBe(true); // the iPhone is the player even when the laptop has its own sign-in
    expect(routeToIphone('off', true, false)).toBe(true);
  });

  it('a press from another host session is ignored by the iPhone', async () => {
    const tr = createFakeTransport();
    const host = await createHostSession(tr, seqRandom());
    const guest = await createGuestSession(tr, host.token);
    await flush();
    await guest.ping('n12345');
    await flush();
    const got: string[] = [];
    guest.onMusicPress!((p) => got.push(p.op));
    await tr.publish(host.token, { v: 1, from: 'host', type: 'cmd', cmd: { kind: 'musicPress', text: JSON.stringify({ id: 'mzz9999', sid: 'othersess', op: 'play' }) } });
    await host.sendMusicPress({ id: 'mok1234', op: 'pause' });
    await flush();
    expect(got).toEqual(['pause']);
  });
});

describe('musicAskFor', () => {
  it('maps only music intents', () => {
    expect(musicAskFor({ deviceId: 's', playing: true })).toEqual({ op: 'play' });
    expect(musicAskFor({ deviceId: 's', volume: 33.4 })).toEqual({ op: 'volume', volume: 33 });
    expect(musicAskFor({ deviceId: 's', brightness: 3, on: true })).toBeNull();
    expect(musicAskFor({ deviceId: 's', brightness: 0, playing: false })).toEqual({ op: 'pause' });
    expect(musicAskFor({ deviceId: 's' })).toBeNull();
  });
});
