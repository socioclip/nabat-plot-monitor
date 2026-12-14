// Agent-to-agent demo (served by api/hotel-mcp.js?agent=1 to stay within the plan's function limit): "Safar", a fictional travel agency's AI agent, books a hotel for a traveller
// by talking to the fictional supplier Nuvo Bedbank only through its MCP server.
// Every step the agent takes is a real JSON-RPC message handled by the same code that serves
// the public endpoint /api/hotel-mcp; the page shows each request and response.
//
// The agent runs on MBZUAI's K2 (K2_API_KEY), then Groq (GROQ_API_KEY), with OpenAI-style tool calling. If no model is available or it
// fails, a guided agent with fixed steps runs the same MCP calls, so the demo always completes.
// Optional: HOTEL_GROQ_MODEL.

const { handle, TOOLS, CITIES } = require('./server.js');
const { HOTELS, CITY_ALIASES } = require('./data.js');

const GROQ_MODEL = process.env.HOTEL_GROQ_MODEL || process.env.GROQ_MODEL || 'qwen/qwen3.8-27b';
const BUDGET_MS = 38000, CALL_MS = 15000, MAX_STEPS = 9;
const DAY = 86400000;
const iso = t => new Date(t).toISOString().slice(0, 10);
const n = v => Number(v).toLocaleString('en-US');

function rpcSession() {
  let id = 0; const steps = [];
  const send = (method, params) => {
    const request = { jsonrpc: '2.0', id: ++id, method, ...(params ? { params } : {}) };
    const t0 = Date.now();
    const response = handle(request);
    steps.push({ type: 'rpc', method, tool: params && params.name, request, response, ms: Date.now() - t0 });
    return response;
  };
  const note = (who, text) => text && steps.push({ type: who, text: String(text).trim().slice(0, 600) });
  const call = (name, args) => {
    const r = send('tools/call', { name, arguments: args });
    const res = r.result || {};
    return { ok: !res.isError && !r.error, data: res.structuredContent, text: (res.content || []).map(c => c.text).join('\n') || (r.error && r.error.message) };
  };
  return { steps, send, call, note };
}

function systemPrompt() {
  const today = iso(Date.now());
  return `You are Safar, the booking agent of Safar Travel (a fictional travel agency). You act for a traveller and you reach the hotel supplier Nuvo Bedbank ONLY through its MCP tools. Today is ${today}. Prices are AED.

Work in this order:
1. search_hotels with the traveller's city, dates, adults and any filters they gave (area, stars, budget, free cancellation).
2. get_rates for the best match (fit to the brief first, then price and guest score).
3. If the stay is 3+ nights or check-in is 21+ days away, call request_offer once on the chosen rate_key with a target_total about 6% below the quoted total. Use the new rate_key if it is better.
4. check_availability on the rate_key you will use.
5. hold_booking only if the traveller gave a lead guest name and asked you to hold, book or reserve.
6. Never call confirm_booking or cancel_booking yourself: the traveller approves the hold on their screen, and that confirms it.

Rules: use only facts from tool results; never invent hotels, prices or references. If dates are missing, assume check-in 30 days from today and 3 nights, and say so. Before each tool call, write one short sentence saying what you are doing and why.
Final reply to the traveller: plain text, 60 to 120 words, no markdown. Include hotel, room, board, dates, total in AED, cancellation policy, any saving from the supplier and the short_ref if you held it. If you held it, end by asking the traveller to approve it so you can confirm the booking.`;
}

const OPENAI_TOOLS = TOOLS.filter(t => !['confirm_booking', 'cancel_booking'].includes(t.name)).map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } }));

async function post(url, headers, body, ms) {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { method: 'POST', signal: ctrl.signal, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  } catch (e) { return { status: e.name === 'AbortError' ? 504 : 0, data: {} }; } finally { clearTimeout(t); }
}
const clean = s => String(s || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<\/?think>/gi, '').replace(/\*\*/g, '').trim();

// K2 (MBZUAI IFM, OpenAI-compatible) first, then Groq. The K2 model id is read from /models.
let k2Model = process.env.K2_MODEL || null;
async function k2Provider(log) {
  const key = process.env.K2_API_KEY; if (!key) return null;
  const base = String(process.env.K2_BASE_URL || 'https://api.ifm.ai/v1').replace(/\/+$/, '');
  if (!k2Model) {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 3000);
    try {
      const r = await fetch(base + '/models', { headers: { authorization: `Bearer ${key}` }, signal: ctrl.signal });
      const j = await r.json().catch(() => ({}));
      const ids = (Array.isArray(j.data) ? j.data : []).map(m => m.id).filter(Boolean);
      k2Model = ids.find(id => /k2/i.test(id) && !/nothink/i.test(id)) || ids[0] || null;
      log.push(`k2 models ${r.status}`);
    } catch (e) { log.push('k2 models unreachable'); } finally { clearTimeout(t); }
  }
  return k2Model && { name: 'K2', url: base + '/chat/completions', key, model: k2Model, label: k2Model + ' (MBZUAI K2)', extra: { chat_template_kwargs: { reasoning_effort: 'low' } } };
}
function groqProvider() {
  const key = process.env.GROQ_API_KEY; if (!key) return null;
  return { name: 'groq', url: 'https://api.groq.com/openai/v1/chat/completions', key, model: GROQ_MODEL, label: GROQ_MODEL + ' via Groq', extra: {} };
}

async function runWith(pv, text, log, deadline) {
  const brief = Object.assign(parseBrief(text), { text });
  const s = rpcSession();
  s.send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'safar-travel-agent', version: '1.0.0' } });
  s.send('tools/list');
  const messages = [{ role: 'system', content: systemPrompt() }, { role: 'user', content: text }];
  let nudges = 0;
  for (let i = 0; i < MAX_STEPS + 8; i++) {
    const left = deadline - Date.now();
    if (left < 3000) { log.push(pv.name + ' budget'); return null; }
    const used = name => s.steps.some(x => x.tool === name);
    const { status, data } = await post(pv.url, { authorization: `Bearer ${pv.key}` },
      { model: pv.model, messages, tools: OPENAI_TOOLS, tool_choice: 'auto', temperature: 0.2, max_tokens: 1200, ...pv.extra }, Math.min(CALL_MS, left));
    log.push(`${pv.name} ${status}${status !== 200 ? ' ' + JSON.stringify(data).slice(0, 400) : ''}`);
    if (status !== 200) return null;
    const m = data?.choices?.[0]?.message; if (!m) return null;
    const calls = m.tool_calls || [];
    // Reasoning models (K2) need their thinking sent back with each earlier assistant turn.
    // K2 requires every earlier assistant turn to carry reasoning_content, replayed verbatim
    // (https://docs.ifm.ai/#/multi-turn); it may also return thinking inside <think> tags.
    const raw = String(m.content || '');
    const think = raw.match(/<think>([\s\S]*?)<\/think>/i);
    const asst = { role: 'assistant', content: raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim() };
    if (pv.name === 'K2') asst.reasoning_content = m.reasoning_content ?? m.reasoning ?? (think ? think[1].trim() : '');
    else for (const k of ['reasoning_content', 'reasoning']) if (m[k] != null) asst[k] = m[k];
    if (!calls.length) {
      const answer = clean(String(m.content || '').replace(/<\/?answer>/gi, ''));
      const searches = s.steps.filter(x => x.tool === 'search_hotels' && x.response.result && x.response.result.structuredContent);
      const lastEmpty = searches.length && !searches[searches.length - 1].response.result.structuredContent.results.length;
      const wantHold = brief.hold && brief.guest;
      const done = (wantHold ? used('hold_booking') : (used('check_availability') || used('hold_booking'))) || (lastEmpty && searches.length >= 2);
      // Some models (K2) announce the next step in one turn and only call it in the next: nudge them on.
      if (!done && nudges < 8) {
        nudges++; if (answer) s.note('agent', answer); log.push(pv.name + ' nudge');
        messages.push(asst, { role: 'user', content: lastEmpty ? 'That search found nothing. Search again with fewer filters (drop area or budget) now.' : 'Go ahead: make that tool call now. Reply to the traveller only after check_availability (and hold_booking if they asked to hold).' });
        continue;
      }
      if (!answer || !used('search_hotels') || !done) { log.push(pv.name + ' incomplete'); return null; }
      return { steps: s.steps, answer, mode: 'ai', model: pv.label };
    }
    s.note('agent', clean(m.content));
    messages.push({ ...asst, tool_calls: calls });
    for (const c of calls.slice(0, 3)) {
      let args = {}; try { args = JSON.parse(c.function.arguments || '{}'); } catch {}
      const r = s.call(c.function.name, args);
      messages.push({ role: 'tool', tool_call_id: c.id, content: (r.text || '').slice(0, 6000) });
    }
  }
  log.push(pv.name + ' too many steps');
  return null;
}

async function runAI(brief, log) {
  const deadline = Date.now() + BUDGET_MS;
  for (const get of [k2Provider, groqProvider]) {
    const pv = await get(log); if (!pv) continue;
    const out = await runWith(pv, brief, log, deadline).catch(e => { log.push(pv.name + ' error ' + e.message); return null; });
    if (out) return out;
  }
  return null;
}

// ---------- guided agent: same MCP calls, fixed steps ----------
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
function parseBrief(b) {
  const t = String(b || '');
  const low = t.toLowerCase();
  const city = CITIES.find(c => low.includes(c.toLowerCase())) || Object.entries(CITY_ALIASES).find(([k]) => new RegExp('\\b' + k + '\\b').test(low))?.[1] || null;
  const area = city && [...new Set(HOTELS.filter(h => h.city === city).map(h => h.area))].find(a => low.includes(a.toLowerCase()));
  const now = new Date(); const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  let ci = null, co = null;
  const isoDates = t.match(/\d{4}-\d{2}-\d{2}/g) || [];
  if (isoDates[0]) ci = Date.parse(isoDates[0] + 'T00:00:00Z');
  if (isoDates[1]) co = Date.parse(isoDates[1] + 'T00:00:00Z');
  if (ci == null) {
    const m = low.match(/(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*/) ;
    const m2 = low.match(/(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})/);
    const d = m ? +m[1] : m2 ? +m2[2] : null, mo = m ? MONTHS[m[2]] : m2 ? MONTHS[m2[1]] : null;
    if (d) { let y = now.getUTCFullYear(); let c = Date.UTC(y, mo, d); if (c < today) c = Date.UTC(y + 1, mo, d); ci = c; }
  }
  if (ci == null || !Number.isFinite(ci)) ci = today + 30 * DAY;
  const n = low.match(/(\d{1,2})\s*nights?/);
  if (co == null || !Number.isFinite(co)) co = ci + (n ? Math.min(14, Math.max(1, +n[1])) : 3) * DAY;
  const ad = low.match(/(\d)\s*(adults?|guests?|people|persons?|pax)/) || (low.match(/family of (\d)/));
  const adults = ad ? Math.min(4, +ad[1]) : 2;
  const budget = low.match(/(?:under|below|max(?:imum)?|up to)\s*(?:aed\s*)?(\d{2,5})/);
  const stars = low.match(/(\d)\s*-?\s*star/);
  const name = t.match(/(?:for|guest(?: name)?:?|under the name)\s+(?:mr\.?\s+|ms\.?\s+|mrs\.?\s+)?([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)/);
  return { city, area, ci: iso(ci), co: iso(co), adults, budget: budget ? +budget[1] : null, stars: stars ? +stars[1] : null,
    refundable: /free cancel|refundable|flexible/.test(low), walk: /walk|near the haram|close to the haram|next to the haram/.test(low), breakfast: /breakfast|half board/.test(low),
    guest: name ? name[1] : null, hold: /\b(hold|book|reserve)\b/.test(low) && !/(don'?t|do not|no need to)\s+(hold|book|reserve)/.test(low) };
}

function runGuided(brief) {
  const p = parseBrief(brief), s = rpcSession();
  s.send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'safar-travel-agent', version: '1.0.0' } });
  s.send('tools/list');
  if (!p.city) return { steps: s.steps, mode: 'guided', answer: `Nuvo Bedbank only sells hotels in ${CITIES.join(', ')}. Tell me which of these cities you need and I'll search it.` };
  const args = { city: p.city, check_in: p.ci, check_out: p.co, adults: p.adults,
    ...(p.area ? { area: p.area } : {}), ...(p.stars ? { min_stars: p.stars } : {}), ...(p.budget ? { max_price_per_night: p.budget } : {}), ...(p.refundable ? { refundable_only: true } : {}) };
  s.note('agent', `Searching ${p.city}${p.area ? ' (' + p.area + ')' : ''} for ${p.adults} adult${p.adults > 1 ? 's' : ''}, ${p.ci} to ${p.co}${p.budget ? `, under AED ${n(p.budget)} a night` : ''}.`);
  let r = s.call('search_hotels', args);
  if (r.ok && !r.data.results.length && (p.budget || p.area)) {
    s.note('agent', 'Nothing matched every filter, so I am relaxing the budget and area.');
    const { max_price_per_night, area, ...rest } = args; r = s.call('search_hotels', rest);
  }
  if (!r.ok || !r.data.results.length) return { steps: s.steps, mode: 'guided', answer: `Nuvo Bedbank has nothing available for those dates${r.ok ? '' : ' (' + r.text + ')'}. Try other dates or a different city.` };
  const nights = r.data.nights;
  const walkable = p.walk ? r.data.results.filter(h => h.amenities.some(a => /walk/i.test(a))) : [];
  const pick = [...(walkable.length ? walkable : r.data.results)].sort((a, b) => (b.guest_score - a.guest_score) * 40 + (a.from_per_night - b.from_per_night) / 10)[0];
  s.note('agent', `${pick.name} gives the best mix of guest score (${pick.guest_score}) and price, from AED ${n(pick.from_per_night)} a night. Getting its rates.`);
  const g = s.call('get_rates', { hotel_id: pick.hotel_id, check_in: p.ci, check_out: p.co, adults: p.adults });
  let rates = (g.ok && g.data.rates) || [];
  if (p.refundable) rates = rates.filter(x => !/non-refundable/i.test(x.cancellation)).length ? rates.filter(x => !/non-refundable/i.test(x.cancellation)) : rates;
  if (p.breakfast) rates = rates.filter(x => /breakfast|half/i.test(x.board)).length ? rates.filter(x => /breakfast|half/i.test(x.board)) : rates;
  const rate = rates.sort((a, b) => a.total - b.total)[0];
  if (!rate) return { steps: s.steps, mode: 'guided', answer: `${pick.name} sold out while I was checking. Please try again.` };
  let use = rate, saving = 0;
  const lead = (Date.parse(p.ci + 'T00:00:00Z') - Date.now()) / DAY;
  if (nights >= 3 || lead >= 21) {
    const target = Math.round(rate.total * 0.94);
    s.note('agent', `${rate.room}, ${rate.board} is AED ${n(rate.total)} for ${nights} nights. It's a ${nights}-night stay, so I'm asking Nuvo Bedbank's pricing agent for AED ${n(target)}.`);
    const o = s.call('request_offer', { rate_key: rate.rate_key, target_total: target, note: 'Repeat partner, ready to hold now.' });
    if (o.ok && o.data.rate_key) { use = o.data; saving = rate.total - o.data.total; s.note('agent', `The supplier ${o.data.decision === 'accepted' ? 'accepted' : 'countered at'} AED ${n(o.data.total)}, a saving of AED ${n(saving)}.`); }
    else if (o.ok) s.note('agent', `The supplier declined: ${o.data.reason}`);
  }
  s.note('agent', 'Rechecking the rate before I commit to it.');
  const c = s.call('check_availability', { rate_key: use.rate_key });
  if (!c.ok) return { steps: s.steps, mode: 'guided', answer: `The rate could not be confirmed: ${c.text}` };
  const base = `${use.hotel}, ${use.room} (${use.board}), ${use.check_in} to ${use.check_out}, ${use.nights} nights for ${p.adults} adult${p.adults > 1 ? 's' : ''}: AED ${n(use.total)} total. ${use.cancellation}.${saving ? ` Nuvo Bedbank's pricing agent took AED ${n(saving)} off.` : ''}`;
  if (p.hold && p.guest) {
    s.note('agent', `Holding it for ${p.guest}.`);
    const h = s.call('hold_booking', { rate_key: use.rate_key, lead_guest: p.guest, agency_reference: 'SAFAR-' + Date.now().toString(36).toUpperCase().slice(-5) });
    if (h.ok) return { steps: s.steps, mode: 'guided', answer: `Held for ${p.guest}: ${base} Reference ${h.data.short_ref}. The hold lasts 30 minutes: approve it and I'll confirm the booking with the supplier.` };
    return { steps: s.steps, mode: 'guided', answer: `Best option: ${base} The hold failed: ${h.text}` };
  }
  return { steps: s.steps, mode: 'guided', answer: `Best option: ${base} Give me the lead guest's name and I'll hold it.` };
}

// The traveller gave a lead guest name on the page: Safar holds the recommended rate over MCP.
async function hold(req, res) {
  const body = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body); } catch { return {}; } })() : (req.body || {});
  const key = String(body.rate_key || '').trim(), guest = String(body.lead_guest || '').replace(/\s+/g, ' ').trim();
  if (!key || key.length > 200) return res.status(400).json({ error: 'Send the rate to hold.' });
  if (!/^[\p{L}][\p{L} .'-]{1,78}[\p{L}.]$/u.test(guest) || !guest.includes(' ')) return res.status(400).json({ error: "Enter the lead guest's first and last name." });
  const s = rpcSession();
  s.note('agent', `Holding the room for ${guest}.`);
  const r = s.call('hold_booking', { rate_key: key, lead_guest: guest, agency_reference: 'SAFAR-' + Date.now().toString(36).toUpperCase().slice(-5) });
  res.setHeader('cache-control', 'no-store');
  if (!r.ok) return res.status(200).json({ steps: s.steps, ok: false, answer: `The room could not be held: ${r.text}` });
  const d = r.data;
  return res.status(200).json({ steps: s.steps, ok: true, hold: d, held: { booking_ref: d.booking_ref, short_ref: d.short_ref, total: d.total } });
}

// The traveller pressed "Approve" on the page: Safar confirms the held booking over MCP.
async function confirm(req, res) {
  const body = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body); } catch { return {}; } })() : (req.body || {});
  const ref = String(body.booking_ref || '').trim();
  if (!ref.startsWith('NVB.') || ref.length > 600) return res.status(400).json({ error: 'Send the booking_ref of a held booking.' });
  const s = rpcSession();
  s.note('agent', 'The traveller approved. Confirming the held booking with Nuvo Bedbank.');
  const r = s.call('confirm_booking', { booking_ref: ref, traveller_approved: true, payment: 'agency_credit' });
  res.setHeader('cache-control', 'no-store');
  if (!r.ok) return res.status(200).json({ steps: s.steps, ok: false, answer: `The booking could not be confirmed: ${r.text}` });
  const d = r.data;
  return res.status(200).json({ steps: s.steps, ok: true, confirmation: d,
    answer: `Confirmed. ${d.hotel}, ${d.room} (${d.board}), ${d.check_in} to ${d.check_out} for ${d.lead_guest}. Total AED ${n(d.total)}, ${d.payment.toLowerCase()}. Supplier confirmation ${d.supplier_confirmation}, hotel confirmation ${d.hotel_confirmation}. ${d.cancellation}.` });
}

module.exports = async function agentHandler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  const body = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body); } catch { return {}; } })() : (req.body || {});
  const brief = String(body.brief || '').trim().slice(0, 600);
  if (brief.length < 8) return res.status(400).json({ error: 'Describe the stay you need.' });
  const log = [];
  let out = body.mode === 'guided' ? null : await runAI(brief, log).catch(e => { log.push('ai error ' + e.message); return null; });
  if (!out) { out = runGuided(brief); if (body.mode !== 'guided') out.fallback = true; }
  if (log.length) console.log('hotel-agent', out.mode, log.join(' | '));
  out.trace = log.map(l => l.replace(/Bearer\s+\S+/g, '')).slice(0, 20);
  const held = [...out.steps].reverse().find(x => x.tool === 'hold_booking' && x.response.result && !x.response.result.isError);
  if (held) out.held = { booking_ref: held.response.result.structuredContent.booking_ref, short_ref: held.response.result.structuredContent.short_ref, total: held.response.result.structuredContent.total };
  res.setHeader('cache-control', 'no-store');
  return res.status(200).json(out);
};
module.exports.confirm = confirm;
module.exports.hold = hold;
