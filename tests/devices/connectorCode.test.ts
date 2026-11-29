import { describe, expect, it, vi } from 'vitest';
import {
  checkConnectorCode, codeRequestsFor, createWorkerSandbox, MAX_CODE_BYTES, scriptBody, workerScript,
  type CodeSandbox, type WorkerLike,
} from '../../src/devices/connectorCode';
import { checkRequestSpec, planSpec } from '../../src/devices/connector';
import { createVmSandbox } from '../helpers/vmSandbox';
import { WIZ_CODE } from './wizSample';

const wrap = (body: string) => `export function on(intent, params) {\n${body}\n}`;
const refused = (src: string): string => {
  const r = checkConnectorCode(src);
  if (r.ok) throw new Error(`expected a refusal for: ${src}`);
  return r.error;
};

describe('checkConnectorCode: what passes', () => {
  it('the WiZ sample passes and keeps its size', () => {
    const r = checkConnectorCode(WIZ_CODE);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.code.bytes).toBe(new TextEncoder().encode(WIZ_CODE).length);
  });
  it('division, arrays, objects, ternaries, helpers and arrow constants pass', () => {
    const src = `const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
function pct(v) { return Math.round(v * 255 / 100); }
export function on(intent, params) {
  const list = [1, [2, 3]];
  const x = (params.brightness || 50) / 2;
  return { transport: 'http', port: 80, method: 'POST', path: '/api/light', body: { level: clamp(pct(x), 0, 255), list: list } };
}`;
    expect(checkConnectorCode(src)).toMatchObject({ ok: true });
  });
});

describe('checkConnectorCode: each refusal', () => {
  it('a size cap', () => {
    expect(refused(wrap(`return ${JSON.stringify('a'.repeat(MAX_CODE_BYTES))};`))).toMatch(/limit is 4096/);
  });
  it.each([
    ['import', 'import x from "y";\nexport function on() { return null; }'],
    ['dynamic import', wrap('return import("x");')],
    ['require', wrap('return require("fs");')],
    ['eval', wrap('return eval("1");')],
    ['Function', wrap('return Function("return 1")();')],
    ['fetch', wrap('fetch("http://evil.example"); return null;')],
    ['XMLHttpRequest', wrap('return XMLHttpRequest;')],
    ['WebSocket', wrap('return WebSocket;')],
    ['globalThis', wrap('return globalThis.fetch;')],
    ['window', wrap('return window;')],
    ['self', wrap('return self;')],
    ['document', wrap('return document.cookie;')],
    ['process', wrap('return process.env;')],
    ['setTimeout', wrap('setTimeout(on, 1); return null;')],
    ['setInterval', wrap('setInterval(on, 1); return null;')],
    ['importScripts', wrap('importScripts("x"); return null;')],
    ['postMessage', wrap('postMessage(1); return null;')],
    ['constructor', wrap('return on.constructor;')],
    ['prototype', wrap('Object.prototype.x = 1; return null;')],
    ['__proto__', wrap('return {}.__proto__;')],
    ['setPrototypeOf', wrap('Object.setPrototypeOf(params, null); return null;')],
    ['defineProperty', wrap('Object.defineProperty(params, "x", {}); return null;')],
    ['Reflect', wrap('return Reflect;')],
    ['Proxy', wrap('return Proxy;')],
  ])('refuses %s', (name, src) => {
    expect(refused(src)).toMatch(new RegExp(`"${name === 'dynamic import' ? 'import' : name}"`));
  });
  it.each([
    ['while (true)', wrap('while (true) {} return null;')],
    ['do … while', wrap('do {} while (1); return null;')],
    ['for (;;)', wrap('for (;;) {} return null;')],
    ['this', wrap('return this;')],
    ['new', wrap('return new Date();')],
    ['async', 'export async function on() { return null; }'],
    ['class', 'class X {}\nexport function on() { return null; }'],
  ])('refuses %s', (_name, src) => {
    expect(refused(src)).toMatch(/not allowed|only "export function on/);
  });
  it('refuses computed access, even built from pieces', () => {
    expect(refused(wrap('const k = "constr" + "uctor"; return on[k];'))).toMatch(/computed property access/);
    expect(refused(wrap('const k = "a"; const o = { [k]: 1 }; return o;'))).toMatch(/computed property access/);
    expect(refused(wrap('return params?.["x"];'))).toMatch(/computed property access/);
    expect(refused(wrap('return "constructor";'))).toMatch(/prototype or constructor/);
  });
  it('refuses what a lexer could read two ways: regex, templates, escapes, non-ASCII, HTML comments', () => {
    expect(refused(wrap('if (1) /"/; fetch(); //"\nreturn null;'))).toBeTruthy();
    expect(refused(wrap('if (params) /x/.test("x"); return null;'))).toMatch(/regular expressions/);
    expect(refused(wrap('return /x/.test("x");'))).toMatch(/regular expressions/);
    expect(refused(wrap('return `x`;'))).toMatch(/template strings/);
    expect(refused(wrap('return "\\u0066etch";'))).toMatch(/escape/);
    expect(refused(wrap('return f\\u0065tch;'))).toMatch(/not allowed outside a string/);
    expect(refused(wrap('const ｆ = 1; return null;'))).toMatch(/ASCII/);
    expect(refused(wrap('return 1; <!-- x'))).toMatch(/HTML comment/);
    expect(refused(wrap('return "x'))).toMatch(/string/);
    expect(refused('export function on() { return null; /* x')).toMatch(/comment is never closed/);
  });
  it('refuses code that does something when it loads, or exports anything but on()', () => {
    expect(refused('const x = 1;\nx = 2;\nexport function on() { return null; }')).toMatch(/top level/);
    expect(refused('function f() {}\nf();\nexport function on() { return null; }')).toMatch(/top level/);
    expect(refused('const x = Math.max(1, 2);\nexport function on() { return null; }')).toMatch(/called at the top level/);
    expect(refused('export function off() { return null; }')).toMatch(/only on\(\) is used/);
    expect(refused('function on() { return null; }')).toMatch(/no "export function on/);
    expect(refused(wrap('return null; }}{'))).toMatch(/brackets/);
    expect(refused('export function* on() { return null; }')).toMatch(/only "export function on/);
    expect(refused('function* g() {}\nexport function on() { return null; }')).toMatch(/generators/);
  });
  it('refuses no code at all', () => {
    expect(refused('')).toMatch(/no code/);
    expect(checkConnectorCode(42).ok).toBe(false);
  });
});

describe('scriptBody', () => {
  it('blanks the one export keyword in place, not a mention in a comment', () => {
    const src = '// export function on is below\nexport function on() { return null; }';
    const body = scriptBody(src);
    expect(body.length).toBe(src.length);
    expect(body).toContain('// export function on is below');
    expect(body).not.toMatch(/^export/m);
  });
});

describe('the vm sandbox (the test stand-in for the worker)', () => {
  it('runs the handler and returns JSON', async () => {
    const box = createVmSandbox();
    const r = await box.call(WIZ_CODE, 'brightness', { brightness: 60 });
    expect(r).toEqual({ ok: true, json: JSON.stringify({ transport: 'udp', port: 38899, payload: { method: 'setPilot', params: { dimming: 60 } } }) });
  });
  it('has no network, no process, no timers, no code generation', async () => {
    const box = createVmSandbox();
    const probe = 'export function on() { return [typeof fetch, typeof XMLHttpRequest, typeof WebSocket, typeof process, typeof setTimeout, typeof require]; }';
    const r = await box.call(probe, 'on', {});
    expect(r.ok && JSON.parse(r.json)).toEqual(['undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'undefined']);
    const gen = await box.call('export function on() { return (function(){}).constructor("return 1")(); }', 'on', {});
    expect(gen.ok).toBe(false);
  });
  it('stops a handler that runs too long', async () => {
    const box = createVmSandbox(50);
    const t0 = Date.now();
    const r = await box.call('export function on() { for (;;) {} }', 'on', {});
    expect(r).toMatchObject({ ok: false, timedOut: true });
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});

/** A fake Worker: it runs nothing; the test plays the worker's side. */
function fakeWorkers() {
  const made: Array<WorkerLike & { script: string; posted: unknown[]; terminated: boolean }> = [];
  const makeWorker = (script: string) => {
    const w = { script, posted: [] as unknown[], terminated: false, onmessage: null, onerror: null,
      postMessage(m: unknown) { w.posted.push(m); }, terminate() { w.terminated = true; } } as WorkerLike & { script: string; posted: unknown[]; terminated: boolean };
    made.push(w);
    return w;
  };
  return { made, makeWorker };
}

describe('the worker sandbox', () => {
  it('returns null where there is no Worker (nothing runs)', () => {
    const had = (globalThis as { Worker?: unknown }).Worker;
    delete (globalThis as { Worker?: unknown }).Worker;
    try { expect(createWorkerSandbox()).toBeNull(); } finally { if (had) (globalThis as { Worker?: unknown }).Worker = had; }
  });
  it('the worker script seals the network, timers and code generation BEFORE the code, and posts boot first', () => {
    const s = workerScript(WIZ_CODE);
    const codeAt = s.indexOf('const PORT = 38899');
    for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'importScripts', 'setTimeout', 'setInterval', 'eval', 'Function']) {
      expect(s.indexOf(`"${name}"`)).toBeGreaterThan(-1);
      expect(s.indexOf(`"${name}"`)).toBeLessThan(codeAt);
    }
    expect(s.startsWith('"use strict";')).toBe(true);
    expect(s.indexOf("post({ t: 'boot' })")).toBeLessThan(codeAt);
    expect(s).not.toMatch(/^export /m);
    // The function constructors are sealed from real functions BEFORE the
    // global name Function is replaced (a browser run caught the other order).
    expect(s.indexOf('Object.getPrototypeOf(function () {})')).toBeGreaterThan(-1);
    expect(s.indexOf('Object.getPrototypeOf(function () {})')).toBeLessThan(s.indexOf('var names'));
    expect(s).not.toMatch(/\bFunction\.prototype\b/);
  });
  it('a reply is taken once the worker answers, and the worker is terminated', async () => {
    const { made, makeWorker } = fakeWorkers();
    const box = createWorkerSandbox({ makeWorker })!;
    const p = box.call(WIZ_CODE, 'on', {});
    const w = made[0];
    expect(w.posted).toEqual([{ intent: 'on', params: '{}' }]);
    w.onmessage!({ data: { t: 'boot' } });
    w.onmessage!({ data: { t: 'result', json: '{"x":1}' } });
    expect(await p).toEqual({ ok: true, json: '{"x":1}' });
    expect(w.terminated).toBe(true);
  });
  it('a call that overruns is stopped: the worker is terminated and the call says why', async () => {
    vi.useFakeTimers();
    try {
      const { made, makeWorker } = fakeWorkers();
      const box = createWorkerSandbox({ makeWorker, timeoutMs: 200 })!;
      const p = box.call(WIZ_CODE, 'on', {});
      made[0].onmessage!({ data: { t: 'boot' } });
      vi.advanceTimersByTime(201);
      expect(await p).toMatchObject({ ok: false, timedOut: true, error: expect.stringMatching(/200 ms/) });
      expect(made[0].terminated).toBe(true);
    } finally { vi.useRealTimers(); }
  });
  it('a worker that never starts, or fails to load, is terminated too', async () => {
    vi.useFakeTimers();
    try {
      const { made, makeWorker } = fakeWorkers();
      const box = createWorkerSandbox({ makeWorker, bootMs: 100 })!;
      const p = box.call(WIZ_CODE, 'on', {});
      vi.advanceTimersByTime(101);
      expect(await p).toMatchObject({ ok: false, error: 'the sandbox did not start' });
      const p2 = box.call(WIZ_CODE, 'on', {});
      made[1].onerror!({ message: 'SyntaxError: x' });
      expect(await p2).toMatchObject({ ok: false, error: expect.stringMatching(/failed to load/) });
      expect(made.every((w) => w.terminated)).toBe(true);
    } finally { vi.useRealTimers(); }
  });
});

describe('codeRequestsFor: only checked requests come out', () => {
  const box = createVmSandbox();
  it('the WiZ code turns {on, brightness 60} into two checked UDP 38899 requests', async () => {
    const r = await codeRequestsFor(box, { source: WIZ_CODE, bytes: 1 }, { deviceId: 'wiz-lamp-1', on: true, brightness: 60 });
    expect(r).toEqual({ ok: true, requests: [
      { transport: 'udp', port: 38899, payload: { method: 'setPilot', params: { state: true } } },
      { transport: 'udp', port: 38899, payload: { method: 'setPilot', params: { dimming: 60 } } },
    ] });
  });
  it.each([
    ['a public address', "return { transport: 'http', port: 80, method: 'GET', path: 'http://8.8.8.8/on' };", /not allowed/],
    ['its own host', "return { transport: 'udp', port: 38899, host: '8.8.8.8', payload: { method: 'setPilot' } };", /named its own address/],
    ['an odd port', "return { transport: 'udp', port: 22, payload: { x: 1 } };", /UDP port 22/],
    ['another transport', "return { transport: 'tcp', port: 22, payload: {} };", /TCP port 22/],
    ['a placeholder', "return { transport: 'udp', port: 38899, payload: { method: '{{m}}' } };", /not allowed/],
    ['nothing', 'return null;', /no request for "on"/],
    ['too many requests', "const r = { transport: 'udp', port: 38899, payload: { method: 'setPilot', params: { state: true } } }; return [r, r, r, r, r];", /more than 4/],
  ])('refuses %s', async (_n, body, why) => {
    const r = await codeRequestsFor(box, { source: wrap(body), bytes: 1 }, { deviceId: 'wiz-lamp-1', on: true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(why);
  });
  it('code that fails its check is never handed to the sandbox', async () => {
    const spy: CodeSandbox = { kind: 'spy', call: vi.fn(async () => ({ ok: true as const, json: 'null' })) };
    const r = await codeRequestsFor(spy, { source: wrap('return fetch("x");'), bytes: 1 }, { deviceId: 'wiz-lamp-1', on: true });
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/failed its check/) });
    expect(spy.call).not.toHaveBeenCalled();
  });
  it('a request from code is planned only to a private Wi-Fi address', () => {
    const spec = checkRequestSpec({ transport: 'udp', port: 38899, payload: { method: 'setPilot', params: { state: true } } })!;
    expect(planSpec(spec, '192.168.1.40').ok).toBe(true);
    expect(planSpec(spec, '8.8.8.8').ok).toBe(false);
    expect(planSpec({ transport: 'udp', port: 22, payload: {} }, '192.168.1.40').ok).toBe(false);
  });
});
