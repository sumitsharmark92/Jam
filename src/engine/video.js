// Things with a picture: YouTube's own player, and direct video links.
// YouTube's rules: its player stays visible and uncovered, keeps its own click-to-pause, and stops when
// the screen is off. OneMeet follows them, so clicks on the video are treated as play and pause here.
import { el } from '../ui/dom.js';
import { sourceFor } from './prefetch.js';

const handlers = { pause: () => {}, play: () => {}, error: () => {}, duration: () => {}, blocked: () => {}, change: () => {}, starting: () => {} };
export const onVideo = (name, fn) => { handlers[name] = fn; };

// ---------- YouTube ----------
let yt = null, apiReady = null, playerReady = null;
let item = null, want = false, quietUntil = 0, startTimer = null, nudgeTimer = null, vol = 100, muted = false;
const quiet = ms => { quietUntil = performance.now() + ms; }; // state changes we caused ourselves
const state = () => yt?.getPlayerState?.() ?? -1;

export function loadApi() {
  apiReady = apiReady || new Promise((ok, no) => {
    if (window.YT?.Player) return ok();
    window.onYouTubeIframeAPIReady = ok;
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { apiReady = null; s.remove(); no(new Error('YouTube didn’t load')); };
    document.head.append(s);
  });
  return apiReady;
}
const ERRORS = { 2: 'That YouTube link isn’t valid.', 5: 'This video can’t play in this browser.', 100: 'That video is private or was removed.', 101: 'YouTube won’t play this video here. Its owner may not allow other sites.', 150: 'YouTube won’t play this video here. Its owner may not allow other sites.', 153: 'YouTube couldn’t tell which site is asking. Turn off any extension that hides it, then try again.' };
function ensurePlayer() {
  playerReady = playerReady || loadApi().then(() => new Promise(ok => {
    yt = new window.YT.Player('ytPlayer', {
      width: '100%', height: '100%',
      playerVars: { controls: 0, disablekb: 1, rel: 0, playsinline: 1, iv_load_policy: 3, fs: 0, origin: location.origin },
      events: {
        onReady: () => { yt.getIframe?.().setAttribute('title', 'YouTube video'); ok(yt); },
        onStateChange: ({ data }) => {
          handlers.change();
          if (!item) return;
          if (data === 1) { clearTimeout(startTimer); const d = yt.getDuration?.(); if (d > 1) handlers.duration(item, d); }
          if (performance.now() < quietUntil) return;
          if (data === 2 && want && !document.hidden) { want = false; handlers.pause(); }  // someone clicked the video
          if (data === 3 && !want) handlers.starting();                                     // clicked again: it loads for a moment first
          if (data === 1 && !want) { want = true; handlers.play(); }
        },
        onError: ({ data }) => handlers.error(item, ERRORS[data] || 'YouTube couldn’t play this video.', `youtube ${data}`),
      },
    });
  })).catch(e => { playerReady = null; throw e; });
  return playerReady;
}
export const youtubeDeck = {
  kind: 'youtube', fine: false,
  get item() { return item; },
  async load(next, at = 0, play = false) {
    item = next;
    want = play;
    quiet(2500);
    try { await ensurePlayer(); } catch { return handlers.error(next, 'YouTube didn’t load. Check your connection.', 'youtube blocked'); }
    if (item !== next) return;
    quiet(2500);
    if (play) { yt.loadVideoById({ videoId: next.videoId, startSeconds: at }); this.expectStart(); } else yt.cueVideoById({ videoId: next.videoId, startSeconds: at });
    yt.setVolume(vol);
    if (muted) yt.mute(); else yt.unMute();
  },
  /** If nothing has started after a few seconds, the browser wants a tap first. */
  expectStart() { clearTimeout(startTimer); startTimer = setTimeout(() => { if (want && ![1, 3].includes(state())) handlers.blocked(); }, 4000); },
  play() { want = true; quiet(1200); yt?.playVideo?.(); this.expectStart(); },
  pause() { want = false; clearTimeout(startTimer); if (state() === 2) return; quiet(1200); yt?.pauseVideo?.(); }, // (a second click may come right after the first)
  seek(t) { quiet(1200); yt?.seekTo?.(t, true); },
  time() { return yt?.getCurrentTime?.() || 0; },
  duration() { return yt?.getDuration?.() || 0; },
  playing() { return [1, 3].includes(state()); },
  waiting() { return state() === 3; },
  loaded() { return [1, 2, 3, 5].includes(state()); },
  /** Same video, from scratch (see the ordinary player's). */
  reload(at, play = true) { if (item && yt) return this.load(item, at, play); },
  /** Closes a small gap by playing a little fast or slow for a moment. Smoother than jumping. */
  nudge(diff) {
    if (nudgeTimer || !yt?.setPlaybackRate) return;
    yt.setPlaybackRate(diff > 0 ? 0.75 : 1.25);
    nudgeTimer = setTimeout(() => { nudgeTimer = null; yt.setPlaybackRate(1); }, Math.abs(diff) * 4000);
  },
  nudging() { return !!nudgeTimer; },
  rate() {},
  volume(v) { vol = Math.round(v * 100); yt?.setVolume?.(vol); },
  mute(m) { muted = m; if (m) yt?.mute?.(); else yt?.unMute?.(); },
  stop() { item = null; want = false; clearTimeout(startTimer); clearTimeout(nudgeTimer); nudgeTimer = null; try { yt?.stopVideo?.(); } catch { /* not ready */ } },
};
export const warmYouTube = () => loadApi().catch(() => {});

// ---------- direct video links ----------
// It's only in the page while it's shown (features/stage): a video element in the page, even an empty and hidden one, makes Chrome
// wake the whole page for every picture of whatever moves, 60 times a second.
export const fileVideo = el('video'), v = fileVideo;
v.id = 'fileVideo'; v.playsInline = true;
let vItem = null, vWant = false;
export const videoDeck = {
  kind: 'video', fine: true,
  get item() { return vItem; },
  load(next, at = 0, play = false) {
    vItem = next; vWant = play;
    v.src = sourceFor(next);
    v.playbackRate = 1;
    if (at > 0.05) v.addEventListener('loadedmetadata', () => { v.currentTime = at; }, { once: true });
    if (play) this.play(); else v.load();
    return true;
  },
  play() { vWant = true; v.play().catch(e => { if (e.name === 'NotAllowedError') { vWant = false; handlers.blocked(); } }); },
  pause() { vWant = false; v.pause(); },
  reload(at, play = true) { if (vItem) return this.load(vItem, at, play); },
  seek(t) { try { v.currentTime = t; } catch { /* not seekable */ } },
  time() { return v.currentTime || 0; },
  duration() { return Number.isFinite(v.duration) ? v.duration : 0; },
  playing() { return !v.paused && !v.ended; },
  waiting() { return !v.paused && v.readyState < 3; },
  loaded() { return v.readyState >= 2; },
  has(t) { const b = v.buffered; for (let i = 0; i < b.length; i++) if (b.start(i) <= t && b.end(i) >= Math.min(t + 0.5, this.duration() || Infinity)) return true; return false; },
  rate(r) { if (Math.abs(v.playbackRate - r) > 0.0005) v.playbackRate = r; },
  volume(x) { v.volume = x; },
  mute(m) { v.muted = m; },
  stop() { vItem = null; vWant = false; v.pause(); v.removeAttribute('src'); v.load(); },
};
v.addEventListener('durationchange', () => { if (vItem && Number.isFinite(v.duration) && v.duration > 0) handlers.duration(vItem, v.duration); });
v.addEventListener('error', () => { if (vItem && v.getAttribute('src')) handlers.error(vItem, 'That link isn’t a video or audio file this browser can play.'); });
for (const e of ['play', 'pause', 'loadedmetadata', 'waiting', 'playing']) v.addEventListener(e, () => handlers.change());
v.addEventListener('pause', () => { if (vWant && !v.ended && !document.hidden) { vWant = false; handlers.pause(); } });
