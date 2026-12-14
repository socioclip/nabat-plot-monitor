// Protection for the public endpoints.
//  - MCP server: an access key is required (HOTEL_MCP_KEYS, comma-separated). Send it as
//    "Authorization: Bearer <key>", "x-api-key: <key>" or ?key=<key> (for clients such as Claude's
//    custom connectors that only take a URL). With no keys configured the server stays closed.
//  - Every caller is rate-limited per IP. Limits live in memory, per warm instance: enough to blunt
//    bots on a demo, not a billing-grade quota (Vercel Firewall rules can add a hard limit).
const crypto = require('crypto');

const KEYS = String(process.env.HOTEL_MCP_KEYS || '').split(',').map(k => k.trim()).filter(k => k.length >= 16);
const hits = new Map();

function ipOf(req) {
  const h = req.headers || {};
  return String(h['x-real-ip'] || String(h['x-forwarded-for'] || '').split(',')[0] || 'unknown').trim();
}

// Sliding window: at most `max` calls per `windowMs` for this bucket and IP.
function limited(req, bucket, max, windowMs) {
  const k = bucket + '|' + ipOf(req), now = Date.now();
  const list = (hits.get(k) || []).filter(t => now - t < windowMs);
  if (list.length >= max) { hits.set(k, list); return Math.ceil((windowMs - (now - list[0])) / 1000); }
  list.push(now); hits.set(k, list);
  if (hits.size > 5000) for (const [key, v] of hits) if (!v.length || now - v[v.length - 1] > windowMs) hits.delete(key);
  return 0;
}

function keyFrom(req) {
  const h = req.headers || {};
  const auth = String(h.authorization || '');
  if (/^bearer\s+/i.test(auth)) return auth.replace(/^bearer\s+/i, '').trim();
  if (h['x-api-key']) return String(h['x-api-key']).trim();
  const q = (req.query && req.query.key) || new URL(req.url || '/', 'http://x').searchParams.get('key');
  return q ? String(q).trim() : '';
}
function validKey(k) {
  if (!k) return false;
  const a = Buffer.from(k);
  return KEYS.some(x => { const b = Buffer.from(x); return a.length === b.length && crypto.timingSafeEqual(a, b); });
}

// The demo page's own agent may only be called from this site's pages.
function sameSite(req) {
  const h = req.headers || {};
  const host = String(h['x-forwarded-host'] || h.host || '');
  const from = String(h.origin || h.referer || '');
  try { return !!from && new URL(from).host === host; } catch { return false; }
}

module.exports = { limited, keyFrom, validKey, sameSite, keysConfigured: () => KEYS.length > 0 };
