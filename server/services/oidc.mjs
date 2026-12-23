// Sign-in with an OpenID Connect provider (Google, Microsoft Entra, Auth0, Okta, Keycloak…): the authorization-code
// flow with PKCE, a state and a nonce, and the ID token checked here with Node's crypto (RS256 or ES256 from the
// provider's published keys). No library. Configured by TV_OIDC_ISSUER, TV_OIDC_CLIENT_ID, TV_OIDC_CLIENT_SECRET.
import crypto from 'crypto';

const b64u = (b) => Buffer.from(b).toString('base64url');
const fail = (msg) => Object.assign(new Error(msg), { status: 401 });

// The ID token: signature by a key the issuer publishes, then issuer, audience, time and nonce. Exported for tests.
export function verifyIdToken(jwt, { keys, issuer, audience, nonce, now = Date.now(), skew = 120 }) {
  const parts = String(jwt || '').split('.');
  if (parts.length !== 3) throw fail('The sign-in service sent a token that is not a JWT.');
  let head, claims;
  try { head = JSON.parse(Buffer.from(parts[0], 'base64url')); claims = JSON.parse(Buffer.from(parts[1], 'base64url')); } catch { throw fail('The sign-in token could not be read.'); }
  const algs = { RS256: { hash: 'sha256', kty: 'RSA' }, ES256: { hash: 'sha256', kty: 'EC', dsa: 'ieee-p1363' } }, alg = algs[head.alg];
  if (!alg) throw fail(`The sign-in token is signed with ${head.alg}, which is not accepted.`); // never "none", never HS256 with a public key
  const cands = (keys || []).filter((k) => k.kty === alg.kty && (!head.kid || k.kid === head.kid) && (!k.use || k.use === 'sig'));
  const data = Buffer.from(`${parts[0]}.${parts[1]}`), sig = Buffer.from(parts[2], 'base64url');
  const ok = cands.some((jwk) => { try { const key = crypto.createPublicKey({ key: jwk, format: 'jwk' }); return crypto.verify(alg.hash, data, alg.dsa ? { key, dsaEncoding: alg.dsa } : key, sig); } catch { return false; } });
  if (!ok) throw fail('The sign-in token\'s signature is not right.');
  if (claims.iss !== issuer) throw fail('The sign-in token is from another issuer.');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(audience) || (aud.length > 1 && claims.azp && claims.azp !== audience)) throw fail('The sign-in token is for another application.');
  const t = Math.floor(now / 1000);
  if (!(claims.exp > t - skew)) throw fail('The sign-in token has expired.');
  if (claims.iat && claims.iat > t + skew) throw fail('The sign-in token is dated in the future.');
  if (nonce !== undefined && claims.nonce !== nonce) throw fail('The sign-in token does not belong to this sign-in.');
  if (!claims.sub) throw fail('The sign-in token names no one.');
  return claims;
}

export function createOidc({ issuer, clientId, clientSecret, redirectUri, label = 'your organisation' }) {
  if (!issuer || !clientId || !clientSecret) return null;
  let conf = null, jwks = null, jwksAt = 0;
  const discover = async () => {
    if (conf) return conf;
    const r = await fetch(`${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`);
    if (!r.ok) throw Object.assign(new Error(`The sign-in service did not answer (${r.status}).`), { status: 502 });
    const c = await r.json();
    if (c.issuer !== issuer) throw Object.assign(new Error('The sign-in service names a different issuer.'), { status: 502 });
    return (conf = c);
  };
  const keys = async (fresh) => {
    const c = await discover();
    if (!jwks || fresh || Date.now() - jwksAt > 3600e3) { const r = await fetch(c.jwks_uri); if (!r.ok) throw Object.assign(new Error('The sign-in service\'s keys could not be fetched.'), { status: 502 }); jwks = (await r.json()).keys || []; jwksAt = Date.now(); }
    return jwks;
  };
  return {
    label, issuer,
    // Where to send the browser, and what to remember until it comes back (kept server-side, keyed by a cookie).
    async begin() {
      const c = await discover();
      const state = b64u(crypto.randomBytes(24)), nonce = b64u(crypto.randomBytes(24)), verifier = b64u(crypto.randomBytes(32));
      const challenge = b64u(crypto.createHash('sha256').update(verifier).digest());
      const u = new URL(c.authorization_endpoint);
      for (const [k, v] of Object.entries({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope: 'openid email profile', state, nonce, code_challenge: challenge, code_challenge_method: 'S256' })) u.searchParams.set(k, v);
      return { url: u.href, saved: { state, nonce, verifier } };
    },
    // Back from the provider: the state must match, then the code is exchanged and the ID token checked.
    async finish({ code, state, error }, saved) {
      if (error) throw fail(`The sign-in service said: ${String(error).slice(0, 100)}.`);
      if (!saved || !state || state !== saved.state) throw fail('This sign-in was not started here, or took too long. Try again.');
      const c = await discover();
      const r = await fetch(c.token_endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: 'Basic ' + Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`).toString('base64') },
        body: new URLSearchParams({ grant_type: 'authorization_code', code: String(code || ''), redirect_uri: redirectUri, code_verifier: saved.verifier }),
      });
      const tok = await r.json().catch(() => ({}));
      if (!r.ok || !tok.id_token) throw fail('The sign-in service did not accept the sign-in.');
      let claims;
      try { claims = verifyIdToken(tok.id_token, { keys: await keys(), issuer, audience: clientId, nonce: saved.nonce }); }
      catch (e) { if (!/signature/.test(e.message)) throw e; claims = verifyIdToken(tok.id_token, { keys: await keys(true), issuer, audience: clientId, nonce: saved.nonce }); } // the provider may have rolled its keys
      return { iss: claims.iss, sub: String(claims.sub), email: claims.email, emailVerified: claims.email_verified === true || claims.email_verified === 'true', name: claims.name };
    },
  };
}
