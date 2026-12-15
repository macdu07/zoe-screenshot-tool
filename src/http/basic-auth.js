import { constantTimeEqual } from './owner-cookie.js';

/**
 * Optional HTTP Basic authentication: enabled only when both credentials are configured.
 */
export function hasValidBasicCredentials(header, username, password) {
  if (!username || !password) return true;
  if (!header?.startsWith('Basic ')) return false;
  let decoded;
  try { decoded = new TextDecoder().decode(Uint8Array.from(atob(header.slice(6)), (char) => char.charCodeAt(0))); }
  catch { return false; }
  const separator = decoded.indexOf(':');
  if (separator < 0) return false;
  const userMatches = constantTimeEqual(decoded.slice(0, separator), username);
  const passwordMatches = constantTimeEqual(decoded.slice(separator + 1), password);
  return userMatches && passwordMatches;
}
