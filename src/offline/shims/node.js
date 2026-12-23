// Stand-ins for what only exists on a real server: files, storage and shared turns between server copies.
export const readFileSync = () => { throw new Error('no files here'); };
export const writeFileSync = readFileSync;
/** With one copy of the room there's never anyone to take turns with. */
export class AsyncLocalStorage { getStore() { return undefined; } run(_store, fn) { return fn(); } }
export default class NoRedis {}
