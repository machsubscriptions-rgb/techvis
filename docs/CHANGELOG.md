# Changelog

## Build 1.0.3, updated 29 December 2026

The first round of test feedback, in the same build. Projects made in 1.0.3 before this open as they were.

### Export
- **Choose where files go.** Pick a folder at the top of Export and everything is saved there from then on (Chrome and Edge). A file is never written over: the second one gets a 2.
- **Choose what files are called:** the project and what it is, or with the date or a version number.
- **Share.** After an export you can watch it and press Share: the computer's own share window opens with the file, and you pick the app. WhatsApp and Email open with your message written; you attach the file there. There is Share on the message for smaller files too, and a list of what you exported since you opened the app.
- **Video:** 4K, full HD or HD; three qualities, Small being for messages; the whole cut, one shot, or every shot as a file of its own; wide with bars or in the shot's own shape, so a 9:16 shot fills a phone; a watermark; and the time left while it is made.
- **A web page for stakeholders:** one file with the video, every shot and the floor plan inside it. It opens in any browser, on a phone too. Press a shot to play from it.
- **A storyboard** as a PDF, six shots to a page. **A picture of every shot** in a ZIP, with the end of those that move. **Copy picture**, to paste a frame into a message. **Measurements** as a spreadsheet.
- **The crew pack:** tick what you want and get it all in one ZIP.

### Moving and turning things
- **Nothing jumps to the ground by itself any more.** A thing stays where you put it. Snap to ground is a button, off until you press it, and Drop to ground puts the selected thing down once.
- **New handles that work as in Unreal Engine:** arrows, squares between them and a ball to move, rings to turn, boxes to scale. What you took hold of stays under the pointer.
- **A bar over the view:** Move, Rotate, Scale, World or Local, steps for moving and turning, Snap to ground. W, E and R do the same when tapped (or 1, 2, 3). Hold Ctrl to snap for a moment, Alt-drag to leave a copy.

### Measuring
- **You see the measurement as you point,** before the second click.
- **Distance, Height, or a Path** with as many points as you like; close it to get the area. Shift keeps a line straight.
- **Object to object:** click a person, a thing or a camera, then another, for how far apart they are. Between their closest points or from middle to middle, and it follows them wherever they go. The list on the left can be clicked too, and **Measure from here** is in the panel of each.
- **Ends can be dragged, and hold on** to a camera or a person, so the measurement follows when they move.
- Rise, distance along the floor and slope in the panel. Copy one or all of them as text.

### The Playbook
- **Everything is in dropdowns:** Build in the scan, By feeling, and Learn. The cards that only explain are all in Learn, on their own.

### Fixed
- **Setting off again right after a stop no longer stutters on a light graphics chip.** The sharp picture is now made on the side, and the view itself stays light behind it.
- **Shot pictures on the left** are drawn for every shot, without looking through it first.
- **Height, tilt and heading** follow the camera as it moves.
- **Hitches while moving in a big scan are gone.** Large copies to and from the graphics card now go a slice at a time. See the test report for the measurements.

## Build 1.0.3: 24 December 2026

Navigation, rebuilt, and a tutorial that teaches the app as you click. A separate release: 1.0.1 and 1.0.2 are unchanged.

### Learn it by doing
- **A click-along tutorial.** A card points at the real control and asks you to try it, then moves on once you have: 27 short steps in five parts, from looking around to exporting. It offers itself once, to someone who has never used TechVis in that browser.
- **The Tutorial button,** top right, brings it back at any time: from the beginning, one part at a time, or where you stopped. It is on the start screen and in Help too.
- **Never stuck:** every step has Back and Do it for me, the cross ends it at any point, and every other control keeps working.
- **A practice room comes with the app,** a small made-up loft, so you can try everything without a scan. The start screen has a button for it. Nothing is downloaded.
- **Your own work is safe.** With your scan open you practise in your own project, and at the end one click takes out what was added. With a project but no scan open, it practises in a new project and offers the way back.
- **The header fits narrower windows.** With shots in the project, Export and Settings could run off the right edge below about 1080 pixels wide. Now the least important words go first and every button stays.

### Moving about
- **Smooth movement.** The mouse, the wheel and the keys no longer move the camera in jumps. Each picture lets out an even share of what you asked for, and the total distance is the same as before.
- **The same at any speed of computer.** A walk covers the same distance whatever the frame rate.
- **All the controls are kept:** every button, key and mouse move, with Shift for faster and Alt for finer.
- **Touch screens work.** One finger looks around, two fingers slide, spreading them pushes in. In 1.0.2 the page itself took the touches.
- **One move, one Undo,** also when you press Undo while the view is still gliding.
- **Trackpad and wheel:** pinching on a trackpad pushes in and out, and the wheel moves as far in browsers that count in lines (Firefox) as in Chrome.

### Keeping pace on any computer
- **Detail follows what the computer can do.** TechVis measures how long each picture takes. When pictures come late while you move, it draws fewer splats, then a smaller picture. When you stop, it sharpens.
- **This works at every Picture quality level**, Sharp included. In 1.0.2, a level picked by hand did not ease off.
- **Fast screens are used:** the screen's own refresh rate is measured, not taken to be 60. A 240 Hz screen is drawn at an even 120.
- **Far less work per picture.** Turning on the spot no longer sorts the whole scan again.
- **No graphics card in use?** Settings now says so, and where to turn it on.

### Measured
A 4.56-million-splat scan, 2560 x 1300 window, Chrome, each build measured on its own:

| Pictures a second | 1.0.2 | 1.0.3 |
|---|---|---|
| Light built-in AMD graphics: walking | 13 | 60 |
| The same: looking around | 26 | 60 |
| RTX 5080: walking | 60 | 60 |
| RTX 5080: looking around | 50 | 60 |
| RTX 5080 kept busy by another program: walking and looking | 19 to 38, varying between runs | 46 to 60, after about a second at 40 |

On the RTX 5080, a picture while looking around takes 2.8 ms of graphics time, where 1.0.2 took 7.0 ms.

### Your projects
- 1.0.3 keeps its own storage. The first time it opens in a browser that has 1.0.2, it copies your projects with their earlier versions, and your settings. 1.0.2 keeps its own.
- Scans kept for quick reopening are not copied: open the scan file once.

### Known limits
- **With no graphics card at all, moving is not smooth:** about 4 pictures a second on a 400,000-splat scan. 1.0.2 took 2 to 7 seconds for each one.
- **On very light graphics chips** the picture at rest has fewer splats than in 1.0.2: about 2.3 million against 3.7 million on the AMD chip above, five seconds after a stop.
- **Not tried** on a phone, a tablet, a Mac, Safari, Firefox or a real high-refresh screen. Those cases are covered by simulated tests only.

## Build 1.0.2: 17 December 2026

Released beside 1.0.1, which is unchanged: 1.0.1 stays at the root of the public site and 1.0.2 is at `/1.0.2/`. The two builds keep separate storage. The first time 1.0.2 opens in a browser, it takes a copy of that browser's 1.0.1 project.

### Your work is kept safely
- **Projects save themselves** a moment after each change. The status line says where they are kept: "Saved in this browser", or "Saved on the TechVis server".
- **If a save fails, you see it.** The status line and the File button say so; nothing fails silently.
- **The last 20 versions of every project are kept.** Open an earlier one from File › Earlier versions of this one, and switch projects from File › Recent projects.
- **Two windows on the same project never overwrite each other.** A window with nothing unsaved follows the other's saves as they happen. When both have changed things, the two are merged item by item: nothing is lost, no copy is made, and you are told. Only if a window does not know which version it started from are its changes kept as a copy, named "(copy)", and you are told where to find both. (Earlier on 17 December a stale window's changes were always kept as a copy; see "Working together" below.)
- **New and Open never discard a session with only a scan in it.**
- **A damaged project file is refused.** What you had open stays as it was.
- **Scans are recognised by their contents, not their name.** A different file called scan.ply no longer joins your project unasked; a renamed copy of the right scan still does.

### Fixes from the audit
- **SPLAT, SPZ, KSPLAT and SOG scans:** they now show their splat count, find their floor and stand the right way up, the same as the PLY of the same scan.
- **Scale:** setting the scale when things are already placed asks whether to move them with the scan. Real sizes are kept, and one Undo puts everything back.
- **MP4 length:** the exported video is exactly as long as the cut.
- **Typed shots:**
  - "1.5 m" is no longer read as list item 1;
  - "35 to 85 mm" is a zoom;
  - "no zoom" is understood;
  - a second move is reported rather than lost.
- **Kit list:** it counts what one setup needs at once, and which shots use each item.
- **Colour in the shot list:** the spreadsheet shows the grade for all shots as well as each shot's own.
- **Model dialog:** pressing Esc in "What is this model?" adds nothing.
- **No 3D graphics:** in a browser with 3D graphics off, the page says how to turn them on instead of showing an empty window.
- **Small windows:** at 800 × 600 "Choose a file" is on screen, and on a phone the panels stack under the view.

### New: the TechVis server (local development)
- **What it does:** keeps projects and scans on a server, so any browser that can reach it opens the same project.
- **Remote viewport:** draws scans on the server's graphics card for browsers that cannot, and makes videos there.
- **Where it runs:** this computer only. **It is not a cloud service.** See docs/REMOTE_VIEWPORT_POC.md.

### Later on 17 December
- **Fix:** a shot's picture drawn again after a save, unchanged, saved a new version with nothing in it. A second window on the project then had its next change kept as a copy for no reason. Now nothing identical to the last save is saved again.
- **Fix:** the save status gives the time of the version opened.
- **Server, Phase 2 (local development):**
  - projects can be kept in PostgreSQL (`--db`);
  - scans in an S3 bucket (`--s3`);
  - the remote viewport streams WebRTC H.264 at a few Mbit/s instead of MJPEG at nearly 50.
- **Server, accounts (local development, `--auth=accounts`):**
  - sign in with a password or an OpenID Connect provider;
  - teams with owners, editors and viewers; File, Share this project; invitation links;
  - a project shared to look opens as View only, and File, Make my own copy makes one to work on;
  - the Account page: your name, password, teams, invitations, and the team's log;
  - without the flag, the server works as before.
- **Moving projects (Phase 2.4):**
  - File, Save all projects as one file: every project in this browser, with its 3D models, in one file;
  - File, Bring in projects: reads that file on a TechVis server or in another browser, then asks for the scan files and sends each once;
  - on a server, it also offers projects kept in that browser only, and says so when the app opens;
  - on a server, 3D models are kept there too, so a project opens with its models in any browser.
- **Fix (server):** a scan's fingerprint was never recorded, so a scan already on the server was never recognised by it.
- **Fix (server, accounts):** an account call answered once was then answered again, which logged an error. People saw nothing wrong.

### The rest of the plan, done free and locally (17 December)
Nothing here is deployed or paid for. Server features run on the local development server only.

**Planning the shoot (in every edition)**
- **File, Plan the shooting day:**
  - where the shoot is (latitude, longitude, which way is north) and when (date, call, wrap, a meal break);
  - the setups in the order to shoot them, each with an estimated time;
  - the sun at each setup, with a warning for a camera facing a low sun or a setup after sunset.
- **Call sheet:** a page to print or save as PDF.
- **Day exports:** the day as a spreadsheet (CSV) and as a calendar file (.ics).
- **The sun in the scene:** an arrow towards the sun and the way shadows fall, at the time you choose, in the live view only.
- **Match the sun (Cut, Colour):** grades a shot for the light at the time its setup is shot. It is a grade, not relighting, and says so.
- **Export, For the editor:** an EDL, a Final Cut XML and camera notes, lined up with the previs video.

**Server care (local development)**
- **Backups:**
  - `--backup-dir` with scheduled backups, each checked against its manifest;
  - `--restore` into an empty server, disk or PostgreSQL.
- **The Server page (`/server.html`, admins):** status, backups with a Check button, accounts with password-reset links, and the app's errors.
- **Monitoring:** `/api/metrics` for monitoring tools.
- **Errors:** the app's errors go to its server. In the browser-only edition they stay in the browser (Settings, Advanced, Errors).
- **Direct links to the bucket:** with `--s3-direct`, scans go straight from the S3 bucket to the browser through signed links. This is tested against a local S3 stand-in.

**Working together (local development)**
- **Live updates:** what one window saves appears in the others as it happens, and your view and selection stay put.
- **Merging:** two windows changing different things are merged item by item. The same thing changed in both keeps the later change, and you are told.
- **Presence:** coloured dots for who else is on the project, and outlines where their cameras are. The outlines never appear in an export.
- **Review links (File, Comments and approvals):**
  - links that need no sign-in, for comments on each shot and approvals;
  - an editor can withdraw a link, and resolve or remove comments.

**Remote viewport and scans on the server (local development)**
- **The picture:**
  - the bitrate follows the connection;
  - a sharp still covers the video when the view settles;
  - candidates are exchanged as they are found (trickle ICE);
  - ICE and TURN servers come from `TV_ICE_SERVERS`. A TURN relay itself is untested.
- **Speed:** `TV_RENDER_POOL` keeps app pages ready.
- **The thin client:** pinch to move, drop a scan on the picture, paste into text boxes, and reconnect by itself.
- **Scan panel, On the server:**
  - make a lighter copy (half, a quarter or a tenth of the splats) or an SPZ;
  - the copy loads as a scan of its own.
- **Export, Current frame, Draw it on the server:** the server's browser draws the 3840-pixel still.
- **Status line and File menu:** the status line says when a scan is going up, coming down or being converted. The File menu says where the project is kept.

**Not done, and why**
- **Staging deployment and the GPU benchmark:** they need paid services.
- **AI frames:** they need your choice of provider and your own key.
- **A native splat renderer for stills (gsplat):** it needs large downloads and CUDA.
- **Docker files (in `deploy/`):** written but untested, because Docker is not installed here.

## Final Build 1.0.1: 12 December 2026
The first public release of TechVis. Its build notes are not part of this package.
