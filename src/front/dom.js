export const $ = (s, from = document) => from.querySelector(s);
export const $$ = (s, from = document) => [...from.querySelectorAll(s)];
/** Gives the styles a number, but only when it has changed enough to be seen. */
export function put(el, name, v) {
  if (el[name] === v || Math.abs((el[name] ?? NaN) - v) < (v === 0 || v === 1 ? 0 : 0.004)) return;
  el[name] = v;
  el.style.setProperty(name, v.toFixed(3));
}
