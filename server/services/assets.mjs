// AssetRepository and UploadService, on this machine's disk. LOCAL DEVELOPMENT IMPLEMENTATION of the interface a cloud
// deployment provides over object storage with resumable (multipart) uploads. Not a cloud service.
//
// An asset (a scan, a 3D model) is kept once, named by the SHA-256 of its bytes, so the same scan uploaded twice is stored
// once and a project names exactly the bytes it was made with (TV-01). Its TechVis fingerprint (store.js) is indexed too, so
// a browser can ask "do you have this scan already?" before sending a gigabyte.
//
//   assets/<sha256>            the bytes          assets/<sha256>.json   { sha256, name, size, fp, created }
//   uploads/<id>.part          bytes so far       uploads/<id>.json      { id, name, size, offset, created }
//
// Where the assets are kept is a "blobs" back end: this machine's disk (diskBlobs, the default) or an S3 bucket (s3Blobs:
// AWS S3, Cloudflare R2, or locally rclone serve s3). Uploads in progress are kept on this machine's disk in both cases and
// go into the back end, whole and checked, when they are complete.
import fs from 'fs/promises';
import { createReadStream, createWriteStream, openAsBlob } from 'fs';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';
import crypto from 'crypto';
import path from 'path';
import { writeAtomic } from './projects.mjs';
import { fingerprint } from '../../src/store.js';

const isSha = (s) => /^[a-f0-9]{64}$/.test(s);
const isUp = (s) => /^u-[a-z0-9-]{6,64}$/.test(s);

export function diskBlobs(dir) {
  const ready = fs.mkdir(dir, { recursive: true });
  return {
    kind: 'local-disk',
    ready,
    async getJson(k) { try { return JSON.parse(await fs.readFile(path.join(dir, k), 'utf8')); } catch { return null; } },
    putJson: (k, v) => writeAtomic(path.join(dir, k), JSON.stringify(v)),
    async putFile(k, file) { await fs.rename(file, path.join(dir, k)); }, // the upload becomes the asset: same disk, no copy
    async stream(k) { const f = path.join(dir, k); try { await fs.access(f); } catch { return null; } return createReadStream(f); },
    async keys() { return fs.readdir(dir); },
  };
}

// In a bucket: assets/<sha256> and assets/<sha256>.json, as on disk.
export function s3Blobs(s3, prefix = 'assets/') {
  return {
    kind: 's3',
    where: `${s3.endpoint}/${s3.bucket}`,
    ready: s3.ensureBucket(),
    async getJson(k) { const b = await s3.getBuffer(prefix + k); return b ? JSON.parse(b.toString('utf8')) : null; },
    putJson: (k, v) => s3.putBuffer(prefix + k, JSON.stringify(v), 'application/json'),
    async putFile(k, file) { await s3.putFile(prefix + k, file); await fs.rm(file, { force: true }); },
    stream: (k) => s3.stream(prefix + k),
    link: (k, seconds) => s3.presignGet(prefix + k, seconds),
    async keys() { return (await s3.list(prefix)).map((o) => o.key.slice(prefix.length)); },
  };
}

export function createAssetRepository(dataDir, blobs = diskBlobs(path.join(dataDir, 'assets'))) {
  const U = path.join(dataDir, 'uploads');
  const fpIndex = new Map(); // fingerprint -> sha256
  const ready = (async () => {
    await blobs.ready; await fs.mkdir(U, { recursive: true });
    for (const n of await blobs.keys()) if (n.endsWith('.json')) { const m = await blobs.getJson(n).catch(() => null); if (m && m.fp) fpIndex.set(m.fp, m.sha256); }
  })();
  const meta = (sha) => blobs.getJson(`${sha}.json`);
  const upMeta = async (id) => { try { return JSON.parse(await fs.readFile(path.join(U, `${id}.json`), 'utf8')); } catch { return null; } };
  const chain = new Map(); const serial = (id, fn) => { const p = (chain.get(id) || Promise.resolve()).then(fn, fn); chain.set(id, p.catch(() => {})); return p; };
  return {
    kind: blobs.kind,
    where: blobs.where,
    ready,
    async info(sha) { await ready; return isSha(sha) ? meta(sha) : null; },
    async byFingerprint(fp) { await ready; const sha = fpIndex.get(fp); return sha ? meta(sha) : null; },
    async list() { await ready; const out = []; for (const n of await blobs.keys()) if (n.endsWith('.json')) { const m = await meta(n.slice(0, -5)); if (m) out.push(m); } return out; },
    // A restore (services/backup.mjs): a file from a backup kept as the asset it says it is, checked by its SHA-256.
    // The backup's file is copied, never moved.
    async adopt(m, file) {
      await ready;
      if (!m || !isSha(m.sha256)) throw new Error('Not an asset.');
      if (await meta(m.sha256)) return false;
      const tmp = path.join(U, `restore-${crypto.randomBytes(6).toString('hex')}.part`), h = crypto.createHash('sha256');
      await fs.copyFile(file, tmp);
      await new Promise((res, rej) => createReadStream(tmp).on('data', (c) => h.update(c)).on('end', res).on('error', rej));
      if (h.digest('hex') !== m.sha256) { await fs.rm(tmp, { force: true }); throw new Error(`The backup's copy of ${m.name} is not what it should be.`); }
      await blobs.putFile(m.sha256, tmp);
      await blobs.putJson(`${m.sha256}.json`, m);
      if (m.fp) fpIndex.set(m.fp, m.sha256);
      return true;
    },
    // A link to the bytes in the bucket that works for a while without our keys (S3 only: on disk there is none)
    link: blobs.link ? async (sha, seconds = 900) => { if (!isSha(sha)) throw Object.assign(new Error('Not an asset id.'), { status: 400 }); return blobs.link(sha, seconds); } : null,
    // The bytes, as a stream (null when there are none)
    async stream(sha) { if (!isSha(sha)) throw Object.assign(new Error('Not an asset id.'), { status: 400 }); await ready; return blobs.stream(sha); },
    // ---------- UploadService: start, send pieces in order (resumable from the offset the server has), complete ----------
    async startUpload({ name, size, owner = null }) {
      await ready;
      if (!Number.isSafeInteger(size) || size < 0 || typeof name !== 'string') throw Object.assign(new Error('An upload needs a name and a size.'), { status: 400 });
      const id = 'u-' + crypto.randomBytes(9).toString('hex');
      await fs.writeFile(path.join(U, `${id}.part`), '');
      const m = { id, name: path.basename(name), size, offset: 0, created: Date.now(), owner };
      await writeAtomic(path.join(U, `${id}.json`), JSON.stringify(m));
      return m;
    },
    async uploadStatus(id) { return isUp(id) ? upMeta(id) : null; },
    // A piece must start where the server's copy ends; one that does not is refused with the right offset, so the client
    // carries on from there after a dropped connection.
    putPiece(id, offset, stream) {
      return serial(id, async () => {
        const m = isUp(id) ? await upMeta(id) : null;
        if (!m) throw Object.assign(new Error('No such upload.'), { status: 404 });
        if (offset !== m.offset) return { ok: false, offset: m.offset };
        // Bytes a broken piece left past the offset the server has are cut off first, and the piece is written from that
        // offset: a piece sent again after a dropped connection lands where it belongs, never twice.
        const part = path.join(U, `${id}.part`);
        await fs.truncate(part, m.offset);
        let n = 0;
        const limit = new Transform({ transform(c, _e, cb) { n += c.length; if (m.offset + n > m.size) cb(Object.assign(new Error('More bytes than the upload said.'), { status: 400 })); else cb(null, c); } });
        try { await pipeline(stream, limit, createWriteStream(part, { flags: 'r+', start: m.offset })); }
        catch (err) { await fs.truncate(part, m.offset).catch(() => {}); throw err.status ? err : Object.assign(new Error('The piece did not arrive whole.'), { status: 400 }); }
        m.offset += n; await writeAtomic(path.join(U, `${id}.json`), JSON.stringify(m));
        return { ok: true, offset: m.offset };
      });
    },
    completeUpload(id) {
      return serial(id, async () => {
        const m = isUp(id) ? await upMeta(id) : null;
        if (!m) throw Object.assign(new Error('No such upload.'), { status: 404 });
        if (m.offset !== m.size) return { ok: false, offset: m.offset, size: m.size };
        const part = path.join(U, `${id}.part`), h = crypto.createHash('sha256');
        await new Promise((res, rej) => createReadStream(part).on('data', (c) => h.update(c)).on('end', res).on('error', rej));
        const sha = h.digest('hex');
        let fp = null; try { fp = await fingerprint(await openAsBlob(part)); } catch { /* fingerprint only helps */ }
        const had = await meta(sha);
        if (had) await fs.rm(part, { force: true }); else await blobs.putFile(sha, part); // kept once; the bytes before their meta
        const am = had || { sha256: sha, name: m.name, size: m.size, fp, created: Date.now() };
        if (!had) await blobs.putJson(`${sha}.json`, am);
        if (fp) fpIndex.set(fp, sha);
        await fs.rm(path.join(U, `${id}.json`), { force: true });
        return { ok: true, asset: am };
      });
    },
  };
}
