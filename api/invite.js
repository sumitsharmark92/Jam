// GET /r/CODE (rewritten to /api/invite?code=CODE): invite link: the app with this room already in it, and a preview card.
import { inviteHandler } from '../server/http.js';
export default (req, res) => inviteHandler(req, res);
