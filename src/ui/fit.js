// A title is as large as its place allows, whatever song it is: its letters get narrower first, then smaller, and only a
// really long one takes a second line. --title in the stylesheet is the largest size, --lines how many lines there may be.
const STEPS = [[1, 108], [0.97, 98], [0.95, 90], [0.9, 84], [0.82, 80], [0.74, 78]];
export function fitTitle(h1) {
  const room = h1.parentElement.clientWidth;
  if (!room) return;
  const css = getComputedStyle(h1), max = parseFloat(css.getPropertyValue('--title')) || 38, { style } = h1;
  const set = (k, wide) => { style.fontSize = `${Math.round(max * k * 10) / 10}px`; style.fontStretch = `${wide}%`; };
  style.whiteSpace = 'nowrap'; style.width = 'max-content'; style.display = 'block';
  const fits = STEPS.some(([k, wide]) => { set(k, wide); return h1.offsetWidth <= room; });
  style.whiteSpace = style.width = style.display = '';
  if (fits || css.getPropertyValue('--lines').trim() === '1') return;
  for (const k of [0.8, 0.7, 0.62]) { set(k, 86); if (h1.scrollHeight <= h1.clientHeight + 3) return; }
}
