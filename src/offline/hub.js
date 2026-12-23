// The live server's room code, running inside the host's browser. Everything a room can do online works the same,
// because it is the same code: server/rooms/*. This file only stands in for Socket.IO.
//   connect(deliver)   a phone joins the hub: deliver(event, args) brings it news; returns { id, receive, close }
import { attachJam } from '../../server/jam.js';

const copy = x => (typeof structuredClone === 'function' ? structuredClone(x) : JSON.parse(JSON.stringify(x))); // nobody shares objects with the server
const all = new Map(); // id -> socket
let welcome = () => {}, n = 0;

const send = (list, event, args) => { for (const s of list) s.deliver(event, copy(args)); };
const inRoom = (names, not = null) => { const want = [].concat(names); return [...all.values()].filter(s => s !== not && want.some(r => r === s.id || s.rooms.has(r))); };
const to = (names, not) => ({ emit: (event, ...args) => send(inRoom(names, not), event, args), socketsLeave: r => inRoom(names).forEach(s => s.leave(r)) });
const io = {
  to, in: to, local: { to }, sockets: { sockets: all }, serverSideEmit() {},
  on(event, fn) { if (event === 'connection') welcome = fn; },
};
attachJam(io);

export function connect(deliver) {
  const id = `off${Date.now().toString(36)}${(n++).toString(36)}`, handlers = new Map();
  const s = {
    id, data: {}, rooms: new Set([id]), handshake: { headers: {}, address: id }, deliver,
    on(event, fn) { if (!handlers.has(event)) handlers.set(event, []); handlers.get(event).push(fn); },
    emit: (event, ...args) => deliver(event, copy(args)),
    join(names) { for (const r of [].concat(names)) s.rooms.add(r); },
    leave(r) { s.rooms.delete(r); },
    to: names => to(names, s),
  };
  s.volatile = s;
  all.set(id, s);
  welcome(s);
  const fire = (event, ...args) => { for (const f of handlers.get(event) || []) f(...args); };
  return {
    id,
    /** A message from that phone. `answer` is called once if the phone asked for an answer. */
    receive(event, args, answer) { fire(event, ...copy(args), ...(answer ? [(...r) => answer(copy(r))] : [])); },
    close() { if (!all.has(id)) return; fire('disconnecting'); all.delete(id); fire('disconnect'); },
  };
}
