# Testing Mendcraft

**Start here, no setup:** https://mendcraft.web.app/judges plays a tour on
the real canvas by itself. The AI answers are prepared replies and the lamp,
speaker, stand and phones are simulated; a badge says "Demo · prepared AI
answers · simulated devices" the whole time. At the approve, lamp and gimbal
steps a "Real room" card plays short clips of our own footage, labelled "Real
room · our footage, 28–29 Nov". No microphone, no keys. Press **Try it live** to
open the real canvas. **Show all boards** skips ahead: it runs every step left
at once and zooms out to show every board. **Open AI monitor** (tour bar, and
a prompt at the first build step) opens the AI monitor in a new tab, where you
watch Nano on the device and Gemini in the cloud work through each step, labelled
"Prepared replies · demo". To see the real thing, press **Replay the real run**
on the AI monitor: six short screen recordings of it from our shoot, real models
and real sends (the model steps of the tour show them too).
With the camera on, your own camera view sits in the tour panel, and using
your hands on the canvas pauses the tour; it plays on by itself after about
5 s of no hand use (this needs a real camera to try).

**Hands first:** the tour opens on a large "Use your hands" card over the
dimmed canvas. **Turn on camera** is the only thing that starts the camera;
**Watch without camera** is a small link under it. The card waits for a choice
(no timer). Then a hand warm up, one large popup per gesture, each moving on
only when the real hand pipeline sees it (a small **Skip this step** link on
each). Each popup loops a short silent clip of my own hands doing the gesture,
from our shoot ("My hands, from our shoot"; a still picture with reduced motion):

1. Raise both hands and make a peace sign to register (runs the canvas's
   Register scan: face, left hand, right hand; the popup's Register button does
   the same).
2. Open your palm and point: the cursor follows your hand (move it onto Tap me
   so it lights up yellow).
3. Hold a right thumbs up to press what's highlighted (it presses Tap me; this
   is how every button is pressed by hand).
4. Make a fist on the board and move it (a practice board, gone afterwards).
5. Two fists, move them apart to zoom.

Then "You're ready. Thumbs up to start the tour."

Looking away locks the hands; the popup says "Look at the screen". In the
walkthrough each step waits for a held right thumbs up: a large popup says
"Thumbs up for the next step" through the whole step and has a Next step
button too. While a review is open the thumbs up approves it instead. To press
Show all boards or Try it live, point at it with an open palm until it lights
up yellow, then hold a right thumbs up. **Watch without camera**, or a camera that fails (the card then offers
**Try again**): the tour plays by itself with buttons. **Use my hands** in the
tour bar turns hands on later (with the same warm up). The camera turns off
when the tour ends, restarts or you leave.

**Needs a real camera to check:** the warm up's detections (both hands, the
peace Register, palm point onto Tap me, thumbs up press, fist drag, two fist
zoom) and the
thumbs up Next. Without a camera you can check that the card, the links and
the button fallback work.

**Optional, without hands:** the last tour step, "Now try it with your hands"
(or the **Try with your hands** button in the tour controls), asks first and
starts the camera only when you press **Turn on camera**. Close other tabs
using the camera first. A checklist is then ticked by the real hand pipeline:
open palm moves the cursor, point at "Tap me" and hold a right thumbs up to
press it, hold a fist to move a
board, two fists to zoom, right thumbs up approves a prepared review. It ends
with "You just used Mendcraft without touching anything." If the camera is busy
or blocked it says so and offers **Try again**. Skipping it is fine. After the
warm up the tour ends on that line without the checklist.

**Live app:** https://mendcraft.web.app (opens the canvas).
**No account, login or credentials are needed.** Mendcraft asks for the
camera only if you turn on Hands, and for the microphone only if you speak.

## 1. Browser

- Desktop **Google Chrome**, current stable version (check `chrome://version`),
  on a computer that meets Chrome's hardware requirements for built-in AI.
- To use **Gemini Nano** on the device:
  1. Open `chrome://flags`, search for the Built-in AI / Gemini Nano flag (named **"Gemma 4 for Built-in AI"** in current Chrome per the contest rules), set it to
     **Enabled**, and relaunch Chrome.
  2. Open https://mendcraft.web.app. Chrome may need to download the model
     first. That can take a while, and the canvas does not wait for it.
  3. **How to tell Nano is ready:** the engine bar at the bottom shows a
     **Nano** card ("on this device") and a **Gemini** card ("cloud"). While
     the model loads, the Nano card says "Nano is loading the model…", then
     "Nano has loaded the model." You can also ask Chrome in the DevTools
     console with the same options Mendcraft uses:
     `await LanguageModel.availability({ expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] })`.
     Mendcraft uses Nano only when the answer is `"available"`, never while
     the model is still downloadable or downloading.

### Without Nano

Everything in the script below still works, on Gemini in the cloud. The app
says so instead of hiding it:

- the route line reads "Gemini · cloud — Nano isn't available here, so Deep
  drafted it";
  (in the app, Quick means Nano and Deep means Gemini);
- a dashboard review says "Gemini made this draft, so there is no second
  pass.";
- the bytes counter goes up for steps that Nano would have kept on the device.

## 2. A 3-minute script

Type each line into **"Type or say a command…"** and press **Go**. You can
also speak it: Chrome's speech recognition needs the network. Every
result opens a review card. Nothing changes until you press **Approve** (or
**Reject**).

| # | Type | What you should see |
| --- | --- | --- |
| 1 | *(page just opened)* | "Let's build something fun." The engine bar shows **0 B sent to cloud**. |
| 2 | `build the dashboard` | Nano drafts on the device, then Gemini improves the draft. The review's receipt reads like "Drafted by Nano on this device · 0 B; improved by Gemini · N KB". Approve. With no devices connected the board has no live device tiles. |
| 3 | `show my devices` | A devices board. Its table lists only what is really connected, so with no hardware it is empty. |
| 4 | `draw the floor plan` | Gemini writes a plan. The review lists the rooms and the checks. Approve: it opens on its own board. Try `show 3D`, `check accessibility`, `export DXF`. |
| 5 | `add a study next to bedroom 2` | Use a room name from your plan. The review chip says **"Nano · on this device"** and the byte counter does not move. If Nano can't make the edit, Gemini makes it, and the screen says so. |
| 6 | `add Kannada` | Gemini writes a Kannada pack. The review shows the labels; anything that stays English is listed. Approve: the bar turns Kannada. `undo` goes back to English. |
| 7 | `set the lamp to 500 percent` | **Needs a connected lamp.** With one: "Lamps go from 10 to 100 %. Nothing changed." This is a fixed rule, and no model is asked. With no lamp there is nothing to act on, so the line is not a device command. |
| 8 | **More → Demo → Simulate offline** | The button reads "Offline (simulated)" and the Gemini card says **Offline**. Now `build the dashboard` is drafted by Nano alone ("Offline · Quick only. Deep will improve it when you're back online."). `draw the floor plan` replies "Drawing a floor plan needs Gemini, and you are offline. Nothing was generated." Click the button again to go back online. |
| 9 | **Real offline** | Load the canvas once while online, then turn Wi-Fi off and reload: your approved boards and language pack come back from the device, the Gemini card says Offline, and Nano still drafts. Offline, type: voice needs the network. |
| 10 | `show artifacts` | Every approved board, plan, connector and pack, with who made it ("Gemini · cloud", "Gemini Nano · on device", "You") and Remove / Export / Import. |

Optional: **More → Hands** turns on the camera. Then "Palm to point · fist to
click · hold a fist to move." Point with an open palm until a button lights up,
then hold a right thumbs up to press it (a quick fist tap is the backup click).
Two fists zoom. Right thumbs up approves a review, right thumbs down rejects it, left thumbs down is undo. With a phone
paired, hold four fingers up (thumb folded), then sweep toward the phone's side
to send a board; the canvas asks first. Hand tracking runs in the browser. **Register**
on the empty canvas locks control to your face and hands. If you look away, a
"Not facing" pill shows and the hands stop acting.

## 3. What needs hardware

| Feature | Needs | Without it |
| --- | --- | --- |
| Real lamp, "connect the lamp", lamp refusals | A WiZ bulb on your network and the local bridge (`npm run wiz-bridge` from the repo, then open the canvas once with `?wizToken=<printed token>`) | The canvas has no lamps. It never shows a fake one. |
| Speaker tile | Spotify Premium, signed in | Nothing plays. A speaker press says "Spotify isn't connected. Connect it, then try again. Nothing changed." |
| Phones | A phone browser on https://mendcraft.web.app (tap **Join laptop**, allow the microphone) or the iOS / Android companion app, paired by sound chime or the typed code. The gimbal, the phone's point camera and Apple's on-device model need the iPhone app. | The laptop canvas works alone. |
| Gimbal nod on Approve | iPhone app + a DockKit stand | Nothing moves. |

The video shows these with real hardware. To see the whole journey (lamp,
phones, connector, a reload with every outside host blocked, refusal) without hardware, run the
automated test from the repo: `npm install`, `npx vite`, then `npm run e2e`.
It uses recorded model replies and simulated devices, and labels them SIM and
Replay.

## 4. Known limits

- Voice input needs the network. Offline, type.
- The iPhone app's on-device step calls Apple Foundation Models directly, not
  through Firebase AI Logic; its cloud calls go through Firebase AI Logic like
  the web app (Devpost confirmed this combination on 24 Nov 2026). The app ran
  on the builder's iPhone in the 28 and 29 Nov shoot and showed Apple's model
  as ready ("Apple · on device"); the filmed iPhone AI step is the pointing
  photo, which went to Gemini through Firebase AI Logic.
  The web app does not use it.
- The Android app runs the same web canvas, but no model generates on the
  phone: it only checks ML Kit's Gemini Nano status, so its local steps use
  fixed rules and its cloud steps use Gemini via Firebase AI Logic.
