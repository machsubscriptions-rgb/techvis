# TechVis 1.0.3: architecture

*Section 2a, on navigation and the tutorial, was added on 2026-12-24 for build 1.0.3, and section 2b, on the feedback round, on 2026-12-29. The rest is as written for 1.0.2; line counts and sizes are of that build.*

*Written 2026-12-17 for build 1.0.2. It covers what exists today, what was added in 1.0.2, and the target cloud architecture. Throughout, **"local development implementation"** means code that runs on one computer with the same interfaces the cloud service will have. **None of it is a cloud deployment.** Nothing has been hosted, bought or put on the internet.*

## 1. What TechVis is today (Phase 0 inspection)

TechVis is a single-page app made of ES modules (`src/`). The build turns them into one `dist/app.js` (4.43 MB) with no server-side code. It is built with `perl build-no-node.pl` and runs from any static host, such as GitHub Pages for 1.0.1.

### 1.1 Module dependency map

| Module | Lines | Imports | Role |
|---|---|---|---|
| `main.js` | 4,604 | core, props, shots, data, ply, viewer, grade, items, walks, links, thumbs, playbook, shotparse, store; three, GLTFLoader, mp4-muxer | UI, commands, intake, export, the project store client, the server client |
| `viewer.js` | 994 | core, ply, fx, grade, scancache; three, Spark | WebGL renderer, scan loading, stats, floor, solid map |
| `shots.js` | 1,053 | core, props | Rigs, channels, camera evaluation |
| `playbook.js` / `playbook-data.js` | 1,429 / 191 | core, shots, data, items | 177 techniques, shot building |
| `items.js` | 566 | core, data, viewer, props, walks, links, shots; TransformControls | Selection, the move/turn gizmo, helpers |
| `props.js` / `models.js` | 481 / 274 | core / three | People, kit, models |
| `links.js`, `walks.js`, `thumbs.js` | 166, 127, 90 | core, viewer, shots, props | Follows, walk routes, thumbnails |
| `core.js` | 176 | three | State `A` (S = project, U = UI), undo/redo, `edits.n`, IndexedDB for handles and assets |
| `store.js` (new in 1.0.2) | 191 | none | ProjectRepository (browser or server), `checkProject`, `fingerprint` |
| `shotparse.js`, `ply.js`, `grade.js`, `scancache.js`, `fx.js`, `data.js` | 30–337 | none, or three or Spark | Parsing, PLY header, colour, scan cache, effects, tables |

`main.js` is the hub, and almost every feature passes through it. Below it the graph has no cycles. `store.js` has no imports at all, so Node uses the same file (see `server/services/assets.mjs`). Keep it so: an import of `core.js` there brings in three.js, and the server no longer starts.

### 1.2 Dependencies on the browser and the device

| Capability | Where | Used for | With no cloud | With the server |
|---|---|---|---|---|
| WebGL 2 | viewer.js | Drawing the scan | Required | Optional: the remote viewport draws it on the server |
| IndexedDB | core.js, scancache.js, store.js | Projects, file handles, 3D models, the scan cache | Projects in `techvis-projects` | Projects on the server; the scan cache is still local |
| localStorage | main.js, store.js | UI settings, the view per project | `techvis102.*` keys | The same |
| File System Access (`showSaveFilePicker`, handles) | main.js | Reopening scans, saving a copy | Chrome and Edge only | Not needed: scans come from the server |
| WebCodecs `VideoEncoder` with mp4-muxer | main.js | MP4 export | On the user's machine | Also an export job on the server |
| MediaRecorder | main.js | Fallback export | Browsers without WebCodecs | |
| BroadcastChannel / EventSource | main.js | "Changed in another window", "changed elsewhere" | Same browser only | Every browser on the server |

### 1.3 State and persistence

- **Project state** lives in `A.S`, a plain JSON-serialisable object. UI state lives in `A.U`.
- `commit()` takes an undo snapshot and increments `edits.n`. That counter is what decides whether there is anything unsaved.
- **Scans are never inside a project.**
  - Before 1.0.2 a project named its scan by **filename**. That was the cause of TV-01.
  - From 1.0.2 each scan entry carries `fp`, a fingerprint of three 1 MB pieces plus the file size, and its `bytes`.
  - With a server, each scan entry also carries `asset`, the SHA-256 of the file.

## 2. What 1.0.2 adds

### 2.1 The project store (TV-01 to TV-06)

- **Every save is a revision.** A save names its `baseRev`. A save from a stale base is refused by the store; the window then merges its work into the newest version item by item (`merge.js`, three tries) and saves that. Only when it does not know its base, or the merge keeps meeting newer saves, is its work kept as a copy (TV-02). A window with nothing unsaved follows newer saves in place.
- **Twenty revisions are kept per project.** File › Earlier versions of this one opens any of them.
- **Opening a project is transactional.** `checkProject` validates and fills it first, and the open state is restored on any error (TV-04).
- **Save failures are visible.** They show in the status line and on the File button (TV-05).
- **Dirty tracking counts edits.** An edit made during a save stays dirty (TV-06).
- **1.0.2 has its own storage.** It uses its own IndexedDB names and localStorage keys. It reads 1.0.1's project once and never writes it, so both builds can share an origin.

### 2.2 The service layer

| Service in the brief | 1.0.2 status | Where |
|---|---|---|
| **ProjectRepository** | Implemented. Two back ends with one interface: browser (IndexedDB) and server (HTTP). | `src/store.js` |
| **ProjectStorageService** | Two back ends, one interface. **Disk** (the default): files with atomic writes, revisions and a write queue per project. **PostgreSQL** (`--db`): projects and revisions as rows, the `baseRev` check as one compare-and-set `UPDATE` inside a transaction. The PostgreSQL version is tested on PGlite, the Postgres engine run inside the process; it has **not** been run against a separate Postgres server. | `server/services/projects.mjs`, `projects-pg.mjs` |
| **AssetRepository** | Content-addressed by SHA-256 and indexed by fingerprint, kept on **disk** (the default) or in an **S3 bucket** (`--s3`): a SigV4 client of its own (`s3.mjs`, no SDK) with multipart upload above 16 MB. The S3 version is tested against `rclone serve s3` on this PC; it has **not** been run against Cloudflare R2 or AWS. | `server/services/assets.mjs`, `s3.mjs` |
| **UploadService** | Implemented as a **local development** version: resumable uploads (pieces must start where the server's copy ends), checked by SHA-256 on completion. It carries scans and, on a server, 3D models too (a project names a model's bytes as `p.sha`). | `server/services/assets.mjs`; the client is in `main.js` (`uploadToServer`) |
| **MigrationService** (moving projects) | Implemented:<br>• the browser edition writes all its projects and their 3D models into one file (File, Save all projects as one file);<br>• File, Bring in projects reads it, on a server or in another browser. On a server it also offers projects kept in that site's own browser storage.<br>Ids are kept unless taken, models go with them, and scans the team has already are named by fingerprint and size. The scan files are then asked for, matched by what is in them and sent once each. A browser never keeps scans, so they cannot travel in the file. | `main.js` (`exportAllProjects`, `bringInDialog`) |
| **SceneService** | **Partly.** Validation and migration are separate (`checkProject`). The scene model is still `A.S` inside main.js and core.js, not a service. | `src/store.js` |
| **RenderService / RenderSessionManager** | **Proof of concept, local.** The app runs in headless Chrome on the server's GPU. The picture goes out as **WebRTC H.264** (the page captures its own tab), with MJPEG as the fallback, and mouse and keys come back.<br>• Trickle ICE, with ICE and TURN servers from `TV_ICE_SERVERS` (a relay is untested).<br>• The thin client sets the bitrate cap by how the stream arrives.<br>• A sharp still when the view settles.<br>• `TV_RENDER_POOL` keeps pages booted.<br>• Idle sessions close after 5 minutes. | `server/services/render.mjs`, `server/public/remote.html` |
| **ExportService** | **Local.** Jobs on the server:<br>• `export-video`: the cut's MP4;<br>• `render-still`: a shot's 3840-pixel frame;<br>• `convert-scan`: a PLY thinned, in levels of detail, or as SPZ, kept as a new scan. | `server/services/jobs.mjs`, `convert.mjs` |
| **BackupService** | **Local.** Backups of projects with their revisions, scans and accounts, with a manifest of SHA-256 sums written last, checked, pruned, and restored into an empty server (`--restore`). | `server/services/backup.mjs` |
| **ReviewService** | **Local.** Review links (only their hash is kept), comments per shot, and approvals (one per person per shot). A link reaches only its project and that project's scans. | `server/services/reviews.mjs` |
| **Planning** (no service: runs in the page) | The sun's place and times (`sun.js`), the shooting order and day (`schedule.js`), and EDL, FCPXML and camera notes (`editorial.js`). Pure functions with no DOM, run in the page and in Node alike. | `src/sun.js`, `src/schedule.js`, `src/editorial.js` |
| **JobQueueService** | Implemented as a **local development** version: in-process, one job at a time, persisted to disk. A job interrupted by a restart is marked failed, never lost silently. | `server/services/jobs.mjs` |
| **AutosaveService** | Implemented inside main.js: `storeSave`, `saveLocal`, `flush`. It runs 400 ms after a change, one save at a time, and retries without thumbnails when storage is full. It is not yet a separate module. | `src/main.js` |
| **RecoveryService** | Implemented through revisions, Earlier versions, conflict copies and the one-time 1.0.1 import. | `src/main.js`, `src/store.js` |
| **AuthenticationService** | Implemented as a **local development** version with `--auth=accounts`:<br>• accounts with passwords (scrypt) and OpenID Connect sign-in (PKCE, state, nonce, ID token signature checked);<br>• sessions in an HttpOnly, SameSite=Lax cookie, kept as their hash;<br>• limits on sign-up and wrong passwords.<br>Without the flag, the 1.0.2 behaviour is unchanged: no accounts, an optional shared key (`TV_TOKEN`). With accounts, the server refuses to listen beyond this computer unless `--public-url` is https. | `server/services/accounts.mjs`, `oidc.mjs`, `server/server.mjs` |
| **AuthorisationService** | With accounts:<br>• teams with owner, editor and viewer roles, and per-project shares;<br>• every project, scan, render session and job is checked against them. Someone with no access gets 404, as if it were not there; a viewer who saves gets 403.<br>Render sessions and server exports run signed in as the person who started them. | `server/services/accounts.mjs` |
| **CollaborationService** | **Local.**<br>• Every browser on a project hears when it is saved (server-sent events), only if it may read it, and follows the newer version in place.<br>• A stale save is merged with the newer one item by item (`merge3`); where both changed one field the later wins and says so.<br>• Presence: dots and camera outlines of the others on the project.<br>• Share this project, team invitations, view-only projects, Make my own copy, a team log.<br>There is no CRDT (two people typing in one field at once), and no email is sent: invitations are links. | `server/server.mjs`, `src/merge.js`, `main.js`, `server/public/` |

### 2.3 The local server

The server is `server/server.mjs`, on Node alone by default. Its optional pieces are loaded only when asked for:

- **Playwright** for render sessions and export jobs;
- **PGlite** or **pg** (`npm install` in `server/`) for `--db`.

It chooses where things are kept when it starts:

| | Projects | Assets (scans, models) |
|---|---|---|
| Default | `server/data/projects/` on disk | `server/data/assets/` on disk |
| `--db=pglite` | PostgreSQL in the process (PGlite), files in `server/data/pglite/` | |
| `--db=postgres://…` | a PostgreSQL server | |
| `--s3=<endpoint> --s3-bucket=<name>` | | an S3 bucket; keys in `TV_S3_KEY` and `TV_S3_SECRET`, never on the command line |

Uploads in progress are kept on the server's disk in every case and go into the store whole, once their SHA-256 is checked. `GET /api/health` reports which stores are in use.

- It serves `dist/` with `window.TECHVIS_SERVER` written into the page. That is how the app knows to keep projects on the server.
- It listens on `127.0.0.1:8790` by default and keeps its data in `server/data/`, which git ignores.
- The API is listed at the top of the file.

```
browser (app, WebGL)  ──HTTP──>  server.mjs ── projects.mjs     disk: server/data/projects/<id>/rev-*.json
        │                          │        │  or projects-pg  PostgreSQL: tv_projects, tv_revisions, tv_meta
        │                          │        ├─ assets.mjs       disk: server/data/assets/<sha256>
        │                          │        │  + s3.mjs        or an S3 bucket: assets/<sha256>
        └──── SSE: saved ◄─────────┤        ├─ jobs.mjs         server/data/jobs/<id>.json, .mp4
                                   │        └─ render.mjs ── headless Chrome (GPU) running the same app
thin client (remote.html, no WebGL) ◄── WebRTC H.264 (or MJPEG) ──┘ ◄── input (mouse, keys)
```

## 2a. What 1.0.3 adds: navigation

Two ideas, in two places. Nothing in either is tuned to one computer.

### Movement (`viewer.js`, `letGlide` and `updateNav`)

- **Events never move the camera.** The pointer, the wheel and the fingers add to a set of glides. Each frame lets out a share of what is left, worked out exactly for the time that frame covers. Uneven events come out as even movement, and the total is exactly what was asked for.
- **The frame rate does not change the movement.** Walking and the arrow keys ease in and out with an exact formula, so a second of walking covers the same distance at 20 or 144 frames a second.
- **A glide belongs to one view.** Go to, entering or leaving a camera, Undo and the Plan drop whatever was still gliding.

### Pace (`pacer.js`, no DOM, tested on its own)

- **One number, `p` from 0 to 1, says how much of the quality ceiling is used while moving.** It sets the number of splats, then the picture size, then how far out each splat's soft edge is drawn.
- **It goes by what is measured:** frames that come late, the graphics time where the browser gives it (`EXT_disjoint_timer_query_webgl2`), and how long the page was held up. The type of graphics card only sets the first guess. Where a computer settles is remembered per graphics card and level.
- **The refresh rate is measured.** A computer too weak for every refresh draws every second or third one evenly.
- **At rest the picture sharpens in steps.** On a weak computer the sharp picture is made on the side, by the second splat renderer that also draws the shots' pictures (`sharpen`, `sideSharp`), and put on the screen once ("parked"). The view itself keeps its light scan all along, so the next move starts at full speed, also when you set off while the sharp picture is still being made. What the side renderer still had to copy is dropped at that moment (`gone` in `slices.js`).

### The splat library (`viewer.js`, `easeSpark`)

Spark 2.4.0 is not changed; its methods are wrapped. Left alone it reworks and re-sorts every splat on any change of view, because a scan's colour can depend on the direction it is seen from. The order and the colour depend on where the camera is, not on which way it looks, so both are now updated a few times a second, spaced by what they cost on this computer. Choosing the level of detail has its own, slower pace.

### The tutorial (`tour.js`) and the practice room (`practice.js`)

- **It runs over the real app.** `tour.js` knows nothing about TechVis: it draws the card and the ring, and every 120 ms asks the current step whether it is done. The steps themselves are a list in `main.js` (`TOUR_STEPS`), each with the control to point at, how to get the app to where the step can be done, how to tell it has been done, and how to do it for you. A change to a control means a look at its step; `test/tour.mjs` does all of them with real clicks.
- **Nothing is locked.** The layer takes no pointer events except on the card, so every control keeps working.
- **What it adds is known by id:** everything that appears while it runs, in the project it began in. Taking it out is one commit.
- **The practice room is made in code** as an ordinary splat `.ply` (about 220,000 flat splats, 12 MB in memory), so it works from a file and offline. It is the same bytes every time and is recognised by its file name. Changing the room changes it under projects already made in it.
- **"First time"** means no settings from any build and no stored projects.

### Storage

1.0.3 has its own names (`techvis103…`). The first time it opens in a browser that has 1.0.2, it copies that build's projects with their versions, settings and file links. It only reads 1.0.2's storage. Copies of scans kept for quick reopening are not carried over.

## 2b. What the 29 December update adds to 1.0.3

| Module | Imports | Role |
|---|---|---|
| `outbox.js` | core | The one way out for exported files: the chosen folder, names that never write over a file, sharing, a ZIP writer, a PDF writer, the list of recent exports |
| `handout.js` | none | Draws the storyboard pages and writes the web page. It is handed finished words and pictures |
| `gizmo.js` | three | The move, turn and scale handles, drawn at one size on the screen. It replaces three's TransformControls |
| `measure.js` | core; three | What a measurement is, its readings, and their words and CSV. No drawing |
| `nearest.js` | three | The closest points of two things from their real triangles, for Object to object |
| `slices.js` | three | Large copies to and from the graphics card, a slice at a time |

- **Files.** Every export calls `OUT.save(name, data, type)`. The folder handle is kept in IndexedDB beside the scan handles. The browser only asks for permission straight after a click, so long jobs call `OUT.ready()` before they start.
- **Rendering to files.** `studio()` in `main.js` takes the view over, runs the work and always gives the app back. The video (`makeVideos`, a file per group of shots) and the picture of every shot both run in it.
- **The web page** keeps the video as text and hands it to the player as a Blob, because phones do not play a video written into an address. Nothing in it is fetched.
- **Sharing** is the browser's own `navigator.share` with files. Where a browser will not pass a file on, the window offers links with the message written. TechVis uploads nothing.
- **Late frames in a big scan** came from three things: Spark sorting and choosing the level of detail with one whole-scan copy each way, waiting for the graphics card to answer, and uploading a whole texture at once. `slices.js` reads 1 MB and uploads 0.5 MB at a time, within a share of the frame that is measured, into a second texture that is swapped in when whole. Copies wait until the card is idle. Exports still do it all at once.
- **Shot pictures** are drawn on the side while the view rests (`sidePicture` in `viewer.js`), so the screen does not change.

## 3. Target cloud architecture (not built)

The interfaces above are the seams. In the cloud each local implementation is swapped out while the app stays the same:

| Local development implementation | Cloud implementation |
|---|---|
| `projects-pg.mjs` on PGlite (**built**, local) | The same code on managed Postgres through `--db=postgres://…` (not yet run against one) |
| `assets.mjs` + `s3.mjs` on rclone (**built**, local) | The same code on Cloudflare R2 or S3 (not yet run against either); next: browsers upload straight to the bucket with signed URLs, and download from it |
| `jobs.mjs` (in process) | A queue (SQS, Pub/Sub, or Postgres `SKIP LOCKED`) served by GPU workers on spot capacity |
| `render.mjs` (one Chrome; WebRTC H.264, trickle ICE, adaptive bitrate and a page pool **built**, local) | A fleet of L4-class GPU hosts, one Chromium per session, the same WebRTC H.264 with a TURN relay and a pool across machines; or AWS GameLift Streams |
| `TV_TOKEN` | An identity provider (OIDC), accounts, organisations, roles, per-project sharing, audit log |
| SSE save notices, presence and merge on save (**built**, local) | The same across server instances (a shared pub/sub), then live co-editing (a CRDT over the project JSON) |

Hybrid by default: a device that can draw the scan draws it locally, which costs nothing. The remote viewport is the fallback for phones, Chromebooks, locked-down machines and browsers without WebGL.

## 4. Security notes for the local server

- **Who can reach it:** it listens on loopback only, unless `TV_TOKEN` is set.
- **Uploads:** paths are checked against the data folder, ids are validated, and JSON bodies have size limits.
- **Assets:** they are content-addressed, so a client cannot choose where bytes land.
- **Render sessions:** they run the app with the user's input. They are as trusted as the person at the keyboard, and are closed after 5 idle minutes.
- **Before any deployment:**
  - HTTPS;
  - real authentication;
  - per-user authorisation on every project and asset;
  - rate limits;
  - upload quotas;
  - sandboxing of render hosts (one VM or container per tenant);
  - backups.
