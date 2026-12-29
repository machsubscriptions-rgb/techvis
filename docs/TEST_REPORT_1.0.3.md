# Test report: Build 1.0.3, updated 29 December 2026

*Run on 2026-12-29 on the development PC (Windows 11, NVIDIA GeForce RTX 5080 and built-in AMD graphics). Browser suites drive the installed Chrome, drawing on the graphics card (`TV_GPU=1`); `rest.mjs` draws in software, as it stands for a weak computer. One suite at a time.*

## Summary

54 suites, 1282 checks passed, 0 failed, all on the build of 29 December. `hash.mjs` and `rclone-s3.mjs` report by their exit code, not by numbered checks. Every suite ran in one go on the last build, the one with Object to object in it. New since 24 December: `export`, `gizmo`, `measure`, `gap`, `thumbs` and `live`.

## Navigation, measured on 29 December

The same 4.56-million-splat scan in a project with 14 people and 9 shots, 2560 x 1300 window, headless Chrome. "Late" is a picture that comes more than 25 ms after the one before it. The screen ran at 60 Hz for the earlier runs of the day and at 120 Hz for the last one. Object to object was added after that; it adds no work to a picture unless there is such a measurement in the scene, and the navigation was not measured again.

**The build published on 29 December, while moving** (4 to 10 seconds a run, one run each):

| | Pictures a second | Late | Longest gap |
|---|---|---|---|
| RTX 5080: walking and looking, first move after loading | 120 | 0 | 9 ms |
| RTX 5080: stop and go | 119 | 0 | 17 ms |
| RTX 5080: stop and go, again | 119 | 0 | 17 ms |
| AMD built-in: walking and looking, first move after loading | 118 | 0 | 17 ms |
| AMD built-in: stop and go | 113 | 2 | 33 ms |
| AMD built-in: stop and go, again | 109 | 10, of which 4 once it was moving | 75 ms |

The build of 24 December, in the same project at 60 Hz: single hitches of up to 217 ms on the RTX 5080, and 6 or 7 late pictures a move with gaps of up to 100 ms on the AMD chip.

**Setting off again after a stop, AMD built-in:** fifteen moments between 1.2 and 3.6 seconds after stopping, a second of movement each.

| | Pictures | Late | Longest gap |
|---|---|---|---|
| Sharp picture made in the view itself (earlier on 29 December) | 1,378 | 117 | 159 ms |
| Sharp picture made on the side (final build) | 1,992 | 4 | 100 ms |

- **An earlier reading was too good.** On the morning of 29 December the AMD chip was measured once with no late pictures. Later runs of that same build gave 2 to 15 late pictures in the first move after loading. The cause was setting off while the sharp picture was being made; that is what the final build changes.
- **At rest, AMD built-in:** 1.4 to 1.5 million splats, as before the change (1.5 million). The two pictures look the same side by side.
- **Shot pictures:** all nine were there within 0 to 4 seconds of rest at the end of these runs; in runs earlier in the day it took up to 24 seconds after loading and moving.


## Navigation, measured on 24 December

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
| accounts | 57 | 0 | 6 s |
| auth | 29 | 0 | 63 s |
| backends | 50 | 0 | 3 s |
| cache | 10 | 0 | 26 s |
| carry | 12 | 0 | 5 s |
| cast | 9 | 0 | 4 s |
| collab | 16 | 0 | 14 s |
| convert | 61 | 0 | 18 s |
| convertjob | 15 | 0 | 25 s |
| cut | 44 | 0 | 16 s |
| cut-export | 17 | 0 | 27 s |
| dayplan | 19 | 0 | 5 s |
| editorial | 45 | 0 | 0 s |
| export, part files | 18 | 0 | 5 s |
| export, part packs | 13 | 0 | 41 s |
| export, part video | 14 | 0 | 19 s |
| gap | 32 | 0 | 12 s |
| gizmo, part move | 23 | 0 | 8 s |
| gizmo, part turn | 27 | 0 | 13 s |
| hash | 0 | 0 | 1 s |
| layout | 11 | 0 | 8 s |
| levels | 21 | 0 | 8 s |
| links | 38 | 0 | 6 s |
| live | 7 | 0 | 9 s |
| measure | 27 | 0 | 13 s |
| merge | 23 | 0 | 1 s |
| modelrole | 5 | 0 | 5 s |
| move | 17 | 0 | 12 s |
| nav | 22 | 0 | 27 s |
| nogl | 3 | 0 | 2 s |
| nonply | 6 | 0 | 6 s |
| oldkit | 16 | 0 | 6 s |
| ops | 33 | 0 | 16 s |
| pacer | 27 | 0 | 1 s |
| parse | 9 | 0 | 1 s |
| playbook | 75 | 0 | 22 s |
| preview | 20 | 0 | 18 s |
| rclone-s3 | 0 | 0 | 0 s |
| regress | 12 | 0 | 7 s |
| remote | 16 | 0 | 26 s |
| rest | 9 | 0 | 21 s |
| review | 19 | 0 | 92 s |
| rigs | 36 | 0 | 4 s |
| s3direct | 10 | 0 | 2 s |
| s3sign | 5 | 0 | 0 s |
| scale | 8 | 0 | 8 s |
| schedule | 39 | 0 | 0 s |
| server | 23 | 0 | 30 s |
| shotpanel | 19 | 0 | 3 s |
| solid | 11 | 0 | 5 s |
| store | 25 | 0 | 11 s |
| sun | 33 | 0 | 0 s |
| thumbs | 10 | 0 | 21 s |
| tidy | 16 | 0 | 4 s |
| timeline | 24 | 0 | 4 s |
| tour, part new | 38 | 0 | 65 s |
| tour, part own | 17 | 0 | 34 s |
| tour, part phone | 2 | 0 | 52 s |
| tour, part rest | 12 | 0 | 44 s |
| walks | 27 | 0 | 14 s |

## Faults found and fixed before the update of 29 December

Found by the suites:

- **A weak computer took too long to sharpen the picture,** after large copies were cut into slices: with very long frames, the share of a frame allowed for copying was too small. It now grows with the length of the frame. `rest.mjs` failed on this and passes unchanged.
- **The server could not say where the handles are,** because it still asked for the old ones. `server.mjs` failed on this and passes unchanged.
- **After a storyboard, a web page or the pictures, the app stayed in the Cut** instead of going back to where it was started. `export.mjs` covers it.

Found by measuring:

- **A light graphics chip stuttered when you set off while the sharp picture was being made,** for up to a second. The view had taken on the heavy scan and had to go back to a light one first. The sharp picture is now made by a second renderer on the side. `rest.mjs` has a check that fails on the build before.
- **While the faults below were being fixed, one line lost its second half,** so the time spent copying was not counted and copies were not shared out between frames. It was found the same day, by measuring; no suite had noticed. `live.mjs` now checks it, and fails on that build.

Found while Object to object was added, later the same day:

- **The angle in the panel of a measurement was cut off** ("8.2° do…"), and a long name pushed the number out of the list on the left. `gap.mjs` covers the first.
- **Finding the closest points of a detailed model took up to 109 ms** while the other thing moved, in the first version. It takes 1 to 3 ms now for a model of 135,200 triangles; `gap.mjs` checks both the speed and the answer. Ten such measurements between people cost 0.1 ms a picture at rest, and about 4 ms when all the people move at once.
- **The tutorial's Measure step could not be finished by hand** if Object to object had been used last. `tour.mjs` covers it, and fails without the fix.

Found by two reviews of the code, nineteen in all. Each check that covers one was also run on the build before, where it fails, apart from those marked *.

- **Export.** The chosen folder was used only once Export had been opened after a restart. The web page could carry the video of an earlier state of the project. Words for sharing could name the wrong project or the wrong kind of file. Long words and Chinese or Japanese ran out of their storyboard card. Names in other scripts were garbled in the measurements table, and a name could run as a formula. A camera that moves by following something had no end picture. With shots left out of the cut, Export did not say which shots it meant. A frame too big for the computer's encoder led to a recording of the whole cut; it is now made at the next size down, and says so*. Where a browser cannot make the video, the web page and the crew pack now say it is missing (not tested: every browser here can).
- **Measuring.** With the view at rest, the number stood still while you pointed. Names could not be clicked. A tap on an end counted twice*. The area of a wall was that of its shadow on the floor*.
- **Handles.** Scaling jumped when it passed the middle. A copy of a camera, taken half way through its move, jumped to the start. W or E pressed during a drag ended it*. The tip promised that End drops a camera's rig, where End goes to the end of the shot.
- **The view.** A graphics card reset at the wrong moment could stop the view for good. A scan taken away left a list of its own on the card*.

## Tests changed for the update of 29 December

- `cut-export.mjs`: looks at the walking person at every drawn frame. It used a 60 ms clock, which misses frames now that they are drawn on the graphics card. The person's place was the same at all 12 frames in the build before.
- `auth.mjs`: waits until the sign-in page has fetched who sent the invitation before it reads the sentence. It failed on this once, in an earlier full run of the day; the wording it demands is unchanged. It has passed in every run since.
- `rest.mjs`: reads how many splats the picture on the screen was drawn with, as the sharp one no longer comes from the view's own renderer. What it demands is unchanged.
- `tour.mjs`: the new step, "Move them", 27 steps in all. It now comes to the Measure step with Object to object used last.
- `gap.mjs` is new: 32 checks for measuring from one object to another. One compares the closest points with trying every spot of one thing against every spot of the other, in three positions. The build before has no such option, and the suite fails there.

## Known issues

- **On a light graphics chip there can still be one short hitch,** up to about 100 ms at its longest here, if you set off in the very moment the sharp picture is drawn (some two to three seconds after a stop). It is one piece of work for the graphics card and cannot be called back.
- **With no graphics card at all, moving is not smooth:** a few pictures a second. This has not changed since 24 December.
- **WhatsApp and Email cannot be handed a file by a web page.** The message opens written; you attach the file. The computer's own share window does pass the file on.
- **Choosing a folder works in Chrome and Edge only.** Elsewhere, files go to the browser's Downloads.

## Not tested in this update

- **The real folder window, the real Windows share window, WhatsApp and Mail.** The tests use stand-ins for the windows, and read the links without opening them. Saving into a folder was run for real in the browser's private file system, also after a reload.
- **The web page for stakeholders on a real phone.** It was looked at in a phone-sized window in Chrome.
- **4K video of a long cut.** Sizes and shapes were checked on short cuts.
- A tablet, a Mac, Safari, Firefox, or a real screen faster than 60 Hz. The new handles were tried with a mouse only.
- `big.mjs`: it needs a scan far larger than the one measured here.
- The tutorial with a screen reader, or by people new to TechVis.


## Faults found and fixed before the release of 24 December

- **The tutorial's welcome could sit on top of a dialog.** Someone who dropped a scan instead of answering found the card over the load window. It now steps aside. `tidy.mjs`, `auth.mjs` and `move.mjs` failed on this and pass unchanged; `tour.mjs` covers it too.
- **Clicks could slip through the practice room.** About one click in fifty passed between two of its splats and found nothing. The splats now overlap more: none of 3,200 clicks from five places slips through. `tour.mjs` covers it.
- **Header buttons ran off the side** of windows up to about 1080 wide once the project had shots, and the new Tutorial button made it worse. `tour.mjs` covers it from 660 to 1401 wide, in both text sizes.
- **The TechVis server did not start.** `store.js` had come to import `core.js`, and with it the 3D library, which Node does not have. The helper it needed now lives in `store.js`, which imports nothing. `hash.mjs`, `backends.mjs` and the server suites cover this.
- **On a weak computer the picture did not sharpen again after a stop.** A delay from loading the scan was held against every later rest. `rest.mjs` covers it: it fails on the faulty build and passes on this one.
- **After a rest, a weak computer drew at a half or a third of its rate.** The first pictures after a rest were counted as if they were the light ones, and time at rest did not count as recovery. `pacer.mjs` covers the second.
- **A strong graphics card could stay on a coarse picture.** A fixed delay at each sort was counted against detail, though less detail does not shorten it. `pacer.mjs` covers it.
- **With no graphics card, the lightest setting was never applied,** so every splat was drawn. `rest.mjs` covers it.
- **One glide could become two Undo steps** if the page stalled in the middle of it, and Undo pressed during a glide undid more than that move. `nav.mjs` covers both: with only this fix taken out, both checks fail. (The check for the stall was rewritten after the full run, because its first form could not fail. `nav.mjs` was then run again on the same build: 22 passed.)

## Tests changed for the release of 24 December

- `levels.mjs`: waits for the view to come to rest after a drag before it measures. The distance it demands is unchanged.
- `review.mjs`: waits until the shots' pictures are saved before it counts versions. The same check fails on 1.0.2 too: the extra version was the second shot's picture, not the review.
- `store.mjs`, `server.mjs`, `convertjob.mjs`, `cache.mjs` and `harness.mjs`: the new build's name and storage names.

