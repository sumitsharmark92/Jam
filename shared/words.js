// The filter for abusive words: English, Hindi (both scripts) and a few other Indian languages.
// App stores ask for one wherever people write to each other. It knows a word however it's dressed up ("f.u.c.k",
// "fuuuck", "g@ndu"), and leaves innocent words that only look similar alone.
//
// The list is coded so nobody has to read it by accident. Three lines: words that also count inside longer words, words
// that count only on their own, and phrases. The database keeps the same list (supabase/migrations); a test compares them.
export const LIST = `
YWFpZ2hhbCBhaWdoYWwgYXJzZWhvbGUgYXNzaG9sZSBiYWhhbmNob2QgYmFoZW5jaG9kIGJhbmNob2QgYmVoYW5jaG9kIGJlaGVuY2hvZCBiZW5jaG9kIGJldGljaG9kIGJoYWluY2hvZCBiaGVuY2hvZCBiaGlr
YXJjaG90IGJob3NhZCBiaG9zZGEgYmhvc2RpIGJob3NyaSBibG93am9iIGJva2FjaG9kYSBib2xpbWFnYSBjaHVkaXJiaGFpIGNodXRpeWEgY2h1dGl5ZSBjaHV0aXlvIGNodXRtYXIgY29ja3N1Y2sgY3Vtc2hv
dCBkaWNraGVhZCBkaWxkbyBmYWdnb3QgZnVjayBnYWFuZGZhdCBnYWFuZG1hcmEgZ2FuZGZhdCBnYW5kbWFyYSBnYW5nYmFuZyBoYW5kam9iIGpoYWF0dSBqaGFudHUgbGFuamFrb2Rha2EgbWFkYXJjaG9kIG1h
ZGFyY2h1dCBtYWRhcmphdCBtYWRlcmNob2QgbWFkaGVyY2hvZCBtb3RoZXJjaG9kIHBlbmNob2QgcGhlbmNob2QgcG9ybmh1YiByYW5kaWJhYXogcmFuZGlraGFuYSBzdWxlbWFnYSB0aGF5b2xpIOCkl+CkvuCk
guCkoeCkruCksOCkviDgpJfgpL7gpKPgpY3gpKHgpK7gpLDgpL4g4KSa4KWB4KSk4KS/4KSvIOCkmuClguCkpOCkv+CkryDgpKzgpLngpKjgpJrgpYvgpKYg4KSs4KS54KWH4KSo4KSa4KWL4KSmIOCkrOClh+Ck
ueCkqOCkmuCli+CkpiDgpK3gpYfgpKjgpJrgpYvgpKYg4KSt4KWL4KS44KSh4KS8IOCkreCli+CkuOCkoeClgCDgpK7gpL7gpKbgpLDgpJrgpYvgpKQg4KSu4KS+4KSm4KSw4KSa4KWL4KSmCmJhbmNob3QgYmFz
dGFyZCBiYXN0YXJkcyBiaGFkdmEgYmhhZHZlIGJoYWR3YSBiaGFkd2UgYmhhZHdpIGJpdGNoIGJpdGNoZXMgYnNkayBjaGluayBjaGlua2kgY2hpbmtzIGNoaW5reSBjaG9kdSBjaG9vdCBjaHVkYWkgY2h1ZHdh
IGNodXQgY2h1dXQgY3VtIGN1bnQgY3VudHMgZ2FhbmQgZ2FhbmR1IGdhbmQgZ2FuZHUgZ29vayBnb29rcyBoYXJhbXphZGEgaGFyYW16YWRlIGhhcmFtemFkaSBqaGFhbnQgamhhYXQgamhhbnQga2F0dWEga2F0
dXdhIGtoYW5raSBraGFua2lyIGtpa2Uga2lrZXMga3lzIGxhbmphIGxhdWRhIGxhdmRhIGxhdmRlIGxhd2RhIGxhd2RlIGxvZGEgbG9kdSBsb3VkYSBsdW5kIG1hbGF1biBuaWdnYSBuaWdnYXMgbmlnZ2F6IG5p
Z2dlciBuaWdnZXJzIHBha2kgcGFraXMgcG9ybiBwb3JubyBwdW5kYSBwdW5kYWkgcHVzc2llcyBwdXNzeSByYWFuZCByYW5kaSByYW5kaXlhIHJldGFyZCByZXRhcmRlZCByZXRhcmRzIHNsdXQgc2x1dHMgc2x1
dHR5IHNwaWMgc3BpY3MgdGhldmRpeWEgdGhldmlkaXlhIHRpdHMgdHJhbm5pZXMgdHJhbm55IHR3YXQgdHdhdHMgd2Fua2VyIHdhbmtlcnMgd2hvcmUgd2hvcmVzIHphdmFkeWEg4KSV4KSf4KWB4KSGIOCkl+Ck
vuCkguCkoSDgpJfgpL7gpILgpKHgpYIg4KSX4KS+4KSj4KWN4KShIOCkl+CkvuCko+CljeCkoeClgiDgpJrgpYHgpKQg4KSa4KWB4KSm4KS+4KSIIOCkmuClguCkpCDgpJ3gpL7gpIHgpJ8g4KSd4KS+4KSC4KSf
IOCkreCkoeCkteCkviDgpK3gpKHgpLXgpYcg4KSt4KSh4KS84KS14KS+IOCkreCkoeCkvOCkteClhyDgpLDgpILgpKHgpYAg4KSw4KSj4KWN4KSh4KWAIOCksuCkguCkoSDgpLLgpKPgpY3gpKEg4KSy4KS14KSh
4KS84KS+IOCksuCkteCkoeCkviDgpLLgpYvgpKHgpLzgpL4g4KSy4KWM4KSh4KS84KS+IOCksuCljOCkoeCkvOClhyDgpLLgpYzgpKHgpL4g4KSy4KWM4KSh4KWHIOCkueCksOCkvuCkruCknOCkvOCkvuCkpuCk
viDgpLngpLDgpL7gpK7gpJzgpLzgpL7gpKbgpYAg4KS54KSw4KS+4KSu4KSc4KS84KS+4KSm4KWHIOCkueCksOCkvuCkruCknOCkvuCkpuCkviDgpLngpLDgpL7gpK7gpJzgpL7gpKbgpYAg4KS54KSw4KS+4KSu
4KSc4KS+4KSm4KWHCmhhbmcgeW91cnNlbGZ8a2lsbCB1cnNlbGZ8a2lsbCB5b3VyIHNlbGZ8a2lsbCB5b3Vyc2VsZg==`;

const lines = new TextDecoder().decode(Uint8Array.from(atob(LIST.replace(/\s/g, '')), c => c.charCodeAt(0))).split('\n');
const ANY = lines[0].split(' '), WHOLE = new Set(lines[1].split(' ')), ALL = new Set(ANY), PHRASES = lines[2].split('|');

const LOOKS = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };
/** Plain small letters, without accents and invisible characters. */
const plain = s => s.normalize('NFKD').replace(/[\u0300-\u036f\u200b-\u200f\u2060\ufeff]/g, '').toLowerCase();
/** The ways one word may be meant: as written, without symbols, with symbols as letters, and with stretched letters let go. */
function* readings(word) {
  const p = plain(word);
  for (const w of new Set([p.replace(/[^\p{L}\p{M}]/gu, ''), p.replace(/[013457@$!]/g, c => LOOKS[c]).replace(/[^\p{L}\p{M}]/gu, '')])) {
    if (!w) continue;
    const one = w.replace(/(.)\1{2,}/gu, '$1');
    yield w; yield one; yield w.replace(/(.)\1{2,}/gu, '$1$1'); yield one.replace(/([aeiou])\1/g, '$1');
  }
}
const bad = word => { for (const w of readings(word)) if (WHOLE.has(w) || ANY.some(a => w.includes(a))) return true; return false; };

const WORD = /[\p{L}\p{M}\p{N}@$!\u200b-\u200d]+/gu;
const SPELLED = /(?<![\p{L}\p{M}\p{N}])\p{L}(?:[\s._*-]{1,2}\p{L}){3,}(?![\p{L}\p{M}\p{N}])/gu; // f.u.c.k
/** Where the abusive parts of a text are: [from, to] pairs, in order. */
function find(text) {
  const out = [], words = [...text.matchAll(WORD)].map(m => ({ w: m[0], a: m.index, b: m.index + m[0].length }));
  words.forEach(({ w, a, b }, i) => {
    const next = words[i + 1];
    if (bad(w)) out.push([a, b]);
    else if (next && next.a - b === 1 && ALL.has(plain(w + next.w))) out.push([a, next.b]); // one word written as two
  });
  for (const m of text.matchAll(SPELLED)) if (bad(m[0].replace(/[^\p{L}]/gu, ''))) out.push([m.index, m.index + m[0].length]);
  const flat = plain(text);
  if (PHRASES.some(p => flat.replace(/[^\p{L}\p{M}]+/gu, ' ').includes(p))) for (const p of PHRASES) for (const m of text.matchAll(new RegExp(p.replace(/ /g, '[^\\p{L}]+'), 'giu'))) out.push([m.index, m.index + m[0].length]);
  return out.sort((x, y) => x[0] - y[0]);
}
export const rude = text => find(String(text ?? '')).length > 0;
/** A user ID has no spaces, so its parts are also read as one word. */
export const rudeId = id => rude(String(id).replace(/[._\d]+/g, ' ')) || bad(String(id).replace(/[._]/g, ''));
/** The same text with every abusive word dotted out after its first letter. */
export function mask(text) {
  const t = String(text ?? '');
  let out = '', at = 0;
  for (const [a, b] of find(t)) {
    if (b <= at) continue;
    out += t.slice(at, Math.max(a, at));
    out += [...t.slice(Math.max(a, at), b)].map((c, i) => (i === 0 && a >= at ? c : /[\p{L}\p{N}@$]/u.test(c) ? '•' : /[\p{M}\u200b-\u200d]/u.test(c) ? '' : c)).join('');
    at = b;
  }
  return out + t.slice(at);
}
