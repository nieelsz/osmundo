const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const exifr = require('exifr');
const { q, DATA_DIR } = require('./db');

const HEIF_BRANDS = ['heic', 'heix', 'hevc', 'heim', 'heis', 'mif1', 'msf1', 'avif'];

// Tipo real pelos primeiros bytes (magic bytes); o nome e o content-type do navegador não contam.
function sniff(b) {
  const hex = b.subarray(0, 8).toString('hex');
  const a = b.subarray(0, 12).toString('latin1');
  if (hex.startsWith('ffd8ff')) return { kind: 'foto', mime: 'image/jpeg', ext: 'jpg' };
  if (hex === '89504e470d0a1a0a') return { kind: 'foto', mime: 'image/png', ext: 'png' };
  if (a.startsWith('GIF8')) return { kind: 'foto', mime: 'image/gif', ext: 'gif' };
  if (a.startsWith('RIFF') && a.slice(8) === 'WEBP') return { kind: 'foto', mime: 'image/webp', ext: 'webp' };
  if (a.startsWith('RIFF') && a.slice(8) === 'WAVE') return { kind: 'audio', mime: 'audio/wav', ext: 'wav' };
  if (a.slice(4, 8) === 'ftyp') {
    const brand = a.slice(8, 12);
    if (HEIF_BRANDS.includes(brand)) return { kind: 'foto', mime: brand === 'avif' ? 'image/avif' : 'image/heic', ext: brand === 'avif' ? 'avif' : 'heic' };
    return { kind: 'audio', mime: 'audio/mp4', ext: 'm4a' };
  }
  if (hex.startsWith('1a45dfa3')) return { kind: 'audio', mime: 'audio/webm', ext: 'webm' };
  if (a.startsWith('OggS')) return { kind: 'audio', mime: 'audio/ogg', ext: 'ogg' };
  if (a.startsWith('ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return { kind: 'audio', mime: 'audio/mpeg', ext: 'mp3' };
  return null;
}

// America/Fortaleza é UTC-3 o ano todo (sem horário de verão).
const nowFortaleza = () =>
  new Date().toLocaleString('sv-SE', { timeZone: 'America/Fortaleza' }).replace(' ', 'T') + '-03:00';

async function exifDate(buffer) {
  try {
    const e = await exifr.parse(buffer, { pick: ['DateTimeOriginal', 'CreateDate'], reviveValues: false });
    const d = e?.DateTimeOriginal || e?.CreateDate;
    return d ? String(d).replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3') : null;
  } catch { return null; }
}

function httpError(status, message) { return Object.assign(new Error(message), { status }); }

async function saveUpload(file, expectedKind, extra = {}) {
  const t = sniff(file.buffer);
  if (!t || t.kind !== expectedKind) throw httpError(415, expectedKind === 'foto' ? 'Esse arquivo não é uma foto.' : 'Esse arquivo não é um áudio.');
  const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');

  const find = () => q('SELECT * FROM files WHERE sha256 = $1 AND kind = $2', [sha256, t.kind]);
  const existing = (await find()).rows[0];
  if (existing) return { ...existing, duplicada: true };

  const stored = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${t.ext}`;
  fs.writeFileSync(path.join(DATA_DIR, 'files', stored), file.buffer, { flag: 'wx' }); // 'wx': nunca sobrescreve
  const { rows: [row] } = await q(
    `INSERT INTO files (kind, original_name, stored_name, mime, size, sha256, received_at, exif_date, related_ids)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (sha256, kind) DO NOTHING RETURNING *`,
    [t.kind, file.originalname || null, stored, t.mime, file.buffer.length, sha256, nowFortaleza(),
      t.kind === 'foto' ? await exifDate(file.buffer) : null, extra.related_ids || null],
  );
  // corrida: o mesmo arquivo chegou duas vezes ao mesmo tempo; vale o primeiro (a cópia extra fica no disco, sem uso)
  if (!row) return { ...(await find()).rows[0], duplicada: true };
  return { ...row, duplicada: false };
}

module.exports = { sniff, saveUpload, nowFortaleza, httpError };
