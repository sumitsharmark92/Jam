// Tests only (JAM_FAKE_MUSIC=<base url>): a tiny catalogue of generated tones, so the whole app can be
// tested without the internet. Never used on a real site.
import { config } from '../config.js';
import { remember, recall } from './util.js';

const SONGS = [
  ['Slow Rain', 'Mira Vale', 24, 'Lo-Fi', 'Peaceful', '#4b6cb7'], ['Night Bus Home', 'Kavi Rao', 22, 'Electronic', 'Yearning', '#7a3fa0'],
  ['Marigold', 'The Terrace', 26, 'Pop', 'Upbeat', '#d98a1f'], ['Paper Kites', 'Anaya Sen', 20, 'Folk', 'Tender', '#3f8f6b'],
  ['Neon Autorickshaw', 'Delhi Static', 28, 'House', 'Energizing', '#c43d5c'], ['Chai at Four', 'Mira Vale', 21, 'Lo-Fi', 'Easygoing', '#a0663a'],
  ['Long Way Down', 'Harbour Lights', 25, 'Rock', 'Gritty', '#51606e'], ['Monsoon Math', 'Kavi Rao', 23, 'Electronic', 'Cool', '#2c7fa3'],
  ['Second Floor', 'The Terrace', 24, 'Pop', 'Romantic', '#b3476f'], ['Copper Wire', 'Delhi Static', 27, 'House', 'Fiery', '#c0562a'],
  ['Ferry Song', 'Harbour Lights', 22, 'Folk', 'Sentimental', '#347a7a'], ['Glass Garden', 'Anaya Sen', 26, 'Ambient', 'Peaceful', '#5f8a3c'],
];
const art = (c, i) => `${config.fakeMusic}/cover-${i}.svg?c=${encodeURIComponent(c)}`;
const songs = () => remember(SONGS.map(([title, author, duration, genre, mood, color], i) => ({
  src: 'audius', ref: `fake${i}`, type: 'audio', bg: true, title, author, duration, genre, mood, bpm: 100 + i,
  art: art(color, i), artBig: art(color, i), url: `${config.fakeMusic}/tone-${i}.mp3`, alt: [], page: 'https://audius.co',
})));
const stations = () => remember([['Radio Dhoom', 'Hindi, Mumbai'], ['Punjabi Adda', 'Punjabi, Ludhiana'], ['Madras Beats', 'Tamil, Chennai'], ['Lofi Harbour', 'English, India'], ['Retro 90 FM', 'Hindi, Delhi']].map(([title, author], i) => ({
  src: 'radio', ref: `fakefakefakefakefake-${i}`, type: 'audio', bg: true, live: true, duration: 0, title, author, art: '', artBig: '', url: `${config.fakeMusic}/radio.mp3?s=${i}`, alt: [], page: '', genre: 'bollywood', tags: ['bollywood'],
})));
const LONG = 'Neon Autorickshaw | Delhi Static feat. Kavi Rao, Mira Vale & The Terrace | Rooftop Session, Full Version in 4K'; // real video titles are like this
const videos = () => remember(['Kesariya', 'Tum Hi Ho', 'Pasoori', 'Levitating', LONG].map((title, i) => ({
  src: 'youtube', ref: `FAKEVIDEO0${i}`, videoId: `FAKEVIDEO0${i}`, type: 'youtube', bg: false, title: `${title} (Official Video)`, author: 'Test Channel', duration: 25 + i,
  art: `https://i.ytimg.com/vi/FAKEVIDEO0${i}/mqdefault.jpg`, artBig: '', url: `https://www.youtube.com/watch?v=FAKEVIDEO0${i}`, alt: [], page: '',
})));

const has = (list, q) => list.filter(t => `${t.title} ${t.author}`.toLowerCase().includes(q.toLowerCase())), match = (list, q) => { const hit = has(list, q); return hit.length ? hit : list; };
export async function search(q) {
  if (/^nothing/.test(q)) return { songs: [], radio: [], videos: [] };
  if (has(videos(), q).length && !has([...songs(), ...stations()], q).length) return { songs: [], radio: [], videos: has(videos(), q) }; // ("Pasoori": only YouTube has it)
  return { songs: match(songs(), q), radio: match(stations(), q).slice(0, 3), videos: match(videos(), q) };
}
export const allSongs = async () => songs();
export const allRadio = async () => stations();
export const allShorts = async (topic, page) => (/^nothing/.test(topic) ? [] : Array.from({ length: 12 }, (_, i) => `SHORT${page ? 'B' : 'A'}${String(i).padStart(5, '0')}`).map((ref, i) => ({ src: 'youtube', ref, title: `${topic} ${page ? 'more ' : ''}${i + 1}`, author: 'Test Channel', duration: 25.4 })));
export const allVideos = async () => videos();
export async function track(src, ref) { songs(); stations(); videos(); return recall(src, ref); }
export const similar = async item => songs().filter(s => s.ref !== item.ref);
