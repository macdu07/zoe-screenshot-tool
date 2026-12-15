export const OWNER_COOKIE = 'zoe_client';
const MAX_AGE_SECONDS = 60 * 60 * 24 * 365;
const encoder = new TextEncoder();
const keyCache = new Map();

function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function toBase64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function hmacKey(secret) {
  if (!keyCache.has(secret)) {
    keyCache.set(secret, crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']));
  }
  return keyCache.get(secret);
}

async function sign(value, secret) {
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(value));
  return toBase64Url(new Uint8Array(signature));
}

export function constantTimeEqual(left, right) {
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  let difference = a.length ^ b.length;
  for (let index = 0; index < Math.max(a.length, b.length); index++) difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  return difference === 0;
}

export function readCookie(header, name) {
  const pair = (header || '').split(';').map((item) => item.trim()).find((item) => item.startsWith(`${name}=`));
  if (!pair) return null;
  try { return decodeURIComponent(pair.slice(name.length + 1)); } catch { return null; }
}

/**
 * Resolves the signed anonymous client identity, minting a new one when the cookie is absent or invalid.
 */
export async function resolveOwner(cookieHeader, secret) {
  const token = readCookie(cookieHeader, OWNER_COOKIE);
  let id;
  let isNew = true;
  if (token) {
    const separator = token.lastIndexOf('.');
    const candidate = token.slice(0, separator);
    if (separator > 0 && /^[a-f0-9]{32}$/.test(candidate) && constantTimeEqual(token.slice(separator + 1), await sign(candidate, secret))) {
      id = candidate;
      isNew = false;
    }
  }
  if (!id) id = toHex(crypto.getRandomValues(new Uint8Array(16)));
  const ownerId = toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(id))));
  return { ownerId, isNew, token: isNew ? `${id}.${await sign(id, secret)}` : token };
}

export function ownerCookieHeader(token, { secure }) {
  return `${OWNER_COOKIE}=${encodeURIComponent(token)}; Max-Age=${MAX_AGE_SECONDS}; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}
