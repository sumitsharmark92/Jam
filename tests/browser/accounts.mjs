// Accounts in real Chrome windows: signing up on a phone, joining through an invite, a forgotten password, history,
// reports, blocking, the admin's page and deleting an account. The database is the project's real SQL (PGlite) with a
// stand-in for Supabase Auth in front of it.
//   xvfb-run -a node tests/browser/accounts.mjs [word]     SHOTS=folder keeps pictures
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync } from 'node:fs';
import { startChrome } from './chrome.mjs';
import { startFakeMusic } from '../fake-music.mjs';
import { OWNER_CODE, startSupabase } from '../pretend-supabase.mjs';
import { startServer, until, wait } from '../helpers.mjs';
import { LIST } from '../../shared/words.js';

const only = process.argv[2] || '', shots = process.env.SHOTS || '';
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0, passed = 0;
const check = (ok, label, note = '') => { if (ok) passed++; else failed++; console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${note !== '' && note !== undefined ? ` (${note})` : ''}`); return ok; };
const PORT = Number(process.env.PORT || 4230), BASE = `http://localhost:${PORT}`, J = fn => fn; // with another PORT, parts can run side by side
const music = await startFakeMusic(PORT + 1), s = await startSupabase(PORT + 2);
const env = { ...s.env, JAM_FAKE_MUSIC: music.url, JAM_SAVE_MS: '250', JAM_DROP_MS: '1500' };
const server = await startServer(PORT, env);
const chrome = await startChrome({ port: PORT + 5115, headless: process.env.HEADLESS === '1', args: ['--disable-backgrounding-occluded-windows'] });
const axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8');
const everyone = [];
const open = async (label, opts = {}) => { const p = await chrome.person(opts.url || BASE, { phone: true, ...opts }); p.name = label; everyone.push(p); return p; };
const shot = async (p, name) => { if (shots) { await wait(350); await p.shot(`${shots}/${name}.png`); } };
const text = (p, sel) => p.run(J(q => document.querySelector(q)?.innerText?.trim() ?? null), sel);
const shown = (p, sel) => p.run(J(q => { const e = document.querySelector(q); return !!e && e.offsetParent !== null; }), sel);
/** The accessibility checker, on whatever is open. */
const audit = async (p, what) => {
  await p.run(J(src => { if (!window.axe) (0, eval)(src); }), axe).catch(() => {});
  const bad = await p.run(J(async () => { const r = await window.axe.run(document.querySelector('dialog[open]') || document.body, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'best-practice'], rules: { region: { enabled: false }, 'page-has-heading-one': { enabled: false } } }); return r.violations.map(v => `${v.id}: ${v.nodes[0].html.slice(0, 120)}`); }));
  check(!bad.length, `${what}: nothing for the accessibility checker to fix`, bad.join(' | ').slice(0, 300));
};
/** Fills in the sign-up page and gets past the recovery code. */
async function signUp(p, id, password, { done = true } = {}) {
  await p.type('#accId', id);
  await p.until(J(() => document.querySelector('#accIdHelp').className === 'good'), 'the ID to be free');
  await p.type('#accPw', password);
  await p.tap('#accGo');
  await p.until(J(() => !document.querySelector('#accKeep').hidden), 'the recovery code');
  const code = (await text(p, '#accRecovery')).replace(/\s/g, '');
  if (done) { await p.tap('#accDone'); await p.until(J(() => !document.querySelector('#accountDialog').open), 'the page to close'); }
  return code;
}
const signedIn = p => p.until(J(() => document.body.dataset.account === 'in'), `${p.name} signed in`);
const row = (p, name) => p.run(J(n => { [...document.querySelectorAll('#meRows li, .hist-msg')].find(l => l.innerText.includes(n)).querySelector('.hit').click(); }), name);
/** "You" on the first screen, and there their name: the page with everything about the account. */
const me = async p => { await p.tap('#frontMe'); await p.tap('#youMe'); await p.until(J(() => document.querySelector('#meDialog').open), 'the page about them'); };
const button = async (p, name, inside = 'body') => { await p.until(J(`() => [...document.querySelectorAll('${inside} button')].some(b => b.offsetParent && (b.textContent.trim() === ${JSON.stringify(name)} || b.getAttribute('aria-label') === ${JSON.stringify(name)}))`), `a “${name}” button`); await p.run(J((n, box) => [...document.querySelectorAll(`${box} button`)].find(b => b.offsetParent && (b.textContent.trim() === n || b.getAttribute('aria-label') === n)).click()), name, inside); await wait(250); };
async function section(name, fn) {
  if (only && !only.toLowerCase().split('|').some(o => name.toLowerCase().includes(o))) return;
  console.log(`\n${name}`);
  const from = everyone.length;
  try { await fn(); } catch (e) { failed++; console.log(`  FAIL ${name}: ${e.stack.split('\n').slice(0, 3).join(' | ')}`); for (const p of everyone.slice(from)) await p.shot(`/tmp/fail-acc-${name.replace(/\W+/g, '-')}-${p.name}.png`).catch(() => {}); }
  const errors = everyone.slice(from).flatMap(p => p.errors);
  check(!errors.length, 'no errors on any page', errors.join(' | ').slice(0, 400));
  for (const p of everyone.splice(from)) await p.quit();
}
/** Someone who already has an account, signed in on a new device. */
async function member(id, opts = {}) {
  const password = `${id.toLowerCase()}-pass-1`;
  if (!(await s.api(null, 'id.free', { username: id })).free === false) await s.signup(id, password, { name: opts.as || id });
  const t = await s.signin(id, password);
  const session = { url: s.url, id: t.user.id, user: t.user.app_metadata.username, admin: !!t.user.app_metadata.admin, access: t.access_token, refresh: t.refresh_token, until: Date.now() + 3500000 };
  const p = await open(id, { ...opts, before: `try { localStorage.getItem('jam:account') || localStorage.getItem('gone') || localStorage.setItem('jam:account', ${JSON.stringify(JSON.stringify(session))}); } catch {} ${opts.before || ''}` });
  p.id = t.user.id; p.token = t.access_token; p.password = password;
  await signedIn(p);
  return p;
}
/** The admin's account. Every section can run on its own, so each one makes sure it's there. */
const theOwner = async () => { await s.signup('Sumit', 'the owner 2026', { ownerCode: OWNER_CODE }); return s.signin('sumit', 'the owner 2026'); };
const playing = p => p.until(J(() => window.__jam.S.room && !window.__jam.audio.paused && window.__jam.audio.currentTime > 0.3), `${p.name}: music`);
const code = p => p.run(J(() => window.__jam.S.roomCode));
const say = async (p, words) => { await p.run(J(t => { document.querySelector('#chatInput').value = t; document.querySelector('#chatForm').requestSubmit(); }), words); await p.until(J(`() => [...document.querySelectorAll('.msg:not(.sending) .m-text')].some(m => m.textContent.includes(${JSON.stringify(words)}))`), 'the message'); };

await section('Making an account', async () => {
  const p = await open('new', { url: BASE });
  await p.until(J(() => document.body.dataset.account === 'out'), 'the page to know');
  check(await shown(p, '#signUpBtn') && await shown(p, '#signInBtn') && !(await shown(p, '#startBtn')) && !(await shown(p, '#nameInput')), 'a visitor is offered an account first, and nothing else');
  await shot(p, '01-home-visitor');
  await p.tap('#signUpBtn');
  await shot(p, '02-sign-up');
  await audit(p, 'the sign-up page');
  await p.type('#accId', 'ab');
  check(/3 characters/.test(await text(p, '#accIdHelp')), 'a short ID is explained while typing');
  await p.type('#accId', 'admin');
  await p.until(J(() => document.querySelector('#accIdHelp').className === 'bad'), 'a kept ID to be refused');
  await p.type('#accId', 'Rahul.K');
  await p.until(J(() => document.querySelector('#accIdHelp').textContent === 'Rahul.K is free'), 'the ID to be free');
  await p.type('#accPw', 'short');
  await p.tap('#accGo');
  check(/8 characters/.test(await text(p, '#accError')), 'a short password is refused');
  await p.type('#accPw', 'rahul.k2024');
  await p.tap('#accEye');
  check(await p.run(J(() => document.querySelector('#accPw').type === 'text')), 'the password can be shown');
  await p.tap('#accGo');
  await p.until(J(() => /user ID as your password/.test(document.querySelector('#accError').textContent)), 'the ID as a password to be refused');
  await shot(p, '03-sign-up-filled');
  await p.type('#accPw', 'mango tree 42');
  await p.tap('#accGo');
  await p.until(J(() => !document.querySelector('#accKeep').hidden), 'the recovery code');
  check(/^([A-Z2-9]{4}-){3}[A-Z2-9]{4}$/.test((await text(p, '#accRecovery')).replace(/\s/g, '')), 'the recovery code is shown');
  await shot(p, '04-recovery-code');
  await audit(p, 'the recovery code');
  await p.tap('#accDone');
  await signedIn(p);
  check(await shown(p, '#startBtn') && await p.run(J(() => document.querySelector('#nameInput').value === window.__jam.S.myName)) && !(await shown(p, '#signUpBtn')), 'and now rooms can be started, with their name in the field');
  await shot(p, '05-home-member');
  const kept = await p.run(J(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage)))));
  check(!kept.includes('mango') && !kept.includes(await p.run(J(() => window.__jam.S.account.user === 'Rahul.K' ? 'never' : ''))), 'the password isn’t kept on the phone');
  await p.tap('#startBtn');
  await p.until(J(() => window.__jam.S.roomCode), 'a room');
  await p.until(J(() => window.__jam.S.room.users[0].user === 'Rahul.K'), 'the user ID in the room');
  check(await p.run(J(() => window.__jam.S.room.name)) === 'Rahul.K’s room', 'the room is called after them');
  // The same person comes back later: still signed in, straight back into the room.
  await p.open(`${BASE}/?room=${await code(p)}`);
  await p.until(J(() => window.__jam.S.roomCode && window.__jam.S.role === 'owner'), 'coming back into the room');
  check(true, 'after closing and opening, still signed in and still the owner');
});

await section('Joining through an invite, without an account yet', async () => {
  const host = await member('Asha');
  await host.tap('#startBtn');
  await host.until(J(() => window.__jam.S.roomCode), 'a room');
  await host.run(J(() => window.__jam.socket.emitWithAck('song:add', { track: { src: 'audius', ref: 'fake4' }, mode: 'now' })));
  await playing(host);
  const friend = await open('friend', { url: `${BASE}/?room=${await code(host)}` });
  await friend.until(J(() => /Asha/.test(document.querySelector('#joinHost').textContent)), 'the invite');
  check(!(await shown(friend, '#joinNameField')), 'the invite doesn’t ask for a name');
  await shot(friend, '06-invite');
  await friend.tap('#joinGo');
  await friend.until(J(() => document.querySelector('#accountDialog').open), 'the sign-up page');
  await shot(friend, '07-invite-sign-up');
  // Changing their mind leaves the invite as it was.
  await friend.tap('#accClose');
  await friend.until(J(() => !document.querySelector('#joinGo').disabled), 'the invite to be usable again');
  await friend.tap('#joinGo');
  await signUp(friend, 'neha', 'purple rain 77', { done: false });
  check(await text(friend, '#accDone') === 'Join and listen', 'the last button is the one that joins');
  await friend.tap('#accDone');
  await playing(friend);
  check(true, 'two fields and three taps from the link to the music');
  await host.until(J(() => window.__jam.S.room.users.some(u => u.user === 'neha')), 'the friend in the list');
  const second = await open('second device', { url: `${BASE}/?room=${await code(host)}` });
  await second.tap('#joinGo');
  await second.until(J(() => document.querySelector('#accountDialog').open), 'the account page');
  await second.tap('#accSwitch');
  await second.type('#accId', 'NEHA'); await second.type('#accPw', 'wrong password');
  await second.tap('#accGo');
  await second.until(J(() => /don’t belong together/.test(document.querySelector('#accError').textContent)), 'the wrong password');
  await shot(second, '08-sign-in');
  await audit(second, 'the sign-in page');
  await second.type('#accPw', 'purple rain 77');
  await second.tap('#accGo');
  await playing(second);
  check(await host.run(J(() => new Set(window.__jam.S.room.users.map(u => u.pid)).size)) === 2, 'signed in on a second phone she is one person, not two');
});

await section('A forgotten password', async () => {
  const p = await open('forgot');
  await p.tap('#signUpBtn');
  const first = await signUp(p, 'kabir', 'old password 1');
  await signedIn(p);
  const q = await open('new phone');
  await q.tap('#signInBtn');
  await q.type('#accId', 'kabir');
  await q.tap('#accForgot');
  await shot(q, '09-forgot');
  await audit(q, 'the forgotten-password page');
  await q.type('#accCode', first.toLowerCase()); await q.type('#accPw', 'new password 2');
  await q.tap('#accGo');
  await q.until(J(() => !document.querySelector('#accKeep').hidden), 'the new code');
  const next = (await text(q, '#accRecovery')).replace(/\s/g, '');
  check(next !== first, 'a new recovery code replaces the used one');
  await q.tap('#accDone');
  await signedIn(q);
  check((await s.signin('kabir', 'old password 1')).error_code === 'invalid_credentials' && !!(await s.signin('kabir', 'new password 2')).access_token, 'only the new password works');
  // The first phone was signed out by this. It finds out the next time it asks for something.
  await p.run(J(() => { const a = JSON.parse(localStorage.getItem('jam:account')); a.until = 0; localStorage.setItem('jam:account', JSON.stringify(a)); }));
  await p.open(BASE);
  await p.until(J(() => document.body.dataset.account === 'out'), 'the old phone being signed out');
  check(true, 'and every other phone is signed out');
});

await section('You: details, password, signing out', async () => {
  const p = await member('Meera');
  await me(p);
  await p.until(J(() => document.querySelector('#meRows li')), 'the account rows');
  await shot(p, '10-you');
  await audit(p, 'the You page');
  await p.type('#meName', 'Meera K');
  await p.run(J(() => document.querySelector('#faceGrid [data-face="💜"]').click()));
  await p.tap('#meSave');
  await until(async () => { const { me } = await s.api(p.token, 'me'); return me.name === 'Meera K' && me.face === '💜'; }, { what: 'the account to have the new name' });
  check(true, 'a new name and face are saved in the account');
  await p.run(J(() => window.__jam.like({ src: 'audius', ref: 'fake1', title: 'Night Bus Home', author: 'Kavi Rao', duration: 200, art: '' })));
  await until(async () => (await s.api(p.token, 'library')).data?.liked?.length === 1, { what: 'the like to be saved' });
  const laptop = await member('Meera', { phone: false });
  await laptop.until(J(() => window.__jam.S.myName === 'Meera K' && JSON.parse(localStorage.getItem('jam:library')).liked.length === 1), 'the other device');
  check(true, 'name, face and liked songs are on the other device too');
  await laptop.run(J(() => window.__jam.like({ src: 'audius', ref: 'fake1', title: 'Night Bus Home' })));
  await until(async () => (await s.api(p.token, 'library')).data?.liked?.length === 0, { what: 'taking the like back' });
  await p.open(BASE);
  await p.until(J(() => JSON.parse(localStorage.getItem('jam:library')).liked.length === 0), 'the like gone here too');
  check(true, 'and a song that’s taken off one device doesn’t come back from another');
  await me(p);
  await row(p, 'Password and sign-in');
  await shot(p, '11-security');
  await audit(p, 'the password page');
  await p.type('#secOld', 'not it'); await p.type('#secNew', 'a new one 99');
  await p.tap('#secGo');
  await p.until(J(() => /isn’t your password/.test(document.querySelector('#secError').textContent)), 'the wrong old password');
  await p.type('#secOld', 'meera-pass-1'); await p.tap('#secGo');
  await p.until(J(() => !document.querySelector('#securityDialog').open), 'the change');
  check(!!(await s.signin('meera', 'a new one 99')).access_token, 'the password is changed');
  await me(p);
  await row(p, 'Password and sign-in');
  await p.tap('#secCode');
  await p.until(J(() => document.querySelector('#againDialog').open), 'the password question');
  await p.type('#againPw', 'a new one 99'); await p.tap('#againGo');
  await p.until(J(() => !document.querySelector('#accKeep').hidden && document.querySelector('#accountDialog').open), 'a new recovery code');
  const c = (await text(p, '#accRecovery')).replace(/\s/g, '');
  await p.tap('#accDone');
  check((await s.recover('meera', c, 'the third one 3')).ok, 'a new recovery code can be made, with the password');
  const t = await member('Dev');
  await t.run(J(() => window.__jam.like({ src: 'audius', ref: 'fake2', title: 'Marigold', author: 'The Terrace' })));
  await me(t);
  await t.run(J(() => localStorage.setItem('gone', '1')));
  await row(t, 'Sign out');
  await t.until(J(() => document.body.dataset.account === 'out'), 'signing out');
  check(await t.run(J(() => JSON.parse(localStorage.getItem('jam:library')).liked.length === 0 && !localStorage.getItem('jam:account') && !localStorage.getItem('jam:name'))), 'signing out takes everything of theirs off the device');
  const { access_token } = await s.signin('dev');
  check((await s.api(access_token, 'library')).data.liked.length === 1, 'and leaves it in the account');
});

await section('History: rooms, chats and songs', async () => {
  const asha = await member('Asha'), kabir = await member('Bilal');
  await asha.tap('#startBtn');
  await asha.until(J(() => window.__jam.S.roomCode), 'a room');
  await asha.run(J(() => window.__jam.socket.emitWithAck('room:settings', { name: 'Diwali night', autoplay: false })));
  await say(asha, 'only me so far');
  await kabir.open(`${BASE}/?room=${await code(asha)}`);
  await kabir.tap('#joinGo');
  await kabir.until(J(() => window.__jam.S.roomCode), 'joining');
  for (const i of [4, 9, 2, 7]) { await asha.run(J(n => window.__jam.socket.emitWithAck('song:add', { track: { src: 'audius', ref: `fake${n}` }, mode: 'now' })), i); await wait(500); }
  await say(kabir, 'play Marigold again please');
  await say(asha, 'that one is for the end of the night');
  const { rooms: [r] } = await until(async () => { const x = await s.api(kabir.token, 'history.rooms'); return x.rooms?.[0]?.messages === 3 && x.rooms[0].songs >= 4 && x; }, { what: 'the room to be saved' });
  check(r.name === 'Diwali night', 'the room is in the account a moment later');
  await kabir.run(J(() => window.__jam.go('library')));
  await button(kabir, 'Your rooms', '#libraryView');
  await kabir.until(J(() => document.querySelector('.hist-room b')?.textContent === 'Diwali night'), 'the room in the list');
  await shot(kabir, '12-history');
  await audit(kabir, 'the list of rooms');
  check(/with Asha/.test(await text(kabir, '.hist-room')) && /3 messages/.test(await text(kabir, '.hist-room')), 'who was there, and how much was said');
  await kabir.tap('.hist-room .hit');
  await kabir.until(J(() => document.querySelectorAll('.hist-chat .hist-msg').length === 3), 'the chat');
  const lines = await kabir.run(J(() => [...document.querySelectorAll('.hist-chat .m-text')].map(m => m.textContent)));
  check(lines[0] === 'only me so far' && lines[2] === 'that one is for the end of the night', 'the whole chat, oldest first', lines.join(' / '));
  await shot(kabir, '13-history-chat');
  await audit(kabir, 'a room’s chat');
  await button(kabir, 'Songs', '#histBody');
  await kabir.until(J(() => document.querySelectorAll('#histBody .song').length >= 4), 'the songs');
  await shot(kabir, '14-history-songs');
  await audit(kabir, 'a room’s songs');
  await kabir.run(J(() => window.history.back()));
  await kabir.until(J(() => document.querySelector('.hist-room')), 'back to the list');
  check(true, 'the back button steps back to the list');
  await kabir.type('#histQ', 'marigold');
  await kabir.until(J(() => document.querySelectorAll('.hist-found').length === 2), 'what was found');
  await shot(kabir, '15-history-search');
  check(await kabir.run(J(() => document.querySelector('.hist-found .song b').textContent === 'Marigold' && /Marigold again/.test(document.querySelector('.hist-found .hist-msg').textContent))), 'searching finds the song and the message');
  await kabir.tap('.hist-found .hist-msg .hit');
  await kabir.until(J(() => document.querySelector('.hist-msg.found')), 'the message in its room');
  check(/Marigold again/.test(await text(kabir, '.hist-msg.found')), 'a message opens in its place in the chat');
  await kabir.type('#chatInput', '');
  await kabir.run(J(() => { [...document.querySelectorAll('.hist-msg')].find(m => /Marigold again/.test(m.textContent)).querySelector('.icon').click(); }));
  await button(kabir, 'Delete this message', '.menu');
  await button(kabir, 'Delete', '.confirm');
  await asha.until(J(() => ![...document.querySelectorAll('.m-text')].some(m => /Marigold again/.test(m.textContent))), 'the message to leave the room too', 15000);
  check(true, 'deleting my message in the history takes it out of the room that’s still open');
  const dev = await member('Chitra');
  await me(dev);
  await row(dev, 'History');
  await dev.until(J(() => /No rooms yet/.test(document.querySelector('#histBody').textContent)), 'an empty history');
  await shot(dev, '16-history-empty');
});

await section('Reporting, blocking and the admin', async () => {
  for (const n of ['Bilal', 'Chitra', 'Dev']) await s.signup(n);
  const t = await theOwner();
  const asha = await member('Asha'), rude = await member('Mallory');
  await asha.tap('#startBtn');
  await asha.until(J(() => window.__jam.S.roomCode), 'a room');
  await rude.open(`${BASE}/?room=${await code(asha)}`);
  await rude.tap('#joinGo');
  await rude.until(J(() => window.__jam.S.roomCode), 'joining');
  await say(rude, 'first something ordinary');
  await say(rude, 'and then something awful');
  await asha.until(J(() => [...document.querySelectorAll('.m-text')].some(m => /awful/.test(m.textContent))), 'the message');
  await asha.tab('chat');
  await wait(500);
  await asha.run(J(() => [...document.querySelectorAll('.msg')].find(m => /awful/.test(m.textContent)).classList.add('open')));
  await shot(asha, '17-message-tools');
  await asha.run(J(() => [...document.querySelectorAll('.msg')].find(m => /awful/.test(m.textContent)).querySelector('[aria-label^="Report"]').click()));
  await asha.until(J(() => document.querySelector('#reportDialog').open), 'the report page');
  await shot(asha, '18-report');
  await audit(asha, 'the report page');
  await asha.run(J(() => document.querySelector('#reportReasons input[value="rude"]').click()));
  await asha.type('#reportNote', 'He keeps doing this');
  await asha.run(J(() => document.querySelector('#reportBlock').click()));
  await asha.tap('#reportSend');
  await asha.until(J(() => !document.querySelector('#reportDialog').open), 'sending');
  await asha.until(J(() => !document.querySelector('.msg[data-user="Mallory"]')), 'his messages to go');
  check(true, 'reported and blocked in one go: his messages are gone for her');
  await rude.run(J(() => { document.querySelector('#chatInput').value = 'can you still see me'; document.querySelector('#chatForm').requestSubmit(); }));
  await wait(700);
  check(!(await asha.run(J(() => [...document.querySelectorAll('.m-text')].some(m => /still see me/.test(m.textContent))))), 'and what he writes next doesn’t show');
  await asha.tab('people');
  await wait(400);
  await shot(asha, '19-people-blocked');
  check(/Blocked by you/.test(await text(asha, '#peopleList')), 'the list of people says so');
  await rude.run(J(() => window.__jam.socket.emit('room:leave', {})));
  await rude.open(`${BASE}/?room=${await code(asha)}`);
  await rude.until(J(() => /can’t join this room/i.test(document.querySelector('#joinName').textContent)), 'being turned away');
  check(true, 'he can’t come back into a room she started');

  const boss = await open('boss', { before: `try { localStorage.getItem('jam:account') || localStorage.setItem('jam:account', ${JSON.stringify(JSON.stringify({ url: s.url, id: t.user.id, user: 'Sumit', admin: true, access: t.access_token, refresh: t.refresh_token, until: Date.now() + 3500000 }))}); } catch {}` });
  await signedIn(boss);
  await me(boss);
  await boss.until(J(() => /1 report is waiting/.test(document.querySelector('#meRows').textContent)), 'the admin to hear about it');
  await shot(boss, '20-you-admin');
  await row(boss, 'Admin');
  await boss.until(J(() => document.querySelector('.report')), 'the report');
  await shot(boss, '21-admin-reports');
  await audit(boss, 'the reports page');
  const card = await text(boss, '.report');
  check(/A message by Mallory/.test(card) && /something awful/.test(card) && /He keeps doing this/.test(card), 'the report has the message and the note');
  await button(boss, 'People', '#adminTabs');
  await boss.until(J(() => document.querySelectorAll('#adminBody .person').length > 3), 'the people');
  await shot(boss, '22-admin-people');
  await audit(boss, 'the people page');
  await button(boss, 'Numbers', '#adminTabs');
  await boss.until(J(() => document.querySelector('.stats')), 'the numbers');
  await boss.until(J(() => /Everything works/.test(document.querySelector('.health')?.textContent || '')), 'the live server to say how it is');
  check(/Version \d+\.\d+\.\d+, running since/.test(await text(boss, '.health')), 'the numbers page says that the live server is fine');
  await shot(boss, '23-admin-numbers');
  await audit(boss, 'the numbers page');
  s.state.down = true; // the live server can't reach the database any more
  await asha.run(J(() => window.__jam.socket.emit('chat:send', { text: 'is this kept?' }, () => {})));
  await until(async () => !(await (await fetch(`${BASE}/readyz`)).json()).saving.ok, { what: 'the live server to notice' });
  await button(boss, 'Rooms', '#adminTabs');
  await button(boss, 'Numbers', '#adminTabs');
  await boss.until(J(() => /can’t save history right now: \d+ .* waiting/.test(document.querySelector('.health')?.textContent || '')), 'the page to say what’s wrong');
  check(true, 'and when it can’t save history, the page says so, even though its numbers don’t load either');
  await shot(boss, '23-admin-trouble');
  s.state.down = false;
  await until(async () => (await (await fetch(`${BASE}/readyz`)).json()).saving.ok, { what: 'saving to be fine again', timeout: 20000 });
  await button(boss, 'Rooms', '#adminTabs');
  await boss.until(J(() => document.querySelector('#adminBody .row-item')), 'the rooms');
  await shot(boss, '24-admin-rooms');
  await button(boss, 'Reports 1', '#adminTabs');
  await boss.until(J(() => document.querySelector('.report')), 'the report again');
  await button(boss, 'Suspend Mallory', '.report');
  await button(boss, 'Suspend', '#adminDialog');
  await boss.until(J(() => !document.querySelector('.report') || document.querySelector('#againDialog').open), 'the suspension');
  if (await boss.run(J(() => document.querySelector('#againDialog').open))) { await boss.type('#againPw', 'the owner 2026'); await boss.tap('#againGo'); }
  await boss.until(J(() => /No open reports/.test(document.querySelector('#adminBody').textContent)), 'the report to be closed');
  check((await s.signin('mallory')).error_code === 'user_banned', 'suspended: he can’t sign in any more');
  await rude.open(BASE);
  await rude.until(J(() => document.body.dataset.account === 'out'), 'him being signed out');
  check(true, 'and his phone is signed out');
  await button(boss, 'Rooms', '#adminTabs');
  const hers = await asha.run(J(() => window.__jam.S.roomCode));
  await button(boss, `Close the room Asha’s room, ${hers}`, '#adminBody');
  await boss.until(J(() => document.querySelector('#adminDialog').open), 'the question');
  await shot(boss, '25-admin-close-room');
  await audit(boss, 'the question before closing a room');
  await button(boss, 'Close the room', '#adminDialog');
  await asha.until(J(() => !window.__jam.S.roomCode && /admin ended the room/.test(document.body.textContent)), 'the room to close');
  await until(() => boss.run(J(c => [...document.querySelectorAll('#adminBody .row-item')].some(r => r.textContent.includes(c) && /Ended\./.test(r.textContent))), hers), { what: 'the list to say so' });
  check(true, 'the admin closes a room, and everyone in it is told');
  const guest = await member('Chitra');
  await me(guest);
  check(!(await guest.run(J(() => /Admin/.test(document.querySelector('#meRows').textContent)))), 'nobody else sees the admin’s page');
});

await section('Abusive words', async () => {
  const word = Buffer.from(LIST.replace(/\s/g, ''), 'base64').toString('utf8').split(' ').find(w => /^[a-z]{6,9}$/.test(w)), dotted = word[0] + '•'.repeat(word.length - 1);
  const asha = await member('Asha'), bilal = await member('Bilal');
  await asha.tap('#startBtn');
  await asha.until(J(() => window.__jam.S.roomCode), 'a room');
  await bilal.open(`${BASE}/?room=${await code(asha)}`);
  await bilal.tap('#joinGo');
  await bilal.until(J(() => window.__jam.S.roomCode), 'joining');
  await asha.tab('chat');
  await bilal.tab('chat');
  await asha.run(J(t => { document.querySelector('#chatInput').value = t; document.querySelector('#chatForm').requestSubmit(); }), `you ${word}, my turn`);
  const has = t => J(`() => [...document.querySelectorAll('.msg:not(.sending) .m-text')].some(m => m.textContent.includes(${JSON.stringify(t)}))`);
  await asha.until(has(`you ${dotted}, my turn`), 'her own message to come back');
  await bilal.until(has(`you ${dotted}, my turn`), 'the message');
  await shot(bilal, '26-dotted-out');
  check(!(await bilal.run(J(w => document.body.innerHTML.includes(w), ), word)) && !(await asha.run(J(w => document.querySelector('#messages').innerHTML.includes(w)), word)), 'an abusive word is dotted out for everyone, also for the one who wrote it');
  await asha.run(J(() => document.querySelector('#row .seat.me').click())); // herself, among the people in the room
  await asha.until(J(() => document.querySelector('#meDialog').open), 'the page about her');
  await asha.type('#meName', `Miss ${word}`);
  await asha.run(J(() => document.querySelector('#meForm, #meDialog form').requestSubmit()));
  await asha.until(J(() => /can’t be used/.test(document.querySelector('#toasts, .toasts, .toast')?.textContent || document.body.textContent)), 'being told');
  await asha.until(J(() => window.__jam.S.myName === 'Asha'), 'her name to go back');
  check((await s.api(asha.token, 'me')).me.name === 'Asha', 'a name with an abusive word isn’t taken, and the old one comes back');
});

await section('Deleting an account', async () => {
  const p = await member('Farah');
  await p.run(J(() => localStorage.setItem('gone', '1')));
  await me(p);
  await p.run(J(() => { document.querySelector('#meData').open = true; }));
  await p.tap('#wipeBtn');
  await button(p, 'Delete my account', '.confirm');
  await p.until(J(() => document.querySelector('#againDialog').open), 'the password question');
  await shot(p, '25-delete');
  await p.type('#againPw', 'not this'); await p.tap('#againGo');
  await p.until(J(() => /isn’t your password/.test(document.querySelector('#againError').textContent)), 'the wrong password');
  await p.type('#againPw', p.password); await p.tap('#againGo');
  await p.until(J(() => document.body.dataset.account === 'out'), 'the account to go');
  check((await s.api(null, 'id.free', { username: 'farah' })).free === true, 'the account and its user ID are gone');
  check(await p.run(J(() => !Object.keys(localStorage).some(k => ['jam:account', 'jam:name', 'jam:recent'].includes(k)))), 'and nothing of it is left on the phone');
});

await section('The check of the real site, tried on this one', async () => {
  for (const [ONLY, what] of [['accounts', 'its throwaway people come, listen, write and delete their accounts'], ['friends', 'and do things together: friends, a guest, a radio show, earbuds, the dance floor']]) {
    const run = spawn(process.execPath, ['tests/browser/live.mjs', BASE], { env: { ...process.env, ONLY } }), lines = [];
    for (const out of [run.stdout, run.stderr]) out.on('data', d => lines.push(...`${d}`.split('\n').filter(l => /^FAIL|Error|^ +page \d/.test(l)))); // (and what every page showed at that moment)
    const [exit] = await once(run, 'exit');
    check(exit === 0, what, exit === 0 ? '' : lines.join(' | ').slice(0, 2000));
  }
});

await section('The small pages: contact, and deleting an account without the app', async () => {
  const p = await open('pages', { url: `${BASE}/contact` });
  await p.type('[name=text]', 'I lost my password and my code. Can you help?'); await p.type('[name=reply]', 'priya@example.com');
  await shot(p, '27-contact');
  await audit(p, 'the contact page');
  await p.tap('.btn');
  await p.until(J(() => /was sent/.test(document.querySelector('.done')?.textContent || '')), 'sending');
  const t = await theOwner();
  check((await s.api(t.access_token, 'admin.reports')).reports.some(r => r.kind === 'contact' && r.note === 'priya@example.com'), 'a message through the contact page reaches the admin');
  await s.signup('Gita', 'gita goes away');
  await p.open(`${BASE}/delete-account`);
  await p.type('[name=username]', 'gita'); await p.type('[name=password]', 'gita goes away');
  await p.tap('form .btn');
  check(/Tick the box/.test(await text(p, '.say')), 'it asks twice');
  await p.run(J(() => document.querySelector('[name=sure]').click()));
  await shot(p, '28-delete-page');
  await audit(p, 'the delete-account page');
  await p.tap('form .btn');
  await p.until(J(() => /is deleted/.test(document.querySelector('.done')?.textContent || '')), 'deleting');
  check((await s.api(null, 'id.free', { username: 'gita' })).free, 'the account is gone, without opening the app');
  for (const page of ['privacy', 'terms']) { await p.open(`${BASE}/${page}`); await audit(p, `the ${page} page`); }
  await p.open(`${BASE}/?account=forgot`);
  await p.until(J(() => document.querySelector('#accountDialog').open && document.querySelector('#accTitle').textContent === 'Set a new password'), 'the forgotten-password page');
  check(true, 'and the link for a forgotten password opens the right page');
});

await section('While sign-in is out of reach', async () => {
  const p = await member('Asha');
  await p.tap('#startBtn');
  await p.until(J(() => window.__jam.S.roomCode), 'a room');
  await say(p, 'all well so far');
  await until(async () => (await s.api(p.token, 'history.rooms')).rooms?.length > 0, { what: 'the room to be saved' }); // something to find again later
  s.state.down = true;
  await say(p, 'still talking');
  check(true, 'a room goes on as before');
  await p.run(J(() => window.__jam.go('library')));
  await button(p, 'Your rooms', '#libraryView');
  await p.until(J(() => /Couldn’t load that|Couldn’t/.test(document.querySelector('#histBody').textContent)), 'an explanation');
  await shot(p, '26-history-trouble');
  const q = await open('newcomer');
  await q.tap('#signUpBtn');
  await q.type('#accId', 'someone.new'); await q.type('#accPw', 'a fine password'); await q.tap('#accGo');
  await q.until(J(() => /isn’t answering|Can’t reach/.test(document.querySelector('#accError').textContent)), 'being told');
  check(true, 'and newcomers are told, instead of waiting');
  s.state.down = false;
  await button(p, 'Try again', '#histBody');
  await p.until(J(() => document.querySelector('.hist-room, .hist-chat')), 'the history again');
  check(await p.run(J(() => !!window.__jam.S.account)), 'nobody was signed out by it');
});

console.log(failed ? `\n${failed} failed, ${passed} passed` : `\nAll ${passed} checks passed`);
await chrome.stop();
await server.stop().catch(() => {});
await s.stop();
music.close();
process.exit(failed ? 1 : 0);
