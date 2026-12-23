// The word filter: abusive words are caught however they're dressed up, innocent ones that look similar are left alone.
// The abusive examples are taken from the coded list itself, so none of them has to be written down here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LIST, mask, rude, rudeId } from '../../shared/words.js';
import { decent } from '../../server/text.js';

const [any, whole, phrases] = Buffer.from(LIST.replace(/\s/g, ''), 'base64').toString('utf8').split('\n');
const ANY = any.split(' '), WHOLE = whole.split(' '), latin = ANY.filter(w => /^[a-z]+$/.test(w));

test('every word on the list is caught, in capitals and in a sentence too', () => {
  for (const w of [...ANY, ...WHOLE]) for (const t of [w, w.toUpperCase(), `hey ${w}, stop`, `${w}!!!`, `@${w}`]) assert.ok(rude(t), `missed number ${[...ANY, ...WHOLE].indexOf(w)} (${t.length} letters)`);
  for (const p of phrases.split('|')) assert.ok(rude(`just ${p.toUpperCase()} now`));
});

test('dressing a word up doesn’t help', () => {
  for (const w of latin) {
    const vowel = w.search(/[aeiou]/);
    const tricks = [[...w].join('.'), [...w].join(' '), [...w].join('_'), w.slice(0, vowel) + w[vowel].repeat(6) + w.slice(vowel + 1), `${w.slice(0, 2)}\u200b${w.slice(2)}`, `${w}ss`, w.replace('a', '@').replace('i', '1').replace('o', '0'), `${w.slice(0, -4)} ${w.slice(-4)}`.trim()];
    for (const t of tricks) assert.ok(rude(t), `missed trick ${tricks.indexOf(t)} on number ${latin.indexOf(w)}`);
  }
});

test('innocent words stay', () => {
  for (const t of ['chutney', 'Gandhi ji', 'chudail', 'Niger', 'Nigeria', 'snigger', 'Scunthorpe', 'train chhut gayi', 'chot lagi', 'chhod do yaar', 'chod do', 'Randeep', 'London', 'cocktail', 'accumulate', 'MC Stan', 'mc', 'bc', 'jhat se aao', 'kutiya', 'Chutia', 'Kathua', 'Katwa', 'a b c d e f', 'Kill Bill', 'classic',
    'grand', 'ganda', 'gandha', 'Pakistan', 'spice', 'document', 'circumstance', 'load', 'Humtaal', '@sumit hi!', 'wow!!!', '455', '1000', 'मुझे छोड़ दो', 'लंदन', 'गांधी', 'गांव', 'चुटकी', 'Tum Hi Ho', 'you kill me yourself, haha', '']) {
    assert.equal(rude(t), false, t);
    assert.equal(mask(t), t);
  }
});

test('masking keeps the first letter and everything around it', () => {
  const w = latin[0], t = `Arre ${w}, suno 😂 ${w.toUpperCase()}!`;
  assert.equal(mask(t), `Arre ${w[0]}${'•'.repeat(w.length - 1)}, suno 😂 ${w[0].toUpperCase()}${'•'.repeat(w.length - 1)}!`);
  assert.equal(mask(mask(t)), mask(t));
  assert.equal(decent(`  ${w}\n room `, 40), `${w[0]}${'•'.repeat(w.length - 1)} room`);
  for (const x of [undefined, null, 7, {}]) assert.equal(typeof mask(x), 'string');
});

test('user IDs: their parts and the whole', () => {
  const w = latin[0], short = WHOLE.find(x => /^[a-z]{5}$/.test(x));
  for (const id of [`${w}_99`, `x.${w}`, [...w].join('_'), `dj_${short}`, `${short}123`]) assert.ok(rudeId(id));
  for (const id of ['sumit', 'gandhi_ji', 'chutney.99', 'riya_01', 'dj_karan', 'a_b_c']) assert.equal(rudeId(id), false, id);
});

test('the database has the same list', () => {
  const sql = readFileSync(new URL('../../supabase/migrations/20261224000100_humtaal.sql', import.meta.url), 'utf8');
  assert.equal(sql.match(/convert_from\(decode\('([A-Za-z0-9+/=\s]+)'/)[1].replace(/\s/g, ''), LIST.replace(/\s/g, ''));
});
