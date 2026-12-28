// The words of an invitation. The page that an invite link brings has them in it already (server/invite.js), and the program
// writes the same ones once it's there (src/features/join), so nothing changes in front of anybody.
/** `r`: a room as strangers may see it. (A live server that's a version behind leaves some of it out.) */
export function inviteWords(r, guest = false) {
  const people = r.people == null ? '' : r.people ? `${r.people} ${r.people === 1 ? 'person is' : 'people are'} listening.` : 'Nobody’s here right now.';
  return {
    host: r.host ? `${r.host} invited you to` : 'You’re invited to',
    line: guest ? 'Add songs and vote. The music comes from the speaker there, not from your phone.'
      : [r.description, r.now ? `${r.now.playing ? 'Playing' : 'Paused on'} ${r.now.title}${r.now.author ? ` by ${r.now.author}` : ''}.` : 'No music yet.', people, r.play && 'You can play, pause and change songs there too.'].filter(Boolean).join(' '),
  };
}
/** What the big button says. Ten minutes before a party starts, it's an ordinary room. */
export const comingFirst = (plan, now) => !!plan && !plan.started && plan.at - now >= 10 * 60000;
export const inviteButton = (coming, guest) => (coming ? 'I’m coming' : guest ? 'Add songs' : 'Join');
