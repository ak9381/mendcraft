// The iPhone presses a lamp only the laptop reaches (WiZ via its bridge): the
// press rides the relay to the laptop, which runs it on its own device lane
// and answers with the lamp's state; the iPhone tile shows it. Only lamps cross.
import { describe, expect, it, vi } from 'vitest';
import { createDeviceStore, type DeviceConnector } from '../../src/canvas/deviceActions';
import { NOT_CONNECTED_REFUSAL } from '../../src/canvas/controlSpec';
import { answerDeviceAsk, createDeviceAskClient, createRemoteDeviceConnector, LAMP_LINK_LINE, lampIntentOf, lampPatch, remoteLeaves } from '../../src/canvas/remoteDevices';
import { parseDeviceAsk, parseDeviceAnswer, validateCommand, type RandomBytes } from '../../src/relay/protocol';
import { createFakeTransport } from '../../src/relay/transport';
import { createGuestSession, createHostSession } from '../../src/relay/session';

const flush = () => new Promise((r) => setTimeout(r, 0));
const seqRandom = (start = 0): RandomBytes => (n) => Uint8Array.from({ length: n }, (_, i) => start + i);

async function rig(opts: { link?: boolean } = {}) {
  const tr = createFakeTransport();
  const host = await createHostSession(tr, seqRandom());
  const guest = await createGuestSession(tr, host.token);
  await flush(); await guest.ping('n12345'); await flush();
  // The laptop: its WiZ lamp on its own store (a fake bridge connector).
  const laptopRuns: unknown[] = [];
  const bridge: DeviceConnector = { run: vi.fn(async (i) => { laptopRuns.push(i); return {}; }) };
  const laptop = createDeviceStore({ 'wiz-lamp-1': { cls: 'lamp', on: false, brightness: 60 }, 'speaker-spotify': { cls: 'music', on: false, brightness: 0, playing: false } }, bridge, () => {}, () => null);
  host.onCommand((cmd) => {
    if (cmd.kind !== 'deviceAsk') return;
    const ask = parseDeviceAsk(cmd.text)!;
    if (ask.sid !== host.sid) return;
    void answerDeviceAsk(ask, { get: (id) => laptop.get(id), act: (i) => laptop.act(i) }).then((r) => host.sendDeviceAnswer({ id: ask.id, ...r }));
  });
  let n = 0;
  const client = createDeviceAskClient({
    send: async (a) => {
      const sid = guest.hostSid();
      if (opts.link === false || !sid) return false;
      await guest.sendCommand({ kind: 'deviceAsk', text: JSON.stringify({ ...a, sid }) });
      return true;
    },
    newId: () => `dev${++n}xx`, timeoutMs: 200,
  });
  guest.onDeviceAnswer!((a) => { client.handleAnswer(a); });
  // The iPhone: no connector of its own for the lamp.
  const remote = new Set<string>();
  const phoneInner: DeviceConnector = { run: vi.fn(async () => ({})) };
  const said: string[] = [];
  let phone: ReturnType<typeof createDeviceStore>;
  const c = createRemoteDeviceConnector({ inner: phoneInner, isRemote: (id) => remote.has(id), ask: (id, i) => client.request(id, i), current: (id) => phone.get(id), say: (t) => { said.push(t); } });
  phone = createDeviceStore({}, c, () => {}, () => null);
  return { laptop, laptopRuns, phone, client, remote, phoneInner, said, guest };
}

describe('iPhone → laptop lamps', () => {
  it("the board's lamp state comes from the laptop, and a press there runs on the laptop's lane; the iPhone tile shows the answer", async () => {
    const r = await rig();
    const st = await r.client.request('wiz-lamp-1');
    expect(st).toMatchObject({ ok: true, state: { cls: 'lamp', on: false, brightness: 60 } });
    r.remote.add('wiz-lamp-1');
    r.phone.add('wiz-lamp-1', lampPatch(st.state!));
    await r.phone.act({ deviceId: 'wiz-lamp-1', on: true });
    expect(r.laptopRuns).toEqual([{ deviceId: 'wiz-lamp-1', on: true, brightness: 60 }]);
    expect(r.laptop.get('wiz-lamp-1')).toMatchObject({ on: true, error: '' });
    expect(r.phone.get('wiz-lamp-1')).toMatchObject({ on: true, brightness: 60, error: '', unreachable: false });
    await r.phone.act({ deviceId: 'wiz-lamp-1', brightness: 30 });
    expect(r.phone.get('wiz-lamp-1')).toMatchObject({ brightness: 30 });
    expect(r.phoneInner.run).not.toHaveBeenCalled();
  });

  it("the laptop's refusal shows on the iPhone tile", async () => {
    const r = await rig();
    r.remote.add('wiz-lamp-1');
    r.phone.add('wiz-lamp-1', { cls: 'lamp', on: false, brightness: 60 });
    await r.phone.act({ deviceId: 'wiz-lamp-1', brightness: 30 }); // the laptop's lamp is off: dimming it is refused there
    expect(r.phone.get('wiz-lamp-1')!.error).toBeTruthy();
    expect(r.laptopRuns).toEqual([]);
  });

  it('only lamps cross: a speaker or unknown device on the laptop is refused, a music intent is never sent', async () => {
    const r = await rig();
    expect(await r.client.request('speaker-spotify')).toMatchObject({ ok: false, line: NOT_CONNECTED_REFUSAL });
    expect(await r.client.request('nope')).toMatchObject({ ok: false, line: NOT_CONNECTED_REFUSAL });
    expect(lampIntentOf({ deviceId: 'x', playing: true, brightness: 0 })).toBeNull();
    expect(lampIntentOf({ deviceId: 'x', on: true, brightness: 60 }, { cls: 'lamp', on: false, brightness: 60 })).toEqual({ on: true });
    expect(parseDeviceAsk(JSON.stringify({ id: 'dev1xx', sid: 'host1234', deviceId: 'gimbal', intent: { gimbalMode: 'face' } }))).toBeNull();
    expect(parseDeviceAsk(JSON.stringify({ id: 'dev1xx', sid: 'host1234', deviceId: 'wiz-lamp-1', intent: { playing: true } }))).toBeNull();
    expect(validateCommand({ kind: 'deviceAsk', text: JSON.stringify({ id: 'dev1xx', sid: 'host1234', deviceId: 'wiz-lamp-1', intent: { brightness: 140 } }) })).toBeNull();
    expect(parseDeviceAnswer(JSON.stringify({ id: 'dev1xx', ok: true, state: { cls: 'music', on: true, brightness: 1 } }))).toBeNull();
  });

  it('an ask naming another laptop session gets no answer (the laptop ignores it)', async () => {
    const r = await rig();
    const res = await createDeviceAskClient({
      send: async (x) => { await r.guest.sendCommand({ kind: 'deviceAsk', text: JSON.stringify({ ...x, sid: 'othersess' }) }); return true; },
      newId: () => 'devzzzz', timeoutMs: 50,
    }).request('wiz-lamp-1', { on: true });
    expect(res).toMatchObject({ ok: false });
    expect(r.laptopRuns).toEqual([]);
  });

  it('no laptop link: the honest line, nothing changed', async () => {
    const r = await rig({ link: false });
    r.remote.add('wiz-lamp-1');
    r.phone.add('wiz-lamp-1', { cls: 'lamp', on: false, brightness: 60 });
    await r.phone.act({ deviceId: 'wiz-lamp-1', on: true });
    expect(r.phone.get('wiz-lamp-1')).toMatchObject({ on: false, error: LAMP_LINK_LINE });
    expect(r.said).toEqual([LAMP_LINK_LINE]);
  });

  it("remoteLeaves lists the lamp and speaker tiles, never the gimbal", () => {
    const plan = { title: 'B', kind: 'dashboard', tiles: [{ type: 'row', children: [{ type: 'lamp', deviceId: 'wiz-lamp-1', label: 'Lamp' }, { type: 'music', deviceId: 'speaker-spotify', label: 'Speaker' }, { type: 'gimbal', label: 'Stand' }] }] } as never;
    expect(remoteLeaves(plan)).toEqual([{ cls: 'lamp', deviceId: 'wiz-lamp-1' }, { cls: 'music', deviceId: 'speaker-spotify' }]);
  });
});
