// Whose phone it is, in words: "Priya’s phone", "Priya’s and Kabir’s phones", "Priya’s phone and 3 more". The live server says it
// when a song is skipped because it isn't there, and everybody's screen while one of the phones has to do without it.

const of = name => `${String(name || '').trim() || 'A friend'}’s`;
export const phonesOf = names => (names.length === 2 ? `${of(names[0])} and ${of(names[1])} phones` : `${of(names[0])} phone${names.length > 2 ? ` and ${names.length - 1} more` : ''}`);
/** "… doesn’t have this song", "… don’t have this song". */
export const lacks = names => (names.length > 1 ? 'don’t have' : 'doesn’t have');
