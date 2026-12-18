import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const IS_VERCEL = Boolean(process.env.VERCEL);

export const DATA_DIR = process.env.SIPAS_DATA_DIR
  ? path.resolve(process.env.SIPAS_DATA_DIR)
  : IS_VERCEL
  ? '/tmp/sipas-data'
  : path.resolve(import.meta.dirname, '..', 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

export function ensureDirectories() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

export function haversineDistanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function validateGpsReading({ lat, lng, accuracy, isMocked, timestampDriftMs, sto }) {
  const reasons = [];
  if (typeof lat !== 'number' || typeof lng !== 'number' || Number.isNaN(lat) || Number.isNaN(lng)) {
    reasons.push('Koordinat GPS tidak valid atau kosong');
  }
  if (lat === 0 && lng === 0) {
    reasons.push('Koordinat GPS nol (0, 0) terindikasi palsu');
  }
  if (isMocked) {
    reasons.push('Mock location / Fake GPS aktif terdeteksi di perangkat');
  }
  if (typeof accuracy === 'number' && (accuracy <= 0 || accuracy > 250)) {
    reasons.push(
      accuracy <= 0
        ? 'Akurasi GPS 0m tidak realistis (indikasi spoofing)'
        : `Akurasi GPS terlalu rendah (${Math.round(accuracy)}m > 250m)`
    );
  }
  if (typeof timestampDriftMs === 'number' && Math.abs(timestampDriftMs) > 60000) {
    reasons.push('Timestamp telemetri GPS tidak sinkron dengan waktu server');
  }

  let distanceMeters = null;
  if (sto && typeof lat === 'number' && typeof lng === 'number') {
    distanceMeters = Math.round(haversineDistanceMeters(lat, lng, sto.lat, sto.lng));
    const maxRadius = sto.geofence_radius_m || 300;
    if (distanceMeters > maxRadius) {
      reasons.push(
        `Lokasi di luar radius geofence ${sto.code} (${distanceMeters}m > batas ${maxRadius}m)`
      );
    }
  }

  return {
    valid: reasons.length === 0,
    distanceMeters,
    reasons,
  };
}

export function saveBase64Photo(dataUrl, prefix = 'patrol') {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
    throw new Error('Format foto tidak valid. Wajib menggunakan foto kamera real-time.');
  }
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/);
  if (!match) {
    throw new Error('Encoding foto kamera tidak valid.');
  }
  if (IS_VERCEL) {
    return dataUrl;
  }
  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const buffer = Buffer.from(match[2], 'base64');
  const filename = `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
  const fullPath = path.join(UPLOADS_DIR, filename);
  fs.writeFileSync(fullPath, buffer);
  return `/uploads/${filename}`;
}

export function formatWibTime(isoString = new Date().toISOString()) {
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'medium',
    timeZone: 'Asia/Jakarta',
  }).format(new Date(isoString)) + ' WIB';
}

export function runInVercelBackground(task) {
  try {
    const reqCtx = globalThis[Symbol.for('@vercel/request-context')];
    const ctx = typeof reqCtx?.get === 'function' ? reqCtx.get() : null;
    const waitUntil = typeof ctx?.waitUntil === 'function' ? ctx.waitUntil.bind(ctx) : null;
    if (!waitUntil) return false;
    const promise = typeof task === 'function' ? task() : task;
    waitUntil(Promise.resolve(promise).catch(() => {}));
    return true;
  } catch {
    return false;
  }
}
