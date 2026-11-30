# Mendcraft

*A smart canvas that builds around you. Speak or point, and get any app, any
device, any language. Powered by Firebase AI Logic, with Gemini Nano on device
and Gemini in the cloud.*

**Platform:** Web/Chrome (with iOS/Android companion apps)
**Demo video:** https://youtu.be/MrvMCqVQ_kA
**Judges tour:** https://mendcraft.web.app/judges

## Inspiration

About 1 in 6 people, 1.3 billion by the WHO's count, live with a disability,
and for many of them keyboards, mice and touch screens are slow or painful.
My mother is one of them, and she is the first person we built it for. She has arthritis, she is an
interior designer, and her first language is Kannada. Most apps are
English-only, and most smart-home apps send camera, voice and data to the
cloud. We wanted something she could run with her voice and her hands, in her
language, with the private parts kept on her laptop.

## What it does

Mendcraft is one canvas in Chrome. She says what she needs, and the models
build it:

- "build the dashboard" and "show my devices": boards for her lamp and devices
- "draw the floor plan", then "add a study next to bedroom 2"
- "connect the lamp": Gemini writes the lamp's protocol as data, plus a small
  handler in code that Mendcraft scans, shows you and runs only after you
  approve, in a sandbox with no network and a 200 ms limit
- "add Kannada": a language pack for the bar, reviews and spoken commands

Each result is a proposal on one review card; nothing changes until she
presses Approve. Approved results are stored on the device as data, apart from
the code, and re-checked on every load.

**Hands and voice:** an open palm points and highlights, a held right thumbs
up presses or approves, a fist moves a board, two fists zoom, and a peace sign
with both hands registers her face and hands so the canvas follows the
registered person. The hands pause when she looks away. Hover to click, voice,
typing and read aloud work too.

**Privacy:** hand and face tracking run in the browser. Device IDs and
addresses stay on the laptop. A counter shows every byte this laptop's canvas sends to Gemini (a pointed camera crop counts at its size each time it is sent).
Offline, her approved boards stay and Nano still drafts.

## How we built it

Every Gemini Nano and Gemini call on the canvas goes through the Firebase AI Logic web SDK:
`getAI` with `GoogleAIBackend` and limited-use App Check tokens (reCAPTCHA
Enterprise). Each feature has its own inference mode:

- **`ONLY_ON_DEVICE`** (Gemini Nano in Chrome) for anything that carries her
  raw words: board drafts, floor-plan edits and chat. It has no silent cloud
  fallback. If Nano can't answer, the canvas hands off to Gemini with a
  redacted prompt and says so.
- **`ONLY_IN_CLOUD`** for heavier jobs: improving Nano's board draft, floor
  plans, lamp connectors and language packs. Prompts are redacted first.
  Device names are sent, and the review card says so. A backup model starts if
  the first one is slow.
- **`PREFER_ON_DEVICE`** for pointing at a device: Nano names a cropped camera
  frame; Gemini does it if Nano is not ready, and those bytes are counted.

The handoff is visible: an engine bar shows Nano ("on this device") ▶ Gemini
("cloud") and "N B sent to cloud", and each review has a receipt such as
"Drafted by Nano on this device · 0 B; improved by Gemini · 8.0 KB". An AI
monitor page shows every model call per device as it happens, and its
**Replay the real run** button plays recordings of real runs from our shoot.
Remote Config sets the cloud model name. Model replies are JSON plans checked
with Zod and drawn by our own A2UI components.

The code is scaffolding: canvas, review card, fixed checkers and device
transports. A local bridge reaches the WiZ lamp (browsers cannot send UDP).
Phones pair with a sound chime and receive boards; the iPhone nods a DockKit
stand when she approves.

## Challenges

- Chrome gives the page one Nano model, and a new call replaces the last
  session, so every on-device call goes through one queue.
- A fallback is easy to hide, so we made every step show which engine ran it
  and where.
- Model output is checked against fixed schemas and allow-lists. "Set the lamp
  to 500 percent" is refused by a fixed rule, not a model.

## Accomplishments

- One request, one review: a Nano draft improved by Gemini, with a byte count.
- Gemini writes the lamp's protocol once. After she approves it, the lamp runs
  on it without asking Gemini again.
- An end-to-end test runs the whole journey in Chrome, including a reload with
  every outside host blocked and a tampered stored artifact.

## What we learned

Hybrid is chosen per feature. Our strongest reasons to stay on the device were
the camera and her raw words, more than speed. Clear refusals ("Nothing
changed.") matter as much as good answers.

## What's next

- Test it with my mother and other people with arthritis, including Kannada
  voice input.
- Let Gemini test the connector code it writes against a simulated device
  first, so more kinds of devices can join.
- Ship the iPhone app through TestFlight.

## Built during the submission period

Started on 12 Nov 2026 from the Vite starter template. Everything else was
built during the submission period. No public users yet.

**Disclosure:** in the iOS app, the on-device step calls Apple Foundation
Models directly, not through Firebase AI Logic (Devpost confirmed on 24 Nov
2026 that this is allowed). It ran on the builder's iPhone in the 28 and 29 Nov
shoot and showed "Apple · on device"; the web app does not use it. The iOS and
Android apps are built from the repo and not distributed. A paired phone without on-device AI calls Gemini (through Firebase AI Logic) directly from the phone; those bytes show per phone in the AI monitor, not in the laptop's counter, and this path is untested. On Android the on-device step only checks status and falls through to Gemini. Voice input uses Chrome's speech
recognition, which needs the network.
