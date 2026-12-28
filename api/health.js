// GET /healthz (rewritten to /api/health): is this up? And /readyz (/api/health?deep=1): is everything behind it up as well?
import { healthHandler, readyHandler } from '../server/http.js';
export default (req, res) => (/[?&]deep=1\b/.test(req.url) ? readyHandler : healthHandler)(req, res);
