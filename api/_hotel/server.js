// Nuvo Bedbank MCP server (fictional B2B hotel wholesaler).
// Exposes the supplier's hotel API as Model Context Protocol tools, so any MCP client
// (Claude, ChatGPT, a travel agency's own agent) can discover and call them with no custom integration.
//
// handle(message) takes one JSON-RPC 2.0 message and returns the response (or null for a notification).
// It is used by api/hotel-mcp.js (the public Streamable HTTP endpoint) and by _hotel/agent.js (the demo buyer agent).
//
// Stateless by design: rate keys and booking references are signed tokens that carry their own data,
// so the server needs no database. Nothing here books a real hotel.

const crypto = require('crypto');
const { HOTELS, CITIES, CITY_ALIASES, SUPPLIER, CURRENCY } = require('./data.js');

const SECRET = process.env.HOTEL_MCP_SECRET || 'nuvo-bedbank-demo-secret';
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'nuvo-bedbank-hotels', title: 'Nuvo Bedbank Hotels (demo)', version: '1.0.0' };
const HOLD_TTL_MS = 30 * 60 * 1000, DAY = 86400000;

// ---------- helpers ----------
const fnv = s => { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const unb64 = s => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
const sign = s => crypto.createHmac('sha256', SECRET).update(s).digest('base64url').slice(0, 12);
const seal = (prefix, o) => { const p = b64(o); return `${prefix}${p}.${sign(prefix + p)}`; };
function open(prefix, token) {
  const t = String(token || '').trim();
  if (!t.startsWith(prefix)) return null;
  const [p, s] = t.slice(prefix.length).split('.');
  if (!p || !s || sign(prefix + p) !== s) return null;
  try { return unb64(p); } catch { return null; }
}
const round = n => Math.round(n);
const todayUTC = () => { const d = new Date(); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };
function parseDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return null;
  const t = Date.parse(s + 'T00:00:00Z');
  return Number.isFinite(t) ? t : null;
}
const iso = t => new Date(t).toISOString().slice(0, 10);


// Rate keys are short and readable so AI agents copy them exactly:
// HOTEL:ROOM:CHECKIN:CHECKOUT:ADULTS:TOTAL:N|D:SIGNATURE (D = price negotiated through request_offer).
function rateKey(o) {
  const body = [o.h, o.r, o.ci.replace(/-/g, ''), o.co.replace(/-/g, ''), o.a, o.t, o.d ? 'D' : 'N'].join(':');
  return `${body}:${sign('RK|' + body).slice(0, 8)}`;
}
function readKey(key) {
  const parts = String(key || '').trim().toUpperCase().split(':');
  if (parts.length !== 8) return null;
  const sig = parts.pop(), body = parts.join(':');
  if (sign('RK|' + body).slice(0, 8).toUpperCase() !== sig) return null;
  const [h, r, ci, co, a, t, d] = parts;
  const dt = x => `${x.slice(0, 4)}-${x.slice(4, 6)}-${x.slice(6, 8)}`;
  return { h, r, ci: dt(ci), co: dt(co), a: +a, t: +t, d: d === 'D' ? 1 : 0 };
}

class ToolError extends Error {}
function stay(ci, co) {
  const a = parseDate(ci), b = parseDate(co);
  if (a == null || b == null) throw new ToolError('Dates must be in YYYY-MM-DD format.');
  const nights = (b - a) / DAY;
  if (nights < 1) throw new ToolError('check_out must be after check_in.');
  if (nights > 14) throw new ToolError('This demo supplier sells stays of up to 14 nights.');
  const lead = (a - todayUTC()) / DAY;
  if (lead < 0) throw new ToolError('check_in is in the past.');
  if (lead > 330) throw new ToolError('Rates are loaded up to 330 days ahead.');
  return { a, b, nights, lead, ci: iso(a), co: iso(b) };
}
function nightly(room, t, city) {
  const d = new Date(t), m = d.getUTCMonth(), day = d.getUTCDate(), wd = d.getUTCDay();
  let f = 1;
  if ((m === 11 && day >= 18) || (m === 0 && day <= 6)) f *= 1.25;            // festive peak
  if ((city === 'Dubai' || city === 'Abu Dhabi') && m >= 5 && m <= 7) f *= 0.82; // UAE summer
  if (wd === 5 || wd === 6) f *= 1.12;                                           // Fri / Sat
  return round(room.base * f);
}
function quote(h, room, s, adults) {
  if (adults > (['FAM', 'VIL', '1BR', 'QUAD'].includes(room.code) ? 4 : 2)) return null;
  let total = 0, left = 9;
  const nights = [];
  for (let t = s.a; t < s.b; t += DAY) {
    const p = nightly(room, t, h.city); total += p; nights.push({ date: iso(t), price: p });
    const v = fnv(`${h.id}|${room.code}|${iso(t)}`) % 16;
    left = Math.min(left, v === 0 ? 0 : 2 + (v % 8)); // 0 = sold out that night, otherwise 2-9 rooms
  }
  if (left < 1) return null;
  const cancel = room.refundable ? `Free cancellation until ${iso(s.a - room.cancelDays * DAY)}` : 'Non-refundable';
  return { total, perNight: round(total / s.nights), left, cancel, nights };
}
const findHotel = id => HOTELS.find(h => h.id === String(id || '').trim().toUpperCase());
const pubHotel = h => ({ hotel_id: h.id, name: h.name, city: h.city, area: h.area, stars: h.stars, guest_score: h.score, amenities: h.amenities });

// ---------- tools ----------
const TOOLS = [
  {
    name: 'search_hotels',
    title: 'Search hotels',
    description: `Search ${SUPPLIER} hotel inventory in ${CITIES.join(', ')}. Returns hotels with rooms available for the whole stay and the lowest price per night in ${CURRENCY}.`,
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: {
      city: { type: 'string', enum: CITIES },
      check_in: { type: 'string', description: 'YYYY-MM-DD' },
      check_out: { type: 'string', description: 'YYYY-MM-DD' },
      adults: { type: 'integer', minimum: 1, maximum: 4, default: 2 },
      area: { type: 'string', description: 'Optional neighbourhood, e.g. Dubai Marina' },
      min_stars: { type: 'integer', minimum: 1, maximum: 5 },
      max_price_per_night: { type: 'number', description: `Optional budget per night in ${CURRENCY}` },
      refundable_only: { type: 'boolean' }
    }, required: ['city', 'check_in', 'check_out'] }
  },
  {
    name: 'get_rates',
    title: 'Get room rates',
    description: 'All bookable room rates at one hotel for the stay, with board basis, cancellation policy, rooms left and a rate_key for the next step.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: {
      hotel_id: { type: 'string' }, check_in: { type: 'string' }, check_out: { type: 'string' },
      adults: { type: 'integer', minimum: 1, maximum: 4, default: 2 }
    }, required: ['hotel_id', 'check_in', 'check_out'] }
  },
  {
    name: 'check_availability',
    title: 'Recheck a rate',
    description: 'Recheck that a rate_key is still available at the same price before holding it.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: { rate_key: { type: 'string' } }, required: ['rate_key'] }
  },
  {
    name: 'request_offer',
    title: 'Ask the supplier for a better rate',
    description: `Ask the ${SUPPLIER} pricing agent for a better price on a rate_key. Optionally propose target_total in ${CURRENCY}. The pricing agent accepts, counters or declines based on length of stay, booking lead time and how many rooms are left, and returns a new rate_key if it improves the price. One request per rate.`,
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: {
      rate_key: { type: 'string' },
      target_total: { type: 'number', description: `Optional price you would like for the whole stay, in ${CURRENCY}` },
      note: { type: 'string', description: 'Optional context for the pricing agent, e.g. repeat guest' }
    }, required: ['rate_key'] }
  },
  {
    name: 'hold_booking',
    title: 'Hold a room',
    description: 'Place a 30-minute hold on a rate_key for a named lead guest. Returns a booking_ref to show the traveller; confirm it with confirm_booking once they approve. Demo only: nothing real is booked or charged.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: { type: 'object', properties: {
      rate_key: { type: 'string' }, lead_guest: { type: 'string', description: 'Full name of the lead guest' },
      agency_reference: { type: 'string', description: 'Optional reference from the buying agency' }
    }, required: ['rate_key', 'lead_guest'] }
  },
  {
    name: 'confirm_booking',
    title: 'Confirm a held booking',
    description: 'Turn a held booking into a confirmed one. Call only after the traveller has approved the exact hotel, dates and price. Rechecks availability and price, charges the buying agency\'s credit line (demo, no card details) and returns supplier and hotel confirmation numbers. Safe to retry: the same hold always gives the same confirmation.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: {
      booking_ref: { type: 'string', description: 'booking_ref from hold_booking' },
      traveller_approved: { type: 'boolean', description: 'Must be true: the traveller approved this booking and price' },
      payment: { type: 'string', enum: ['agency_credit'], default: 'agency_credit' }
    }, required: ['booking_ref', 'traveller_approved'] }
  },
  {
    name: 'cancel_booking',
    title: 'Cancel a booking',
    description: 'Cancel a held or confirmed booking. Returns the cancellation fee under the rate\'s policy (free before the free-cancellation date, full stay after it, or full stay for non-refundable rates).',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: { booking_ref: { type: 'string' } }, required: ['booking_ref'] }
  },
  {
    name: 'get_booking',
    title: 'Get a booking',
    description: 'Look up a held, confirmed or cancelled booking by booking_ref.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: { booking_ref: { type: 'string' } }, required: ['booking_ref'] }
  }
];

function rateOut(h, room, s, adults, q, extra = {}) {
  const key = rateKey({ h: h.id, r: room.code, ci: s.ci, co: s.co, a: adults, t: q.total, d: extra.discount ? 1 : 0 });
  return { rate_key: key, hotel_id: h.id, hotel: h.name, room: room.name, board: room.board, adults,
    check_in: s.ci, check_out: s.co, nights: s.nights, total: q.total, per_night: q.perNight, currency: CURRENCY,
    cancellation: q.cancel, rooms_left: q.left, ...(extra.discount ? { discount_pct: extra.discount, original_total: extra.original } : {}) };
}
function readRate(key) {
  const r = readKey(key);
  if (!r) throw new ToolError('Unknown or altered rate_key. Copy it exactly from get_rates or request_offer, or call get_rates again.');
  const h = findHotel(r.h), room = h && h.rooms.find(x => x.code === r.r);
  if (!room) throw new ToolError('Rate no longer exists.');
  const s = stay(r.ci, r.co), q = quote(h, room, s, r.a);
  if (!q) throw new ToolError('Sold out since the rate was quoted.');
  return { r, h, room, s, q };
}


// Booking references carry their own state: NVB. held, NVK. confirmed, NVX. cancelled.
function readBooking(ref) {
  const r = String(ref || '').trim();
  for (const [prefix, state] of [['NVB.', 'held'], ['NVK.', 'confirmed'], ['NVX.', 'cancelled']]) {
    const b = open(prefix, r);
    if (b) return { b, state, ref: r };
  }
  throw new ToolError('Unknown booking_ref. Copy it exactly from hold_booking or confirm_booking.');
}
const shortRef = ref => 'NV-' + sign(String(ref).trim()).slice(0, 6).toUpperCase().replace(/[-_]/g, 'X');
function confirmNo(holdRef) {
  const x = crypto.createHmac('sha256', SECRET).update('confirm|' + holdRef).digest('hex').toUpperCase();
  return { supplier: 'NVC-' + x.slice(0, 8), hotel: 'HTL-' + parseInt(x.slice(8, 15), 16).toString().slice(0, 7) };
}
function confirmedOut(b, ref, already) {
  const h = findHotel(b.h), room = h.rooms.find(x => x.code === b.r);
  const cancel = room.refundable ? `Free cancellation until ${iso(parseDate(b.ci) - room.cancelDays * DAY)}` : 'Non-refundable';
  return { status: 'confirmed', ...(already ? { already_confirmed: true } : {}), booking_ref: ref, short_ref: shortRef(ref),
    supplier_confirmation: b.c.supplier, hotel_confirmation: b.c.hotel,
    hotel: h.name, address_area: `${h.area}, ${h.city}`, room: room.name, board: room.board, lead_guest: b.g, adults: b.a,
    check_in: b.ci, check_out: b.co, total: b.t, currency: CURRENCY, payment: 'Charged to the agency credit line (demo)', cancellation: cancel,
    voucher: `${h.name}, ${h.area}, ${h.city}. ${room.name}, ${room.board}. ${b.ci} to ${b.co}, ${b.a} adult(s), lead guest ${b.g}. Hotel confirmation ${b.c.hotel}.`,
    note: 'Demo confirmation. No real reservation or payment was made.' };
}

const RUN = {
  search_hotels(a) {
    const s = stay(a.check_in, a.check_out), adults = Math.max(1, Math.min(4, +a.adults || 2));
    const want = String(a.city || '').trim().toLowerCase();
    const city = CITIES.find(c => c.toLowerCase() === want) || CITY_ALIASES[want];
    if (!city) throw new ToolError(`City must be one of: ${CITIES.join(', ')}.`);
    const area = String(a.area || '').trim().toLowerCase();
    const out = [];
    for (const h of HOTELS) {
      if (h.city !== city || (a.min_stars && h.stars < a.min_stars)) continue;
      // Area matches the neighbourhood or a landmark in the amenities (e.g. "Haram", "beach").
      if (area && !h.area.toLowerCase().includes(area) && !area.includes(h.area.toLowerCase()) && !h.amenities.some(x => x.toLowerCase().includes(area.replace(/^(near|close to|walking distance to|by) (the )?/, '')))) continue;
      let best = null;
      for (const room of h.rooms) {
        if (a.refundable_only && !room.refundable) continue;
        const q = quote(h, room, s, adults);
        if (q && (!best || q.total < best.q.total)) best = { room, q };
      }
      if (!best || (a.max_price_per_night && best.q.perNight > a.max_price_per_night)) continue;
      out.push({ ...pubHotel(h), from_per_night: best.q.perNight, from_total: best.q.total, currency: CURRENCY,
        cheapest_room: `${best.room.name}, ${best.room.board}`, cancellation: best.q.cancel });
    }
    out.sort((x, y) => x.from_per_night - y.from_per_night);
    return { supplier: SUPPLIER, city, check_in: s.ci, check_out: s.co, nights: s.nights, adults, results: out.slice(0, 8),
      ...(out.length ? {} : { message: 'No hotels match. Try another area, a higher budget or fewer filters.' }) };
  },
  get_rates(a) {
    const h = findHotel(a.hotel_id);
    if (!h) throw new ToolError('Unknown hotel_id. Use an id from search_hotels.');
    const s = stay(a.check_in, a.check_out), adults = Math.max(1, Math.min(4, +a.adults || 2));
    const rates = h.rooms.map(room => { const q = quote(h, room, s, adults); return q && rateOut(h, room, s, adults, q); }).filter(Boolean);
    return { ...pubHotel(h), check_in: s.ci, check_out: s.co, nights: s.nights, rates,
      ...(rates.length ? {} : { message: 'No rooms available for these dates and guests.' }) };
  },
  check_availability(a) {
    const { r, h, room, s, q } = readRate(a.rate_key);
    const expected = r.d ? r.t : q.total;
    return { available: true, price_changed: !r.d && q.total !== r.t, hotel: h.name, room: room.name, total: expected, currency: CURRENCY, rooms_left: q.left, cancellation: q.cancel };
  },
  request_offer(a) {
    const { r, h, room, s, q } = readRate(a.rate_key);
    if (r.d) return { decision: 'declined', reason: 'This rate already carries a negotiated discount.', total: r.t, currency: CURRENCY };
    if (q.left <= 2) return { decision: 'declined', reason: `High demand: only ${q.left} room(s) left for these dates, so the price stands.`, total: q.total, currency: CURRENCY };
    let pct = 0; const why = [];
    if (s.nights >= 5) { pct += 6; why.push(`${s.nights}-night stay`); } else if (s.nights >= 3) { pct += 3; why.push(`${s.nights}-night stay`); }
    if (s.lead >= 21) { pct += 3; why.push(`booked ${Math.round(s.lead)} days ahead`); }
    pct = Math.min(pct, 8);
    if (!pct) return { decision: 'declined', reason: 'Offers start at 3-night stays or 21 days ahead of arrival.', total: q.total, currency: CURRENCY };
    const floor = round(q.total * (1 - pct / 100));
    const target = Number(a.target_total);
    let total = floor, decision = 'counter';
    if (Number.isFinite(target) && target > 0) {
      if (target >= q.total) return { decision: 'declined', reason: 'Target is not below the current price.', total: q.total, currency: CURRENCY };
      if (target >= floor) { total = round(target); decision = 'accepted'; }
    } else decision = 'offer';
    const disc = Math.round((1 - total / q.total) * 1000) / 10;
    return { decision, reason: `Pricing agent applied up to ${pct}% for: ${why.join(', ')}.`,
      ...rateOut(h, room, s, r.a, { ...q, total, perNight: round(total / s.nights) }, { discount: disc, original: q.total }) };
  },
  hold_booking(a) {
    const { r, h, room, s, q } = readRate(a.rate_key);
    const guest = String(a.lead_guest || '').trim().slice(0, 80);
    if (guest.length < 3) throw new ToolError('lead_guest needs the full name of the lead guest.');
    const total = r.d ? r.t : q.total;
    const until = Date.now() + HOLD_TTL_MS;
    const ref = seal('NVB.', { h: h.id, r: room.code, ci: s.ci, co: s.co, a: r.a, t: total, g: guest, ar: String(a.agency_reference || '').slice(0, 40), u: until });
    return { status: 'held', booking_ref: ref, short_ref: shortRef(ref),
      hold_expires_at: new Date(until).toISOString(), hotel: h.name, room: room.name, board: room.board, lead_guest: guest, adults: r.a,
      check_in: s.ci, check_out: s.co, nights: s.nights, total, currency: CURRENCY, cancellation: q.cancel,
      note: 'Demo hold only. No real reservation or payment was made.' };
  },
  confirm_booking(a) {
    if (a.traveller_approved !== true) throw new ToolError('Get the traveller\'s approval of the hotel, dates and price first, then call again with traveller_approved: true.');
    const st = readBooking(a.booking_ref);
    if (st.state === 'cancelled') throw new ToolError('This booking was cancelled.');
    if (st.state === 'confirmed') return confirmedOut(st.b, st.ref, true);
    if (Date.now() > st.b.u) throw new ToolError('The hold expired. Recheck the rate and hold it again.');
    const h = findHotel(st.b.h), room = h.rooms.find(x => x.code === st.b.r);
    const s2 = stay(st.b.ci, st.b.co), q = quote(h, room, s2, st.b.a);
    if (!q) throw new ToolError('The room sold out while on hold. Search again.');
    const ref = seal('NVK.', { ...st.b, c: confirmNo(st.ref) }); // same hold -> same reference: safe to retry
    return confirmedOut({ ...st.b, c: confirmNo(st.ref) }, ref, false);
  },
  cancel_booking(a) {
    const st = readBooking(a.booking_ref);
    if (st.state === 'cancelled') return { status: 'cancelled', already_cancelled: true, fee: st.b.f, currency: CURRENCY };
    const h = findHotel(st.b.h), room = h.rooms.find(x => x.code === st.b.r);
    let fee = 0;
    if (st.state === 'confirmed') {
      const deadline = room.refundable ? parseDate(st.b.ci) - room.cancelDays * DAY : -Infinity;
      fee = todayUTC() <= deadline ? 0 : st.b.t;
    }
    const ref = seal('NVX.', { ...st.b, f: fee });
    return { status: 'cancelled', booking_ref: ref, was: st.state, hotel: h.name, fee, currency: CURRENCY,
      note: st.state === 'held' ? 'Hold released. Nothing was charged.' : fee ? 'Cancelled after the free-cancellation date: the full stay is charged (demo).' : 'Cancelled within the free-cancellation window: no fee (demo).' };
  },
  get_booking(a) {
    const st = readBooking(a.booking_ref), b = st.b;
    const h = findHotel(b.h), room = h.rooms.find(x => x.code === b.r);
    const status = st.state === 'held' && Date.now() > b.u ? 'hold expired' : st.state;
    return { status, short_ref: shortRef(st.ref), hotel: h.name, room: room.name, board: room.board, lead_guest: b.g, adults: b.a,
      check_in: b.ci, check_out: b.co, total: b.t, currency: CURRENCY,
      ...(st.state === 'held' ? { hold_expires_at: new Date(b.u).toISOString() } : {}),
      ...(b.c ? { supplier_confirmation: b.c.supplier, hotel_confirmation: b.c.hotel } : {}),
      ...(st.state === 'cancelled' ? { cancellation_fee: b.f } : {}) };
  }
};

function callTool(name, args) {
  const fn = RUN[name];
  if (!fn) return { content: [{ type: 'text', text: `Unknown tool: ${name}` }], isError: true };
  try {
    const out = fn(args && typeof args === 'object' ? args : {});
    return { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out, isError: false };
  } catch (e) {
    if (e instanceof ToolError) return { content: [{ type: 'text', text: e.message }], isError: true };
    throw e;
  }
}

// ---------- JSON-RPC ----------
const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const err = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

function handle(msg) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return err(msg && msg.id, -32600, 'Invalid Request');
  const isNote = !('id' in msg);
  if (isNote) return null; // notifications/initialized, notifications/cancelled, ...
  const { id, method, params = {} } = msg;
  switch (method) {
    case 'initialize': {
      const v = PROTOCOL_VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOL_VERSIONS[0];
      return ok(id, { protocolVersion: v, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO,
        instructions: `${SUPPLIER} is a fictional B2B hotel wholesaler (demo). Typical flow: search_hotels -> get_rates -> optionally request_offer -> check_availability -> hold_booking -> (traveller approves) -> confirm_booking. cancel_booking releases a hold or cancels a confirmed booking. Prices are in ${CURRENCY}. Holds are demo only.` });
    }
    case 'ping': return ok(id, {});
    case 'tools/list': return ok(id, { tools: TOOLS });
    case 'tools/call': {
      if (!params || typeof params.name !== 'string') return err(id, -32602, 'Missing tool name');
      if (!TOOLS.some(t => t.name === params.name)) return err(id, -32602, `Unknown tool: ${params.name}`);
      return ok(id, callTool(params.name, params.arguments));
    }
    case 'resources/list': return ok(id, { resources: [] });
    case 'prompts/list': return ok(id, { prompts: [] });
    default: return err(id, -32601, `Method not found: ${method}`);
  }
}

module.exports = { handle, TOOLS, SUPPLIER, CURRENCY, CITIES, PROTOCOL_VERSIONS };
