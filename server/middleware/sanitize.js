// Strips Mongo operator keys ($...) and dotted keys from user input to block NoSQL operator injection.
function clean(o) {
  if (!o || typeof o !== 'object') return;
  for (const k of Object.keys(o)) {
    if (k.startsWith('$') || k.includes('.')) { delete o[k]; continue; }
    clean(o[k]);
  }
}
export default function sanitize(req, _res, next) { clean(req.body); clean(req.query); clean(req.params); next(); }
