// Storage layer. On Vercel: a private Vercel Blob store (needs BLOB_READ_WRITE_TOKEN,
// added automatically when the store is connected to the project).
// For local tests: set LOCAL_DATA_DIR to keep the same data on disk.
import { promises as fs } from 'node:fs';
import path from 'node:path';

const LOCAL = process.env.LOCAL_DATA_DIR;
let blobMod;
async function blob() {
  if (!blobMod) blobMod = await import('@vercel/blob');
  return blobMod;
}

function safe(p) {
  if (!/^[a-z0-9][a-z0-9/_.-]{0,200}$/.test(p) || p.includes('..')) throw new Error('bad path');
  return p;
}

export async function readBytes(p) {
  p = safe(p);
  if (LOCAL) {
    try { return await fs.readFile(path.join(LOCAL, p)); } catch { return null; }
  }
  const { get } = await blob();
  const r = await get(p, { access: 'private', useCache: false }).catch(() => null);
  if (!r || r.statusCode !== 200 || !r.stream) return null;
  return Buffer.from(await new Response(r.stream).arrayBuffer());
}

export async function readJSON(p, fallback) {
  const b = await readBytes(p);
  if (!b) return fallback;
  try { return JSON.parse(b.toString('utf8')); } catch { return fallback; }
}

export async function writeBytes(p, data, contentType) {
  p = safe(p);
  if (LOCAL) {
    const f = path.join(LOCAL, p);
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, data);
    return;
  }
  const { put } = await blob();
  await put(p, data, { access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType });
}

export function writeJSON(p, value) {
  return writeBytes(p, Buffer.from(JSON.stringify(value)), 'application/json');
}

export async function remove(p) {
  p = safe(p);
  if (LOCAL) { await fs.rm(path.join(LOCAL, p), { force: true }); return; }
  const { del } = await blob();
  await del(p).catch(() => {});
}

export async function listPaths(prefix) {
  prefix = safe(prefix);
  if (LOCAL) {
    const dir = path.join(LOCAL, prefix);
    try { return (await fs.readdir(dir)).map(n => prefix + n); } catch { return []; }
  }
  const { list } = await blob();
  const out = [];
  let cursor;
  do {
    const r = await list({ prefix, cursor, limit: 1000 });
    out.push(...r.blobs.map(b => b.pathname));
    cursor = r.hasMore ? r.cursor : undefined;
  } while (cursor);
  return out;
}

export function storageReady() {
  return Boolean(LOCAL || process.env.BLOB_READ_WRITE_TOKEN);
}
