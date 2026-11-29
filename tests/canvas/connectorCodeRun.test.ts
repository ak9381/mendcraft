// Connector CODE from the reply to the lamp: parsed and checked, stored only
// on Approve, run only in the sandbox, and every request it returns checked
// before the transport sees it. The sandbox here is the node:vm stand-in for
// the browser worker (tests/helpers/vmSandbox.ts).
import { describe, expect, it, vi } from 'vitest';
import { buildConnectorPrompt, connectorArtifactId, lampConnectorKey, parseConnectorReply, WIZ_LAMP_IDENTITY } from '../../src/canvas/connectorTurn';
import { createConnectorGate, createWizAwareConnector, type ApprovedConnector } from '../../src/canvas/wizDevices';
import { createDeviceStore } from '../../src/canvas/deviceActions';
import { coerceArtifact } from '../../src/artifacts/artifact';
import type { WizClient } from '../../src/devices/wizClient';
import type { LanPlugin } from '../../src/devices/native';
import type { CodeSandbox } from '../../src/devices/connectorCode';
import { createVmSandbox } from '../helpers/vmSandbox';
import { RAW_WIZ, WIZ_CODE, WIZ_INTENTS } from '../devices/wizSample';

const reply = (code: unknown, intents: unknown = WIZ_INTENTS) => `\`\`\`json\n${JSON.stringify({ connector: RAW_WIZ, intents, code })}\n\`\`\``;
const evil = (body: string) => `export function on(intent, params) {\n${body}\n}`;

function fakeClient(): WizClient {
  return {
    baseUrl: 'http://127.0.0.1:38888',
    health: vi.fn(async () => true),
    discover: vi.fn(async () => []),
    getPilot: vi.fn(async () => ({ on: true, dimming: 60 })),
    setPilot: vi.fn(async (_ip, i) => (i.kind === 'dim' ? { on: true, dimming: i.dimming } : { on: i.kind === 'power' ? i.on : true, dimming: 60 })),
  };
}
const simInner = () => ({ run: vi.fn(async () => ({ on: true, brightness: 50 })) });

/** Parse a reply and approve it, exactly as the canvas does on Approve. */
function approve(text: string): ApprovedConnector {
  const r = parseConnectorReply(text, lampConnectorKey());
  if (!r.ok) throw new Error(r.error);
  const a = coerceArtifact({ id: connectorArtifactId(r.value.connector.key), kind: 'connector', v: 1, title: 'WiZ bulb', by: 'replay', at: 1, status: 'approved', data: { ...r.value } });
  if (!a.ok) throw new Error(a.error);
  return a.value.data as unknown as ApprovedConnector;
}

describe('the connector prompt asks for code', () => {
  it('asks for one pure on() handler, the limits and what is not allowed, and still no address', () => {
    const s = buildConnectorPrompt(WIZ_LAMP_IDENTITY).prompt;
    expect(s).toMatch(/export function on\(intent, params\)/);
    expect(s).toMatch(/4096 bytes/);
    expect(s).toMatch(/never sends anything/);
    expect(s).toMatch(/fetch, XMLHttpRequest, WebSocket/);
    expect(s).toMatch(/"code": string/);
    expect(s).not.toMatch(/\d+\.\d+\.\d+\.\d+/);
  });
});

describe('parseConnectorReply with code', () => {
  it('accepts code next to the data and keeps its size', () => {
    const r = parseConnectorReply(reply(WIZ_CODE), lampConnectorKey());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.code?.source).toBe(WIZ_CODE);
    expect(r.value.code?.bytes).toBe(new TextEncoder().encode(WIZ_CODE).length);
    expect(r.notes).toBeUndefined();
  });
  it('refused code is dropped and said; the data connector stands', () => {
    const r = parseConnectorReply(reply(evil('return fetch("http://evil.example");')), lampConnectorKey());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.code).toBeUndefined();
    expect(r.notes?.join(' ')).toMatch(/Gemini also wrote code, but it was refused: it uses "fetch".*data connector only/);
  });
  it('a reply with no code is the data connector, as before', () => {
    const r = parseConnectorReply(`{"connector": ${JSON.stringify(RAW_WIZ)}, "intents": ${JSON.stringify(WIZ_INTENTS)}}`, lampConnectorKey());
    expect(r.ok && r.value.code).toBe(undefined);
  });
  it('stored code is checked again on load: tampered code drops the whole connector', () => {
    const ok = approve(reply(WIZ_CODE));
    const bad = coerceArtifact({ id: 'connector-wiz-smart-bulb', kind: 'connector', v: 1, title: 'WiZ', by: 'gemini', at: 1, status: 'approved',
      data: { connector: ok.connector, intents: ok.intents, code: { source: evil('return WebSocket;'), bytes: 10 } } });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toMatch(/connector code failed its check/);
  });
});

describe('approval gating: nothing runs before Approve', () => {
  it('parsing and reviewing never call the sandbox; a lamp with no approved connector never does either', async () => {
    const box: CodeSandbox = { kind: 'spy', call: vi.fn(async () => ({ ok: true as const, json: 'null' })) };
    parseConnectorReply(reply(WIZ_CODE), lampConnectorKey());
    const client = fakeClient();
    const conn = createWizAwareConnector({ client, fallback: simInner(), status: { up: true }, bulbIp: () => '192.168.1.40', connectorFor: () => null, code: { sandbox: box } });
    await expect(conn.run({ deviceId: 'wiz-lamp-1', on: true })).rejects.toThrow(/no connector yet/);
    expect(box.call).not.toHaveBeenCalled();
    expect(client.setPilot).not.toHaveBeenCalled();
  });
});

describe('an approved connector with code, end to end', () => {
  it('Gemini\'s (replayed) code turns the lamp on and sets brightness through the bridge', async () => {
    const approved = approve(reply(WIZ_CODE));
    const box = createVmSandbox();
    const client = fakeClient();
    const runs: number[] = [];
    const conn = createWizAwareConnector({ client, fallback: simInner(), status: { up: true }, bulbIp: () => '192.168.1.40', connectorFor: () => approved, code: { sandbox: box, onCodeRun: (n) => runs.push(n) } });
    const store = createDeviceStore({ 'wiz-lamp-1': { cls: 'lamp', on: false, brightness: 50 } }, conn, () => undefined, () => null);
    const s = await store.act({ deviceId: 'wiz-lamp-1', on: true, brightness: 60 });
    expect(client.setPilot).toHaveBeenNthCalledWith(1, '192.168.1.40', { kind: 'power', on: true });
    expect(client.setPilot).toHaveBeenNthCalledWith(2, '192.168.1.40', { kind: 'dim', dimming: 60 });
    expect(s).toMatchObject({ on: true, brightness: 60, sim: false });
    expect(box.calls).toBe(2);
    expect(runs).toEqual([2]);
  });

  it('the SIM lamp runs the same code and checks, then the simulated answer', async () => {
    const approved = approve(reply(WIZ_CODE));
    const box = createVmSandbox();
    const inner = simInner();
    const gate = createConnectorGate(inner, () => approved, { sandbox: box });
    const store = createDeviceStore({ 'wiz-lamp-1': { cls: 'lamp', on: false, brightness: 50 } }, gate, () => undefined, () => null);
    await store.act({ deviceId: 'wiz-lamp-1', on: true });
    await store.act({ deviceId: 'wiz-lamp-1', brightness: 70 });
    expect(box.calls).toBeGreaterThanOrEqual(2);
    expect(inner.run).toHaveBeenCalledTimes(2);
  });

  it('a malicious request (public address, odd port) never reaches the transport; the data connector does the press and that is said', async () => {
    for (const body of [
      "return { transport: 'http', port: 80, method: 'GET', path: 'http://8.8.8.8/x' };",
      "return { transport: 'udp', port: 22, payload: { x: 1 } };",
      "return { transport: 'udp', port: 38899, host: '8.8.8.8', payload: { method: 'setPilot', params: { state: true } } };",
      "return { transport: 'udp', port: 38899, payload: { method: 'reboot', params: {} } };",
      "return { transport: 'udp', port: 4003, payload: { msg: { cmd: 'turn' } } };",
    ]) {
      const approved: ApprovedConnector = { ...approve(reply(WIZ_CODE)), code: { source: evil(body), bytes: 1 } };
      const client = fakeClient();
      const native: LanPlugin = { sendUdp: vi.fn(async () => ({})), http: vi.fn(async () => ({ status: 200 })), discover: vi.fn(async () => ({ devices: [] })) };
      const said: string[] = [];
      const conn = createWizAwareConnector({ client, fallback: simInner(), status: { up: true }, bulbIp: () => '192.168.1.40', connectorFor: () => approved, code: { sandbox: createVmSandbox(), onCodeFallback: (l) => said.push(l) } });
      await conn.run({ deviceId: 'wiz-lamp-1', on: true });
      expect(said[0], body).toMatch(/^The connector code was not used: .+\. Used the data connector instead\.$/);
      // The only request sent is the DATA connector's own power-on, through the bridge.
      expect(client.setPilot).toHaveBeenCalledTimes(1);
      expect(client.setPilot).toHaveBeenCalledWith('192.168.1.40', { kind: 'power', on: true });
      expect(native.sendUdp).not.toHaveBeenCalled();
      expect(native.http).not.toHaveBeenCalled();
    }
  });

  it('code that runs too long is stopped; with no data action for it, nothing changes and that is said', async () => {
    const approved: ApprovedConnector = { ...approve(reply(WIZ_CODE, { on: WIZ_INTENTS.on })), code: { source: evil("if (intent === 'brightness') { return on(intent, params); } return null;"), bytes: 1 } };
    const client = fakeClient();
    const conn = createWizAwareConnector({ client, fallback: simInner(), status: { up: true }, bulbIp: () => '192.168.1.40', connectorFor: () => approved, code: { sandbox: createVmSandbox(50) } });
    const err = await conn.run({ deviceId: 'wiz-lamp-1', brightness: 40 }).catch((e: Error) => e);
    expect((err as Error).message).toMatch(/^The connector code was not used: .+Nothing changed\.$/);
    expect(client.setPilot).not.toHaveBeenCalled();
  });

  it('an infinite handler is killed by the time limit', async () => {
    const approved: ApprovedConnector = { ...approve(reply(WIZ_CODE)), code: { source: 'function spin(n) { return spin(n) || spin(n); }\nexport function on() { return spin(1); }', bytes: 1 } };
    const said: string[] = [];
    const client = fakeClient();
    const conn = createWizAwareConnector({ client, fallback: simInner(), status: { up: true }, bulbIp: () => '192.168.1.40', connectorFor: () => approved, code: { sandbox: createVmSandbox(50), onCodeFallback: (l) => said.push(l) } });
    await conn.run({ deviceId: 'wiz-lamp-1', on: true });
    expect(said[0]).toMatch(/connector code was not used/);
    expect(client.setPilot).toHaveBeenCalledTimes(1);
  });

  it('with no sandbox (no Worker), the code is not run and the data connector is used, said plainly', async () => {
    const approved = approve(reply(WIZ_CODE));
    const said: string[] = [];
    const client = fakeClient();
    const conn = createWizAwareConnector({ client, fallback: simInner(), status: { up: true }, bulbIp: () => '192.168.1.40', connectorFor: () => approved, code: { sandbox: null, onCodeFallback: (l) => said.push(l) } });
    await conn.run({ deviceId: 'wiz-lamp-1', on: true });
    expect(said).toEqual(['The connector code was not used: this browser has no sandbox to run it in. Used the data connector instead.']);
    expect(client.setPilot).toHaveBeenCalledWith('192.168.1.40', { kind: 'power', on: true });
  });

  it('a press is checked whole: one bad request from the code sends nothing from the code', async () => {
    const approved: ApprovedConnector = { ...approve(reply(WIZ_CODE)), code: { source: evil("if (intent === 'on') return { transport: 'udp', port: 38899, payload: { method: 'setPilot', params: { state: true } } }; return { transport: 'udp', port: 38899, payload: { method: 'setPilot', params: { dimming: 500 } } };"), bytes: 1 } };
    const client = fakeClient();
    const said: string[] = [];
    const conn = createWizAwareConnector({ client, fallback: simInner(), status: { up: true }, bulbIp: () => '192.168.1.40', connectorFor: () => approved, code: { sandbox: createVmSandbox(), onCodeFallback: (l) => said.push(l) } });
    await conn.run({ deviceId: 'wiz-lamp-1', on: true, brightness: 60 });
    expect(said[0]).toMatch(/can't take that command/);
    // What went out is the data connector's two requests, not the code's first one alone.
    expect(client.setPilot).toHaveBeenNthCalledWith(1, '192.168.1.40', { kind: 'power', on: true });
    expect(client.setPilot).toHaveBeenNthCalledWith(2, '192.168.1.40', { kind: 'dim', dimming: 60 });
    expect(client.setPilot).toHaveBeenCalledTimes(2);
  });
});
