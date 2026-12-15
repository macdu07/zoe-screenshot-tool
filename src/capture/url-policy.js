import { ForbiddenTargetError, ValidationError } from '../errors.js';

const BLOCKED_HOSTNAMES = new Set(['localhost', 'localhost.localdomain', 'metadata.google.internal']);
const DOH_ENDPOINT = 'https://cloudflare-dns.com/dns-query';
const RECORD_TYPES = { A: 1, AAAA: 28 };

const PRIVATE_V4_RANGES = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4]
];

function parseIPv4(address) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
  if (!match) return null;
  const octets = match.slice(1).map(Number);
  return octets.every((octet) => octet <= 255) ? octets.reduce((value, octet) => (value * 256) + octet, 0) >>> 0 : null;
}

function isPrivateIPv4(value) {
  return PRIVATE_V4_RANGES.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return ((value & mask) >>> 0) === ((parseIPv4(base) & mask) >>> 0);
  });
}

/** Expands an IPv6 address (optionally with an embedded IPv4 tail) into eight 16-bit groups. */
function parseIPv6(address) {
  let text = address.toLowerCase();
  const zone = text.indexOf('%');
  if (zone >= 0) text = text.slice(0, zone);
  const v4Tail = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (v4Tail) {
    const v4 = parseIPv4(v4Tail[1]);
    if (v4 === null) return null;
    text = `${text.slice(0, -v4Tail[1].length)}${(v4 >>> 16).toString(16)}:${(v4 & 0xffff).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const toGroups = (part) => (part ? part.split(':') : []);
  const head = toGroups(halves[0]);
  const tail = halves.length === 2 ? toGroups(halves[1]) : [];
  const missing = 8 - head.length - tail.length;
  if ((halves.length === 2 && missing < 1) || (halves.length === 1 && missing !== 0)) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  if (!groups.every((group) => /^[0-9a-f]{1,4}$/.test(group))) return null;
  return groups.map((group) => Number.parseInt(group, 16));
}

/** True for loopback, private, link-local, reserved, documentation and multicast ranges; unknown input fails closed. */
export function isPrivateAddress(address) {
  const v4 = parseIPv4(address);
  if (v4 !== null) return isPrivateIPv4(v4);
  const groups = address.includes(':') ? parseIPv6(address) : null;
  if (!groups) return true;
  const [first] = groups;
  const embeddedV4 = ((groups[6] << 16) | groups[7]) >>> 0;
  const prefixIs = (expected) => expected.every((value, index) => groups[index] === value);
  if (groups.every((group) => group === 0) || (prefixIs([0, 0, 0, 0, 0, 0, 0]) && groups[7] === 1)) return true;
  if ((first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00) return true;
  if (first === 0x2001 && groups[1] === 0x0db8) return true;
  if (first === 0x64 && groups[1] === 0xff9b && groups[2] === 1) return true; // 64:ff9b:1::/48 local-use NAT64
  if (first === 0x2002) return isPrivateIPv4(((groups[1] << 16) | groups[2]) >>> 0); // 6to4
  const mapped = prefixIs([0, 0, 0, 0, 0, 0xffff]) || prefixIs([0, 0, 0, 0, 0xffff, 0]) || prefixIs([0, 0, 0, 0, 0, 0]);
  if (mapped || prefixIs([0x64, 0xff9b, 0, 0, 0, 0])) return isPrivateIPv4(embeddedV4);
  return false;
}

function bareHostname(hostname) {
  return hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
}

function isIpLiteral(hostname) {
  return parseIPv4(hostname) !== null || hostname.includes(':');
}

function isBlockedHostname(hostname) {
  return BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.localhost');
}

export function normalizeHttpUrl(inputUrl) {
  if (!inputUrl || typeof inputUrl !== 'string') throw new ValidationError('Please provide a valid website URL');
  const trimmed = inputUrl.trim();
  const candidate = /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed;
  try { parsed = new URL(candidate); } catch { throw new ValidationError(`Invalid URL format: "${inputUrl}"`); }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new ForbiddenTargetError('Only HTTP and HTTPS URLs are allowed');
  if (parsed.username || parsed.password) throw new ForbiddenTargetError('URLs containing credentials are not allowed');
  return parsed.href;
}

/** Resolves A and AAAA records with DNS over HTTPS. Throws on transport or DNS errors. */
export async function resolveWithDoh(hostname, fetchImpl = fetch) {
  const answers = await Promise.all(Object.entries(RECORD_TYPES).map(async ([type, code]) => {
    const url = `${DOH_ENDPOINT}?name=${encodeURIComponent(hostname)}&type=${type}`;
    const response = await fetchImpl(url, { headers: { Accept: 'application/dns-json' } });
    if (!response.ok) throw new Error(`DoH HTTP ${response.status}`);
    const body = await response.json();
    if (body.Status !== 0) throw new Error(`DoH status ${body.Status}`);
    return (body.Answer || []).filter((answer) => answer.type === code).map((answer) => answer.data);
  }));
  return answers.flat();
}

/**
 * Validates a navigation target: HTTP(S) only, no credentials, no blocked hostnames,
 * and every resolved address must be public. Any resolution failure is rejected.
 */
export async function assertSafeTarget(inputUrl, { allowPrivate = false, fetchImpl = fetch } = {}) {
  const normalized = normalizeHttpUrl(inputUrl);
  if (allowPrivate) return normalized;
  const hostname = bareHostname(new URL(normalized).hostname);
  if (isBlockedHostname(hostname)) throw new ForbiddenTargetError();
  if (isIpLiteral(hostname)) {
    if (isPrivateAddress(hostname)) throw new ForbiddenTargetError();
    return normalized;
  }
  let addresses;
  try { addresses = await resolveWithDoh(hostname, fetchImpl); }
  catch { throw new ValidationError(`Could not resolve target hostname: ${hostname}`, 'DNS_FAILED'); }
  if (!addresses.length || addresses.some((address) => isPrivateAddress(address))) throw new ForbiddenTargetError();
  return normalized;
}

/**
 * Synchronous check for requests made by the page itself. Inline schemes are allowed;
 * other non-HTTP schemes, credentials, blocked hostnames and literal private IPs are refused.
 */
export function isAllowedSubresource(requestUrl, { allowPrivate = false } = {}) {
  if (/^(data|blob|about):/i.test(requestUrl)) return true;
  let parsed;
  try { parsed = new URL(requestUrl); } catch { return false; }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return false;
  if (allowPrivate) return true;
  const hostname = bareHostname(parsed.hostname);
  if (isBlockedHostname(hostname)) return false;
  return !(isIpLiteral(hostname) && isPrivateAddress(hostname));
}
