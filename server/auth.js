import crypto from 'node:crypto';
import { db } from './db.js';

export const VALID_UNIT_ROLES = ['Petugas Lapangan', 'Korlap', 'Tim OM', 'Admin STO'];

function getAuthSecret() {
  return (
    process.env.SIPAS_AUTH_SECRET ||
    process.env.TELEGRAM_BOT_TOKEN ||
    'sipas-unit-session-hmac-secret-v1'
  );
}

export function hashPassword(plainText) {
  const password = String(plainText || '');
  if (!password) throw new Error('Password wajib diisi');
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 32).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plainText, storedHash) {
  const password = String(plainText || '');
  const hashStr = String(storedHash || '');
  if (!password || !hashStr.startsWith('scrypt$')) return false;
  const parts = hashStr.split('$');
  if (parts.length !== 3) return false;
  const [, salt, hexExpected] = parts;
  if (!salt || !hexExpected) return false;
  try {
    const derivedBuf = crypto.scryptSync(password, salt, 32);
    const expectedBuf = Buffer.from(hexExpected, 'hex');
    if (derivedBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(derivedBuf, expectedBuf);
  } catch {
    return false;
  }
}

export function normalizeUsername(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
}

export function sanitizeUnitUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    unit_name: row.unit_name,
    role: row.role,
    sto_code: row.sto_code || 'ALL',
    full_name: row.full_name,
    telegram_id: row.telegram_id || '',
    active: Number(row.active) ? 1 : 0,
    created_at: row.created_at,
  };
}

export function signAuthToken(user, { remember = true } = {}) {
  const sanitized = sanitizeUnitUser(user);
  const ttlMs = (remember ? 30 : 1) * 24 * 3600000;
  const payload = {
    uid: sanitized.id,
    username: sanitized.username,
    unit_name: sanitized.unit_name,
    role: sanitized.role,
    sto_code: sanitized.sto_code,
    full_name: sanitized.full_name,
    telegram_id: sanitized.telegram_id,
    exp: Date.now() + ttlMs,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', getAuthSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAuthToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', getAuthSecret()).update(encoded).digest('base64url');
  try {
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!payload?.exp || Date.now() > Number(payload.exp)) return null;

    const dbUser = db.prepare('SELECT * FROM unit_users WHERE username = ?').get(String(payload.username || ''));
    if (dbUser) {
      if (!dbUser.active) return null;
      return sanitizeUnitUser(dbUser);
    }
    return {
      id: payload.uid || null,
      username: payload.username,
      unit_name: payload.unit_name || payload.role || 'Petugas Lapangan',
      role: VALID_UNIT_ROLES.includes(payload.role) ? payload.role : 'Petugas Lapangan',
      sto_code: payload.sto_code || 'ALL',
      full_name: payload.full_name || payload.username,
      telegram_id: payload.telegram_id || '',
      active: 1,
    };
  } catch {
    return null;
  }
}

export function extractBearerToken(req) {
  const authHeader = String(req.headers?.authorization || '');
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return String(req.headers?.['x-sipas-token'] || '').trim();
}

export function seedDefaultUnitUsers() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM unit_users').get().c;
  if (count > 0) return;
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT OR IGNORE INTO unit_users (username, password_hash, unit_name, role, sto_code, full_name, telegram_id, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).run('admin', hashPassword('123456'), 'Admin Pusat STO', 'Admin STO', 'ALL', 'Admin SIPAS', '', nowIso);
}
