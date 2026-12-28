/** "Good evening, Sumit". Home's greeting, and the first picture's, before the program is here (src/early.js). */
export const hello = (name, h = new Date().getHours()) => `Good ${h < 5 || h >= 17 ? 'evening' : h < 12 ? 'morning' : 'afternoon'}, ${name}`;
