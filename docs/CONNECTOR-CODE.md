# Connector code: Gemini writes it, Mendcraft checks it, you approve it

When you say "connect the lamp", Gemini writes two things for the device:

1. **Connector data.** Named actions, where each action is one allow-listed UDP datagram or HTTP call with typed, ranged params, plus an intent map. This is what Mendcraft always did. See `src/devices/connector.ts`.
2. **Connector code.** This part is new. It is a small JavaScript module with one pure handler:

```js
export function on(intent, params) {
  if (intent === 'on') return { transport: 'udp', port: 38899, payload: { method: 'setPilot', params: { state: true } } };
  if (intent === 'brightness') return { transport: 'udp', port: 38899, payload: { method: 'setPilot', params: { dimming: Math.round(params.brightness) } } };
  return null;
}
```

- `intent` is one of `on`, `off`, `brightness`, `temp`, `rgb` or `sceneId`.
- `params` holds the numbers that request carries (`brightness`, `temp`, `r`, `g`, `b`, `sceneId`).
- The handler returns one request, an array of up to 4 requests, or `null` when it can't do that intent.
- The code never sends anything, and it never names a host. The lamp's address always comes from discovery on your Wi-Fi.

The prompt that asks for this is in `src/canvas/connectorTurn.ts` (`buildConnectorPrompt`). The reply is `{"connector": …, "intents": …, "code": "<the module as a string>"}`. Code is optional. If it is missing or refused, the lamp runs on the data connector alone. A reply that has code but no data connector is refused, because the data connector is the fallback.

## Layer 1: the static check, before anyone sees the code as runnable

`checkConnectorCode` in `src/devices/connectorCode.ts` runs when the reply is parsed and again every time the stored connector loads (`src/artifacts/artifact.ts`). If stored code no longer passes, the whole stored connector is dropped and the app says so.

The app ships no JavaScript parser, so the check is a conservative lexer. It refuses anything it cannot read exactly the way a JS engine would, so nothing can hide from it.

| Refused | Why |
|---|---|
| More than **4096 bytes** (UTF-8) | size cap |
| `import`, `require`, `module`, `exports` | no modules |
| `eval`, `Function`, `constructor`, `prototype`, `__proto__`, `defineProperty`, `setPrototypeOf`, `getPrototypeOf`, `Reflect`, `Proxy`, `Symbol` | no code from strings, no prototype tampering |
| `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `WebTransport`, `importScripts`, `navigator`, `location`, storage | no I/O |
| `globalThis`, `window`, `self`, `global`, `document`, `process` | no global object |
| `setTimeout`, `setInterval`, `queueMicrotask`, `requestAnimationFrame` | no timers |
| `postMessage`, `onmessage`, `addEventListener`, `close`, `Worker`, `Atomics`, `SharedArrayBuffer`, `WebAssembly` | no talking to other threads |
| `while`, `do`, `for` (so no `while(true)`), `class`, `new`, `this`, `async`, `await`, generators, getters and setters | a handler maps a request and never waits |
| `x[…]` computed access, including computed object keys and `?.[` | names can't be assembled from string pieces |
| A string containing `constructor`, `prototype`, `__proto__` and similar | as above |
| Regular expressions, template strings, `\u`/`\x` escapes, non-ASCII outside strings, `<!--`/`-->` | places where a lexer and an engine could read the text differently |
| Unclosed strings or comments, unmatched brackets | same reason |
| A call or assignment at the top level | loading the code does nothing |
| Exports other than `export function on` | one handler only |

## Layer 2: the sandbox

`createWorkerSandbox` in `src/devices/connectorCode.ts` creates a fresh dedicated **Web Worker** from a Blob for each handler call:

- **Sealed before the code loads.** The worker script starts with a boot section. It replaces every function kind's `constructor` (taken from real functions) and the globals `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `WebTransport`, `importScripts`, `Worker`, `BroadcastChannel`, `MessageChannel`, `indexedDB`, `caches`, `setTimeout`, `setInterval`, `queueMicrotask`, `postMessage`, `close`, `navigator`, `location`, `eval`, `Function`, `WebAssembly`, `Atomics` and `SharedArrayBuffer`. Each one becomes a non-configurable function that throws. The connector code comes after the boot, in strict mode.
- **CSP.** A Blob worker inherits the page's Content-Security-Policy (`firebase.json`). There, `script-src` has no `unsafe-eval`, so the engine also refuses code from strings, and `connect-src` limits the network to the app's own hosts. The worker does not rely on CSP: the seal above holds even where no CSP is set (dev server, native shells).
- **Hard timeout.** The boot posts `boot` before the code loads, and the clock starts then. Loading the code and running the handler must finish within **200 ms** (`CODE_CALL_MS`). If it overruns, the worker is **terminated**. A worker that doesn't start within 2 s is also terminated. Every call ends with `terminate()`, so no state carries over between calls.
- **Only data comes back.** The handler's return value goes through `JSON.stringify` inside the worker, capped at 8 KB. The main thread receives a string and `JSON.parse`s it. Nothing the code returns is ever executed.
- **No Worker, no code.** If the browser has no Worker, `createWorkerSandbox` returns `null`. The code is not run, and the app says "The connector code was not used: this browser has no sandbox to run it in. Used the data connector instead."

Tests use `tests/helpers/vmSandbox.ts`, an equivalent sandbox built on an empty `node:vm` context: no `fetch`, `process`, `require` or timers, code generation from strings off, and the same 200 ms limit. It runs the same `scriptBody` the worker runs.

## Layer 3: every request is checked again before the transport

`codeRequestsFor` (connectorCode.ts) and `checkedFromCode` (`src/canvas/wizDevices.ts`) handle each press:

1. Split the press into the same steps the data map uses (`intentSteps`): on, then brightness, and so on.
2. Make one sandbox call per step.
3. Refuse any request that names its own `host`, `url`, `ip` or `address`.
4. Check each request with **`connector.ts` `checkRequestSpec`**. This is the same `coerceAction` a data action passes: UDP ports 38899 and 4003 only, HTTP ports 80, 8080, 8081 and 9123 only, GET/POST/PUT, a local path only (never an address or a URL), template depth and size limits, and no `{{placeholders}}`.
5. Plan each request with **`planSpec` → `planRequest`**. The host must be a private IPv4 address (10/8, 172.16/12, 192.168/16).
6. Check each request with **`connectorTransport.ts` `checkPlanned`**. In the browser, only WiZ `setPilot`/`getPilot` with in-range values goes through the lamp bridge. A network or broadcast address is refused.
7. Only when **every** request of the press has passed is the first one sent (`sendAll`). A press is sent whole or refused whole.

If any step fails (refused code, a throw, a timeout, `null`, or a request that isn't allowed), the press falls back to the **data connector** when its intent map can do it, and the app says why in plain words: "The connector code was not used: the code asked for a request that is not allowed (UDP port 22). Used the data connector instead." If the data connector can't do it either, the press is refused with "… Nothing changed."

## Approval

Nothing runs until you approve:

- Parsing a reply only runs the static check. The code is never evaluated before Approve (`tests/canvas/connectorCodeReview.test.ts` checks that the sandbox is never called).
- The review card lists **"Code: Gemini wrote code · 650 B · passed every check · runs in a sealed sandbox, no network"** first, then each data action and intent-map row. A note says "Nothing runs until you approve" and lists the limits. **"Show the code (650 B)"** expands to show the full source (as text, never as HTML) and the check result.
- Approve (thumbs up, the Approve button, or "keep") stores the code inside the `connector-wiz-smart-bulb` artifact, next to the data. Reject (or "drop") stores nothing, and the lamp stays as it was.
- After Approve, the lamp tile's footnote reads **"Connector code by Gemini"**.

## Limits

| | |
|---|---|
| Code size | 4096 bytes |
| One handler call (load included) | 200 ms, then the worker is terminated |
| Worker start | 2 s |
| Requests per press | 4 |
| Reply size per call | 8 KB of JSON |
| Transports | the existing fixed ones: the WiZ bridge in the browser, the iOS LAN plugin in the phone app |

## How to see it in the app

1. Open the canvas with a lamp board (`?sim=1` for the SIM lamp) and say or type **"connect the lamp"**.
2. The review opens. Check the "Code: … wrote code" row, then open **Show the code**.
3. Approve. The tile now says "Connector code by Gemini". The Gemini panel logs "Connector code ran in the sandbox · N requests checked" on each press.
4. Test builds expose `window.__mcCanvas.codeRuns()`, which counts presses the code answered.

Automated checks:

- `npx vitest run tests/devices/connectorCode.test.ts tests/canvas/connectorCodeRun.test.ts tests/canvas/connectorCodeReview.test.ts`
- `npx vite` then `node scripts/e2e-actual.mjs --only connector` (review, approval, a press running the code in the real Worker)
- `node scripts/e2e-actual.mjs --only codesandbox` (in real Chrome: every network, timer and code-generation path in the worker throws, a runaway loop is killed at about 200 ms, and the next call runs in a fresh worker)

## Status

- **Tried on the real WiZ lamp (29 Nov 2026).** On the live site, real Gemini wrote the connector code (993 B), it passed every check, it was approved, and "turn off the lamp" ran it in the Worker sandbox ("Connector code ran in the sandbox · 1 request checked"); the real lamp switched off.
- The replayed reply used by the tour and the tests (`tests/fixtures/written/gemini.connector.json`, 650 B of code) is hand-written, not recorded. Re-recording it from a live Gemini run is still to do.
- Code must come with a data connector, which is its fallback. A code-only connector is refused.
- Only the WiZ lamp has been tried so far.
