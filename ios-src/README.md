# Mendcraft iOS sources (`ios-src/`)

These Swift files are the iPhone app's native side. They were built with
Xcode and run on the builder's iPhone (with an Insta360 Flow 2 Pro DockKit
stand) in the 28 and 29 Nov 2026 shoot. `npm run ios:setup` copies them into
the generated Capacitor project's App target (see `ios/README.md`); the manual
steps are below.

## Copy into `ios/App/App`

From the repo root, after `npx cap add ios` (or on a later `npx cap sync ios`):

```sh
cp ios-src/*.swift ios/App/App/ && grep -c requestSystemTrackingOff ios/App/App/*.swift
```

Every count must print **0**. A non-zero count means an old copy (the old
plugin or view controller) is still in the App target. Copy ALL the files
together: mixing an old `MendcraftViewController.swift` with the new plugin
breaks the build. `ios/plugins/*.swift` is a tracked mirror of `ios-src/`,
kept byte-identical by `tests/ios/swiftCopies.test.ts`.

To check that the new plugin is really in the build: launch the app with the
stand docked. The status line must read "DockKit tracking on — …" (or a plain
DockKit error). The old build never prints that line.

Then merge the Info.plist keys and permission strings from
`ios-src/Info.plist.additions.xml` into `ios/App/App/Info.plist`, and run
`npx cap sync ios` (full steps: `ios/README.md`).

Then in Xcode:

1. Add those files to the **App** target if they are not already in the project (drag from `ios/App/App` if needed).
2. Set the Main storyboard’s view controller class to `MendcraftViewController` (module **App**).
3. If Capacitor generated a `SceneDelegate.swift` that sets `rootViewController = CAPBridgeViewController()`, replace it with `ios-src/SceneDelegate.swift` so the root is `MendcraftViewController()`. A bare `CAPBridgeViewController` never registers `MendcraftAppleAI`, and can leave the WebView black.

## Gimbal (`MendcraftGimbalPlugin.swift`)

The web layer (`src/canvas/gimbalCanvas.ts`) picks one of three modes:

- **face** — DockKit's own subject tracking (`setSystemTrackingEnabled(true)`).
  We never aim in this mode. This is what "follow me" / "follow my face" /
  "track me" asks for, and what the iPhone app asks for on launch.
- **hands** — system tracking off and KEPT off (native re-reads
  `isSystemTrackingEnabled` every 0.4 s, on every in-process capture-session
  start and whenever DockKit reports tracked subjects, and turns it off again;
  the web layer re-asserts when its camera goes live). **Native hand
  tracking** (`startHandTracking` / `stopHandTracking` / `handTrackingStatus`,
  `HandTracker` in the plugin): proven live, DockKit system tracking follows
  the WebKit process's capture (the WKWebView `getUserMedia` camera) and our
  `setSystemTrackingEnabled(false)` does not reach it — the stand kept
  following her face. So the web layer turns its camera OFF first, and the
  app's own front-camera `AVCaptureSession` (640×480, ≤15 fps, 8 fps when hot)
  runs Vision `VNDetectHumanHandPoseRequest`; the most confident / largest
  hand's box (joints, padded, smoothed) goes to
  `DockAccessory.track([Observation(.object, rect)], cameraInformation:)`
  (front camera, orientation `.corrected`, upright un-mirrored frames, rect
  origin top-left). No hand → nothing is sent: the stand holds still. The
  session stops on background, undock, Follow me, Hold still, page load and
  plugin teardown, and restarts on resume / redock while hands is chosen.
  Events: `handTracking` {running, aimingAtHands}. Unified log: subsystem
  `app.mendcraft`, category `gimbal-hands`, lines starting `[hands]`.
  Older builds / iOS: the web layer aims at her hands, yaw only (the stand
  refuses pitch, DockKit error 16). Never falls back to the face.
- **Shake** (`cue({kind:"no"})`) is our own relative yaw shake (±11°, three
  swings, ~1.2 s): DockKit's `.no` animation did not visibly move the stand.
- **Diagnostics**: `isAvailable()` also returns `systemTracking`,
  `dockSubjects` and `reasserts`; the iPhone's announce carries
  `systemTracking` / `aimingAtHands`, shown in the laptop's devices row.
- **hold** — both off ("hold still" / "stop following").

The plugin no longer forces system tracking off on load, resume, dock or in
`MendcraftViewController.viewDidAppear`. `aim()` turns system tracking off for
that one move and restores the last state the web layer chose; `release()`
restores it too. Backgrounding turns system tracking on (normal behaviour for
other apps); coming back re-applies the web layer's choice.
`setSystemTrackingEnabled` resolves `{ ok, enabled, keepAlive, error }`, with
`enabled` read back from DockKit — the status line only claims following when
that is true, and shows the native error text otherwise.

**DockKit tracking with the WKWebView camera.** DockKit system tracking works
from a camera capture session. Mendcraft's camera is the WebView's
`getUserMedia`, which WebKit runs out of process, and the iPhone canvas does
not open a camera at all unless a feature asks for one. Seen live: while the
WebView camera runs, system tracking follows it (that is why hands mode turns
the WebView camera off first). With no camera running, face tracking may do
nothing, so the status line says "DockKit tracking on — needs a camera
app/camera running".

**Opt-in camera keep-alive (test option, off by default).** Passing
`keepAlive: true` with `enabled: true` starts a minimal front-camera
`AVCaptureSession` owned by the app: no preview, no recording, no frame
processing (a video-data output with no delegate). It stops on hold / hands /
background. Turn it on with `?gimbalKeepAlive=1` on the canvas URL, or by
saying "keep alive on" (and "keep alive off"). It may interrupt a WebView
camera that is already running, so check that on the device. Uses the existing
`NSCameraUsageDescription`.

Room scan by gimbal is **not** implemented on live runs (the app says so);
`?sim=1` keeps the scripted, SIM-labelled scan.

**iPhone hand sensing** (`src/canvas/phoneSensor.ts`) runs hands + face on the
one shared WebView camera (`phoneCamera.ts`) only while the Track pill is on
or a "follow my hands" / point request is active — docking alone never opens
the camera, and tapping Track while it runs turns it off. It feeds
the gimbal's hands mode and point-to-connect (the photo is cut from the same
stream), never the UI. Hand **control** (Hands pill) is separate, off by
default, and facing-gated. Point to connect ran on the iPhone in the 28 Nov
shoot; hand control on the phone has not been checked on the device.

## Apple on-device AI (`MendcraftAppleAIPlugin.swift`)

The iOS app uses Apple’s on-device Foundation Models (Apple Intelligence)
for the same Quick jobs Nano does on the web: a draft board, small
edits, intent parsing, and redaction. Cloud Gemini still
runs in the web layer through Firebase AI Logic. The badge reads
**Apple · on device** when that path answers; otherwise it falls back
exactly as today (Gemini · cloud, or Rules, and Deep queues offline).

We talk to `FoundationModels` directly (`SystemLanguageModel.default` +
`LanguageModelSession`). Firebase’s iOS `HybridModel` API was removed in
firebase-ios-sdk 13.2.0 (16 Nov 2026). Do **not** add the Firebase AI
Logic or App Check iOS SDKs for this — no extra CocoaPods or Swift
packages, and no Firebase console / App Check / billing changes.

This ran on the builder's iPhone in the 28 and 29 Nov 2026 shoot, where the
app showed the model as ready (**Apple · on device**). Check it on your own
iPhone before relying on it.

### Build and run on a Mac

You need Xcode 26 (or newer), iOS 26 or later on the phone, and an
iPhone 15 Pro or newer with Apple Intelligence. The Simulator often
does not include the on-device model — run on the device.

1. On `main`: `npm install` then `npm run build`.
2. `npm run ios:setup` (creates the Xcode project if needed, copies every
   `ios-src/*.swift` file into the App target, merges the Info.plist keys and
   runs `npx cap sync ios`).
3. Check that the root view controller is `MendcraftViewController` (module **App**; `ios-src/SceneDelegate.swift` sets it).
4. In Xcode, pick your signing team. No extra pods or Swift packages are required for Apple Intelligence (`FoundationModels` is a system framework).
5. On the iPhone: Settings → Apple Intelligence & Siri → turn Apple Intelligence on. Wait if it says the model is still downloading.
6. Plug in the iPhone 15 Pro, pick it as the run destination, and Run.
7. In the app, say a small Quick command (for example a small edit to a board). The badge / route line should read **Apple · on device**.
8. Turn on Airplane Mode and try Quick again — it should still answer on device. A Deep / cloud job should go on the Later list until you are back online.

If the badge still says there is no on-device AI: confirm iOS 26+, Apple
Intelligence is on, the plugin file is in the App target, and you are
not running on the Simulator.
