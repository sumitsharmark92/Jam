// GET /healthz and /readyz (rewritten to /api/health): is this server up and is storage answering?
import { readyHandler } from '../server/http.js';
export default readyHandler;
