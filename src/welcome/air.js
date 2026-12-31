// No internet: five phones on one hotspot. The kick goes out from the phone in the middle, ring by ring.
import { each, kick } from './clock.js';
import { $, $$, put } from './dom.js';

const rings = $$('.near .ring'), phones = $$('.near .phone'), FAR = [2, 1, 0, 1, 2];
each($('#air'), t => {
  rings.forEach((r, i) => put(r, '--k', kick(t - 40 - i * 80)));
  phones.forEach((p, i) => put(p, '--k', kick(t - FAR[i] * 80)));
});
