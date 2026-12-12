// Admin password and sessions.
// - The first password comes ONLY from the ADMIN_PASSWORD environment setting in Vercel.
// - After a change in the admin screen, a strong scrypt hash is stored (data/auth.json).
// - If ADMIN_PASSWORD is later changed in Vercel, it takes over again (recovery path).
// - With no password set anywhere, login is refused.
import crypto from 'node:crypto';
import { readJSON, writeJSON } from './store.js';

const AUTH_PATH = 'data/auth.json';
const SCRYPT = { N: 32768, r: 8, p: 1, keylen: 64 };
const SESSION_HOURS = 12;

function serverSecret() {
  return process.env.SESSION_SECRET || process.env.BLOB_READ_WRITE_TOKEN || process.env.LOCAL_DATA_DIR || '';
}
function envPassword() {
  return (process.env.ADMIN_PASSWORD || '').trim();
}
function envTag() {
  const pw = envPassword();
  if (!pw) return 'none';
  return crypto.createHmac('sha256', serverSecret()).update('env|' + pw).digest('hex');
}
function scrypt(password, salt, params = SCRYPT) {
  return new Promise((res, rej) =>
    crypto.scrypt(password, salt, params.keylen, { N: params.N, r: params.r, p: params.p, maxmem: 256 * 1024 * 1024 },
      (e, k) => (e ? rej(e) : res(k))));
}
function eq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// Returns { kind: 'stored'|'env'|'none', version, verify(pw) }
export async function activeCredential() {
  const tag = envTag();
  const stored = await readJSON(AUTH_PATH, null);
  if (stored && stored.hash && stored.salt && stored.envTag === tag) {
    return {
      kind: 'stored',
      version: 'stored:' + stored.hash.slice(0, 32),
      verify: async pw => eq((await scrypt(String(pw), Buffer.from(stored.salt, 'hex'), stored.params)).toString('hex'), stored.hash),
    };
  }
  if (tag !== 'none') {
    return { kind: 'env', version: 'env:' + tag.slice(0, 32), verify: async pw => eq(String(pw), envPassword()) };
  }
  return { kind: 'none', version: 'none', verify: async () => false };
}

export async function setPassword(newPassword) {
  const salt = crypto.randomBytes(16);
  const hash = (await scrypt(newPassword, salt)).toString('hex');
  await writeJSON(AUTH_PATH, { hash, salt: salt.toString('hex'), params: SCRYPT, envTag: envTag(), updatedAt: new Date().toISOString() });
}

function sign(version, payload) {
  return crypto.createHmac('sha256', serverSecret()).update(version + '|' + payload).digest('base64url');
}
export function makeSession(cred) {
  const payload = Buffer.from(JSON.stringify({ exp: Date.now() + SESSION_HOURS * 3600e3, n: crypto.randomBytes(8).toString('hex') })).toString('base64url');
  return payload + '.' + sign(cred.version, payload);
}
export async function isAuthed(request) {
  const m = (request.headers.get('cookie') || '').match(/(?:^|;\s*)session=([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/);
  if (!m || !serverSecret()) return false;
  const [payload, sig] = m[1].split('.');
  const cred = await activeCredential();
  if (cred.kind === 'none' || !eq(sig, sign(cred.version, payload))) return false;
  try { return JSON.parse(Buffer.from(payload, 'base64url').toString()).exp > Date.now(); } catch { return false; }
}
export function sessionCookie(value, maxAge = SESSION_HOURS * 3600) {
  return `session=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
}
