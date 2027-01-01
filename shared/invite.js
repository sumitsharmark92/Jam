// The words of an invitation. The page that an invite link brings has them in it already (server/invite.js), and the program
// writes the same ones once it's there (src/features/join), so nothing changes in front of anybody.
// And the song an invite link can carry: /r/CODE?song=audius.D7KyD. Whoever comes to a room where nothing is on hears that one.
// (With a dot, because messengers end a link at other signs.) Never somebody's own file: that's only on their phone.
const SONG = /^(audius|radio|youtube|jamendo)\.([\w-]{1,60})$/;
export const songOf = text => { const [, src, ref] = SONG.exec(text || '') || []; return src ? { src, ref } : null; };
export const songWord = t => (t && !t.hidden && songOf(`${t.src}.${t.ref}`) ? `${t.src}.${t.ref}` : '');

/** `r`: a room as strangers may see it. (A live server that's a version behind leaves some of it out.) */
export function inviteWords(r, guest = false) {
  const people = r.people == null ? '' : r.people ? `${r.people} ${r.people === 1 ? 'person is' : 'people are'} listening.` : 'Nobody’s here right now.';
  return {
    host: r.host ? `${r.host} invited you to` : 'You’re invited to',
    line: guest ? 'Add songs and vote. The music comes from the speaker there, not from your phone.'
      : [r.description, r.now ? `${r.now.playing ? 'Playing' : 'Paused on'} ${r.now.title}${r.now.author ? ` by ${r.now.author}` : ''}.` : 'No music yet.', people, r.play && 'You can play, pause and change songs there too.'].filter(Boolean).join(' '),
  };
}
/** The line under the name. The first time somebody joins a room it's what becomes of their name, their voice and their screen. */
export const TRUST = 'Your name stays in this room. Voice and screen go phone to phone. Nothing is sold.';
export const quietLine = told => (told ? 'Any name. Nothing to remember.' : TRUST);
/** What the big button says. Ten minutes before a party starts, it's an ordinary room. */
export const comingFirst = (plan, now) => !!plan && !plan.started && plan.at - now >= 10 * 60000;
export const inviteButton = (coming, guest) => (coming ? 'I’m coming' : guest ? 'Add songs' : 'Join');
