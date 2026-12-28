// Building blocks for saying exactly what somebody may send: which fields, what kind of value, how long, how many.
// messages.js uses them for everything that comes over a live connection, http.js for addresses and request bodies.
import * as z from 'zod/mini';

z.config({ jitless: true }); // no code made from text: this file also runs in the page (a jam without internet), whose rules allow none

export const object = z.object;                       // only the fields that are named get through; the rest is dropped
export const text = max => z.string().check(z.maxLength(max));
export const number = z.number();                     // a real one: never NaN, never Infinity
export const yesNo = z.boolean();
export const anything = z.unknown();                 // for what's looked at more closely elsewhere
export const oneOf = z.enum;
export const either = (...kinds) => z.union(kinds);
export const maybe = z.nullish;                       // may be missing or null
export const bytes = max => z.custom(x => Buffer.isBuffer(x) && x.byteLength <= max);
/** A list. How long it is gets checked first, so nobody can make the server read through half a million things. */
export const list = (kind, max) => z.pipe(z.custom(x => Array.isArray(x) && x.length <= max), z.array(kind));
/** Values under names that aren't known beforehand, like { phone: milliseconds }. */
export const table = (kind, max) => z.pipe(z.custom(x => !!x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length <= max), z.record(text(100), kind));
/** For something that isn't worth refusing the rest for, like a cover or one song of many: when it doesn't fit, it's left out. */
export const orNothing = kind => z.catch(z.nullish(kind), null);

/** Does this fit? { ok: true, data } with only the named fields, or { ok: false, where } with the field that didn't. */
export function check(shape, value) {
  const got = z.safeParse(shape, value);
  return got.success ? { ok: true, data: got.data } : { ok: false, where: got.error.issues[0]?.path.join('.') || '' };
}
