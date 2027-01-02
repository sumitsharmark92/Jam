// The app's shared state. Features read it; only features/room writes S.room.
import { HEARTS } from '../../shared/looks.js';
import { store } from '../utils/storage.js';

export const S = {
  room: null,          // the latest room, merged from the server's slices
  roomCode: null,
  myId: null,          // the socket id we last joined with
  myPid: '',           // our public id
  myName: store.get('jam:name') || '',
  myFace: store.get('jam:face') || '',
  session: store.get('jam:session') || '',
  profile: store.json('jam:profile', null),
  role: 'member',
  offline: false,      // in a jam without internet: the room lives on a friend's phone (or this one)
  opening: false,      // a planned party's first song is ready on every phone, and the countdown has its last second to go
  isCtl: false,        // owner, host or co-host: may do everything in the room
  config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }], googleClientId: '', analytics: false, turn: false, sources: { youtube: false }, sync: false },
};

/** Until somebody picks a light they have one by chance, and a room where a friend already stands in it gives them the next that's
 *  free (server/rooms/lifecycle.js). */
export const lightPicked = () => HEARTS.includes(store.get('jam:face'));
export const gameRunning = () => !!S.room?.game && S.room.game.status !== 'over';
/** A planned party that hasn't started: songs wait, and a countdown is where the cover would be. */
export const waiting = () => !!S.room?.plan && (!S.room.plan.started || S.opening);
export const userById = id => S.room?.users?.find(u => u.id === id);
export const nameOf = id => userById(id)?.name || 'Someone';
/** People, counted once even when they use two devices. */
export const people = () => [...new Map((S.room?.users || []).map(u => [u.pid, u])).values()];
export const alone = () => people().length <= 1;
/** Room permissions as the server enforces them (this only decides what to show). can('play'): play, pause and change songs for
 *  everyone. Among friends that's everybody; a host can keep it to the hosts (Room settings). */
export const can = perm => S.isCtl || S.room?.settings?.perms?.[perm] === 'everyone';
