// A small S3 client: AWS Signature Version 4 over Node's own http/https, no SDK. It speaks to anything with the S3 API:
// AWS S3, Cloudflare R2, MinIO, or locally `rclone serve s3` (which is how it is tested here). Path-style addressing
// (endpoint/bucket/key), which all of those accept.
//
// Every request body is signed by its SHA-256 (no UNSIGNED-PAYLOAD), so it works over plain http on one machine as well as
// https. Big files go up as multipart uploads in parts of `partSize` bytes (16 MB: up to 160 GB in S3's 10 000 parts),
// each part read into memory, hashed, sent, and tried up to three times.
import crypto from 'crypto';
import http from 'http';
import https from 'https';
import fs from 'fs/promises';

const sha256hex = (d) => crypto.createHash('sha256').update(d).digest('hex');
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
// RFC 3986: everything but A–Z a–z 0–9 - _ . ~ is percent-encoded (encodeURIComponent leaves ! ' ( ) * alone)
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
export const EMPTY_SHA = sha256hex('');

// The signature, on its own so it can be checked against AWS's published example (test/s3.mjs).
export function signV4({ method, host, path, query = {}, headers = {}, payloadHash, accessKey, secretKey, region, service = 's3', date = new Date() }) {
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, ''), day = amzDate.slice(0, 8);
  const h = { host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
  for (const [k, v] of Object.entries(headers)) h[k.toLowerCase()] = v;
  const names = Object.keys(h).sort();
  const canonHeaders = names.map((n) => `${n}:${String(h[n]).trim().replace(/\s+/g, ' ')}\n`).join('');
  const signed = names.join(';');
  const canonQuery = Object.keys(query).map((k) => [enc(k), enc(query[k] == null ? '' : String(query[k]))]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('&');
  const canonPath = path.split('/').map((seg) => enc(seg)).join('/');
  const creq = [method, canonPath, canonQuery, canonHeaders, signed, payloadHash].join('\n');
  const scope = `${day}/${region}/${service}/aws4_request`;
  const sts = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(creq)].join('\n');
  const key = hmac(hmac(hmac(hmac('AWS4' + secretKey, day), region), service), 'aws4_request');
  const signature = crypto.createHmac('sha256', key).update(sts).digest('hex');
  return { headers: { ...h, authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signed}, Signature=${signature}` }, signature, canonPath, canonQuery };
}

// A link that lets whoever has it make one kind of request (a GET of one object) until it expires, signed in its query
// ("presigned"): only the host header is signed, and the body is not (UNSIGNED-PAYLOAD). Checked against AWS's example.
export function presignV4({ method = 'GET', host, path, expires = 900, accessKey, secretKey, region, service = 's3', date = new Date() }) {
  const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, ''), day = amzDate.slice(0, 8), scope = `${day}/${region}/${service}/aws4_request`;
  const query = { 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${accessKey}/${scope}`, 'X-Amz-Date': amzDate, 'X-Amz-Expires': String(expires), 'X-Amz-SignedHeaders': 'host' };
  const canonQuery = Object.keys(query).sort().map((k) => `${enc(k)}=${enc(query[k])}`).join('&');
  const canonPath = path.split('/').map((seg) => enc(seg)).join('/');
  const creq = [method, canonPath, canonQuery, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const sts = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(creq)].join('\n');
  const key = hmac(hmac(hmac(hmac('AWS4' + secretKey, day), region), service), 'aws4_request');
  const signature = crypto.createHmac('sha256', key).update(sts).digest('hex');
  return { signature, path: `${canonPath}?${canonQuery}&X-Amz-Signature=${signature}` };
}

const xmlTag = (xml, tag) => { const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml); return m ? m[1] : null; };
const unxml = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const readAll = (res) => new Promise((ok, no) => { const b = []; res.on('data', (c) => b.push(c)); res.on('end', () => ok(Buffer.concat(b))); res.on('error', no); });

export function createS3({ endpoint, bucket, accessKey, secretKey, region = 'auto', partSize = 16 << 20 }) {
  if (!endpoint || !bucket || !accessKey || !secretKey) throw new Error('S3 needs an endpoint, a bucket, an access key and a secret key.');
  const u = new URL(endpoint), mod = u.protocol === 'https:' ? https : http;
  const agent = new mod.Agent({ keepAlive: true, maxSockets: 16 });
  const base = u.pathname.replace(/\/$/, '');

  // One signed request. body: a Buffer or a string (signed by its hash), or nothing. Resolves with the response stream.
  function request(method, key, { query = {}, headers = {}, body = null } = {}) {
    const buf = body == null ? null : Buffer.isBuffer(body) ? body : Buffer.from(body);
    const hdrs = { ...headers }; if (buf) hdrs['content-length'] = String(buf.length);
    const s = signV4({ method, host: u.host, path: `${base}/${bucket}${key == null ? '' : '/' + key}`, query, headers: hdrs, payloadHash: buf ? sha256hex(buf) : EMPTY_SHA, accessKey, secretKey, region });
    return new Promise((ok, no) => {
      const req = mod.request({ protocol: u.protocol, hostname: u.hostname, port: u.port, method, agent, path: s.canonPath + (s.canonQuery ? '?' + s.canonQuery : ''), headers: s.headers }, ok);
      req.on('error', no); req.end(buf || undefined);
    });
  }
  async function call(method, key, opts, accept = [200]) {
    const res = await request(method, key, opts);
    if (accept.includes(res.statusCode)) return res;
    const text = (await readAll(res)).toString('utf8');
    throw Object.assign(new Error(`S3 ${method} ${key || bucket}: ${res.statusCode} ${xmlTag(text, 'Code') || ''} ${xmlTag(text, 'Message') || ''}`.trim()), { status: 502, s3Status: res.statusCode, s3Code: xmlTag(text, 'Code') });
  }
  const retry = async (fn, n = 3) => { for (let i = 1; ; i++) { try { return await fn(); } catch (err) { if (i >= n || (err.s3Status && err.s3Status < 500)) throw err; await new Promise((r) => setTimeout(r, 200 * i * i)); } } };

  return {
    endpoint: u.origin, bucket,
    async ensureBucket() {
      const res = await request('HEAD', null); res.resume();
      if (res.statusCode === 200) return false;
      if (res.statusCode !== 404) throw Object.assign(new Error(`S3 bucket ${bucket}: ${res.statusCode}`), { status: 502 });
      (await call('PUT', null, {}, [200])).resume(); return true;
    },
    async head(key) {
      const res = await request('HEAD', key); res.resume();
      if (res.statusCode === 404) return null;
      if (res.statusCode !== 200) throw Object.assign(new Error(`S3 HEAD ${key}: ${res.statusCode}`), { status: 502 });
      return { size: +res.headers['content-length'], etag: res.headers.etag };
    },
    async getBuffer(key) {
      const res = await request('GET', key);
      if (res.statusCode === 404) { res.resume(); return null; }
      const b = await readAll(res);
      if (res.statusCode !== 200) throw Object.assign(new Error(`S3 GET ${key}: ${res.statusCode}`), { status: 502 });
      return b;
    },
    // The object's bytes as a stream (null when there is none). range: 'bytes=a-b' for part of it.
    async stream(key, range) {
      const res = await request('GET', key, { headers: range ? { range } : {} });
      if (res.statusCode === 404) { res.resume(); return null; }
      if (res.statusCode !== 200 && res.statusCode !== 206) { const t = (await readAll(res)).toString(); throw Object.assign(new Error(`S3 GET ${key}: ${res.statusCode} ${xmlTag(t, 'Code') || ''}`), { status: 502 }); }
      return res;
    },
    putBuffer: (key, body, type = 'application/octet-stream') => retry(async () => (await call('PUT', key, { body, headers: { 'content-type': type } })).resume()),
    async del(key) { (await call('DELETE', key, {}, [200, 204, 404])).resume(); },
    async list(prefix = '') {
      const keys = []; let token = null;
      do {
        const q = { 'list-type': '2', prefix }; if (token) q['continuation-token'] = token;
        const xml = (await readAll(await call('GET', null, { query: q }))).toString('utf8');
        for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) keys.push({ key: unxml(xmlTag(m[1], 'Key')), size: +xmlTag(m[1], 'Size') });
        token = xmlTag(xml, 'IsTruncated') === 'true' ? unxml(xmlTag(xml, 'NextContinuationToken') || '') : null;
      } while (token);
      return keys;
    },
    // A file on this machine into the bucket: one PUT when it fits in a part, else a multipart upload, aborted on failure.
    async putFile(key, file, type = 'application/octet-stream') {
      const fh = await fs.open(file, 'r');
      try {
        const size = (await fh.stat()).size;
        const slice = async (start, n) => { const b = Buffer.allocUnsafe(n); let got = 0; while (got < n) { const { bytesRead } = await fh.read(b, got, n - got, start + got); if (!bytesRead) throw new Error('The file got shorter while it was being sent.'); got += bytesRead; } return b; };
        if (size <= partSize) return this.putBuffer(key, await slice(0, size), type);
        const created = (await readAll(await call('POST', key, { query: { uploads: '' }, headers: { 'content-type': type } }))).toString('utf8');
        const uploadId = xmlTag(created, 'UploadId'); if (!uploadId) throw Object.assign(new Error('S3 did not start a multipart upload.'), { status: 502 });
        try {
          const parts = [];
          for (let n = 1, at = 0; at < size; n++, at += partSize) {
            const body = await slice(at, Math.min(partSize, size - at));
            const res = await retry(() => call('PUT', key, { query: { partNumber: n, uploadId }, body }));
            res.resume(); parts.push(`<Part><PartNumber>${n}</PartNumber><ETag>${res.headers.etag}</ETag></Part>`);
          }
          const done = (await readAll(await call('POST', key, { query: { uploadId }, body: `<CompleteMultipartUpload>${parts.join('')}</CompleteMultipartUpload>`, headers: { 'content-type': 'application/xml' } }))).toString('utf8');
          if (/<Error>/.test(done)) throw Object.assign(new Error(`S3 did not finish the multipart upload: ${xmlTag(done, 'Code')}`), { status: 502 }); // S3 can say 200 and still fail
          return { parts: parts.length };
        } catch (err) { (await request('DELETE', key, { query: { uploadId } }).catch(() => null))?.resume(); throw err; }
      } finally { await fh.close(); }
    },
    // A link to one object that works for `seconds` without our keys (--s3-direct: the browser fetches from the bucket).
    presignGet(key, seconds = 900) { return `${u.protocol}//${u.host}${presignV4({ host: u.host, path: `${base}/${bucket}/${key}`, expires: seconds, accessKey, secretKey, region }).path}`; },
    close() { agent.destroy(); },
  };
}
