# TechVis: Build 1.0.3, to run on your own computer

TechVis is a tech recce tool for Gaussian splat scans of a location. You move through the scan and place cameras on real rigs, people and kit. Then you play the shots as a cut, plan the shooting day, and export the video, the shot list, the floor plan and files for the editor.

This folder runs all of TechVis on your computer, including its server: projects kept in one place, accounts and sharing, review links, the remote viewport, and scan conversion. Nothing is sent anywhere. Everything stays on your computer.

## Quick start

1. **Install Node.js 20 or newer.** It's free: get the LTS version from https://nodejs.org. You also need **Google Chrome** or **Microsoft Edge**.
2. **Get this folder:** download https://github.com/machsubscriptions-rgb/techvis/archive/refs/heads/local-1.0.3.zip and unzip it. Or run `git clone -b local-1.0.3 https://github.com/machsubscriptions-rgb/techvis.git`.
3. **Start it:**
   - **Windows:** double-click **`Start TechVis.cmd`**. If Windows warns about a downloaded file, choose **More info** and then **Run anyway**.
   - **Mac or Linux:** open Terminal in this folder and run `sh start-techvis.sh`.
4. **Your browser opens at http://127.0.0.1:8790/.** If it doesn't, open that address in Chrome or Edge.
5. **New to TechVis? Take the tutorial.** It offers itself the first time, and the **Tutorial** button, top right, brings it back. It shows you each control and asks you to try it, in a practice room that comes with the app, so no scan is needed.
6. **Load a scan:** drop a `.ply`, `.spz`, `.splat`, `.ksplat` or `.sog` file onto the window. There is also a very small one in **`sample/room.ply`**.

The first start fetches the server's optional parts. This happens once and takes about a minute. Keep the window that opens while you work, and close it to stop TechVis.

**No install at all:** open `dist/index.html` in Chrome or Edge. That is the browser-only version: projects are kept in that browser, and there are no server features.

## New in 1.0.3

- **Smooth movement:** looking, walking and the wheel glide, and detail eases off while you move if the computer needs it.
- **Touch screens** can look around and move.
- **The tutorial and the practice room.**

Added on 29 December, after the first test feedback:

- **Export:** choose the folder and the file names, share a file to another app, 4K, one file per shot, a watermark, a storyboard, a web page for stakeholders, and a crew pack in one ZIP.
- **Moving things:** handles that work as in Unreal Engine. Nothing snaps to the ground unless you ask.
- **Measuring:** distance, from one object to another, height, or a path and its area, shown as you point.
- **The Playbook** in dropdowns, with everything that only explains in Learn.
- **Fixed:** the shot pictures on the left, the live camera figures, and hitches while moving in a big scan.

This build keeps its projects apart from 1.0.2: this folder has its own `server/data/`. To bring work over from 1.0.2, close both, then copy the `server/data/` folder from your 1.0.2 folder into `server/` here.

## Things to try

- **Plan a shot:** add a camera (C), choose a rig and lens, and add stand-in people and kit from the Library. Or pick a shot from the **Playbook**, or type one in words.
- **The Cut:** play every shot in order, grade each shot's colour, and export the MP4.
- **File, Plan the shooting day:** set the place and date. You get the order to shoot the setups in, the times, sunrise and sunset, warnings about a low sun, and a call sheet to print. There's also a CSV and a calendar file.
- **Cut, Match the sun:** grades a shot for the light at the time its setup is shot. It is a grade, not relighting.
- **Export, For the editor:** an EDL, a Final Cut XML and camera notes.
- **Scan panel, On the server:** make a lighter copy of a scan (half, a quarter or a tenth) or an SPZ.
- **Export, Current frame, Draw it on the server:** a 3840-pixel still drawn by the server.
- **Two windows on one project:** open http://127.0.0.1:8790/ in a second window. Each follows what the other saves, and changes made in both are merged.
- **File, Comments and approvals:** make a review link. Someone opening it can comment on each shot and approve it, without an account.
- **The remote viewport:** http://127.0.0.1:8790/remote.html shows the app drawn by the server and streamed as video. This is for devices that can't draw scans themselves.

## Accounts and sharing (optional)

Start it with accounts turned on:

- **Windows:** in Command Prompt, in this folder, run `"Start TechVis.cmd" --auth=accounts`
- **Mac or Linux:** run `sh start-techvis.sh --auth=accounts`

You then get a sign-up page, teams with owners, editors and viewers, File, Share this project, and invitation links. The accounts are kept on this computer only.

## Where your work goes

- **With the server:** projects, scans and accounts are kept in `server/data/` in this folder. To delete everything, delete that folder.
- **With `dist/index.html`:** projects are kept in the browser.

The server only answers this computer (127.0.0.1). It is a test build and has not been made safe for the internet, so please don't open it up to a network.

## Known limits

- **Big scans** need a strong graphics card. On a laptop, choose **Faster for laptops** when you load one.
- **The remote viewport and server stills** use Chrome or Edge in the background. They need the optional parts from the first start.
- **Port 8790 already in use?** Start it on another port. On Windows, run `set PORT=8791` and then `"Start TechVis.cmd"` in Command Prompt. On Mac or Linux, run `PORT=8791 sh start-techvis.sh`.
- Tested in **Chrome on Windows**. Safari and Firefox are not tested yet.
- **Not built yet:** AI frames, relighting a scan, and a hosted cloud version. Everything here runs on your computer.

## Rebuilding from the source (developers)

`dist/` is ready to run. To rebuild it after changing `src/`, run:

    perl build-no-node.pl

Perl comes with Git for Windows, macOS and Linux. `build.sh` does the same with esbuild. `docs/` holds the architecture, the changelog, the product notes and the 1.0.3 test report.

### Building without npm

The libraries (three.js 0.187.0, Spark 2.4.0, mp4-muxer 5.2.2, GLTFLoader and TransformControls) are already bundled in `vendor/techvis-vendor.js`, so a build needs no network:

- `shim/*.js` hands those libraries to `src/` under their usual names.
- **Only exports listed in `shim/` are reachable.** To use something else from three.js, check that it is in the vendor file, then add it to the right shim. The build stops with a message naming the shim if an import is missing.

## Credits and licence

TechVis is built on open-source work: three.js, Spark, mp4-muxer, and Scene by p10node. Their licences and credits are in `CREDITS.md` and must stay with the app.

TechVis itself is shared here **for testing**. It is not open source: please don't redistribute it or use it in another product without permission. Send feedback to the person who gave you this link.
