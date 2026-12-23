# Remote viewport: proof of concept

*Build 1.0.2, 2026-12-17. It runs on one Windows PC. This is a **local development** proof of concept, not a cloud deployment.*

## What it shows

Every item below is checked by `test/server.mjs` (23 checks with the stores on disk, 25 with PostgreSQL and S3; all passing on 2026-12-17):

- **The scan is drawn on the server.** The TechVis app runs on the server in headless Chrome, and its picture streams to a thin client (`server/public/remote.html`) running in a browser with **WebGL turned off** (`--disable-3d-apis`).
- **The picture arrives as WebRTC H.264 video**, within the 6 Mbit/s the server allows, and the MJPEG picture still works as the fallback (`?transport=jpeg`).
- **The camera can be moved from the thin client.** It moves with the keys sent from the thin client (S held).
- **Objects can be manipulated from the thin client.** A click on the picture selects the person under it, and dragging its arrows on the picture moves it.
- **Work is saved on the server.** The move is saved as a new revision, and a second browser that reopens the project sees the person where the thin client put it.
- **Video export works on the server.** The MP4 of the cut is made on the server and downloaded by the thin client. The test checks that the file starts with `ftyp` and that its header gives the cut's duration (2 s).
- **The ordinary app works with the server too:**
  - the scan is uploaded to the server, named by SHA-256;
  - a second browser with its own profile opens the project by its link, and the scan is fetched from the server;
  - saves from the two browsers are revisioned, and the older window's work becomes a copy;
  - each browser hears of the other's saves.

## How it works

1. `POST /api/render { project, w, h }` opens a browser context on the server at `/?host=render&project=…`. The app boots in server mode and fetches its scans from the server's copies.
2. **WebRTC (the default).** The thin client sends a WebRTC offer that asks for H.264 first (`POST /api/render/:id/webrtc`). The app's page on the server captures its own tab (`getDisplayMedia`, the `browser` surface, accepted by a Chrome flag with nobody to press Share), answers, and sends the tab as video, capped at 6 Mbit/s (`TV_RTC_KBPS`). Whole tab, so the panels travel with the scan. ICE is gathered whole before the answer, which is enough on one machine or a LAN.
   - Found while building it: in headless Chrome the `screen` surface captures a blank picture. The `browser` surface captures the page.
3. **MJPEG (the fallback).** Chrome's screencast (`Page.startScreencast`, JPEG quality 80) pushes a frame each time the picture changes. The server relays the frames as `multipart/x-mixed-replace`, so the thin client shows them in an `<img>` with no script and no WebGL. The thin client falls back to it when WebRTC does not start within 8 s.
4. The thin client batches pointer, wheel and key events (one request per animation frame, with consecutive moves merged). The server plays them into the page with Playwright's mouse and keyboard, so everything the app does works remotely: the panels, the gizmo, shortcuts and saving.
5. Commands handle what the picture cannot:
   - `loadAsset` loads an uploaded scan;
   - `state` returns the project summary;
   - `screen` returns where an item is on the picture.

## Measured on this PC (2026-12-17)

These figures come from `test/measure-remote.mjs` against the running server, on a 1280×720 session with the 108,000-splat test room:

| | |
|---|---|
| GPU used by the server's Chrome | NVIDIA GeForce RTX 5080, Direct3D 11 (reported by WebGL) |
| Key sent → first new frame leaves the server | median **21 ms** (8 samples, 13–29 ms) |
| Frames a second while the camera moves | **59.8** |
| Average frame | 91 KB JPEG |
| Bandwidth while moving | **≈ 43 Mbit/s** |

**What these numbers do not include:**

- **Network and display time.** The client and server were on the same machine (loopback), so there is no network delay, and the latency figure stops when the frame leaves the server, before the client decodes and shows it.
- **A heavy scan.** The 4.56M-splat scan was not timed.
- **A second user.** Only one session was running.

### WebRTC against MJPEG (2026-12-17, afternoon)

Measured from the thin client's side by the new `test/measure-remote.mjs`: a browser with WebGL off opens remote.html on the running server, once each way. Latency is from the key leaving the page to the first picture on screen that differs (8 taps, after the picture has been still). Frames a second count pictures that differ while the camera turns for 5 s.

| | WebRTC H.264 | MJPEG |
|---|---|---|
| Picture | 1280 × 808 | 1280 × 808 |
| Key → picture changes on the client, median | **50 ms** (32–68) | 53 ms (50–54) |
| Frames a second while moving | 53.8 | 59.8 |
| Bandwidth while moving | **2.35 Mbit/s** | 47.8 Mbit/s |

- **WebRTC uses about 20 times less bandwidth**, inside the 3–6 Mbit/s the cost model assumes.
- **These latencies are not comparable with the 21 ms above.** That figure stopped when the frame left the server. These include the client's decode and display and its own frame checks.
- **Same limits as above:** loopback, one session, the 108,000-splat room.

## What the proof of concept is not

- **The transport is not ready for the internet.** WebRTC H.264 now works and stays near 2–3 Mbit/s. It has only been run on one machine, though. Across the internet it also needs a TURN relay, trickle ICE, and a test on real networks, Safari included.
- **There is one Chrome per server and no isolation between sessions** beyond separate browser contexts.
- **There are no accounts.** Anyone who can reach the server can use it. By default that is only this computer.
- **The thin client is minimal.** There is no touch support, clipboard, file drop onto the picture or audio. Keys are sent by name.

## Run it

```
perl build-no-node.pl
node server/server.mjs --playwright=<path to node_modules/playwright>
```
Open http://127.0.0.1:8790/remote.html to use the thin client, or http://127.0.0.1:8790/ for the full app with its projects kept on the server.
