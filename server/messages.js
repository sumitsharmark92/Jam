// What a browser or the Android app may say over its live connection, message by message. This is the one strict check at the
// door (see jam.js): a handler only ever sees the fields named here, each as the kind of value named here and no longer than
// said here. Other fields are dropped, and a message that doesn't fit gets no further.
//
// The sizes are far above what a person types or a phone sends, so nobody meets them by accident. What's right for a room (a
// name of 24 letters, a song that really exists) stays with the handlers, which answer in plain words.
//
// A new message needs a line here. Without one nobody can send it, and tests/unit/messages.test.mjs says so.
import { bytes, check, either, list, maybe, number, object, oneOf, orNothing, table, text, yesNo } from './check.js';
import { PERMS, THEMES } from './rooms/model.js';
import { CHAT_REACTIONS, REACTIONS } from './rooms/chat.js';
import { STATUSES } from './rooms/people.js';
import { EFFECTS } from './rooms/loud.js';
import { MOVES } from './rooms/floor.js';
import { KINDS, REASONS } from './rooms/safety.js';

const id = text(100), name = text(200), code = text(100), title = text(2000), link = text(4000), face = text(60);
const picture = orNothing(text(30000)); // a small cover as text, or its address or name
const thing = object({ id: number });   // one song in the queue

/** Who's asking (see identity in rooms/lifecycle.js). */
const who = { name: maybe(name), clientId: maybe(text(200)), session: maybe(text(4000)), face: maybe(face), any: maybe(yesNo), packed: maybe(either(yesNo, number)) };
/** The end of a party's invite link (see rooms/plan.js). */
const party = maybe(object({ t: maybe(name), n: maybe(name), o: maybe(name), h: maybe(name), z: maybe(name), s: maybe(name) }));
const time = { at: maybe(number), tz: maybe(text(80)) };
const settings = {
  locked: maybe(yesNo), approval: maybe(yesNo), public: maybe(yesNo), autoplay: maybe(yesNo), turns: maybe(yesNo), source: maybe(oneOf(['any', 'audio'])),
  repeat: maybe(oneOf(['off', 'one', 'all'])), description: maybe(title), capacity: maybe(number), perms: maybe(object(Object.fromEntries(Object.entries(PERMS).map(([k, who]) => [k, maybe(oneOf(who))])))),
};
/** A song as a browser names it. Where it can, the server looks it up again itself. want: what it was looked for as, when it was found for a name on a list. */
const song = { src: text(20), ref: maybe(either(link, number)), url: maybe(link), title: maybe(title), author: maybe(title), duration: maybe(number), size: maybe(number), mime: maybe(name), art: picture,
  want: orNothing(object({ title, author: maybe(title) })) };
/** The song to begin with when nothing is on, see rooms/opening.js. */
const opening = { opening: maybe(yesNo), song: orNothing(object({ src: text(20), ref: either(name, number) })) };
/** The same in a room that has to be set up again from what a phone still knows. */
const known = object({ ...song, id: maybe(number), type: maybe(text(20)), videoId: maybe(text(40)), live: maybe(yesNo), auto: maybe(yesNo), hidden: maybe(yesNo), artBig: picture, by: maybe(name), byPid: maybe(text(40)) });
const restore = object({
  pass: maybe(text(4000)), was: maybe(id), seen: maybe(id), known: maybe(list(text(40), 2000)), now: maybe(object({ id: maybe(number), position: maybe(number), playing: maybe(yesNo) })),
  name: maybe(name), theme: maybe(text(20)), settings: maybe(object(settings)), media: orNothing(known), queue: maybe(list(orNothing(known), 400)), auto: maybe(list(orNothing(known), 20)),
  playing: maybe(yesNo), position: maybe(number), coming: maybe(list(orNothing(object({ pid: text(40), name: maybe(name), face: maybe(face) })), 400)),
});
/** What friends may see of each other (see friends.js). */
const doing = maybe(object({
  room: maybe(name), people: maybe(number), playing: maybe(yesNo), open: maybe(oneOf(['', 'join', 'ask'])), code: maybe(text(20)),
  song: maybe(object({ title: maybe(title), author: maybe(title), art: picture })),
}));
/** What two browsers tell each other to find a direct way (WebRTC). */
const introduction = object({
  ch: maybe(oneOf(['file', 'voice', 'show'])), id: maybe(id), kind: oneOf(['offer', 'answer', 'ice', 'request', 'want', 'full']), role: maybe(oneOf(['get', 'give'])), way: maybe(oneOf(['in', 'out'])),
  sdp: maybe(object({ type: oneOf(['offer', 'answer', 'pranswer', 'rollback']), sdp: maybe(text(100000)) })),
  candidate: maybe(object({ candidate: maybe(title), sdpMid: maybe(id), sdpMLineIndex: maybe(number), usernameFragment: maybe(text(300)) })),
});

const nothing = object({});
const plain = ['time:ping', 'account:out', 'room:leave', 'rooms:live', 'room:state', 'room:end', 'room:recap', 'room:moderation', 'player:play', 'player:pause', 'media:next', 'media:prev', 'media:voteSkip',
  'queue:clear', 'queue:shuffle', 'chat:typing', 'game:stop', 'game:close', 'reels:end', 'taste:remove', 'screen:ticket', 'screen:start', 'screen:stop', 'voice:join', 'voice:leave',
  'show:start', 'show:end', 'show:join', 'show:leave', 'loud:join', 'loud:leave', 'loud:tune', 'call:list', 'floor:open'];

export const MESSAGES = {
  ...Object.fromEntries(plain.map(event => [event, nothing])),

  // signing in, when this server has accounts
  'auth:google': object({ credential: text(6000) }),
  'account:in': object({ token: text(8000) }),
  'me:blocks': list(id, 2000),

  // rooms
  'room:create': object({ ...who, roomName: maybe(name), privacy: maybe(oneOf(['private', 'public', 'locked'])), source: settings.source, plan: maybe(object(time)), ...opening }),
  'room:join': object({ ...who, code, party, restore: maybe(restore), ...opening }),
  'room:peek': object({ code, party }),
  'room:rsvp': object({ ...who, code, party, coming: maybe(yesNo) }),
  'room:plan': object({ ...time, start: maybe(yesNo), off: maybe(yesNo) }),
  'room:settings': object({ ...settings, name: maybe(name), theme: maybe(oneOf(THEMES)) }),
  'me:update': object({ name: maybe(name), face: maybe(face) }),
  'me:data': object({ rooms: maybe(list(code, 200)), clientId: who.clientId }),
  'me:forget': object({ rooms: maybe(list(code, 200)), clientId: who.clientId }),
  'admin:close': object({ code }),

  // the music
  'song:add': object({ url: maybe(link), track: maybe(object(song)), tracks: maybe(list(orNothing(object(song)), 200)), mode: maybe(oneOf(['now', 'next', 'queue'])) }),
  'player:seek': object({ position: number }),
  'media:info': object({ id: number, duration: number }),
  'media:failed': object({ id: number, why: maybe(name) }),
  'queue:vote': thing, 'queue:pin': thing, 'queue:play': thing, 'queue:keep': thing, 'queue:remove': thing,
  'queue:move': object({ id: number, to: number }),
  'queue:swap': object({ id: number, track: object(song) }),
  'queue:approve': object({ id: maybe(number), all: maybe(yesNo), reject: maybe(yesNo) }),
  'covers:get': object({ names: list(orNothing(text(40)), 100), again: maybe(list(orNothing(text(40)), 100)) }),
  'covers:put': object({ covers: list(orNothing(text(30000)), 8) }),
  'taste:add': object({ songs: list(orNothing(object({ src: text(20), ref: either(name, number), title: maybe(title), author: maybe(title) })), 500) }),
  'taste:picks': object({ mix: maybe(yesNo), for: maybe(text(20000)) }),
  'reels:start': object({ topic: maybe(name) }),
  'reels:add': object({ url: link }),
  'reels:go': object({ from: number, step: maybe(number) }),
  'game:start': object({ mode: maybe(oneOf(['tap', 'type'])), rounds: maybe(number), source: maybe(oneOf(['room'])), query: maybe(name), seconds: maybe(number), difficulty: maybe(oneOf(['easy', 'normal', 'hard'])) }),
  'game:answer': object({ round: number, choice: number }),

  // the people
  'presence:status': object({ status: oneOf(STATUSES), position: maybe(number) }),
  'user:role': object({ id, role: oneOf(['host', 'cohost', 'member']) }),
  'user:mute': object({ id }), 'user:kick': object({ id }), 'user:unban': object({ pid: text(40) }),
  'chat:send': object({ text: text(20000), cid: maybe(id), replyTo: maybe(id), pin: maybe(object({ id: maybe(number), at: maybe(number) })) }),
  'chat:react': object({ id, emoji: oneOf(CHAT_REACTIONS) }),
  'chat:delete': object({ id }),
  react: object({ emoji: oneOf(REACTIONS), at: maybe(number) }),
  'floor:go': object({ x: number, y: number }),
  'floor:move': object({ move: oneOf(MOVES) }),
  report: object({ kind: oneOf(KINDS), id: maybe(id), reason: maybe(oneOf(REASONS)), note: maybe(text(20000)) }),
  'call:me': object({ sub: maybe(object({ endpoint: link, keys: object({ p256dh: name, auth: name }) })), clientId: who.clientId, on: maybe(yesNo), endpoint: maybe(link) }),
  'call:ring': object({ to: maybe(list(id, 100)) }),
  'friends:hello': object({ keys: list(id, 2000), name: maybe(name), face: maybe(face), state: doing }),
  'friends:say': object({ f: maybe(id), name: maybe(name), face: maybe(face), state: doing }),
  'friends:note': object({ f: id, kind: oneOf(['ask', 'jam', 'invite', 'yes', 'no', 'bye']), to: maybe(id), code: maybe(text(20)), room: maybe(name) }),
  'friend:offer': object({ id, key: id }),
  'friend:accept': object({ id, key: id }),

  // talking, showing and big speakers
  'show:ask': object({ on: maybe(yesNo) }),
  'show:air': object({ id, on: maybe(yesNo) }),
  'loud:set': object({ off: maybe(yesNo), effect: maybe(oneOf(EFFECTS)), id: maybe(id), to: maybe(number) }),
  'loud:trims': object({ id, trims: table(orNothing(number), 50), apart: maybe(number) }),
  'screen:look': object({ ticket: maybe(text(4000)) }),
  'screen:join': object({ ticket: maybe(text(4000)), pass: maybe(text(4000)) }),
  'rtc:signal': object({ to: id, data: introduction }),
  'file:have': object({ ids: list(id, 5000) }),
  'file:find': object({ id }),
  'file:pull': object({ to: id, id, seq: number }),
  'file:chunk': object({ to: id, id, seq: number, data: bytes(65536) }),
};

/** Reads one message: what it says, and the way to answer it. `ok` is false when it isn't one this server knows, or doesn't fit. */
export function read(event, args) {
  const last = args.at(-1), answer = typeof last === 'function' ? last : null;
  if (!Object.hasOwn(MESSAGES, event)) return { ok: false, where: 'event', answer };
  const said = args[0] === answer ? undefined : args[0];
  return { ...check(MESSAGES[event], said ?? {}), answer };
}
