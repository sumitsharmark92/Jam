// How a room travels to the people in it.
//
// A room's lists are long (a hundred songs, fifty people), and most news changes one thing in them: a vote, a locked phone.
// So everything in a list gets a name made from what it says. A thing goes out once, under its name, and lists are sent as
// names. One vote in a room with 100 songs was 53 KB for every person in it; now it's 2 KB.
//
//   { slices: { queue: { queue: ['1f3k2m9x0aQ', …], … } }, things: { '1f3k2m9x0aQ': { id: 7, title: … } } }
//
// Whoever missed something notices by itself: a list names a thing they don't know. Then they ask for the whole room.
const LISTS = { queue: ['queue', 'auto', 'pending'], history: ['history'], people: ['users'] };
const MOST = 2000; // things a browser keeps in mind. All lists of the fullest room together are shorter

/** Packs a message for people who know the things in `known` (a set of names). `nameOf` makes a name from a text.
 *  `named` says which names each slice now holds. */
export function pack(message, nameOf, known = new Set()) {
  const slices = { ...message.slices }, things = {}, named = {};
  for (const [slice, lists] of Object.entries(LISTS)) {
    if (!slices[slice]) continue;
    const out = slices[slice] = { ...slices[slice] };
    named[slice] = [];
    for (const list of lists) {
      out[list] = out[list].map(thing => {
        const name = nameOf(JSON.stringify(thing));
        if (!known.has(name)) things[name] = thing;
        named[slice].push(name);
        return name;
      });
    }
  }
  return { message: { ...message, slices, things }, named };
}

/** Unpacks a message with the things in `known` (a Map, which learns the new ones). Messages that were never packed pass as
 *  they are. A slice that names something unknown is left out, and `whole` is false: ask for the room again. */
export function unpack(message, known) {
  for (const [name, thing] of Object.entries(message.things || {})) { known.delete(name); known.set(name, thing); }
  const slices = {};
  let whole = true;
  for (const [slice, data] of Object.entries(message.slices)) {
    const out = { ...data };
    let complete = true;
    for (const list of LISTS[slice] || []) {
      out[list] = data[list].map(name => {
        if (typeof name !== 'string') return name;
        const thing = known.get(name);
        if (!thing) { complete = false; return null; }
        known.delete(name); known.set(name, thing); // the ones in use stay longest
        return { ...thing };
      });
    }
    if (complete) slices[slice] = out; else whole = false;
  }
  while (known.size > MOST) known.delete(known.keys().next().value);
  return { slices, whole };
}
