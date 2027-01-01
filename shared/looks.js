// The eight looks people can have: a figure in front of their own light. A choice travels as the heart of its colour ('💜'), which
// every version of the server and the database accepts. Whoever hasn't chosen gets one by who they are, so it's the same on
// everybody's screen, and on the invitation, where the server says only the hearts and not the people.
export const HEARTS = ['💗', '💚', '❤️', '🧡', '💜', '💙', '🤍', '🩵'];
const pick = str => { let h = 17; for (const c of String(str)) h = (h * 37 + c.codePointAt(0)) % 65521; return h % HEARTS.length; };
/** Which of the eight somebody is, 0 to 7. */
export const lookOf = u => { const n = HEARTS.indexOf(u?.face); return n >= 0 ? n : pick(u?.face || u?.pid || u?.name || ''); };
/** For somebody who never picked a light: the one they have if nobody in the room stands in it, or else the next that's free.
 *  `taken`: the hearts that are there already. */
export const freeLight = (own, taken) => { const n = lookOf({ face: own }); return HEARTS.map((_, i) => HEARTS[(n + i) % HEARTS.length]).find(h => !taken.includes(h)) || HEARTS[n]; };
/** A friend's picture on the first screen, by the light they stand in. Nobody there looks like you: if they would, it's somebody else
 *  in the same light. `you`: your own figure, 1 to 8. */
export const friendOf = (light, you) => `/stage/${light === you ? 'also' : 'who'}-${light}.webp`;
