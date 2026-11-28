/**
 * Passwords and access tokens.
 *
 * Passwords are hashed with scrypt and a random salt.
 * Access tokens are stateless and signed with HMAC-SHA256:
 *   base64url(JSON{ sub, exp }) + "." + base64url(signature)
 * File links are signed the same way, so <img src> works without exposing the token.
 */
import { scryptSync, randomBytes, timingSafeEqual, createHmac } from 'node:crypto';

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

export function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const salt = Buffer.from(parts[2], 'base64');
  const expected = Buffer.from(parts[3], 'base64');
  const actual = scryptSync(String(password), salt, expected.length, { N, r: SCRYPT.r, p: SCRYPT.p });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const sign = (secret, data) => createHmac('sha256', secret).update(data).digest();

/** Constant-time comparison of a base64url signature with the expected bytes. */
function sigMatches(secret, data, sig) {
  const expected = sign(secret, data);
  let given;
  try {
    given = Buffer.from(String(sig), 'base64url');
  } catch {
    return false;
  }
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function issueToken(secret, userId, ttlSec, now = Date.now()) {
  const payload = b64u(JSON.stringify({ sub: userId, exp: Math.floor(now / 1000) + ttlSec }));
  return `${payload}.${b64u(sign(secret, payload))}`;
}

/** @returns {string|null} user id, or null when the token is malformed, forged or expired */
export function verifyToken(secret, token, now = Date.now()) {
  if (typeof token !== 'string') return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig || !sigMatches(secret, payload, sig)) return null;
  try {
    const { sub, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof sub !== 'string' || typeof exp !== 'number' || exp * 1000 < now) return null;
    return sub;
  } catch {
    return null;
  }
}

/** Signed, expiring query string for a file link: ?exp=…&sig=… */
export function signFile(secret, fileId, ttlSec = 7 * 24 * 3600, now = Date.now()) {
  const exp = Math.floor(now / 1000) + ttlSec;
  return `exp=${exp}&sig=${b64u(sign(secret, `file:${fileId}:${exp}`))}`;
}

export function verifyFileSig(secret, fileId, exp, sig, now = Date.now()) {
  const e = Number(exp);
  if (!Number.isFinite(e) || e * 1000 < now) return false;
  return sigMatches(secret, `file:${fileId}:${e}`, sig);
}

/** Extracts the bearer token from an Authorization header. */
export const bearer = (header) => (typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : null);
