// A jam without internet: loaded only when someone asks for one, and kept on the phone by the service worker.
// Gives the app a "line" that looks like its connection to the server (see core/socket.js, attachLine).
import { decodeQR } from 'qr/decode.js';
import { connect } from './hub.js';
import { answer, invite, unwrap, wrap } from './link.js';

const copy = x => (typeof structuredClone === 'function' ? structuredClone(x) : JSON.parse(JSON.stringify(x)));
const isFn = x => typeof x === 'function';
const split = args => (isFn(args.at(-1)) ? [args.slice(0, -1), args.at(-1)] : [args, null]);

/** The host's own line: straight into the server that runs in this page. */
export function hostLine(tell) {
  const me = connect((event, args) => setTimeout(() => tell(event, ...args)));
  const friends = new Set();
  return {
    id: me.id, connected: true, host: true,
    emit(event, args) { const [a, cb] = split(args); const x = copy(a); setTimeout(() => me.receive(event, x, cb && (r => setTimeout(() => cb(...r))))); },
    /** A friend's phone has been scanned in: their messages go to the server here, and its news to them. */
    add(pc, ch, gone) {
      const push = m => { if (ch.readyState === 'open') try { ch.send(wrap(m)); } catch { /* it's closing */ } };
      const them = connect((event, args) => push({ e: event, a: args }));
      push({ id: them.id });
      const end = () => { if (!friends.delete(end)) return; them.close(); pc.close(); gone(); };
      friends.add(end);
      ch.onmessage = ({ data }) => { let m; try { m = unwrap(data); } catch { return; } if (typeof m.e === 'string' && Array.isArray(m.a)) them.receive(m.e, m.a, m.n ? r => push({ n: m.n, a: r }) : null); };
      ch.onclose = end;
      pc.addEventListener('connectionstatechange', () => { if (pc.connectionState === 'failed') end(); });
    },
    close() { me.close(); for (const end of [...friends]) end(); this.connected = false; },
  };
}
/** A friend's line: every message goes over the hotspot to the host's phone. */
export function guestLine(pc, ch, tell) {
  const waiting = new Map();
  let n = 0;
  return new Promise((ok, no) => {
    const line = {
      id: '', connected: true, host: false,
      emit(event, args) {
        const [a, cb] = split(args), m = { e: event, a };
        if (cb) { m.n = ++n; waiting.set(n, cb); }
        if (ch.readyState === 'open') try { ch.send(wrap(m)); } catch { /* it's closing */ }
      },
      close() { line.connected = false; ch.close(); pc.close(); },
    };
    const end = () => { if (!line.connected) return; line.connected = false; pc.close(); tell('disconnect', 'offline jam over'); };
    ch.onmessage = ({ data }) => {
      const m = unwrap(data);
      if (m.id) { line.id = m.id; return ok(line); }
      if (m.n) { const cb = waiting.get(m.n); waiting.delete(m.n); return cb?.(...m.a); }
      tell(m.e, ...m.a);
    };
    ch.onclose = end;
    pc.addEventListener('connectionstatechange', () => { if (pc.connectionState === 'failed') end(); });
    setTimeout(() => no(new Error('No answer from your friend’s phone.')), 8000);
  });
}

/** Watches a camera picture until it finds a code that `wanted` accepts. Returns a function that stops it. */
export function scan(video, wanted) {
  let on = true;
  const canvas = document.createElement('canvas'), x = canvas.getContext('2d', { willReadFrequently: true });
  let native = null;
  if ('BarcodeDetector' in window) window.BarcodeDetector.getSupportedFormats().then(f => { if (f.includes('qr_code')) native = new window.BarcodeDetector({ formats: ['qr_code'] }); }).catch(() => {});
  const look = async () => {
    if (!on) return;
    let text = '';
    if (video.videoWidth) {
      try { if (native) text = (await native.detect(video))[0]?.rawValue || ''; } catch { native = null; }
      if (!text) {
        const k = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
        canvas.width = Math.round(video.videoWidth * k); canvas.height = Math.round(video.videoHeight * k);
        x.drawImage(video, 0, 0, canvas.width, canvas.height);
        try { text = decodeQR(x.getImageData(0, 0, canvas.width, canvas.height)); } catch { /* nothing readable in this picture */ }
      }
    }
    if (on && text && wanted(text)) { on = false; return; }
    setTimeout(look, 90);
  };
  look();
  return () => { on = false; };
}
window.JamOffline = { hostLine, guestLine, invite, answer, scan };
