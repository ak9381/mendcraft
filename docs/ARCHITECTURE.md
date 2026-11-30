# Mendcraft architecture

This is the longer version of the README's "How the hybrid works". Every path
below is in this repo. If you only have a few minutes, read
[Judges tour](#judges-tour) at the end and open the files it lists.

**Contents:** [Big picture](#big-picture) ·
[Hybrid routing](#hybrid-routing-and-inference-modes) ·
[From a sentence to a board](#from-a-sentence-to-a-board-plan-and-a2ui) ·
[Connectors](#connectors-as-data-run-by-a-fixed-interpreter) ·
[Phones and the relay](#phones-pairing-and-the-relay) ·
[Receipts](#receipts-and-byte-counting) ·
[App Check](#app-check) ·
[Testing](#testing-and-replay-fixtures) ·
[Judges tour](#judges-tour)

---

## Big picture

Mendcraft is one TypeScript app built with Vite. The laptop runs it in desktop
Chrome. The iPhone and Android apps load the same web build inside Capacitor
shells and add a few native plugins. Firebase sits in the middle: AI Logic for
both models, App Check in front of it, Remote Config for the cloud model name,
Firestore as the phone relay, and Hosting for the site.

```mermaid
flowchart LR
  subgraph Laptop["Laptop: desktop Chrome canvas"]
    N[Gemini Nano<br/>via Firebase AI Logic]
    H[MediaPipe hands and face]
    R[Review cards and receipts]
  end
  subgraph Firebase
    AIL[AI Logic → Gemini]
    AC[App Check]
    RC[Remote Config]
    FS[Firestore relay rooms]
    HO[Hosting]
  end
  Laptop -->|redacted prompt| AIL
  Laptop --> FS
  FS --> Phones[iPhone and Android apps,<br/>or a phone browser]
  Laptop -->|HTTP on 127.0.0.1| Bridge[Local WiZ bridge] -->|UDP| Lamp
  Laptop -->|Spotify Web API| Speaker
```

The rule that holds everything together: **models write data.** A board, a
floor plan, a lamp connector and a language pack are all JSON. Each one is
checked against a fixed schema when the model returns it and again every time
it loads from storage. The one exception is a connector's small `on(intent,
params)` handler that Gemini may write next to the connector data: it is
scanned, shown on the review card, and run only after you approve, in a Web
Worker sandbox with no network and a 200 ms limit
([src/devices/connectorCode.ts](../src/devices/connectorCode.ts),
[docs/CONNECTOR-CODE.md](CONNECTOR-CODE.md)).

---

## Hybrid routing and inference modes

All model setup lives in [src/ai/hybrid.ts](../src/ai/hybrid.ts).
`initFirebase()` starts App Check first, then calls
`getAI(app, { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: true })`
and builds one model per job. Each job has a fixed inference mode:

| Job | Mode | Where it is called |
| --- | --- | --- |
| Board draft, plan edits ("add a study"), chat | `InferenceMode.ONLY_ON_DEVICE` | `streamOnDevice()`, wired in [src/canvas/canvasMain.ts](../src/canvas/canvasMain.ts) |
| Improving the draft, whole floor plans, connectors, language packs | `InferenceMode.ONLY_IN_CLOUD` | `runCanvasCloud()` and `streamCanvasPlanOrThrow()` |
| Naming a device from one camera crop | `InferenceMode.PREFER_ON_DEVICE` with image input | `identifyDevice()` |

Who does each step is decided in one place, `planEngines()` in
[src/canvas/engines.ts](../src/canvas/engines.ts). It also writes the line the
user sees when Nano is missing ("Nano isn't available here, so Deep drafted
it"). In the app, Quick means Nano and Deep means Gemini.

Some details that matter:

- **Nano only when ready.** Nano is used only when Chrome's
  `LanguageModel.availability()` returns `"available"`. A model that is still
  downloading counts as missing. Status and warm up:
  [src/ai/nanoStatus.ts](../src/ai/nanoStatus.ts),
  [src/ai/nanoWarm.ts](../src/ai/nanoWarm.ts), and one queue so two turns never
  fight over the model: [src/ai/nanoQueue.ts](../src/ai/nanoQueue.ts).
- **Nano decides, code expands.** Nano writes about 20 characters a second on
  a laptop, so it only picks the devices and the title (about 60 characters).
  [src/canvas/nanoPlan.ts](../src/canvas/nanoPlan.ts) expands that into the
  full plan.
- **Hand off, and say so.** If Nano fails in the middle of a turn, the canvas
  sends the redacted prompt to Gemini and the review says why.
- **Cloud model and backup.** The model name comes from Remote Config
  ([src/firebase/remoteConfig.ts](../src/firebase/remoteConfig.ts)). If the
  first model has not answered in 2 s, a backup request starts
  ([src/ai/hedge.ts](../src/ai/hedge.ts)).
- **Redaction before the cloud.** Names, phone numbers and emails become
  tokens, and device IDs become "Device N", by fixed rules in
  [src/ai/redact.ts](../src/ai/redact.ts) and
  [src/privacy/deviceRedact.ts](../src/privacy/deviceRedact.ts). Nano sees the
  words unredacted because they stay on the laptop.
- **iPhone.** In the iPhone app, the local model is Apple's on-device model
  (Foundation Models), called through our Capacitor plugin
  ([src/ai/appleAI.ts](../src/ai/appleAI.ts),
  [ios-src/MendcraftAppleAIPlugin.swift](../ios-src/MendcraftAppleAIPlugin.swift)).
  It is not a Firebase AI Logic call. Cloud steps on the phone still go through
  Firebase AI Logic from the same web code.
- **Android.** No model generates on the phone. The app only checks ML Kit's
  Gemini Nano status
  ([android/app/src/main/java/app/mendcraft/relay/nano/MendcraftNanoPlugin.java](../android/app/src/main/java/app/mendcraft/relay/nano/MendcraftNanoPlugin.java)).

Not model calls: hand and face tracking with MediaPipe in the browser
([src/input/hands.ts](../src/input/hands.ts)), Chrome's speech recognition
([src/input/voice.ts](../src/input/voice.ts)) and read aloud
([src/ai/readAloud.ts](../src/ai/readAloud.ts)).

---

## From a sentence to a board: plan and A2UI

1. **The turn.** [src/canvas/aiTurn.ts](../src/canvas/aiTurn.ts) runs one ask:
   redact, pick engines, call Nano and then Gemini, and collect the result for
   review.
2. **A small plan, not UI.** Models never write raw A2UI. They write a compact
   "surface plan" that [src/canvas/surfacePlan.ts](../src/canvas/surfacePlan.ts)
   coerces and expands, by fixed code, into A2UI v0.9 messages.
3. **The gate.** [src/canvas/gate.ts](../src/canvas/gate.ts) checks every A2UI
   message before it is drawn: known message kinds, known components, each
   component's props against its strict Zod schema
   ([src/canvas/catalogApi.ts](../src/canvas/catalogApi.ts)), and only our
   catalog id.
4. **Drawing.** Mendcraft's own components draw the result through
   `@a2ui/lit` ([src/canvas/widgets.ts](../src/canvas/widgets.ts),
   [src/canvas/deviceTile.ts](../src/canvas/deviceTile.ts)). Device tiles only
   offer controls the device class allows
   ([src/canvas/controlSpec.ts](../src/canvas/controlSpec.ts)) and fixed limits
   apply on every press ([src/canvas/deviceGuard.ts](../src/canvas/deviceGuard.ts)).
5. **Review.** Nothing changes until you approve
   ([src/canvas/reviewDialog.ts](../src/canvas/reviewDialog.ts)). Approved
   results are stored as artifacts in IndexedDB and checked again on every
   load ([src/artifacts/artifact.ts](../src/artifacts/artifact.ts),
   [src/artifacts/store.ts](../src/artifacts/store.ts)).

Floor plans follow the same pattern with their own document type. Gemini
writes the plan as data, [src/plan/doc.ts](../src/plan/doc.ts) and
[src/plan/engine.ts](../src/plan/engine.ts) hold it as checked geometry, the
door check is [src/plan/accessibility.ts](../src/plan/accessibility.ts) with
the 815 mm rule in [src/core/a11y.ts](../src/core/a11y.ts), and 3D and DXF run
locally ([src/plan/extrude3d.ts](../src/plan/extrude3d.ts),
[src/plan/export.ts](../src/plan/export.ts)).

Language packs are the same idea again:
[src/canvas/languagePack.ts](../src/canvas/languagePack.ts) accepts known keys
only, in the language's own script, with no markup.

---

## Connectors as data, run by a fixed interpreter

When a new device appears, Gemini writes a connector once, as data: named
actions, each mapped to one UDP datagram or one HTTP call with typed, ranged
parameters.

- [src/devices/connector.ts](../src/devices/connector.ts) is the only code that
  turns a connector into a request. It checks the whole connector against an
  allowlist (transports, ports, methods, path shape, template depth), clamps
  every value and fills templates by exact substitution. Nothing is
  evaluated. The host never comes from the connector: it comes from LAN
  discovery and must be a private IPv4 address.
- [src/devices/connectorTransport.ts](../src/devices/connectorTransport.ts)
  decides how a request may travel. In the browser the page may reach only the
  local WiZ bridge on `127.0.0.1:38888`, and only with WiZ `setPilot` or
  `getPilot`. In the iPhone app the request goes through
  [ios-src/MendcraftLanPlugin.swift](../ios-src/MendcraftLanPlugin.swift),
  which checks host and port again.
- The bridge itself is [scripts/wiz-bridge.mjs](../scripts/wiz-bridge.mjs)
  (browsers cannot send UDP), with its checks in
  [scripts/wizBridge.lib.mjs](../scripts/wizBridge.lib.mjs). It prints a token
  the canvas must present.
- Connectors are cached and reused offline
  ([src/devices/connectorCache.ts](../src/devices/connectorCache.ts)). The
  turn that asks Gemini for one is
  [src/canvas/connectorTurn.ts](../src/canvas/connectorTurn.ts), and the
  add-device flow with its before and after check is
  [src/devices/addDeviceFlow.ts](../src/devices/addDeviceFlow.ts).

The speaker is not a generated connector. It uses the Spotify Web API through
fixed code ([src/music/spotifyApi.ts](../src/music/spotifyApi.ts),
[src/music/spotifyAuth.ts](../src/music/spotifyAuth.ts), sign-in with PKCE).
The gimbal is Apple DockKit through
[ios-src/MendcraftGimbalPlugin.swift](../ios-src/MendcraftGimbalPlugin.swift).

---

## Phones, pairing and the relay

- **Relay.** Phones and the laptop talk through Firestore rooms: an
  unguessable room id with an append only message list
  ([src/relay/firestoreTransport.ts](../src/relay/firestoreTransport.ts),
  rules in [firestore.rules](../firestore.rules)). The transport is an
  interface ([src/relay/transport.ts](../src/relay/transport.ts)), so tests
  and the simulated demo use an in-memory fake instead. Sessions and message
  checks: [src/relay/session.ts](../src/relay/session.ts),
  [src/relay/protocol.ts](../src/relay/protocol.ts).
- **Pairing by sound.** The laptop plays a short chime that carries an 8
  character room code plus a checksum
  ([src/relay/soundPairing.ts](../src/relay/soundPairing.ts),
  [src/ux/pairingChime.ts](../src/ux/pairingChime.ts)). The phone listens and
  joins ([src/canvas/laptopLink.ts](../src/canvas/laptopLink.ts),
  [src/canvas/phoneGuestJoin.ts](../src/canvas/phoneGuestJoin.ts)). A typed
  code is the fallback. Saved pairs: [src/relay/pairingStore.ts](../src/relay/pairingStore.ts).
- **Any phone browser.** A narrow screen gets the phone layout of the same
  canvas with a **Join laptop** button, so a phone without the app can join
  and receive boards.
- **Moving boards.** Four fingers and a sweep asks before it moves a board
  ([src/canvas/fourSend.ts](../src/canvas/fourSend.ts)). Dragging a board to
  the screen edge on a phone's side also sends it
  ([src/canvas/edgeTransfer.ts](../src/canvas/edgeTransfer.ts),
  [src/canvas/tileTransfer.ts](../src/canvas/tileTransfer.ts),
  [src/canvas/remoteBoards.ts](../src/canvas/remoteBoards.ts)).
- **iPhone pointing.** The iPhone takes the point photo with its own camera and
  sends only the answer over the relay; the photo never rides it
  ([src/canvas/phonePoint.ts](../src/canvas/phonePoint.ts)).

---

## Receipts and byte counting

- **Counting.** The Firebase AI SDK does not report when a request leaves, so
  [src/ai/cloudFetchWatch.ts](../src/ai/cloudFetchWatch.ts) wraps `fetch`
  while a cloud call runs and counts the requests to the Gemini hosts that
  carry that call's prompt. It changes nothing in the request or the reply.
- **Showing.** The engine bar shows the Nano card, the Gemini card and "N B
  sent to cloud" ([src/canvas/engineBar.ts](../src/canvas/engineBar.ts)). Each
  review card carries its own receipt, for example "Drafted by Nano on this
  device · 0 B; improved by Gemini · 8.0 KB"
  ([src/canvas/reviewDialog.ts](../src/canvas/reviewDialog.ts)).
- **The AI monitor.** More → AI monitor lists every model call per device as it
  happens ([monitor.html](../monitor.html),
  [src/monitor/monitorMain.ts](../src/monitor/monitorMain.ts),
  [src/canvas/aiFeed.ts](../src/canvas/aiFeed.ts)).
- **Not counted:** Chrome's speech recognition, Spotify, the phone relay and
  model downloads. [docs/PRIVACY.md](PRIVACY.md) has the full list.

---

## App Check

[src/firebase/appCheck.ts](../src/firebase/appCheck.ts) starts App Check with
reCAPTCHA Enterprise before any model is built. If it fails, no model is made
and the canvas says so. Model calls use limited-use tokens
(`useLimitedUseAppCheckTokens: true`). Local development uses a debug token
that the dev server injects into local pages only
([src/firebase/debugToken.ts](../src/firebase/debugToken.ts)); it is never
written into `dist` and no token is committed. Console steps:
[docs/CONSOLE-STEPS.md](CONSOLE-STEPS.md).

---

## Testing and replay fixtures

- **Unit tests** (`npm test`, Vitest, over 5,000 tests) live in
  [tests/](../tests). Useful starting points:
  [tests/hybrid.test.ts](../tests/hybrid.test.ts),
  [tests/canvas/engines.test.ts](../tests/canvas/engines.test.ts),
  [tests/redact.test.ts](../tests/redact.test.ts),
  [tests/appCheck.test.ts](../tests/appCheck.test.ts),
  [tests/devices/connectorTransport.test.ts](../tests/devices/connectorTransport.test.ts),
  [tests/canvas/reviewDialog.test.ts](../tests/canvas/reviewDialog.test.ts),
  [tests/relay.test.ts](../tests/relay.test.ts).
- **Replay fixtures.** Model replies are written down in one place only,
  [tests/fixtures/](../tests/fixtures/README.md); `src/` holds none
  ([tests/noSeededContent.test.ts](../tests/noSeededContent.test.ts) checks
  that). `npm run record`
  ([scripts/record-fixtures.mjs](../scripts/record-fixtures.mjs)) records
  them from live Nano and Gemini runs. The replay engine
  ([src/canvas/replayEngine.ts](../src/canvas/replayEngine.ts)) answers turns
  from them and labels each one "Replay · recorded reply" or "Replay · written
  example". A turn with no recorded reply fails loudly.
- **End to end.** `npm run e2e`
  ([scripts/e2e-actual.mjs](../scripts/e2e-actual.mjs)) drives the whole
  journey in Chrome with recorded replies and simulated devices. It does not
  measure Nano's quality or touch real hardware.
- **Command eval.** [tests/eval/](../tests/eval) holds English and Kannada
  command sets for [src/eval/commandEval.ts](../src/eval/commandEval.ts);
  results are in [docs/ACCURACY.md](ACCURACY.md).

---

## Judges tour

https://mendcraft.web.app/judges opens a plain page
([src/judges/judgesPage.ts](../src/judges/judgesPage.ts)) that starts the tour
on the real canvas ([src/canvas/tour.ts](../src/canvas/tour.ts)). The tour
types into the same input, presses the same Approve button and the same tile
buttons a person would. Model turns are answered by the replay engine from the
replies in [tests/fixtures/replies/](../tests/fixtures/replies); the lamp,
speaker, gimbal and phones are simulated, and a badge says so the whole time.
It opens on a hands-first card: the camera starts only when the visitor
presses **Turn on camera**, then a five step hand warm up
([src/canvas/tourGuide.ts](../src/canvas/tourGuide.ts)) teaches the peace
sign Register, palm point, right thumbs up press, fist move and two fist zoom.
Using the hands on the canvas pauses the tour
([src/canvas/tourLiveHands.ts](../src/canvas/tourLiveHands.ts)). **Open AI
monitor** shows the prepared calls live, and its **Replay the real run**
(`monitor.html?replay=1`, [src/monitor/realReplay.ts](../src/monitor/realReplay.ts))
plays recordings of real runs from our shoot. **Show all boards** runs the
rest at once and **Try it live** opens the real canvas.
[tests/canvas/judgesTour.test.ts](../tests/canvas/judgesTour.test.ts) keeps it
working.

To read the code in the order the tour shows it:

1. [src/ai/hybrid.ts](../src/ai/hybrid.ts): `initFirebase()`, then
   `streamOnDevice()` and `runCanvasCloud()`.
2. [src/canvas/engines.ts](../src/canvas/engines.ts): `planEngines()`.
3. [src/canvas/surfacePlan.ts](../src/canvas/surfacePlan.ts) and
   [src/canvas/gate.ts](../src/canvas/gate.ts).
4. [src/canvas/reviewDialog.ts](../src/canvas/reviewDialog.ts) and
   [src/ai/cloudFetchWatch.ts](../src/ai/cloudFetchWatch.ts).
5. [src/devices/connector.ts](../src/devices/connector.ts).
