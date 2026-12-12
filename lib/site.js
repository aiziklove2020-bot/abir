// Site data: settings, graduate photos, leads. Add new options here.
import crypto from 'node:crypto';
import { readJSON, writeJSON, readBytes, writeBytes, remove, listPaths } from './store.js';

export const DEFAULT_SETTINGS = {
  phone: '+972542535317',
  whatsapp: '972542535317',
  tiktok: 'https://www.tiktok.com/@abeerashqar',
  address_he: 'בית ספר דקל, חדרה',
  address_ar: 'مدرسة ديكل، الخضيرة',
};

// Fields the admin screen may change. To add an option: add its key here (and a label in index.html).
export const SETTING_FIELDS = {
  phone: { max: 40 }, whatsapp: { max: 40 }, tiktok: { max: 300, url: true },
  address: { max: 300 }, address_he: { max: 300 }, address_ar: { max: 300 },
  about_he: { max: 4000 }, about_ar: { max: 4000 },
  headline_he: { max: 300 }, headline_ar: { max: 300 },
  intro_he: { max: 1000 }, intro_ar: { max: 1000 },
  price_0: { price: true }, price_1: { price: true }, price_2: { price: true },
};

const DEFAULT_PHOTOS = [{ id: 1, path: 'success.png', he: 'איציק – עבר תיאוריה באמצעות שמע', ar: 'إيتسيك – اجتاز الامتحان النظري الصوتي' }];

export async function getSettings() {
  return { ...DEFAULT_SETTINGS, ...(await readJSON('data/settings.json', {})) };
}
export async function saveSettings(input) {
  const cur = await readJSON('data/settings.json', {});
  for (const [k, rule] of Object.entries(SETTING_FIELDS)) {
    if (!(k in input)) continue;
    const v = String(input[k] ?? '').slice(0, rule.max || 2000).trim();
    if (rule.price && !(/^\d+$/.test(v) && +v > 0 && +v <= 100000)) throw new Error('מחיר לא תקין');
    if (rule.url && v && !/^https:\/\//.test(v)) throw new Error('קישור לא תקין');
    cur[k] = v;
  }
  await writeJSON('data/settings.json', cur);
}

export function photoUrl(p) {
  return p.path.startsWith('up/') ? '/api/photo?name=' + encodeURIComponent(p.path.slice(3)) : '/static/' + p.path;
}
export async function getPhotos() {
  const list = await readJSON('data/photos.json', null);
  return (list || DEFAULT_PHOTOS).map(p => ({ ...p, url: photoUrl(p) }));
}
async function rawPhotos() {
  return (await readJSON('data/photos.json', null)) || DEFAULT_PHOTOS.slice();
}
function caption(v) {
  const s = String(v ?? '').trim();
  if (!s || s.length > 300) throw new Error('כיתוב לא תקין');
  return s;
}
export async function addPhoto({ image, he, ar, consent }) {
  if (consent !== true) throw new Error('צריך לאשר פרסום');
  he = caption(he); ar = caption(ar);
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(image || ''));
  if (!m) throw new Error('קובץ לא תקין');
  const raw = Buffer.from(m[2], 'base64');
  if (raw.length < 100 || raw.length > 4_000_000) throw new Error('הקובץ גדול מדי');
  const ext = raw.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? 'jpg'
    : raw.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'png'
    : raw.subarray(0, 4).toString() === 'RIFF' && raw.subarray(8, 12).toString() === 'WEBP' ? 'webp' : null;
  if (!ext) throw new Error('קובץ לא תקין');
  const name = crypto.randomBytes(16).toString('hex') + '.' + ext;
  await writeBytes('up/' + name, raw, { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[ext]);
  const list = await rawPhotos();
  const id = list.reduce((a, p) => Math.max(a, p.id), 0) + 1;
  list.push({ id, path: 'up/' + name, he, ar });
  await writeJSON('data/photos.json', list);
  return id;
}
export async function editPhoto({ id, he, ar }) {
  const list = await rawPhotos();
  const p = list.find(x => x.id === Number(id));
  if (!p) throw new Error('התמונה לא נמצאה');
  p.he = caption(he); p.ar = caption(ar);
  await writeJSON('data/photos.json', list);
}
export async function deletePhoto({ id }) {
  const list = await rawPhotos();
  const p = list.find(x => x.id === Number(id));
  await writeJSON('data/photos.json', list.filter(x => x.id !== Number(id)));
  if (p && p.path.startsWith('up/')) await remove(p.path);
}
export async function readUpload(name) {
  if (!/^[a-f0-9]{32}\.(jpg|png|webp)$/.test(name)) return null;
  const b = await readBytes('up/' + name);
  return b && { bytes: b, type: { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[name.split('.').pop()] };
}

// Each lead is its own file, so two people writing at once never overwrite each other.
export async function addLead({ name, phone, message }) {
  const v = [name, phone, message].map(x => String(x ?? '').trim().slice(0, 1000));
  if (!v[0] || !v[1]) throw new Error('חסר שם או טלפון');
  const at = new Date().toISOString();
  await writeJSON(`leads/${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`, { name: v[0], phone: v[1], message: v[2], at });
}
export async function getLeads(limit = 200) {
  const paths = (await listPaths('leads/')).sort().reverse().slice(0, limit);
  const rows = await Promise.all(paths.map(p => readJSON(p, null)));
  return rows.filter(Boolean).map((r, i) => ({ id: paths[i], ...r }));
}
