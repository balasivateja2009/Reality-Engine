// Reality Debugger 10 cloud prototype. Single private workspace, not multi-tenant.
const LIMIT = 4 * 1024 * 1024,
  QUOTA = 192 * 1024 * 1024,
  CHUNK = 256 * 1024,
  LARGE_LIMIT = 96 * 1024 * 1024;
const enc = new TextEncoder(),
  dec = new TextDecoder(),
  id = () => crypto.randomUUID().replaceAll('-', ''),
  now = () => Date.now() / 1000;
const security = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'Permissions-Policy': 'camera=(self), microphone=(self), accelerometer=(self), gyroscope=(self), magnetometer=(self)'
};
const response = (body, status = 200, type = 'application/json; charset=utf-8', headers = {}) => new Response(body, {
  status,
  headers: {
    ...security,
    'Content-Type': type,
    ...headers
  }
});
const j = (v, status = 200, h = {}) => response(JSON.stringify(v), status, 'application/json; charset=utf-8', h);
class Fail extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (s, m) => {
  throw new Fail(s, m);
};
const hex = b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');
const digest = async b => hex(await crypto.subtle.digest('SHA-256', b));
const key = secret => crypto.subtle.importKey('raw', enc.encode(secret), {
  name: 'HMAC',
  hash: 'SHA-256'
}, false, ['sign', 'verify']);
async function signature(secret, msg) {
  return hex(await crypto.subtle.sign('HMAC', await key(secret), enc.encode(msg)));
}
async function verify(secret, msg, mac) {
  if (!/^[a-f0-9]{64}$/.test(mac || '')) return false;
  return crypto.subtle.verify('HMAC', await key(secret), Uint8Array.from(mac.match(/../g), x => parseInt(x, 16)), enc.encode(msg));
}
const cookie = (v, age) => `__Host-rdbg=${v}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}`;
async function auth(req, secret) {
  const v = (req.headers.get('Cookie') || '').match(/(?:^|;\s*)__Host-rdbg=([^;]+)/)?.[1] || '';
  const [exp, nonce, mac, ...extra] = v.split('.');
  if (extra.length || !/^\d{10}$/.test(exp || '') || !/^\w{32}$/.test(nonce || '') || Number(exp) <= now() || !(await verify(secret, exp + '.' + nonce, mac))) fail(401, 'Connect with your private workspace code.');
}
async function read(req, max) {
  const claimed = req.headers.get('Content-Length');
  if (claimed !== null && (!/^\d+$/.test(claimed) || Number(claimed) > max)) fail(413, 'Request exceeds prototype size limit.');
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader(),
    chunks = [];
  let n = 0;
  try {
    while (true) {
      const {
        done,
        value
      } = await reader.read();
      if (done) break;
      n += value.byteLength;
      if (n > max) {
        await reader.cancel();
        fail(413, 'Request exceeds prototype size limit.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(n);
  let offset = 0;
  for (const b of chunks) {
    out.set(b, offset);
    offset += b.length;
  }
  return out;
}
async function json(req, max = LIMIT) {
  let b;
  try {
    b = JSON.parse(dec.decode(await read(req, max)));
  } catch (e) {
    if (e instanceof Fail) throw e;
    fail(400, 'Invalid JSON.');
  }
  if (!b || typeof b !== 'object' || Array.isArray(b)) fail(400, 'Expected JSON object.');
  return b;
}
