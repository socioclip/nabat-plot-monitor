// Flights Waypoint helpers in one serverless function (the Hobby plan allows 12 per deployment).
// vercel.json rewrites the original paths here, so the pages still call /api/routes, /api/prices,
// /api/aircraft and /api/go unchanged. The handlers live in api/_flights/.
const HANDLERS = {
  routes: require('./_flights/routes.js'),
  prices: require('./_flights/prices.js'),
  aircraft: require('./_flights/aircraft.js'),
  go: require('./_flights/go.js')
};

module.exports = (req, res) => {
  const op = String((req.query && req.query.op) || '');
  const h = Object.prototype.hasOwnProperty.call(HANDLERS, op) && HANDLERS[op];
  if (!h) return res.status(404).json({ error: 'Not found' });
  if (req.query) delete req.query.op;
  return h(req, res);
};
