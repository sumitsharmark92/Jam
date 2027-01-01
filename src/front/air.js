// No internet: five phones on one hotspot. The kick goes out from the phone in the middle, ring by ring.
import { each, kick } from './clock.js';
import { $, $$, put } from './dom.js';

const rings = $$('.f-near .f-ring'), phones = $$('.f-near .f-phone'), FAR = [2, 1, 0, 1, 2];
each($('#f-air'), t => {
  rings.forEach((r, i) => put(r, '--k', kick(t - 40 - i * 80)));
  phones.forEach((p, i) => put(p, '--k', kick(t - FAR[i] * 80)));
});
