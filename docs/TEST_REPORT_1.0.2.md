# Test report: Build 1.0.2

*Run on 2026-12-17 on the development PC (Windows 11, NVIDIA GeForce RTX 5080). Browser suites drive the installed Chrome through Playwright. The app pages use software GL (SwiftShader). The server's render sessions use the GPU (Direct3D 11 through ANGLE, as reported by WebGL). Every count below comes from the runs; nothing is estimated.*

## Summary

| Suites | Checks | Result |
|---|---|---|
| 24 suites | 478 checks | **All pass**, apart from one intermittent pixel comparison in `cache.mjs` (see Known issues) |

## The audit's findings: one permanent test each

| Finding | Fixed in | Test (checks) |
|---|---|---|
| TV-01: a different scan with the same name bound to the project | viewer.js, main.js `linkScan`, store.js `fingerprint` | store.mjs (TV-01 dialog, renamed file relinks, project with another fp) |
| TV-02: an older tab overwrote newer recovery data | store.js revisions | store.mjs (two windows); server.mjs (over the server) |
| TV-03: Open or New discarded a scan-only session | main.js `beforeLeaving` | store.mjs |
| TV-04: a malformed project left two identities on screen | store.js `checkProject`, transactional `openProject` | store.mjs (refuse, malformed, rollback) |
| TV-05: recovery writes failed silently | main.js `setStoreState` | store.mjs |
| TV-06: a save cleared the dirty flag for edits made during the save | core.js `edits.n` | store.mjs |
| TV-07: a SPLAT import showed count 0, no samples, Y down, a bad floor | viewer.js `leafSplats` | nonply.mjs (6) |
| TV-08: export frame rounding made the MP4 longer than the cut | main.js `frameSplit` | cut-export.mjs (unit, plus a 25 fps export) |
| TV-09: decimals stripped as list numbering | shotparse.js `STRIP` | parse.mjs (9, including the audit's 186-case grid) |
| TV-10: second moves, lens ranges and "no zoom" were lost | shotparse.js, playbook.js | parse.mjs |
| TV-11: with WebGL off only the brand showed | index.html loader and `#nogl` | nogl.mjs (3); server.mjs |
| TV-12: rescaling left blocking in world coordinates | main.js `calibrate` and `applyScale` | scale.mjs (8, including two scans) |
| TV-13: kit counts | main.js `kitList` | rigs.mjs (3 TV-13 checks) |
| TV-14: the CSV colour left out the base grade | main.js `gradeOf` columns | cut.mjs |
| TV-15: Esc in the model-role dialog imported a set piece | main.js `askModelRole` | modelrole.mjs (5: Esc, Cancel, a click outside, and a role still adds it) |
| TV-16: layout at 800 × 600 and at 390 px | style.css container and media queries | layout.mjs (11, five window sizes) |

## Every suite, last full run

| Suite | Checks | Time |
|---|---|---|
| solid | 11 | 6 s |
| timeline | 24 | 7 s |
| regress | 12 | 9 s |
| levels | 21 | 9 s |
| rigs | 36 | 5 s |
| shotpanel | 19 | 5 s |
| cut | 44 | 18 s |
| oldkit | 16 | 7 s |
| tidy | 16 | 7 s |
| walks | 27 | 24 s |
| playbook | 71 | 28 s |
| cast | 9 | 12 s |
| store (new) | 24 | 15 s |
| parse (new, no browser) | 9 | 1 s |
| nogl (new) | 3 | 3 s |
| layout (new) | 11 | 13 s |
| nonply (new) | 6 | 12 s |
| scale (new) | 8 | 25 s |
| modelrole (new) | 5 | about 15 s, run on its own after the full run |
| hash (new, no browser) | 1 (14 sizes) | 1 s |
| links | 38 | 121 s |
| preview | 20 | 152 s |
| cut-export | 17 | 183 s |
| server (new) | 20 | about 120 s |
| cache (needs a scan over 250k splats) | 10 | see below |

### server.mjs in detail

server.mjs starts its own local server, with an empty data folder on a spare port. Its 20 checks cover:

- the API refusing calls from another origin, another host name, or with a non-JSON body;
- resumable uploads: too many bytes, a piece sent twice, a dropped piece;
- deleted projects staying deleted;
- one spelling of a project id;
- a scan uploaded and named by SHA-256;
- a second browser opening the project with the scan fetched from the server;
- revision conflicts over the server, and save events between browsers;
- the remote viewport in a browser with WebGL disabled: streaming, the camera, selecting and dragging a person, the move saved on the server and seen from the second browser;
- an MP4 made on the server, checked by its `ftyp` box and the `mvhd` duration (2 s for a 2 s cut).

## Remote viewport measurements

Measured with `test/measure-remote.mjs` on a 1280×720 session over loopback:

| | |
|---|---|
| Key sent to first new frame | median 21 ms, range 13–29 ms over 8 samples (server side only) |
| Frame rate while moving | 59.8 fps |
| Average frame | 91 KB |
| Bandwidth | about 43 Mbit/s |

These figures do not include network delay or client decode. See docs/REMOTE_VIEWPORT_POC.md.

## Code review

An independent review of the new server and client code found 11 issues and one nit. All were fixed, and the fixes are covered by the checks named here:

1. **Resumed uploads could duplicate a piece.** Now the file is cut back to the server's offset and the piece is written from there (server.mjs, uploads).
2. **A failed export job could crash the server, and the queue could stall.** A failed job is now caught and the queue carries on (no test forces a failure).
3. **"Move them with the scan" moved things on other scans.** Now it is limited to this scan's extent (scale.mjs, two scans).
4. **A deleted project could come back from an older window.** Now that save is refused (server.mjs; store.js browser store).
5. **A scan the server had lost was never uploaded again.** Now the client checks by SHA-256 (server.mjs A).
6. **Other web pages could drive a local server.** Now origin, host and Content-Type are checked, and render sessions are capped at 4 (server.mjs).
7. **On Windows, case variants of an id were one folder.** Now ids are lower case with no dots (server.mjs).
8. **File streams leaked on aborted downloads.** Now they are sent with `pipeline`.
9. **Frames piled up in memory for slow viewers.** Now they are skipped above 2 MB queued.
10. **Contexts leaked when a render page failed to start.** Now they are closed.
11. **A 3-sample fingerprint was trusted as identity.** Now the whole-file SHA-256 is computed in the browser (hash.mjs, 14 sizes).
12. **Nit: string sizes were accepted for uploads.** Now refused (server.mjs).

The fixes for items 8–10 and the "no download" path of item 2 have no automated test that forces those failures.

## Phase 2, later on 17 December

Phase 2 work, all of it local development on this PC: a PostgreSQL project store, an S3 asset store, and WebRTC H.264 for the remote viewport.

**Downloads.** These were approved by the user and all are free and open source:

- PGlite 0.6.3 and pg 8.23.1 (with 13 small dependencies) from the npm registry, into `server/node_modules`;
- rclone 1.76.1 onto the test computer. Its SHA-256 matched rclone's published SHA256SUMS.

**Runs, every count from the runs:**

| Suite | Checks | Result |
|---|---|---|
| `backends.mjs` (new) | 50 | **All pass.** Each store is held to one contract:<br>• projects on disk and in PGlite: revisions, stale saves refused, ten saves at once with exactly one kept, the 20-revision limit, removal that sticks, bad ids, meta, and the data intact after a reopen;<br>• assets on disk and in S3 through `rclone serve s3`: wrong offsets, SHA-256 naming, exact bytes back, kept once, short uploads refused, multipart above a part, and a wrong secret refused with 403. |
| `s3sign.mjs` (new) | 4 | **All pass.** The signer gives AWS's published signatures for its four SigV4 examples. |
| `server.mjs`, stores on disk | 23 | **All pass, in 2 runs.** It adds checks for WebRTC H.264, the JPEG fallback, and no version saved when nothing changed. |
| `server.mjs`, `TV_TEST_STORE=pg-s3` | 25 | **All pass, in 2 runs.** The same browsers, with the server on PGlite and the rclone S3 bucket. The scan is in the bucket and not on the server's disk. |
| The other 23 suites, after the save fix | 471 | **All pass.** The cache suite's pixel check passed this time. |

**A bug found by the new runs, and fixed.** A shot's picture is drawn a moment after the shot. Drawn again unchanged, it still saved a new version with nothing different in it (version 1 became version 4 within seconds). Browser B, opened from an earlier version, then had its next change refused as stale and kept as a copy. This failed different checks on different runs.

There are two fixes:

- an unchanged picture is no longer a change;
- a save identical to the last one is not written.

The probe now stays at version 1 for 12 s, and `server.mjs` checks it.

**Not tested in Phase 2:**

- PostgreSQL through `pg` to a real Postgres server: there is none on this PC;
- Cloudflare R2 or AWS S3 themselves;
- WebRTC across a real network or through a TURN relay, or in Safari or Firefox;
- browsers uploading straight to the bucket: not built.

## Accounts and sign-in, later on 17 December

Phase 2.3, local development on this PC: the server's optional `--auth=accounts` mode. Nothing was downloaded for it.

| Suite | Checks | Result |
|---|---|---|
| `accounts.mjs` (new) | 57 | **All pass.** No browser. It covers:<br>• passwords: salted scrypt;<br>• ID tokens: good RS256 and ES256 accepted; nine kinds of bad token refused (another key, `alg: none`, HS256, another issuer or audience, expired, another nonce, unknown key, a changed body);<br>• on the disk and PGlite account stores alike: the first account is admin, even with six sign-ups at once; one account an address; the wrong-password limit; sessions kept as hashes; isolation; viewer and editor shares; invitations (once, for their address only); team roles and the last owner; identity-provider sign-in joined to an account only by a checked address; a new password signs out elsewhere; the team log, owners only. |
| `auth.mjs` (new), accounts on disk | 29 | **All pass in 6 of 8 runs.** It uses real browsers and a stand-in OIDC provider written in the test. It covers:<br>• sign-up through the page;<br>• another person cannot list, open, save, delete, fetch the scan of, render or export someone's project;<br>• a request from another site is refused;<br>• Share from the app; View only, with nothing saved; Make my own copy;<br>• an invitation link that makes the account and opens the project; a team invitation, once only; the team log;<br>• sign-out; the wrong-password limit;<br>• Continue with the provider; its token refused with a wrong nonce or signature; a forged callback refused;<br>• a render session and a server MP4 made as the person who started them, and out of reach of others.<br>2 runs timed out waiting for a page:<br>• one on the app's page after the provider sign-in, with three software-GL pages open in that browser;<br>• for the other, where was not recorded.<br>The test now closes pages it is done with, and all 3 runs since passed. Whether it was load is not proven. |
| `auth.mjs`, `TV_TEST_STORE=pg` | 29 | **All pass**, in 1 run. |
| `server.mjs`, disk and `pg-s3` | 23 and 25 | **All pass** after the change. Without `--auth`, the server works as before. |
| The other 25 suites | 501 | **All pass** (`hash.mjs` counts by its exit code). `cache.mjs` was not run again. |

Checked by hand in the browser pane, on a server with `--auth=accounts`:

- a new account through the sign-in page;
- the app with the Account button;
- the Share dialog, which gives an invitation link for an address with no account;
- the Account page with its team log.

The Share dialog's email box had no width; it was fixed and checked again.

**Not tested for accounts:**

- a real identity provider such as Google, Microsoft or Okta: only the stand-in;
- a real PostgreSQL server;
- the server over https, beyond this computer;
- email: none is sent. Invitations are links, and there is no password reset by email. An admin cannot yet reset someone's password.

## Moving projects to an account, later on 17 December

Phase 2.4, local development on this PC. Nothing was downloaded for it.

| Suite | Checks | Result |
|---|---|---|
| `move.mjs` (new) | 17 | **All pass, in 3 of 3 runs**, after the fixes below. Two sites on this PC, each with real browsers: the static edition (a plain web server for `dist/`) and a server with accounts. It covers:<br>• two projects, one with a 3D model, saved as one file: both projects and the model's exact bytes, no scan;<br>• the file brought in: the projects keep their ids, the model goes to the server, and the shared scan is asked for once and sent; a scan file that is not theirs is turned away by its contents;<br>• the server finds the sent scan by the browser's fingerprint;<br>• another browser with nothing stored opens a project whole (scan and model from the server);<br>• Ben cannot open the projects, fetch the model, or learn it is there;<br>• the same file again comes in as copies, the scan named at once;<br>• a project kept in the server site's own browser storage is announced, moved under its id, and not offered again;<br>• a model added on the server is sent there;<br>• the file brought into another static browser, its model with it;<br>• a file that is not a project is refused. |
| `server.mjs`, disk and `pg-s3` | 23 and 25 | **All pass** after the change. |
| `auth.mjs`, disk and `TV_TEST_STORE=pg` | 29 and 29 | **All pass**, one run each. |
| The other 26 suites, `accounts.mjs` included | 558 | **All pass.** `cache.mjs` was not run again. |

**Bugs found by the new test, and fixed:**

- **The server never recorded a scan's fingerprint.** It called `openAsBlob` from `fs/promises`, which does not have it, and the error was swallowed. So a scan already on the server was never recognised by fingerprint, since the 1.0.2 server was first built. Scans uploaded before this fix still have no fingerprint on record. They are still recognised by SHA-256 when their file is chosen.
- **An account call answered once went on to be answered again.** `json()` returned nothing, so the account routes looked unanswered. Only an error in the server's log showed it; people saw nothing wrong.

Checked by hand in the browser pane, on a server with accounts:

- a project kept in that site's browser storage is announced when the app opens;
- Bring in projects lists it and brings it in;
- the server's log shows no errors.

The finished dialog showed the word "null" (the DOM's `replaceChildren` writes it); fixed and checked again.

**About the test itself.** It opens several pages in one browser, and they share the browser's software GL. While one page draws a scan, the next page's `load` event can come after 30 s. The test now closes pages it is done with, and waits for the app to start, not for `load`. In the browser pane, with a real graphics card, the app's page loaded in 0.25 s.

**Not tested for moving:**

- scans of several GB;
- more than a few projects at once;
- a real PostgreSQL server or S3 service.

A project's earlier versions do not move, only its latest.

## The rest of the plan, done locally (later on 17 December)

Everything here ran on this computer: Chrome through Playwright 1.66 and Node 26. The server ran on 127.0.0.1, S3 was `rclone serve s3`, and PostgreSQL was PGlite. Nothing ran on a cloud.

**New suites, each passing in full on its last run:**

| Suite | Checks | What it covers |
|---|---|---|
| sun.mjs | 33 | sun position and times against almanac values, polar day and night |
| schedule.mjs | 39 | shooting order, the day on the clock, meal breaks, CSV, iCalendar |
| editorial.mjs | 45 | timecode, CMX3600 EDL, FCPXML 1.10, camera notes |
| convert.mjs | 61 | PLY thinning, levels of detail, SPZ, all read back |
| ops.mjs | 33 | backups, restore disk → PGlite → disk, tampering found, reset links, the Server page, the app's errors |
| s3direct.mjs | 10 | scans by signed link from the bucket. **Browser CORS is not tested.** |
| merge.mjs | 23 | merging two saves item by item, and clashes |
| collab.mjs | 16 | live updates, a stale save merged for real, presence, outlines never in a picture, presence with accounts |
| review.mjs | 19 | review links: comments, approvals, withdrawn links, a link reaching only its project |
| remote.mjs | 16 | pool, trickle ICE, ICE servers passed through, bitrate cap and rule, sharp still, pinch, paste, drop, reconnect, no pool with accounts |
| dayplan.mjs | 19 | the shooting day in the app: dialog, CSV, .ics, call sheet, the sun in the scene and not in pictures, Match the sun, EDL/FCPXML/notes downloads |
| convertjob.mjs | 15 | convert-scan and render-still jobs, the scan panel, the status line, the File menu note, accounts |

**Every suite, run again** (four at a time, then any that failed alone):

- 42 suites, plus server.mjs on PGlite and S3 and auth.mjs on PGlite.
- **1,020 checks passed and 1 failed.** The failure is cache.mjs "pixel for pixel" (see Known issues). hash.mjs reports "all sizes match" rather than numbered checks.
- **Under load:** review.mjs (a page took over 60 s to boot) and remote.mjs (the paste check) failed while four suites ran at once. Both passed in full alone. They now wait for the state they need, not a fixed time: 180 s for the boot, and the server saying a text box has the keys.

**Changed tests: the old window now follows** (store.mjs and server.mjs, TV-02). A window with nothing unsaved now follows a newer save in place, so "the older window's change is kept as a copy" no longer happens. The checks now test what does:

- the window follows the newer version and is told what changed;
- a save held back while the other window saves is merged: both changes kept, no copy, and the user is told;
- on the server, the window follows the other's save and its next change goes on top.

TV-02's guarantee still holds: newer work is never replaced.

**Bugs found and fixed while testing:**

- **Status line (server work):** it waited for the next animation frame. On software GL, a frame of a big scan takes seconds, so it said nothing. It now updates at once.
- **Sun marker:** it used a three.js material that the vendor bundle does not include (the build said so). It now uses one that is included.

**Still not tested:**

- a TURN relay;
- real packet loss for the bitrate rule (the rule was checked with given samples);
- browser CORS against a real bucket;
- Docker (`deploy/`);
- a native splat renderer;
- AI frames (not built);
- a real identity provider or email;
- any cloud service.

## Known issues

- **cache.mjs, "the picture is the same, pixel for pixel":** this failed in 2 of 4 runs today and passed in the other 2. In a failing run the two 380×380 PNGs differ by a few bytes (11,680 vs 11,676) and look identical. The cause is most likely the splat sort order varying between runs under software GL. The test was not loosened; this needs a tolerance-based comparison or a fixed sort seed. In the later full run, on a 400,000-splat scan thinned from point_cloud_4.ply, it failed again. The two pictures are of the same view, but the first is blurrier: the first load was still building and saving its copy, so the picture had not sharpened when the fixed 8 s wait ended. Both loads gave the same count, floor samples and floor height, which the test checks separately. The test should wait for the picture to settle, not for a fixed time.
- **preview.mjs:** one check timed a fixed 900 ms wait under parallel load. It now waits for the busy state. It passed in every run since.
- **Not tested here:**
  - Safari and Firefox;
  - real networks;
  - more than one remote session at once;
  - the 4.56M-splat scan through the remote viewport;
  - a GPU in the cloud.
