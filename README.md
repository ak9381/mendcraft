# Mendcraft

[![Live app](https://img.shields.io/badge/live-mendcraft.web.app-1a73e8)](https://mendcraft.web.app)
[![CI](https://github.com/ak9381/mendcraft/actions/workflows/ci.yml/badge.svg)](https://github.com/ak9381/mendcraft/actions/workflows/ci.yml)
[![Judges tour](https://img.shields.io/badge/judges-start%20here-34a853)](https://mendcraft.web.app/judges)
[![Firebase AI Logic](https://img.shields.io/badge/Firebase-AI%20Logic-ffca28)](#where-to-see-firebase-ai-logic-in-the-code)
[![Demo video](https://img.shields.io/badge/demo%20video-YouTube-ff0000)](https://youtu.be/MrvMCqVQ_kA)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue)](LICENSE)

*A smart canvas that builds around you. Speak or point, and get any app, any
device, any language. Powered by Firebase AI Logic, with Gemini Nano on device
and Gemini in the cloud.*

[![Watch the 3 minute demo](docs/screens/demo-video-thumbnail.jpg)](https://youtu.be/MrvMCqVQ_kA)

Watch the 3 minute demo: https://youtu.be/MrvMCqVQ_kA

**Judges: start at https://mendcraft.web.app/judges** (no install or sign in;
it asks to turn on your camera for a short hand warm up, or choose **Watch
without camera**).

About 1 in 6 people, 1.3 billion by the WHO's count, live with a disability,
and for many of them keyboards, mice and touch screens are slow or painful.
My mom is one of them, and she is the first person I built Mendcraft for. She
has arthritis, she is an interior designer, and her first language is Kannada.
Mendcraft is one canvas in Chrome. You ask for what you need by voice or with
a hand gesture, and every result comes back as a proposal you approve. It has
not been tested with users yet.

**Hands:** an open palm points and highlights, a held right thumbs up presses
or approves, a fist moves a board, two fists zoom, and a peace sign with both
hands registers you (face and hands lock, and the hands pause when you look
away).
**Platforms:** the web app in desktop Chrome is the main app. The iPhone and
Android apps are the same canvas in Capacitor shells, built from this repo and
not distributed ([Platforms](#platforms)).

![The dashboard Mendcraft built from one sentence: lamp, gimbal and speaker tiles, with "Done: dashboard"](docs/screens/hero.jpg)

<sub>A real frame from the demo video: the dashboard Nano drafted and Gemini improved,
right after I approved it (29 Nov, laptop screen recording).</sub>

Built from scratch for the Firebase **#BuildHybridAI** hackathon (first commit 12 Nov 2026).

**Contents:** [Judges: start here](#judges-start-here) ·
[How the hybrid works](#how-the-hybrid-works) · [System](#system) ·
[Firebase AI Logic in the code](#where-to-see-firebase-ai-logic-in-the-code) ·
[Features](#features) · [Privacy](#privacy) ·
[What was verified where](#what-was-verified-where) ·
[Run it locally](#run-it-locally) · [Repo map](#repo-map) ·
[Platforms](#platforms) · [Measured](#measured) · [Roadmap](#roadmap) ·
[Built during the hackathon](#built-during-the-hackathon) ·
[License](#license)

---

## Judges: start here

1. **No setup:** open **https://mendcraft.web.app/judges** in desktop Chrome.
   It plays a tour on the real canvas. The AI answers are prepared
   replies and the lamp, speaker, stand and phones are simulated. A badge says
   "Demo · prepared AI answers · simulated devices" the whole time. At the
   approve, lamp and gimbal steps a "Real room" card plays a short clip of our
   own footage from 28 and 29 Nov. No microphone and no keys. It opens on a
   large **Use your hands** card over the canvas: press **Turn on camera**
   (the camera starts only on that button; hand tracking stays in your
   browser). A short hand warm up follows, one large popup per gesture, each
   moving on only when the real hand pipeline sees it, each looping a short
   clip of my own hands from our shoot: raise both hands and make a peace
   sign to register (the canvas's own Register scan: face, left hand, right
   hand), open your palm and point (the cursor follows your hand onto Tap me,
   which lights up yellow), hold a right thumbs up to press what's highlighted,
   a fist on a practice board to move it, two fists apart to zoom. Each popup has a small **Skip this step** link. Looking away pauses
   the hands and the popup says so. Then "You're ready. Thumbs up to start the
   tour." Every step of the walkthrough waits for a right thumbs up, shown in a
   large "Thumbs up for the next step" popup (with a Next step button); while
   a review is open the thumbs up approves it. **Watch without camera** is a
   small link under the button: the tour then plays by itself with buttons.
   The card waits for a choice (no timer); only a camera that is busy or
   blocked lets the tour start with buttons, and the card offers **Try
   again**. **Show all boards** runs the rest at once and zooms out so every
   board is in view. The camera turns off when the tour ends, restarts or you
   leave. Without hands, the tour ends on the optional "Now try it with your
   hands" checklist.
   With the camera on, your own camera view (face box, green hand lines)
   sits in the tour panel, labelled "Your camera · tracked in this browser".
   Use your hands on the canvas at any time (palm cursor, fist tap, fist to
   move a board, two fists to zoom) and the tour pauses ("Paused while you
   use your hands"); after about 5 s with no hand use and no board held it
   plays on from where it was. Boards you moved stay where you put them. The
   tour ends in English on the floor plan in 3D.
   **Open AI monitor** (in the tour bar, and offered at the first build step)
   opens the AI monitor in a new tab: Nano on this device and Gemini in the
   cloud side by side, live as the tour runs, with what each request would
   send. It is labelled "Prepared replies · demo", because no model runs here.
   At the dashboard, floor plan and study steps the card plays the
   **real** AI monitor instead: a screen recording from our shoot, labelled
   "Real run · our AI monitor, 29 Nov", real models and real sends. **Replay
   the real run** (top of the AI monitor, or the link under that card) plays
   all six recordings in order with a caption each.
   **Try it live** at any point to open the real canvas.
2. **Live app:** open **https://mendcraft.web.app** in desktop Chrome with
   Gemini Nano turned on (`chrome://flags`, "Gemma 4 for Built-in AI", then
   relaunch). Without Nano it still works on Gemini and says so on screen.
   Step by step script: [docs/submission/TESTING.md](docs/submission/TESTING.md).
3. **Add a phone, no install:** open https://mendcraft.web.app in the phone's
   browser. A narrow screen gets the phone layout of the same canvas, with a
   **Join laptop** button. On the laptop, choose **Join a phone** and tap to
   play the chime. On the phone, tap **Join laptop**, allow the microphone and
   hold the phone near the laptop; it hears the code in the chime and joins. If
   the microphone is off, type the code the laptop shows under the chime
   button. Both need the network. A joined phone can receive
   boards from the laptop. The gimbal, pointing with the phone's camera and the
   Apple on-device model need the iPhone app.

**A 2-minute script for the live app.** Type each line into "Type or say a
command…" and press Go. Every result opens a review card with a receipt;
nothing changes until you press **Approve**.

| Type this | What you should see |
| --- | --- |
| `build the dashboard` | Nano drafts on your laptop (0 B), Gemini improves it; the receipt shows the bytes; approve and the tiles appear |
| `draw the floor plan`, then `check accessibility` | A plan, then every door checked against the 815 mm minimum |
| `add a study next to bedroom 2` | An edit to the plan; the receipt names the model that made it |
| `show 3D` | The same plan in 3D, drawn locally, 0 B sent |
| `add Kannada`, approve, then `undo` | The interface switches to Kannada and back |
| **More → Demo → Simulate offline**, then `build the dashboard` | Nano still drafts with no cloud; anything that needs Gemini says so and changes nothing |

Lamps, speakers and the gimbal need the real hardware, so without it those
tiles say what is missing. Gemini-written connector code, shown in the video,
needs a lamp on your network (see [docs/CONNECTOR-CODE.md](docs/CONNECTOR-CODE.md)).

**The iPhone app** is not on the App Store or TestFlight. It is built from this
repo with Xcode on a Mac (see [Platforms → iOS](#ios)); judges see its parts in
the demo video: the phone camera, the gimbal following a hand, and Apple's
on-device model alongside Gemini through Firebase AI Logic.

What to look for while it runs:

- The engine bar at the bottom: a **Nano** card ("on this device"), a
  **Gemini** card ("cloud") and **N B sent to cloud**.
- The receipt on every review card, for example "Drafted by Nano on this
  device · 0 B; improved by Gemini · 8.0 KB" (the dashboard in the video).
- When Nano is missing, the route line says "Gemini · cloud — Nano isn't
  available here, so Deep drafted it". In the app, Quick means Nano and Deep
  means Gemini. The app never hides which model ran.
- **More → AI monitor** shows every model call, per device, as it happens.

**What it looks like**

| | | |
| --- | --- | --- |
| [![AI monitor](docs/screens/01-ai-monitor.jpg)](docs/screens/01-ai-monitor.jpg) | [![Receipt](docs/screens/02-receipt.jpg)](docs/screens/02-receipt.jpg) | [![Floor plan](docs/screens/03-floor-plan.jpg)](docs/screens/03-floor-plan.jpg) |
| AI monitor: Nano on the laptop heard the ask, Gemini got 8.0 KB | Review card receipt: Nano 0 B, Gemini 8.0 KB, nothing changes until you approve | Floor plan after "add a study": Nano could not make that edit, so Gemini did (1.3 KB) and the receipt said so |
| [![Door check](docs/screens/04-door-check.jpg)](docs/screens/04-door-check.jpg) | [![3D view](docs/screens/05-3d.jpg)](docs/screens/05-3d.jpg) | [![Kannada pack](docs/screens/06-kannada.jpg)](docs/screens/06-kannada.jpg) |
| Door check: four doors under the 815 mm clear width minimum | "show 3D": the same plan, drawn locally, 0 B sent | Kannada pack review: only the English labels went to Gemini (2.5 KB) |

All six are frames from the demo video, recorded on the real laptop on 29 Nov 2026.

**In the real room**

| Gesture, real lamp | iPhone on the gimbal follows my hand | Pointing: one photo | A board arrives on a phone | The desk |
| --- | --- | --- | --- | --- |
| [![Open palm in front of the laptop, the lamp lit beside it](docs/screens/10-glasses-gesture-lamp-on.jpg)](docs/screens/10-glasses-gesture-lamp-on.jpg) | [![The iPhone on the gimbal turning toward my pointing hand, two frames 2 s apart](docs/screens/11-gimbal-follows-hand.jpg)](docs/screens/11-gimbal-follows-hand.jpg) | [![The iPhone's photo card: smart bulb recognised, 35.9 KB to Gemini](docs/screens/12-pointing-one-photo.jpg)](docs/screens/12-pointing-one-photo.jpg) | [![Board 1 on the Android phone with the Moved from laptop badge](docs/screens/13-board-arrives-on-phone.jpg)](docs/screens/13-board-arrives-on-phone.jpg) | [![Laptop, lit lamp and the iPhone on the gimbal together](docs/screens/14-laptop-lamp-gimbal.jpg)](docs/screens/14-laptop-lamp-gimbal.jpg) |
| From my glasses: a hand gesture, and the real lamp is on | Two frames 2 s apart: the phone turns with my hand | The one photo the iPhone sent: 35.9 KB, only the answer went to the laptop | Board 1 moved from the laptop to the Android phone | Laptop, lamp, and the iPhone on the gimbal |

<sub>All eleven pictures are real frames from our own footage, shot on 28 and 29 Nov 2026. Nothing here is a render or a mock-up.
The top row comes from the laptop's screen recordings and the AI monitor capture. In the second row, 10, 11 and 14 are from my
camera glasses (point of view), 12 is the iPhone's screen recording and 13 is the Android phone's screen recording. Frames are cropped,
gently brightened where the room was dim, and blurred where they showed a face, a brand name or a logo. Take, timecode and date for
every image: [docs/screens/README.md](docs/screens/README.md).</sub>

---

## How the hybrid works

```mermaid
flowchart LR
  A[You ask: voice, typing or a hand gesture] --> B[Gemini Nano on device<br/>Firebase AI Logic<br/>ONLY_ON_DEVICE / PREFER_ON_DEVICE]
  B -->|bigger job, or Nano not available| C[Gemini in the cloud<br/>Firebase AI Logic<br/>ONLY_IN_CLOUD<br/>prompt redacted first]
  B --> D[JSON plan checked by Zod]
  C --> D
  D --> E[Drawn by Mendcraft's A2UI components]
  E --> F[Review card with a receipt in bytes]
  F --> G[You approve, or reject]
```

The models write data: a board, a floor plan, a lamp connector (the lamp's
protocol as data, run by a fixed interpreter) or a language pack. Each one is
checked against a fixed schema when it is made and again every time it loads.

### What Gemini writes, and where it runs

The one place a model writes code is a device connector. Next to the connector
data, Gemini can write a small `on(intent, params)` handler. Mendcraft checks
it with a strict scanner (no network, imports, eval, globals, loops or timers,
4 KB at most), shows the source on the review card, and runs it only after you
approve, in a fresh Web Worker sandbox with network and eval switched off and
a 200 ms limit. Every request the code returns still goes through the
connector checks (private network only, allowed ports) before anything reaches
a device. Details: [docs/CONNECTOR-CODE.md](docs/CONNECTOR-CODE.md).

**Models by platform**

| Platform | On the device | In the cloud |
| --- | --- | --- |
| Web, desktop Chrome (the main app) | Gemini Nano via Firebase AI Logic (`ONLY_ON_DEVICE`, and `PREFER_ON_DEVICE` for a camera crop) | Gemini via Firebase AI Logic (`ONLY_IN_CLOUD`): `gemini-3.5-flash-lite` by default from Remote Config, backup `gemini-3.1-flash-lite` after 2 s |
| iOS, iPhone with Apple Intelligence (companion app: the same web canvas in a Capacitor shell) | Apple's on-device model (Foundation Models), called directly through our Capacitor plugin, not through Firebase AI Logic. Devpost confirmed on 24 Nov 2026 that this combination is allowed. | Gemini via Firebase AI Logic, from the same web code (for example the iPhone's point photo goes through `identifyDevice`) |
| Android (companion app: the same web canvas in a Capacitor shell) | No model generates on the phone. The app only checks ML Kit's Gemini Nano status, so local steps use fixed rules or go to Gemini. | Gemini via Firebase AI Logic, from the same web code. In the shoot the Android phone (a Nothing phone) was paired and received a board. |

Not model calls: hand and face tracking (MediaPipe, in the browser), Chrome's
speech recognition, the browser's voices for read aloud, and the fixed device
rules (for example lamp brightness limits).

---

## System

```mermaid
flowchart LR
  subgraph Laptop["Laptop: canvas in desktop Chrome"]
    NANO[Gemini Nano on device<br/>via Firebase AI Logic]
    MP[MediaPipe hands and face<br/>in the browser]
    REC[Review cards and receipts<br/>bytes counted per request]
  end
  subgraph Firebase
    AIL[AI Logic → Gemini]
    AC[App Check<br/>reCAPTCHA Enterprise]
    RC[Remote Config<br/>cloud model name]
    FS[Firestore<br/>relay rooms]
    HO[Hosting<br/>mendcraft.web.app]
  end
  subgraph Phones
    IOS[iPhone app<br/>Apple on-device model,<br/>camera, DockKit gimbal]
    AND[Android app<br/>same canvas]
    WEB[Any phone browser<br/>Join laptop]
  end
  Laptop -->|redacted prompt,<br/>limited-use App Check token| AIL
  AC -. guards .- AIL
  RC -->|model name| Laptop
  HO -->|web app| Laptop
  Laptop <-->|boards, pairing, point results| FS
  FS <--> IOS
  FS <--> AND
  FS <--> WEB
  IOS -->|one point photo| AIL
  Laptop -->|HTTP to 127.0.0.1| BR[Local WiZ bridge] -->|UDP on the LAN| LAMP[Lamp]
  Laptop -->|Spotify Web API| SPK[Speaker]
```

The phone relay is Firestore: an unguessable room id with an append only
message list ([src/relay/firestoreTransport.ts](src/relay/firestoreTransport.ts),
[firestore.rules](firestore.rules)). Phones join by a sound chime that carries
the room code. The lamp is reached only through the local bridge because
browsers cannot send UDP ([src/devices/connectorTransport.ts](src/devices/connectorTransport.ts));
in the iPhone app the same request goes through
[ios-src/MendcraftLanPlugin.swift](ios-src/MendcraftLanPlugin.swift). The
longer write-up, with file paths for every part, is
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Where to see Firebase AI Logic in the code

All in [src/ai/hybrid.ts](src/ai/hybrid.ts) unless noted.

| What | Where |
| --- | --- |
| Setup: App Check first, then `getAI(app, { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: true })`. If App Check fails, no model is built. | `initFirebase()` |
| App Check with reCAPTCHA Enterprise, and the local debug token | [src/firebase/appCheck.ts](src/firebase/appCheck.ts), [src/firebase/debugToken.ts](src/firebase/debugToken.ts) |
| On-device turn (board drafts, plan edits, chat): `InferenceMode.ONLY_ON_DEVICE` | `streamOnDevice()`, wired in [src/canvas/canvasMain.ts](src/canvas/canvasMain.ts) |
| Cloud turn (improving the draft, floor plans, connectors, language packs): `InferenceMode.ONLY_IN_CLOUD`, redacted, bytes counted on the real request | `runCanvasCloud()`, `streamCanvasPlanOrThrow()` |
| Point at a device, camera crop: `InferenceMode.PREFER_ON_DEVICE` with image input | `identifyDevice()` |
| Cloud model name and the 2 s backup | [src/firebase/remoteConfig.ts](src/firebase/remoteConfig.ts), [src/ai/hedge.ts](src/ai/hedge.ts) |
| Which engine does each step, and the label when Nano is missing | `planEngines()` in [src/canvas/engines.ts](src/canvas/engines.ts) |
| iPhone on-device model (not Firebase AI Logic, see the table above) | [src/ai/appleAI.ts](src/ai/appleAI.ts), [ios-src/MendcraftAppleAIPlugin.swift](ios-src/MendcraftAppleAIPlugin.swift) |

Nano is used only when Chrome's `LanguageModel.availability()` returns
`"available"`, never while the model is still downloading. If Nano fails in the
middle of a turn, the canvas hands the redacted prompt to Gemini and says so.
`initFirebase()` also builds older models used only by the legacy studio
(`?flags=studio`); the canvas does not call them.

---

## Features

- **Dashboard.** "build the dashboard": Nano drafts on the laptop, Gemini
  improves it, you approve. Tiles control the real lamp, speaker and stand.
  "show my devices" lists only what each device really reports.
- **Floor plan.** "draw the floor plan": Gemini writes the plan as a document
  and code draws it as checked geometry. "add a study next to bedroom 2" goes
  to Nano on the laptop first; if Nano can't make the edit, Gemini does and
  the receipt says so (as in the screenshot above). "check accessibility" checks every door against
  the 815 mm clear width minimum (a door width check, nothing more) ([src/core/a11y.ts](src/core/a11y.ts),
  [src/plan/accessibility.ts](src/plan/accessibility.ts)). "show 3D" and
  "export DXF" run locally ([src/plan/extrude3d.ts](src/plan/extrude3d.ts),
  [src/plan/export.ts](src/plan/export.ts)).
- **Point to connect.** Point at a device and say "connect what I'm pointing
  at". One cropped camera frame is named (Nano first, Gemini if Nano is not
  ready) and a review offers the tile. On the iPhone the phone takes the crop
  itself and only the answer goes to the laptop
  ([src/canvas/phonePoint.ts](src/canvas/phonePoint.ts)).
- **Kannada.** "add Kannada": Gemini writes a language pack (known keys only,
  Kannada script, no markup). Approve and the bar and review words turn
  Kannada; "undo" goes back
  ([src/canvas/languagePack.ts](src/canvas/languagePack.ts)). Model prompts and
  replies stay in English.
- **Hands** (More → Hands, camera on). Open palm to point and highlight a
  button, hold a right thumbs up to press it (a quick fist tap also clicks), hold a fist
  to move a board, two fists to zoom. Right thumbs up approves a review, right
  thumbs down rejects it, left thumbs down is undo. The full
  table is in [src/canvas/gestureBindings.ts](src/canvas/gestureBindings.ts).
  Hover to click is optional. Register locks control to the owner's face and
  hands, and the hands pause when you look away.
- **Phones.** A phone joins with a short sound chime or a typed code (see
  [Judges: start here](#judges-start-here)). To move a board to a phone, hold
  four fingers up (thumb folded) still for a moment, then sweep toward the side
  the phone is on. The canvas asks "Move Board 1 to the … phone?" and nothing
  moves until you say yes ([src/canvas/fourSend.ts](src/canvas/fourSend.ts)).
  Dragging a board to the screen edge on a phone's side also sends it. The
  board arrives with "Moved from laptop".
- **Gimbal** (iPhone on a DockKit stand): it follows you and nods when you
  approve ([ios-src/MendcraftGimbalPlugin.swift](ios-src/MendcraftGimbalPlugin.swift)).
- **Fixed limits.** "set the lamp to 500 percent" gets "Lamps go from 10 to
  100 %. Nothing changed." That is a fixed rule, not a model
  ([src/canvas/deviceGuard.ts](src/canvas/deviceGuard.ts)).
- **Artifacts.** Every approved result is stored as data in IndexedDB and
  checked again on every load; nothing in it is ever run. "show artifacts"
  lists them with who made each one
  ([src/artifacts/artifact.ts](src/artifacts/artifact.ts)).

Real devices: a WiZ lamp through a small local bridge
([scripts/wiz-bridge.mjs](scripts/wiz-bridge.mjs); browsers cannot send UDP),
Spotify Premium for the speaker, and the iOS and Android companion apps. The
canvas starts with no devices and never shows a fake one. Use your own devices
on a network you trust.

---

## Privacy

**Sent to Gemini in the cloud:** your words after redaction, device names (the
review card says so), and, only when you point at something, one cropped
camera frame. Every request carries a limited-use App Check token.

**Never sent:** live video, hand and face landmarks (computed in the browser),
device IDs (they become "Device N"), device network addresses, the lamp bridge
token. People's names, phone numbers and emails are swapped for tokens by fixed
rules before anything leaves
([src/canvas/aiTurn.ts](src/canvas/aiTurn.ts), [src/ai/redact.ts](src/ai/redact.ts)).
Nano gets your words unredacted, because they stay on the laptop.

**The counter.** "N B sent to cloud" counts the bytes of every Gemini request
this laptop's canvas makes, measured on the real request, and each review shows
its own receipt ([src/canvas/engineBar.ts](src/canvas/engineBar.ts),
[src/canvas/reviewDialog.ts](src/canvas/reviewDialog.ts)). It does not count
Chrome's speech recognition, Spotify, the phone link or model downloads. A
photo the iPhone sends shows in the AI monitor's iPhone tab, not in the laptop's
counter.

**Offline.** Approved boards, plans and packs load from the device. Nano still
drafts. Anything that needs Gemini says so and changes nothing. Voice needs the
network, so offline you type.

---

## What was verified where

Real device runs are from the demo video shoot on 28 and 29 Nov 2026: a Mac
laptop in desktop Chrome, an iPhone with Apple Intelligence (also on a DockKit
stand), a Nothing phone (Android), a WiZ bulb and Spotify Premium.

| Feature | Verified on |
| --- | --- |
| Judges tour | https://mendcraft.web.app/judges (29 Nov); [tests/canvas/judgesTour.test.ts](tests/canvas/judgesTour.test.ts) |
| Pair two phones by one chime | iPhone and Nothing phone, 28 Nov |
| Gimbal connect and follow | iPhone on a DockKit stand, 28 Nov |
| Point to connect the lamp | iPhone camera, 28 Nov: "Recognised: smart bulb · this crop went to Gemini · 35.9 KB" |
| iPhone on-device model | The builder's iPhone during the 28 and 29 Nov shoot; the app showed "Apple · on device" |
| Devices board | Laptop with the real lamp, stand and phones, 28 Nov |
| Gemini-written connector code | Live site with real Gemini: code written, checked, approved, run in the sandbox; the real lamp switched off, 29 Nov |
| Build the dashboard | Laptop, 29 Nov: Nano draft at 0 B, Gemini 8.0 KB on the receipt, approved; then lamp, stand and Spotify controlled from the tiles |
| Four-finger move to a phone | Laptop to the Nothing phone, 29 Nov |
| Floor plan, add a study, 3D | Laptop, 29 Nov |
| Add Kannada | Laptop, 29 Nov |
| 815 mm door check, DXF export, lamp limit refusal | Unit tests, and `npm run e2e` (simulated devices) |
| Offline reload, tampered artifact, export and import | `npm run e2e` on a production preview build |

The unit suite has over 5,000 tests. `npm run e2e` drives the whole journey in
Chrome from recorded model replies and simulated devices; it does not measure
Nano's quality or test real hardware.

---

## Run it locally

Node 22 and desktop Chrome.

```bash
npm install
cp .env.example .env.local   # your Firebase web config + reCAPTCHA Enterprise site key; never commit it
npm run dev                  # http://localhost:5173/canvas.html
npm run build                # tsc + vite build (needs a real Firebase API key and site key)
npm test                     # vitest unit suite
npm run e2e                  # with `npx vite` running: the demo journey with recorded replies and simulated devices
npm run wiz-bridge           # optional: a real WiZ bulb on your network; prints a token
```

- **Firebase project:** turn on Firebase AI Logic (Gemini Developer API) and
  App Check with reCAPTCHA Enterprise. Put the site key in
  `VITE_RECAPTCHA_SITE_KEY`. Console steps:
  [docs/CONSOLE-STEPS.md](docs/CONSOLE-STEPS.md).
- **Local App Check:** put `APPCHECK_DEBUG_TOKEN=<uuid>` in `.env.local` and
  register it in Firebase console → App Check → Manage debug tokens. The dev
  server injects it into local pages only, it is never written into `dist`,
  and no token is committed. All `.env*` files except `.env.example` are git
  ignored.
- **Without Firebase config** the canvas opens, but neither Nano nor Gemini
  runs, and it says so.
- **WiZ:** open the canvas once with `?wizToken=<printed token>`. The token is
  stored and then removed from the address bar.
- **Spotify:** the public client ID is in
  [src/music/spotifyConfig.ts](src/music/spotifyConfig.ts). It is not a secret
  (sign-in uses PKCE). `VITE_SPOTIFY_CLIENT_ID` overrides it.
- **Phone apps:** Capacitor projects in `android/` and `ios/`; the Swift
  sources live in `ios-src/` (see [ios/README.md](ios/README.md)).

---

## Repo map

| Folder | What lives there |
| --- | --- |
| [src/ai](src/ai) | Firebase AI Logic setup and both models (`hybrid.ts`), redaction, the 2 s cloud backup, the Apple model bridge, byte counting (`cloudFetchWatch.ts`) |
| [src/canvas](src/canvas) | The canvas: turns, engine choice, surface plan and gate, review cards, engine bar, tiles, gestures, phone join, judges tour, replay engine |
| [src/devices](src/devices) | Connectors as data and their interpreter, sandboxed connector code (connectorCode.ts), transport rules, WiZ client, device identify, gimbal follow |
| [src/plan](src/plan) | Floor plan document, geometry, door check, 3D, DXF export |
| [src/firebase](src/firebase) | Firebase app, App Check, debug token, Remote Config, telemetry |
| [src/music](src/music) | Spotify sign-in (PKCE) and Web API, music controls |
| [src/relay](src/relay) | Phone relay over Firestore, sound pairing, sessions, message checks |
| [src/input](src/input) | MediaPipe hands and face, voice input, gesture logic |
| [src/artifacts](src/artifacts) | Approved results stored in IndexedDB and checked on load |
| [src/judges](src/judges) | The /judges landing page |
| [ios-src](ios-src) | Swift sources for the iPhone app: Apple on-device model, DockKit gimbal, LAN, Spotify |
| [ios](ios) | iOS Capacitor project notes and plugin copies (the Xcode project is generated) |
| [android](android) | Android Capacitor project and Java plugins |
| [tests](tests) | Vitest unit tests, replay fixtures in `tests/fixtures`, command eval sets |
| [scripts](scripts) | WiZ bridge, e2e journey, fixture recording, iOS setup |
| [docs](docs) | Architecture, privacy, console steps, accuracy, submission text, screenshots |

---

## Platforms

One codebase: the same TypeScript app runs in Chrome and inside Capacitor
shells on iOS and Android.

### Web (Chrome)

- **Code:** `src/` (entry `src/boot.ts`, canvas in `src/canvas/`, models in
  `src/ai/hybrid.ts`).
- **Requires:** desktop Chrome with built-in AI (Gemini Nano) turned on for the
  on-device step. Any current Chrome works with Gemini only.
- **Run:** `npm run dev`, then http://localhost:5173/canvas.html. Build with
  `npm run build`. Hosted at https://mendcraft.web.app.
- **AI:** Gemini Nano on device and Gemini in the cloud, both via Firebase AI
  Logic.

### iOS

- **Code:** the web app plus Swift plugins in `ios-src/` (Apple model, DockKit
  gimbal and others). The Xcode project in `ios/App` is generated, not
  committed; see [ios/README.md](ios/README.md).
- **Requires:** a Mac with Xcode, and an iPhone with Apple Intelligence on
  iOS 26 or later for the on-device model (older iOS runs without it).
- **Run:**
  ```bash
  npm run build
  npm run ios:setup    # scripts/ios-setup.mjs: adds/syncs the iOS project and copies ios-src/
  npx cap open ios     # pick your signing team, then Run on the iPhone
  ```
- **AI:** Apple's on-device model locally (called directly, not through
  Firebase AI Logic) and Gemini via Firebase AI Logic from the same web code.
  Devpost confirmed on 24 Nov 2026 that this combination is allowed.

### Android

- **Code:** the web app in the Capacitor project in `android/` (Java plugins in
  `android/app/src/main/java/app/mendcraft/relay/`).
- **Requires:** Android 8.0 or later (minSdk 26) and Android Studio to build.
- **Run:**
  ```bash
  npm run build
  npx cap sync android
  npx cap open android   # then Run on the phone
  ```
- **AI:** no model generates on the phone; the app only checks ML Kit's
  Gemini Nano status. Local steps use fixed rules, and Gemini runs via
  Firebase AI Logic from the same web code.

---

## Measured

Every number below was read off the app's own receipts and AI monitor during the
28 and 29 Nov 2026 shoot on real devices, or from the test suite.

| What | Result |
|---|---|
| Gemini Nano's first draft of the dashboard, on the laptop | 0 B sent |
| Dashboard improved by Gemini (your words and 3 device names) | 8.0 KB sent |
| From the sentence being heard to the dashboard built | 51.2 s (the app's own timer) |
| Connecting the lamp by pointing | one photo, 35.9 KB, not video |
| Floor plan door check | 4 doors flagged under the 815 mm minimum |
| Kannada language pack (English labels only were sent) | 2.5 KB sent |
| Gemini-written connector code on the real lamp | 993 B, passed every check, ran in the sandbox, lamp switched off |
| Automated tests | 5,405 unit tests passing (CI runs them and a type check on every push to main), plus a real-Chrome end-to-end run with `npm run e2e`, run locally |

## Roadmap

- Let Gemini test the connector code it writes against a simulated device before
  it reaches you for approval, so more kinds of devices can join.
- More languages, starting with the Indian languages my family speaks.
- Test it with older adults and people with arthritis, starting with my mom.
- Ship the iPhone app through TestFlight so anyone can install it.

## Limitations

- Not tested with users yet.
- Gemini-written connectors cover the WiZ lamp only so far.
- Nano needs desktop Chrome with the built-in AI flag; without it Gemini does
  those steps and the app says so.
- Real devices need the local WiZ bridge and Spotify Premium.

---

## Built during the hackathon

None. The first commit is from 12 Nov 2026, and everything was built during the
hackathon. The only starting point was the `create-vite` vanilla-ts starter
(MIT), since replaced. Mendcraft has no public users yet.

| Library | License | Use |
| --- | --- | --- |
| firebase (`firebase/ai`, App Check, Remote Config, Performance, Firestore) | Apache-2.0 | Hybrid inference, App Check, config, tracing, phone link |
| @a2ui/lit, @a2ui/web_core | Apache-2.0 | Rendering boards |
| lit | BSD-3-Clause | Web components |
| @mediapipe/tasks-vision | Apache-2.0 | Hand and face landmarks (on device) |
| three, three-bvh-csg | MIT | 3D floor plan |
| zod | MIT | Schema checks |
| qrcode | MIT | QR pairing in the legacy panel |
| @capacitor/* | MIT | Android and iOS shells |
| vite, vitest, happy-dom | MIT | Build and tests |
| typescript, puppeteer-core, fake-indexeddb | Apache-2.0 | Type check, e2e, tests |
| axe-core | MPL-2.0 | Accessibility audit (dev only) |

## License

Apache 2.0. See [LICENSE](LICENSE).
