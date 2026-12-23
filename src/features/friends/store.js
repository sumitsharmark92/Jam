// Friends are kept in this browser only: a random key per friendship, with their name and face.
// Sends: friends:change
import { emit } from '../../core/bus.js';
import { store } from '../../utils/storage.js';

const KEY = 'jam:friends';
export const friends = () => store.json(KEY, []);
/** All of them at once, from your account. */
export const setFriends = list => save(list);
const save = list => { store.set(KEY, JSON.stringify(list.slice(0, 200))); emit('friends:change'); };
export const isFriend = pid => friends().some(f => f.pid === pid);
export const addFriend = f => save([{ key: f.key, pid: f.pid, name: f.name, face: f.face || '', at: Date.now() }, ...friends().filter(x => x.pid !== f.pid && x.key !== f.key)]);
export const removeFriend = key => save(friends().filter(f => f.key !== key));
/** They changed their name or face. */
export function renameFriend(key, name, face) {
  const list = friends(), f = list.find(x => x.key === key);
  if (!f || !name || (f.name === name && f.face === face)) return;
  Object.assign(f, { name, face });
  save(list);
}
/** What friends may see and do. Showing is on (that's what friends are for), joining takes a yes. */
export const showing = () => store.get('jam:friends:show') !== '0';
export const openness = () => (store.get('jam:friends:open') === '1' ? 'join' : 'ask');
export function setFriendPrefs({ show, open }) {
  if (show !== undefined) store.set('jam:friends:show', show ? '1' : '0');
  if (open !== undefined) store.set('jam:friends:open', open ? '1' : '0');
  emit('friends:change');
}
