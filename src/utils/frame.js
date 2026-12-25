/**
 * Does something just before the next picture, once, however often it's asked for.
 * For whatever measures the page: a message from the server changes many places at once, and measuring in between makes
 * the browser work everything out again each time, which can take so long that a song starts late.
 */
export const nextFrame = fn => { let asked = 0; return () => { asked ||= requestAnimationFrame(() => { asked = 0; fn(); }); }; };
/** Does something once the next picture is on the screen and the page has nothing left to work on. At once if nobody is looking. */
export const afterPicture = fn => {
  if (document.hidden) return fn();
  let done = false;
  const go = () => { if (!done) { done = true; fn(); } };
  requestAnimationFrame(() => setTimeout(go));
  setTimeout(go, 400); // a window behind others may never draw
};
