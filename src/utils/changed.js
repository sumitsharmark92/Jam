// Skips re-drawing a list when its data hasn't changed (keeps open menus and focus in place).
let sigs = {};
export function changed(key, value) {
  const s = JSON.stringify(value);
  if (sigs[key] === s) return false;
  sigs[key] = s;
  return true;
}
export const resetChanged = () => { sigs = {}; };
