// CONNECTOR CODE: Gemini may write a small JavaScript module next to the
// connector data. It exposes ONE pure handler,
//
//   export function on(intent, params) { return { transport: 'udp', port: 38899, payload: {…} }; }
//
// that turns a canvas request ("on", "brightness" with params.brightness, …)
// into transport REQUESTS. The code never performs I/O itself. Layers, each
// enough on its own to stop the next one from mattering:
//
//   1. checkConnectorCode: a size cap and a conservative lexer (no parser
//      ships in this app). It refuses anything it cannot read exactly the way
//      a JS engine would (regex literals, template strings, escapes, non-ASCII)
//      and every name that reaches I/O, timers, globals, eval or prototypes.
//   2. A sandbox (CodeSandbox): in the browser a dedicated Web Worker made from
//      a Blob, with every network, timer and messaging global replaced by a
//      thrower before the code is evaluated, Function/eval disabled, a hard
//      timeout that terminates the worker, and only a JSON string coming back.
//      Tests use an equivalent node:vm context (tests/helpers/vmSandbox.ts).
//   3. codeRequestsFor: every request the code returns is checked by
//      connector.ts (checkRequestSpec / planSpec: the same allow-list a data
//      action passes) and then by connectorTransport.ts checkPlanned before
//      anything is sent. Nothing the code returns can skip those checks.
//
// Nothing here runs before she approves the connector (the review shows the
// source); see wizDevices.ts for where an approved connector's code runs.
import type { DeviceIntent } from '../canvas/deviceActions';
import { checkRequestSpec, type RequestSpec } from './connector';
import { intentSteps, type IntentKey } from './intentMap';

/** Largest connector code accepted, in UTF-8 bytes. */
export const MAX_CODE_BYTES = 4096;
/** Hard limit for one handler call (the code's own load included). */
export const CODE_CALL_MS = 200;
/** How long a new worker may take to start, before the call's clock runs. */
export const CODE_BOOT_MS = 2000;
/** At most this many requests from one press. */
export const MAX_CODE_REQUESTS = 4;
/** Largest JSON reply a handler call may return. */
export const MAX_CODE_REPLY = 8192;

/** Approved connector code, as stored next to the connector data. */
export interface ConnectorCode { source: string; bytes: number }

export type CodeCheck = { ok: true; code: ConnectorCode } | { ok: false; error: string };

/** Names that reach I/O, timers, the global object, code generation, other
 *  threads, or prototypes. Refused anywhere: as a name, after a dot, as a key. */
export const BLOCKED_NAMES: readonly string[] = [
  'import', 'require', 'module', 'exports', 'eval', 'Function', 'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource',
  'WebTransport', 'RTCPeerConnection', 'globalThis', 'window', 'self', 'global', 'document', 'process', 'Deno', 'Bun',
  'setTimeout', 'setInterval', 'setImmediate', 'queueMicrotask', 'requestAnimationFrame', 'requestIdleCallback',
  'importScripts', 'postMessage', 'onmessage', 'onerror', 'addEventListener', 'removeEventListener', 'dispatchEvent',
  'close', 'Worker', 'SharedWorker', 'navigator', 'location', 'indexedDB', 'caches', 'localStorage', 'sessionStorage',
  'BroadcastChannel', 'MessageChannel', 'Atomics', 'SharedArrayBuffer', 'WebAssembly', 'Reflect', 'Proxy', 'Symbol',
  'Promise', 'constructor', 'prototype', '__proto__', '__defineGetter__', '__defineSetter__', '__lookupGetter__',
  '__lookupSetter__', 'defineProperty', 'defineProperties', 'setPrototypeOf', 'getPrototypeOf',
  'getOwnPropertyDescriptor', 'getOwnPropertyDescriptors', 'getOwnPropertyNames', 'callee', 'caller',
];
/** Keywords connector code has no use for: loops (a handler maps a request,
 *  it never waits), classes, `this`, async, modules other than `export function`. */
const BLOCKED_KEYWORDS: readonly string[] = [
  'while', 'do', 'for', 'class', 'extends', 'super', 'this', 'arguments', 'new', 'delete', 'with', 'debugger',
  'async', 'await', 'yield', 'get', 'set', 'static',
];
/** Words a string may not hold (they only matter through computed access,
 *  which is refused too). */
const BLOCKED_IN_STRINGS = /constructor|prototype|__proto__|__define|__lookup/;
const KEYWORDS = new Set([
  'break', 'case', 'catch', 'const', 'continue', 'default', 'else', 'export', 'finally', 'function', 'if', 'in',
  'instanceof', 'let', 'return', 'switch', 'throw', 'try', 'typeof', 'var', 'void', 'of',
  ...BLOCKED_KEYWORDS, 'import',
]);
const VALUE_WORDS = new Set(['true', 'false', 'null', 'undefined', 'NaN', 'Infinity']);
const PUNCT = [
  '>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=',
  '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '**', '<<', '>>', '&=', '|=', '^=',
  '{', '}', '(', ')', '[', ']', ';', ',', '<', '>', '+', '-', '*', '/', '%', '&', '|', '^', '!', '~', '?', ':', '=', '.',
];
/** After these, `[` starts an array literal, never a computed access. */
const ARRAY_AFTER = new Set([
  '(', '[', '=', ':', '?', '=>', '...', '&&', '||', '??', '!', '+', '-', '*', '%', '<', '>', '<=', '>=', '==', '===', '!=', '!==',
  '&', '|', '^', '~', '+=', '-=', '*=', '%=', '&&=', '||=', '??=',
]);
const CONTROL_PARENS = new Set(['if', 'switch', 'catch', 'while', 'for', 'with']);

type Tok = { t: 'id' | 'num' | 'str' | 'punct'; v: string; at: number };

function lex(src: string): { ok: true; toks: Tok[] } | { ok: false; error: string } {
  const toks: Tok[] = [];
  const bad = (error: string) => ({ ok: false as const, error });
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue; }
    if (src.startsWith('//', i)) { const e = src.indexOf('\n', i); i = e < 0 ? src.length : e; continue; }
    if (src.startsWith('/*', i)) { const e = src.indexOf('*/', i + 2); if (e < 0) return bad('a comment is never closed'); i = e + 2; continue; }
    if (ch === '"' || ch === "'") {
      let j = i + 1; let val = '';
      for (;;) {
        if (j >= src.length) return bad('a string is never closed');
        const c = src[j];
        if (c === ch) break;
        if (c === '\n' || c === '\r' || c === ' ' || c === ' ' || c.charCodeAt(0) < 0x20) return bad('a string runs past its line');
        if (c === '\\') {
          const n = src[j + 1];
          if (!n || !'\\\'"ntr'.includes(n)) return bad('a string uses an escape that is not allowed (only \\n \\t \\r \\\\ \\\' \\")');
          val += n; j += 2; continue;
        }
        val += c; j++;
      }
      if (BLOCKED_IN_STRINGS.test(val)) return bad('a string names a prototype or constructor');
      toks.push({ t: 'str', v: val, at: i }); i = j + 1; continue;
    }
    const code = ch.charCodeAt(0);
    if (code > 0x7e || code < 0x20) return bad('it has a character outside plain ASCII outside a string');
    if (/[A-Za-z_$]/.test(ch)) {
      const m = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(src.slice(i))!;
      toks.push({ t: 'id', v: m[0], at: i }); i += m[0].length; continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^(0[xX][0-9a-fA-F]+|(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?)/.exec(src.slice(i))!;
      const next = src[i + m[0].length] ?? '';
      if (/[A-Za-z0-9_$.]/.test(next)) return bad('a number is written in a way that is not allowed');
      toks.push({ t: 'num', v: m[0], at: i }); i += m[0].length; continue;
    }
    if (ch === '`') return bad('template strings are not allowed');
    if (ch === '\\' || ch === '#' || ch === '@') return bad(`"${ch}" is not allowed outside a string`);
    const p = PUNCT.find((x) => src.startsWith(x, i));
    if (!p) return bad(`"${ch}" is not allowed`);
    toks.push({ t: 'punct', v: p, at: i }); i += p.length;
  }
  return { ok: true, toks };
}

/** Check connector code before it is shown for review or run. Pure. */
export function checkConnectorCode(source: unknown): CodeCheck {
  const bad = (error: string): CodeCheck => ({ ok: false, error });
  if (typeof source !== 'string' || !source.trim()) return bad('there is no code');
  const bytes = new TextEncoder().encode(source).length;
  if (bytes > MAX_CODE_BYTES) return bad(`it is ${bytes} bytes; the limit is ${MAX_CODE_BYTES}`);
  if (source.includes('<!--') || source.includes('-->')) return bad('it holds an HTML comment marker');
  const lexed = lex(source);
  if (!lexed.ok) return lexed;
  const toks = lexed.toks;
  const stack: Array<{ ch: string; control: boolean }> = [];
  const close: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  let lastClosedControl = false;
  let exportsOn = false;
  for (let k = 0; k < toks.length; k++) {
    const tk = toks[k];
    const prev = toks[k - 1];
    const next = toks[k + 1];
    const depth = stack.length;
    if (tk.t === 'id') {
      if (BLOCKED_NAMES.includes(tk.v)) return bad(`it uses "${tk.v}", which is not allowed`);
      if (BLOCKED_KEYWORDS.includes(tk.v)) return bad(`it uses "${tk.v}", which is not allowed (no loops, classes, this, new or async)`);
      if (tk.v === 'export') {
        if (depth !== 0 || next?.v !== 'function' || toks[k + 2]?.t !== 'id') return bad('only "export function on(…)" may be exported');
        if (toks[k + 2].v !== 'on') return bad(`it exports "${toks[k + 2].v}"; only on() is used`);
        if (exportsOn) return bad('it exports on() twice');
        exportsOn = true;
      }
      if (tk.v === 'function' && next?.v === '*') return bad('generators are not allowed');
      if (depth === 0 && !['export', 'function', 'const', 'let', 'var'].includes(tk.v) && (!prev || [';', '}'].includes(prev.v))) {
        // A new top-level statement that is not a declaration (a call, an
        // assignment): code does nothing when it loads.
        return bad('only function and constant declarations may stand at the top level');
      }
    }
    if (tk.t === 'punct') {
      const v = tk.v;
      if (v === '/' || v === '/=') {
        const ok = prev && ((prev.t === 'id' && (!KEYWORDS.has(prev.v) || VALUE_WORDS.has(prev.v))) || prev.t === 'num' || prev.t === 'str' || prev.v === ']' || (prev.v === ')' && !lastClosedControl));
        if (!ok) return bad('regular expressions are not allowed');
      }
      if (v === '[') {
        const arrayOk = prev && ((prev.t === 'punct' && (ARRAY_AFTER.has(prev.v) || (prev.v === ',' && stack.length && stack[stack.length - 1].ch !== '{'))) || (prev.t === 'id' && prev.v === 'return'));
        if (!arrayOk) return bad('computed property access (x[…]) is not allowed; use x.name');
      }
      if (v === '?.' && next?.v === '[') return bad('computed property access (x[…]) is not allowed; use x.name');
      // At the top level a "(" opens a declaration's params or an arrow's,
      // never a call: the code does nothing when it loads.
      if (depth === 0 && v === '(') {
        const params = (prev?.t === 'id' && toks[k - 2]?.v === 'function') || (prev?.t === 'punct' && ['=', ','].includes(prev.v));
        if (!params) return bad('nothing may be called at the top level');
      }
      if (depth === 0 && !prev && tk.t === 'punct') return bad('only function and constant declarations may stand at the top level');
      if (v === '(' || v === '[' || v === '{') stack.push({ ch: v, control: v === '(' && prev?.t === 'id' && CONTROL_PARENS.has(prev.v) });
      else if (v === ')' || v === ']' || v === '}') {
        const top = stack.pop();
        if (!top || top.ch !== close[v]) return bad('its brackets do not match');
        lastClosedControl = top.control;
        continue;
      }
    }
    lastClosedControl = false;
  }
  if (stack.length) return bad('its brackets do not match');
  if (!exportsOn) return bad('it has no "export function on(intent, params)"');
  return { ok: true, code: { source, bytes } };
}

/** The checked module as a classic script: the one `export` keyword blanked
 *  in place (positions kept), so `on` becomes a top-level function. */
export function scriptBody(source: string): string {
  const lexed = lex(source);
  const at = lexed.ok ? lexed.toks.find((t) => t.t === 'id' && t.v === 'export')?.at : undefined;
  return at === undefined ? source : `${source.slice(0, at)}      ${source.slice(at + 6)}`;
}

// ---- the sandbox ----------------------------------------------------------

export type SandboxResult = { ok: true; json: string } | { ok: false; error: string; timedOut?: boolean };

/** Runs checked connector code, one handler call at a time, isolated. */
export interface CodeSandbox {
  readonly kind: 'worker' | 'vm' | string;
  call(source: string, intent: IntentKey, params: Record<string, number>): Promise<SandboxResult>;
}

/** Globals the worker replaces with a thrower before the code is evaluated. */
export const WORKER_BLOCKED_GLOBALS: readonly string[] = [
  'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport', 'importScripts', 'Worker', 'SharedWorker',
  'BroadcastChannel', 'MessageChannel', 'indexedDB', 'caches', 'setTimeout', 'setInterval', 'queueMicrotask',
  'requestAnimationFrame', 'close', 'postMessage', 'navigator', 'location', 'eval', 'Function', 'WebAssembly',
  'Atomics', 'SharedArrayBuffer',
];

/** The whole worker script: a boot that seals the worker, then the code. The
 *  boot posts {t:'boot'} before the code loads (the call's clock starts then)
 *  and answers ONE message {intent, params(JSON)} with {t:'result', json} or
 *  {t:'error', error}. "use strict" covers the code too. */
export function workerScript(source: string): string {
  const boot = `"use strict";
(function () {
  var post = self.postMessage.bind(self);
  var listen = self.addEventListener.bind(self);
  var stringify = JSON.stringify, parse = JSON.parse, Str = String;
  var blocked = function (n) { return function () { throw new Error(n + ' is blocked in the connector sandbox'); }; };
  // Every function kind's constructor first (taken from real functions, not
  // the global names, which are replaced next): no code from strings.
  var protos = [Object.getPrototypeOf(function () {}), Object.getPrototypeOf(function* () {}), Object.getPrototypeOf(async function () {}), Object.getPrototypeOf(async function* () {})];
  for (var j = 0; j < protos.length; j++) Object.defineProperty(protos[j], 'constructor', { value: blocked('Function'), writable: false, configurable: false });
  var names = ${JSON.stringify(WORKER_BLOCKED_GLOBALS)};
  for (var i = 0; i < names.length; i++) {
    Object.defineProperty(self, names[i], { value: blocked(names[i]), writable: false, configurable: false, enumerable: false });
  }
  var done = false;
  listen('message', function (e) {
    if (done) return; done = true;
    var out;
    try {
      var d = e.data || {};
      if (typeof on !== 'function') throw new Error('the code has no on() handler');
      var r = on(Str(d.intent), parse(Str(d.params)));
      var s = stringify(r === undefined ? null : r);
      if (typeof s !== 'string') s = 'null';
      if (s.length > ${MAX_CODE_REPLY}) throw new Error('the code returned too much');
      out = { t: 'result', json: s };
    } catch (err) { out = { t: 'error', error: Str(err && err.message || err).slice(0, 200) }; }
    post(out);
  });
  post({ t: 'boot' });
})();
`;
  return `${boot}${scriptBody(source)}\n`;
}

/** The part of a Worker the sandbox uses (a fake in tests). */
export interface WorkerLike {
  postMessage(m: unknown): void;
  terminate(): void;
  onmessage: ((e: { data: unknown }) => void) | null;
  onerror: ((e: { message?: string; preventDefault?: () => void }) => void) | null;
}

export interface WorkerSandboxOptions {
  /** Make a worker running `script` (default: a Blob URL Worker). */
  makeWorker?: (script: string) => WorkerLike;
  timeoutMs?: number;
  bootMs?: number;
}

function blobWorker(script: string): WorkerLike {
  const url = URL.createObjectURL(new Blob([script], { type: 'text/javascript' }));
  const w = new Worker(url, { name: 'mendcraft-connector-code' });
  // The worker has fetched its script once it posts; revoking later is fine either way.
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return w as unknown as WorkerLike;
}

/** The browser sandbox: a fresh dedicated worker per call, terminated when
 *  the call ends or overruns. null where there is no Worker (no code runs). */
export function createWorkerSandbox(opts: WorkerSandboxOptions = {}): CodeSandbox | null {
  const make = opts.makeWorker ?? (typeof Worker === 'function' && typeof Blob === 'function' && typeof URL?.createObjectURL === 'function' ? blobWorker : null);
  if (!make) return null;
  const timeoutMs = opts.timeoutMs ?? CODE_CALL_MS;
  const bootMs = opts.bootMs ?? CODE_BOOT_MS;
  return {
    kind: 'worker',
    call(source, intent, params) {
      return new Promise<SandboxResult>((resolve) => {
        let w: WorkerLike;
        try { w = make(workerScript(source)); } catch (e) { resolve({ ok: false, error: `the sandbox could not start (${e instanceof Error ? e.message : String(e)})` }); return; }
        let settled = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const finish = (r: SandboxResult): void => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          try { w.terminate(); } catch { /* already gone */ }
          resolve(r);
        };
        timer = setTimeout(() => finish({ ok: false, error: 'the sandbox did not start' }), bootMs);
        w.onerror = (e) => { e.preventDefault?.(); finish({ ok: false, error: `the code failed to load (${String(e.message ?? 'error').slice(0, 160)})` }); };
        w.onmessage = (e) => {
          const d = e.data as { t?: unknown; json?: unknown; error?: unknown } | null;
          if (d?.t === 'boot') {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => finish({ ok: false, timedOut: true, error: `the code took longer than ${timeoutMs} ms and was stopped` }), timeoutMs);
            return;
          }
          if (d?.t === 'result' && typeof d.json === 'string' && d.json.length <= MAX_CODE_REPLY) { finish({ ok: true, json: d.json }); return; }
          finish({ ok: false, error: `the code failed (${String(d?.error ?? 'no answer').slice(0, 160)})` });
        };
        w.postMessage({ intent, params: JSON.stringify(params) });
      });
    },
  };
}

// ---- from a press to checked requests ------------------------------------

export type CodeRequests = { ok: true; requests: RequestSpec[] } | { ok: false; error: string; timedOut?: boolean };

/** Ask the code for one press's requests, step by step (the same steps the
 *  data map takes), and check each request through connector.ts. Any step
 *  that fails refuses the whole press: nothing is sent from a partial answer. */
export async function codeRequestsFor(sandbox: CodeSandbox, code: ConnectorCode, intent: DeviceIntent): Promise<CodeRequests> {
  const checked = checkConnectorCode(code.source);
  if (!checked.ok) return { ok: false, error: `the code failed its check: ${checked.error}` };
  const steps = intentSteps(intent);
  if (!steps) return { ok: false, error: 'the code is not asked for that' };
  const requests: RequestSpec[] = [];
  for (const { key, values } of steps) {
    const params: Record<string, number> = {};
    for (const [k, v] of Object.entries(values)) if (typeof v === 'number' && Number.isFinite(v)) params[k] = v;
    const r = await sandbox.call(code.source, key, params);
    if (!r.ok) return r;
    let raw: unknown;
    try { raw = JSON.parse(r.json); } catch { return { ok: false, error: 'the code returned something that is not data' }; }
    if (raw === null || raw === false) return { ok: false, error: `the code has no request for "${key}"` };
    const list = Array.isArray(raw) ? raw : [raw];
    if (!list.length) return { ok: false, error: `the code has no request for "${key}"` };
    for (const item of list) {
      // The address always comes from the local network, never from the code.
      if (item && typeof item === 'object' && ['host', 'url', 'ip', 'address', 'hostname'].some((k) => k in item)) return { ok: false, error: `the code named its own address (${describeRaw(item)}); only the lamp's Wi-Fi address is used` };
      const spec = checkRequestSpec(item);
      if (!spec) return { ok: false, error: `the code asked for a request that is not allowed (${describeRaw(item)})` };
      requests.push(spec);
      if (requests.length > MAX_CODE_REQUESTS) return { ok: false, error: `the code asked for more than ${MAX_CODE_REQUESTS} requests` };
    }
  }
  return { ok: true, requests };
}

/** A short, safe description of a refused request ("UDP port 22"). */
function describeRaw(item: unknown): string {
  if (!item || typeof item !== 'object') return 'not a request';
  const r = item as Record<string, unknown>;
  const t = typeof r.transport === 'string' ? r.transport.slice(0, 12).toUpperCase() : 'unknown transport';
  const port = typeof r.port === 'number' ? ` port ${r.port}` : '';
  const host = 'host' in r || 'url' in r ? ', with its own address' : '';
  return `${t}${port}${host}`.replace(/[<>]/g, '');
}
