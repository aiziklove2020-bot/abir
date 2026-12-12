// One entry point for all /api/* requests (keeps the site within the free plan's function limit).
// To add a new option: add a route below.
import { activeCredential, setPassword, makeSession, isAuthed, sessionCookie } from '../lib/auth.js';
import * as site from '../lib/site.js';
import { storageReady } from '../lib/store.js';

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
const fail = (msg, status = 400) => json({ error: msg }, status);
const sleep = ms => new Promise(r => setTimeout(r, ms));

function routeOf(request) {
  const u = new URL(request.url);
  return (u.searchParams.get('route') || u.pathname.replace(/^\/api\/?/, '')).replace(/\/+$/, '');
}
async function body(request) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > 4_400_000) throw new Error('הקובץ גדול מדי');
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== new URL(request.url).host) throw new Error('בקשה לא מורשית');
  return await request.json();
}

const publicGet = {
  public: async () => json({ photos: await site.getPhotos(), settings: await site.getSettings() }),
  photo: async request => {
    const f = await site.readUpload(new URL(request.url).searchParams.get('name') || '');
    if (!f) return new Response('Not found', { status: 404 });
    return new Response(f.bytes, { headers: { 'Content-Type': f.type, 'Cache-Control': 'public, max-age=31536000, immutable' } });
  },
  'auth-status': async request => {
    const cred = await activeCredential();
    return json({ passwordSet: cred.kind !== 'none', loggedIn: await isAuthed(request) });
  },
};
const adminGet = {
  leads: async () => json(await site.getLeads()),
};
const publicPost = {
  login: async d => {
    const cred = await activeCredential();
    if (cred.kind === 'none') return fail('עדיין לא הוגדרה סיסמה למערכת הניהול. יש להגדיר אותה בהגדרות של ורסל.', 403);
    if (!(await cred.verify(d.password || ''))) { await sleep(900); return fail('הסיסמה שגויה', 401); }
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(makeSession(cred)) });
  },
  contact: async d => { await site.addLead(d); return json({ ok: true }); },
  logout: async () => json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', 0) }),
};
const adminPost = {
  upload: async d => json({ ok: true, id: await site.addPhoto(d) }),
  delete: async d => { await site.deletePhoto(d); return json({ ok: true }); },
  'edit-photo': async d => { await site.editPhoto(d); return json({ ok: true }); },
  settings: async d => { await site.saveSettings(d); return json({ ok: true }); },
  'change-password': async d => {
    const cred = await activeCredential();
    if (!(await cred.verify(d.current || ''))) { await sleep(900); return fail('הסיסמה הנוכחית שגויה', 401); }
    const next = String(d.next || '');
    if (next.length < 8) return fail('הסיסמה החדשה צריכה לפחות 8 תווים');
    if (next.length > 200) return fail('הסיסמה החדשה ארוכה מדי');
    if (next !== String(d.confirm || '')) return fail('הסיסמה החדשה והאימות לא זהים');
    if (await cred.verify(next)) return fail('הסיסמה החדשה זהה לישנה');
    await setPassword(next);
    // Old sessions stop working; the browser logs in again with the new password.
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', 0) });
  },
};

async function handle(request, method) {
  if (!storageReady()) return fail('האחסון של האתר עוד לא מחובר', 503);
  const route = routeOf(request);
  try {
    if (method === 'GET') {
      if (publicGet[route]) return await publicGet[route](request);
      if (adminGet[route]) return (await isAuthed(request)) ? await adminGet[route](request) : fail('נדרשת כניסה', 401);
    } else {
      const d = await body(request);
      if (publicPost[route]) return await publicPost[route](d, request);
      if (adminPost[route]) return (await isAuthed(request)) ? await adminPost[route](d, request) : fail('נדרשת כניסה', 401);
    }
    return fail('לא נמצא', 404);
  } catch (e) {
    console.error(route, e && e.message);
    return fail(e && /[֐-׿]/.test(e.message) ? e.message : 'לא ניתן לשמור. בדקו את הנתונים ונסו שוב.');
  }
}

export const GET = request => handle(request, 'GET');
export const POST = request => handle(request, 'POST');
