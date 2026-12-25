// An experiment: does a video in another site's frame go on in a small window when the phone's Home button is pressed?
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { wait } from '../helpers.mjs';
import { adb, look, shell } from './phone.mjs';
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24', '-f', 'lavfi', '-i', 'sine=440', '-t', '120', '-c:v', 'libvpx', '-b:v', '400k', '-c:a', 'libopus', '/tmp/v.webm'], { stdio: 'inherit' });
const { readFileSync } = await import('node:fs'); const film = readFileSync('/tmp/v.webm'), said = [];
const serve = (port, page) => createServer((q, r) => {
  if (q.url.startsWith('/v.webm')) { const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ''), a = m ? +m[1] : 0, b = m && m[2] ? +m[2] : film.length - 1; r.writeHead(m ? 206 : 200, { 'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-length': b - a + 1, ...(m ? { 'content-range': `bytes ${a}-${b}/${film.length}` } : {}) }); return r.end(film.subarray(a, b + 1)); }
  if (q.url.startsWith('/say')) { said.push([Date.now(), decodeURIComponent(q.url.slice(5))]); return r.end(); }
  r.writeHead(200, { 'content-type': 'text/html', 'permissions-policy': 'picture-in-picture=*, fullscreen=*, autoplay=*' }); r.end(page);
}).listen(port);
serve(4400, `<!doctype html><meta name=viewport content="width=device-width"><body style="margin:0;background:#000"><div id=stage style="width:100vw;height:56vw"><iframe src="http://localhost:4403/" allow="autoplay; fullscreen; picture-in-picture" style="border:0;width:100%;height:100%"></iframe></div><button id=b style="width:100vw;height:60vw;font-size:40px">small window</button><script>
b.onclick=async()=>{frames[0].postMessage('play','*');await stage.requestFullscreen();fetch('/say?full')};document.addEventListener('visibilitychange',()=>fetch('/say?page '+document.visibilityState));document.addEventListener('fullscreenchange',()=>fetch('/say?fs '+!!document.fullscreenElement))</script>`);
serve(4403, `<!doctype html><body style="margin:0;background:#000"><video id=v src=/v.webm playsinline style="width:100%;height:100%"></video><script>onmessage=()=>v.play().then(()=>fetch('/say?play'),e=>fetch('/say?'+e.name));setInterval(()=>fetch('/say?t='+v.currentTime.toFixed(1)+(v.paused?' paused ':' playing ')+document.visibilityState),1000)</script>`);
for (const p of [4400, 4403]) await adb('reverse', `tcp:${p}`, `tcp:${p}`);
await shell('svc power stayon true; input keyevent MENU; echo "chrome --disable-fre --no-first-run --no-default-browser-check" > /data/local/tmp/chrome-command-line; chmod 644 /data/local/tmp/chrome-command-line; am set-debug-app --persistent com.android.chrome');
await shell('am start -a android.intent.action.VIEW -d http://localhost:4400/ com.android.chrome'); await wait(15000);
const b = (await look()).find(n => /small window/i.test(n.text)); console.log('button', JSON.stringify(b?.box ?? b));
const [w, h] = (await shell('wm size')).match(/(\d+)x(\d+)/).slice(1).map(Number); await shell(`input tap ${w / 2} ${Math.round(b?.box ? (b.box[1] + b.box[3]) / 2 : h * 0.55)}`); await wait(6000);
console.log('before Home:', said.slice(-4).map(x => x[1]).join(' | ')); await shell('input keyevent HOME'); const at = Date.now(); await wait(9000);
console.log('after Home:', said.filter(x => x[0] > at).map(x => x[1]).join(' | ')); console.log('window:', (await shell('dumpsys activity activities')).split('\n').filter(l => /pinned|mLastPipActivity|isInPictureInPicture=true/i.test(l)).slice(0, 5).map(s => s.trim()).join(' ; ') || 'none');
process.exit(0);
