// Public MCP endpoint (Streamable HTTP transport, stateless, JSON responses) for the
// fictional Nuzul Beds hotel supplier. Add https://sarfaraz27.vercel.app/api/hotel-mcp
// to any MCP client as a remote server / custom connector. No auth: demo data only.

const { handle, SUPPLIER } = require('./_hotel/server.js');
const agent = require('./_hotel/agent.js');

function cors(res) {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-methods', 'POST, GET, OPTIONS, DELETE');
  res.setHeader('access-control-allow-headers', 'content-type, accept, authorization, mcp-session-id, mcp-protocol-version, last-event-id');
  res.setHeader('access-control-expose-headers', 'mcp-session-id, mcp-protocol-version');
}

module.exports = async (req, res) => {
  // The demo page's buyer agent shares this function: POST /api/hotel-mcp?agent=1
  if (String((req.query && req.query.agent) || new URL(req.url, 'http://x').searchParams.get('agent') || '') === '1') return agent(req, res);
  cors(res);
  res.setHeader('cache-control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method === 'GET' || req.method === 'DELETE') {
    // Stateless server: no server-to-client stream and no sessions to end.
    res.setHeader('allow', 'POST, OPTIONS');
    return res.status(405).json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: `${SUPPLIER} MCP server (demo). Send JSON-RPC over POST.` } });
  }
  if (req.method !== 'POST') return res.status(405).end();

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { return res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); } }
  if (body == null || (typeof body !== 'object')) return res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });

  const batch = Array.isArray(body);
  const msgs = batch ? body : [body];
  if (!msgs.length || msgs.length > 20) return res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } });

  let out;
  try { out = msgs.map(handle).filter(Boolean); }
  catch (e) { console.log('hotel-mcp error', e && e.message); return res.status(500).json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } }); }

  const tools = msgs.filter(m => m && m.method === 'tools/call').map(m => m.params && m.params.name);
  if (tools.length) console.log('MCP ' + JSON.stringify({ tools, ua: req.headers['user-agent'] || '' }));

  if (!out.length) return res.status(202).end(); // only notifications / responses were sent
  return res.status(200).json(batch ? out : out[0]);
};
