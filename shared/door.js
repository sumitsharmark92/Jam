// The site's first address: somebody new gets the homepage there (src/welcome), everybody else the app. Who that is, is said in
// server/http.js, in vercel.json and in src/welcome/door.js. This is the part they share.

/** Browsers that want a tap on each page before it may sound: Safari, Firefox, and every one on an iPhone. Whoever pressed Start on
 *  the homepage would come into a silent room there. So they get the app at once: it begins with the same first screen. (In Chrome,
 *  and everything built like it, a tap counts for the next page of the same site too.) */
export const TAPS_AGAIN = /iPhone|iPad|iPod|Firefox|Macintosh.*Version/;
