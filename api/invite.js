// GET /r/CODE (rewritten to /api/invite?code=CODE): invite link with a preview card, then opens the room.
import { inviteHandler } from '../server/http.js';
export default (req, res) => inviteHandler(req, res);
