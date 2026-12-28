// Dates the way people say them, and how long until then.
const DAY = 24 * 3600 * 1000;
const dayOf = ms => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
export const clockTime = at => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
/** "Today, 8:00 pm", "Tomorrow, 8:00 pm", "Saturday 27 December, 8:00 pm" */
export function when(at, now = Date.now()) {
  const days = Math.round((dayOf(at) - dayOf(now)) / DAY);
  const day = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : new Date(at).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
  return `${day}, ${clockTime(at)}`;
}
/** The countdown in big parts: { big: '2', small: 'days', rest: '04:12:33' } far off, { big: '12:33' } close, { big: '7' } at the end. */
export function countdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000)), two = n => String(n).padStart(2, '0');
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (d) return { big: String(d), small: d === 1 ? 'day' : 'days', rest: `${two(h)}:${two(m)}:${two(sec)}` };
  if (h) return { big: `${h}:${two(m)}:${two(sec)}`, small: '', rest: '' };
  if (s > 10) return { big: `${m}:${two(sec)}`, small: '', rest: '' };
  return { big: String(s), small: '', rest: '', last: true };
}
/** "in 2 days", "in 3 h", "in 12 min" */
export function until(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 1) return 'in a moment';
  if (m < 60) return `in ${m} min`;
  if (m < 36 * 60) return `in ${Math.round(m / 60)} h`;
  return `in ${Math.round(m / 1440)} days`;
}
/** For somebody who's invited: "Today, 8:00 pm. It starts by itself in 3 h." */
export const starts = (at, now = Date.now()) => `${when(at)}. It starts by itself ${until(at - now)}.`;
/** The day in three parts, for a sign: weekday, date, month. */
export function dayParts(at) {
  const d = new Date(at), part = o => d.toLocaleDateString([], o);
  return [part({ weekday: 'short' }), String(d.getDate()), part({ month: 'short' })];
}
/** What fits in <input type="datetime-local">, in this device's time. */
export const forInput = ms => { const d = new Date(ms); return new Date(ms - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
/** A few likely times, so most people never touch the date field. */
export function suggestions(now = Date.now()) {
  const at = (days, h, m = 0) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d.getTime(); };
  const hour = Math.ceil((now + 3600 * 1000) / 900000) * 900000, day = new Date(now).getDay(), sat = (6 - day + 7) % 7;
  return [
    ['In an hour', hour],
    at(0, 21) - now > 1.5 * 3600 * 1000 && ['Tonight, 9 pm', at(0, 21)],
    ['Tomorrow, 8 pm', at(1, 20)],
    sat > 1 && ['Saturday, 8 pm', at(sat, 20)],
  ].filter(Boolean);
}
