# Test report: Build 1.0.3

*Run on 2026-12-24 on the development PC (Windows 11, NVIDIA GeForce RTX 5080 and built-in AMD graphics). Browser suites drive the installed Chrome with software drawing. The navigation measurements use the real graphics chips, in headless Chrome.*

## Summary

47 suites, 1102 checks passed, 1 failed, all on the released build. See Known issues. `hash.mjs` and `rclone-s3.mjs` report by their exit code, not by numbered checks.

## Navigation, measured

A 4.56-million-splat scan (`point_cloud_4.ply`), 2560 x 1300 window, headless Chrome, a 60 Hz refresh, each build open on its own. "Pictures" are those really drawn. "Longest gap" is the longest time between two of them during the move. One run of each, so expect some variation.

| | 1.0.2: pictures a second (longest gap) | 1.0.3 |
|---|---|---|
| AMD built-in: setting off | 12 (192 ms) | 37 (53 ms) |
| AMD built-in: walking | 13 (243 ms) | 60 (21 ms) |
| AMD built-in: looking around | 26 (127 ms) | 60 (21 ms) |
| AMD built-in: both at once | 27 (106 ms) | 60 (25 ms) |
| RTX 5080: setting off | 59 (24 ms) | 60 (24 ms) |
| RTX 5080: walking | 60 (36 ms) | 60 (34 ms) |
| RTX 5080: looking around | 50 (65 ms) | 60 (22 ms) |
| RTX 5080: both at once | 60 (45 ms) | 60 (37 ms) |
| RTX 5080, another program using 30 ms a frame: walking | 21 (208 ms) | 40 (152 ms) at first, then 58 (64 ms) |
| The same: looking around | 19 (206 ms) | 58 (38 ms), then 54 (68 ms) |
| No graphics card, 400,000 splats, 1500 x 900 | under 1 (7,400 ms) | 1 to 4 (1,440 ms at first, then 730 to 750 ms) |

- **In an ordinary, visible Chrome window, RTX 5080:** 1.0.3 drew 60 in all four, with a longest gap of 22 to 45 ms. 1.0.2 drew 50 setting off (110 ms) and 51 looking around (59 ms), and 60 in the other two.
- **The busy card varies from run to run.** Over three runs 1.0.2 drew 19 to 38 pictures a second. Over the runs of the last two builds of 1.0.3 it drew 46 to 60 once it had adapted, and 38 to 40 in the first second or so.
- **After these measurements** two small things changed: how gaps from a covered window are treated, and how a move is recorded for Undo. The visible-window figures were taken after that. The tutorial and the header changes came later still; they do not touch the navigation code, and these figures were not taken again.
- **Graphics time for a picture while looking around, RTX 5080:** 7.0 ms before, 2.8 ms now.
- **Setting off after a rest, AMD built-in:** after 0.3 to 3 seconds of rest the longest gap was 17 to 22 ms. After 3.5 to 7 seconds it was 40 to 97 ms, because the last sharpening steps are heavier.
- **At rest, AMD built-in:** the picture sharpens to 2.3 million splats in about five seconds. 1.0.2 showed 3.7 million.
- **After the other program stops, RTX 5080:** full detail is back in about five seconds.


## Every suite, last full run

| Suite | Checks passed | Failed | Time |
|---|---|---|---|
| accounts | 57 | 0 | 8 s |
| auth | 29 | 0 | 60 s |
| backends | 50 | 0 | 7 s |
| cache, on its own | 8 | 1 |  |
| carry | 12 | 0 | 12 s |
| cast | 9 | 0 | 9 s |
| collab | 16 | 0 | 15 s |
| convert | 61 | 0 | 37 s |
| convertjob | 15 | 0 | 43 s |
| cut | 44 | 0 | 24 s |
| cut-export | 17 | 0 | 184 s |
| dayplan | 19 | 0 | 39 s |
| editorial | 45 | 0 | 1 s |
| hash | 0 | 0 | 0 s |
| layout | 11 | 0 | 19 s |
| levels | 21 | 0 | 12 s |
| links | 38 | 0 | 124 s |
| merge | 23 | 0 | 0 s |
| modelrole | 5 | 0 | 8 s |
| move | 17 | 0 | 14 s |
| nav | 22 | 0 | 46 s |
| nogl | 3 | 0 | 2 s |
| nonply | 6 | 0 | 16 s |
| oldkit | 16 | 0 | 9 s |
| ops | 33 | 0 | 19 s |
| pacer | 27 | 0 | 1 s |
| parse | 9 | 0 | 0 s |
| playbook | 71 | 0 | 27 s |
| preview | 20 | 0 | 134 s |
| regress | 12 | 0 | 13 s |
| remote | 16 | 0 | 34 s |
| rest | 7 | 0 | 65 s |
| review | 19 | 0 | 195 s |
| rigs | 36 | 0 | 7 s |
| s3direct | 10 | 0 | 1 s |
| s3sign | 5 | 0 | 0 s |
| scale | 8 | 0 | 27 s |
| schedule | 39 | 0 | 0 s |
| server | 23 | 0 | 91 s |
| shotpanel | 19 | 0 | 5 s |
| solid | 11 | 0 | 6 s |
| store | 25 | 0 | 21 s |
| sun | 33 | 0 | 0 s |
| tidy | 16 | 0 | 9 s |
| timeline | 24 | 0 | 6 s |
| tour, part new | 37 | 0 |  |
| tour, part own | 17 | 0 |  |
| tour, part phone | 2 | 0 |  |
| tour, part rest | 12 | 0 |  |
| walks | 27 | 0 | 24 s |

## Faults found by these tests, and fixed before release

- **The tutorial's welcome could sit on top of a dialog.** Someone who dropped a scan instead of answering found the card over the load window. It now steps aside. `tidy.mjs`, `auth.mjs` and `move.mjs` failed on this and pass unchanged; `tour.mjs` covers it too.
- **Clicks could slip through the practice room.** About one click in fifty passed between two of its splats and found nothing. The splats now overlap more: none of 3,200 clicks from five places slips through. `tour.mjs` covers it.
- **Header buttons ran off the side** of windows up to about 1080 wide once the project had shots, and the new Tutorial button made it worse. `tour.mjs` covers it from 660 to 1401 wide, in both text sizes.
- **The TechVis server did not start.** `store.js` had come to import `core.js`, and with it the 3D library, which Node does not have. The helper it needed now lives in `store.js`, which imports nothing. `hash.mjs`, `backends.mjs` and the server suites cover this.
- **On a weak computer the picture did not sharpen again after a stop.** A delay from loading the scan was held against every later rest. `rest.mjs` covers it: it fails on the faulty build and passes on this one.
- **After a rest, a weak computer drew at a half or a third of its rate.** The first pictures after a rest were counted as if they were the light ones, and time at rest did not count as recovery. `pacer.mjs` covers the second.
- **A strong graphics card could stay on a coarse picture.** A fixed delay at each sort was counted against detail, though less detail does not shorten it. `pacer.mjs` covers it.
- **With no graphics card, the lightest setting was never applied,** so every splat was drawn. `rest.mjs` covers it.
- **One glide could become two Undo steps** if the page stalled in the middle of it, and Undo pressed during a glide undid more than that move. `nav.mjs` covers both: with only this fix taken out, both checks fail. (The check for the stall was rewritten after the full run, because its first form could not fail. `nav.mjs` was then run again on the same build: 22 passed.)

## Tests changed

- `levels.mjs`: waits for the view to come to rest after a drag before it measures. The distance it demands is unchanged.
- `review.mjs`: waits until the shots' pictures are saved before it counts versions. The same check fails on 1.0.2 too: the extra version was the second shot's picture, not the review.
- `store.mjs`, `server.mjs`, `convertjob.mjs`, `cache.mjs` and `harness.mjs`: the new build's name and storage names.

## Known issues

- **Run six at a time, the heavy server suites can fail by running out of time.** Run four at a time or alone, they pass.
- **`solid.mjs`, "each under a second"** measures time, so it can fail when other suites run beside it.
- **`cache.mjs`, "pixel for pixel"** is the one failure above. It passed in one of three runs in a row on this build, and is just as unsteady on 1.0.2: a scan reopened from its saved copy looks the same, but the two pictures differ by a few bytes. Its other eight checks pass.
- **`s3direct.mjs` failed once** in the full run before this one, when a server under load gave no answer in time. It passed three times on its own and in the full run above.

## Not tested

- The tutorial on a real phone or tablet, with a screen reader, or by people new to TechVis. On a simulated phone every step was run with "Do it for me", and a double-tap was tried by hand; the other touch gestures in its text were not done step by step.
- A phone, a tablet, a Mac, Safari, Firefox, or a real screen faster than 60 Hz. Touch, line-counting wheels, other refresh rates and browsers without a graphics timer are covered by simulated input or by a made-up computer in `pacer.mjs`.
- `big.mjs`: it needs a scan far larger than any on hand here. Loading a scan was not changed.
