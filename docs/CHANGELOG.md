# Changelog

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
