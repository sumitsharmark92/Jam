// Parties I've planned or said yes to. Kept on this device, with the full link: it can bring a party back.
// Sends: parties:change
import { emit } from '../../core/bus.js';
import { store } from '../../utils/storage.js';

const KEY = 'jam:parties', OVER = 12 * 3600 * 1000;
export const parties = () => store.json(KEY, []).filter(p => p.at + OVER > Date.now()).sort((a, b) => a.at - b.at);
export const partyFor = code => parties().find(p => p.code === code);
/** p: { code, at, name, host, link, mine, coming } */
export function rememberParty(p) {
  const old = partyFor(p.code) || {};
  store.set(KEY, JSON.stringify([...parties().filter(x => x.code !== p.code), { ...old, ...p }].slice(-20)));
  emit('parties:change');
}
/** All of them at once, from your account. */
export function setParties(list) { store.set(KEY, JSON.stringify(list.slice(-20))); emit('parties:change'); }
export const forgetParty = code => store.set(KEY, JSON.stringify(parties().filter(p => p.code !== code)));

// The invite this page was opened with: ?room=CODE&t=…&n=…&o=…&h=…&z=…&s=…
const q = new URLSearchParams(location.search), opened = (q.get('room') || '').toUpperCase();
const inUrl = q.get('t') && q.get('s') ? new URLSearchParams(['t', 'n', 'o', 'h', 'z', 's'].map(k => [k, q.get(k) || ''])).toString() : '';
/** The sealed part of a party's link, for a room code. '' when there's none. */
export const linkFor = code => (code === opened && inUrl) || partyFor(code)?.link || '';
/** The same, the way the server wants it. */
export const partyParams = code => { const l = linkFor(code); return l ? Object.fromEntries(new URLSearchParams(l)) : undefined; };
