// Safe wrappers around localStorage / sessionStorage (they throw in some private modes).
const wrap = backend => ({
  get(k) { try { return backend().getItem(k); } catch { return null; } },
  set(k, v) { try { backend().setItem(k, v); } catch { /* private mode */ } },
  del(k) { try { backend().removeItem(k); } catch { /* private mode */ } },
  json(k, fallback) { try { return JSON.parse(backend().getItem(k)) ?? fallback; } catch { return fallback; } },
});
export const store = wrap(() => localStorage);
export const session = wrap(() => sessionStorage);

/** A random id for this browser, kept forever: lets the server recognise you after a refresh. */
export const clientId = store.get('jam:cid') || (() => {
  const id = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);
  store.set('jam:cid', id);
  return id;
})();

/** Rooms you've been in, newest first (shown on the home page). */
export function rememberRoom(code, name) {
  const list = store.json('jam:recent', []).filter(r => r.code !== code);
  list.unshift({ code, name, at: Date.now() });
  store.set('jam:recent', JSON.stringify(list.slice(0, 6)));
}
export const setRecentRooms = list => store.set('jam:recent', JSON.stringify(list.slice(0, 6)));
export const recentRooms = () => store.json('jam:recent', []).filter(r => Date.now() - r.at < 30 * 86400000);
