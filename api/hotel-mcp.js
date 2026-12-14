// Public MCP endpoint (Streamable HTTP transport, stateless, JSON responses) for the
// fictional Nuvo Bedbank hotel supplier, plus the demo page's own routes.
//
//   POST /api/hotel-mcp                MCP JSON-RPC. Needs an access key (see _hotel/guard.js).
//   GET  /api/hotel-mcp?agent=tools    Tool list for the demo page (no key, read-only metadata).
//   POST /api/hotel-mcp?agent=1        Demo buyer agent run (this site's pages only, rate-limited).
//   POST /api/hotel-mcp?agent=hold     Traveller names the lead guest so Safar holds the room.
//   POST /api/hotel-mcp?agent=confirm  Traveller approves a hold on the demo page (same limits).
// One function serves all of these to stay within the Hobby plan's 12-function limit.

const { handle, TOOLS, SUPPLIER } = require('./_hotel/server.js');
const agent = require('./_hotel/agent.js');
const guard = require('./_hotel/guard.js');

function cors(res) {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-methods', 'POST, GET, OPTIONS, DELETE');
  res.setHeader('access-control-allow-headers', 'content-type, accept, authorization, x-api-key, mcp-session-id, mcp-protocol-version, last-event-id');
  res.setHeader('access-control-expose-headers', 'mcp-session-id, mcp-protocol-version, www-authenticate, retry-after');
}
const rpcErr = (res, status, code, message) => res.status(status).json({ jsonrpc: '2.0', id: null, error: { code, message } });

module.exports = async (req, res) => {
  res.setHeader('cache-control', 'no-store');
  const mode = String((req.query && req.query.agent) || new URL(req.url || '/', 'http://x').searchParams.get('agent') || '');

  // ---- demo page routes ----
  if (mode) {
    if (mode === 'tools') {
      const wait = guard.limited(req, 'tools', 30, 60000);
      if (wait) { res.setHeader('retry-after', wait); return res.status(429).json({ error: 'Too many requests.' }); }
      return res.status(200).json({ tools: TOOLS.map(t => ({ name: t.name, title: t.title, description: t.description, annotations: t.annotations })) });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
    if (!guard.sameSite(req)) return res.status(403).json({ error: 'The demo agent runs from the demo page only.' });
    const wait = mode === 'confirm' || mode === 'hold' ? guard.limited(req, mode, 10, 60000) : guard.limited(req, 'agent', 5, 60000);
    if (wait) { res.setHeader('retry-after', wait); return res.status(429).json({ error: `Too many runs from your connection. Try again in ${wait} seconds.` }); }
    if (mode === 'confirm') return agent.confirm(req, res);
    if (mode === 'hold') return agent.hold(req, res);
    if (mode === '1') return agent(req, res);
    return res.status(404).json({ error: 'Unknown route.' });
  }

  // ---- MCP server ----
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  const wait = guard.limited(req, 'mcp', 120, 60000);
  if (wait) { res.setHeader('retry-after', wait); return rpcErr(res, 429, -32000, `Rate limit: try again in ${wait} seconds.`); }
  if (!guard.keysConfigured()) return rpcErr(res, 503, -32000, `${SUPPLIER} MCP server (demo) is closed: no access keys are configured.`);
  if (!guard.validKey(guard.keyFrom(req))) {
    res.setHeader('www-authenticate', 'Bearer realm="nuvo-bedbank-mcp"');
    return rpcErr(res, 401, -32001, 'Access key required. Send Authorization: Bearer <key>, x-api-key, or ?key=<key>. Ask Syed Sarfaraz Ahmed for a key.');
  }
  if (req.method === 'GET' || req.method === 'DELETE') {
    // Stateless server: no server-to-client stream and no sessions to end.
    res.setHeader('allow', 'POST, OPTIONS');
    return rpcErr(res, 405, -32000, `${SUPPLIER} MCP server (demo). Send JSON-RPC over POST.`);
  }
  if (req.method !== 'POST') return res.status(405).end();

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { return rpcErr(res, 400, -32700, 'Parse error'); } }
  if (body == null || typeof body !== 'object') return rpcErr(res, 400, -32700, 'Parse error');

  const batch = Array.isArray(body);
  const msgs = batch ? body : [body];
  if (!msgs.length || msgs.length > 20) return rpcErr(res, 400, -32600, 'Invalid Request');

  let out;
  try { out = msgs.map(handle).filter(Boolean); }
  catch (e) { console.log('hotel-mcp error', e && e.message); return rpcErr(res, 500, -32603, 'Internal error'); }

  const tools = msgs.filter(m => m && m.method === 'tools/call').map(m => m.params && m.params.name);
  if (tools.length) console.log('MCP ' + JSON.stringify({ tools, ua: (req.headers && req.headers['user-agent']) || '' }));

  if (!out.length) return res.status(202).end(); // only notifications / responses were sent
  return res.status(200).json(batch ? out : out[0]);
};
