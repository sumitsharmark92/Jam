// A title is as large as its place allows, whatever song it is. A short one stands on one line, a longer one takes a second,
// and only then it gets smaller. --title in the stylesheet is the largest size, --lines how many lines there may be.
// One that's too long even then ends in dots, and its lines stand further apart, so that nothing of the next one looks in below.
const ONE = [1, 0.92, 0.84, 0.76], MORE = [0.84, 0.76, 0.68, 0.6, 0.52];
export function fitTitle(h1) {
  const room = h1.parentElement.clientWidth;
  if (!room) return;
  const css = getComputedStyle(h1), max = parseFloat(css.getPropertyValue('--title')) || 38, { style } = h1;
  const set = k => { style.fontSize = `${Math.round(max * k * 10) / 10}px`; };
  style.lineHeight = style.paddingBottom = '';
  style.whiteSpace = 'nowrap'; style.width = 'max-content'; style.display = 'block';
  const fits = ONE.some(k => { set(k); return h1.offsetWidth <= room; });
  style.whiteSpace = style.width = style.display = '';
  if (fits || css.getPropertyValue('--lines').trim() === '1') return;
  for (const k of MORE) { set(k); if (h1.scrollHeight <= h1.clientHeight + 3) return; }
  style.lineHeight = '1.2'; style.paddingBottom = '0';
}
