// The test sandbox for connector code: an empty node:vm context (only the
// JavaScript built-ins: no fetch, no process, no require, no timers), code
// generation from strings off, and the same per-call time limit as the
// browser worker. The code is loaded as its own Script, exactly the classic
// script the worker evaluates (scriptBody), then on() is called once.
import vm from 'node:vm';
import { CODE_CALL_MS, MAX_CODE_REPLY, scriptBody, type CodeSandbox, type SandboxResult } from '../../src/devices/connectorCode';

export function createVmSandbox(timeoutMs = CODE_CALL_MS): CodeSandbox & { calls: number } {
  const box = {
    kind: 'vm',
    calls: 0,
    async call(source: string, intent: string, params: Record<string, number>): Promise<SandboxResult> {
      box.calls++;
      const ctx = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
      try {
        const started = Date.now();
        vm.runInContext(`"use strict";\n${scriptBody(source)}`, ctx, { timeout: timeoutMs });
        (ctx as Record<string, unknown>).__intent = String(intent);
        (ctx as Record<string, unknown>).__params = JSON.stringify(params);
        const left = Math.max(1, timeoutMs - (Date.now() - started));
        const json = vm.runInContext(
          '(function () { "use strict"; if (typeof on !== "function") throw new Error("the code has no on() handler");'
          + ' var r = on(__intent, JSON.parse(__params)); var s = JSON.stringify(r === undefined ? null : r);'
          + ' return typeof s === "string" ? s : "null"; })()',
          ctx, { timeout: left },
        ) as string;
        if (json.length > MAX_CODE_REPLY) return { ok: false, error: 'the code failed (the code returned too much)' };
        return { ok: true, json };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/timed out/i.test(msg)) return { ok: false, timedOut: true, error: `the code took longer than ${timeoutMs} ms and was stopped` };
        return { ok: false, error: `the code failed (${msg.slice(0, 160)})` };
      }
    },
  };
  return box;
}
