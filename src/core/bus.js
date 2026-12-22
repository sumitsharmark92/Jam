// A tiny event bus. Features talk through named events instead of importing each other,
// so a feature folder can be added, replaced or removed without editing the others.
const handlers = new Map();

/** Listen for an event. Returns a function that stops listening. */
export function on(name, fn) {
  if (!handlers.has(name)) handlers.set(name, []);
  handlers.get(name).push(fn);
  return () => handlers.set(name, handlers.get(name).filter(f => f !== fn));
}

/** Tell every listener. One broken feature never stops the others; its error is still reported. */
export function emit(name, data) {
  for (const fn of handlers.get(name) || []) {
    try { fn(data); } catch (e) { setTimeout(() => { throw e; }); }
  }
}

/** Ask listeners to handle something; true if one of them did (returned true). */
export function request(name, data) {
  for (const fn of handlers.get(name) || []) if (fn(data) === true) return true;
  return false;
}
