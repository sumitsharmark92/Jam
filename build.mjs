// Builds the website into dist/.
//   node build.mjs          one build (what Vercel runs on every push)
//   node build.mjs --watch  rebuild on every save and run the local server (npm run dev)
//
// What it does:
//   1. copies public/ as-is (icons, fonts, images, manifest, offline page)
//   2. assembles src/index.html, replacing <!-- @include features/x/y.html --> with that file
//   3. bundles src/main.js and every feature it imports into one fingerprinted app.<hash>.js,
//      and all their CSS into app.<hash>.css (in import order); src/early.js, which runs before the first picture, stays by itself
//   4. bundles the jam without internet (src/offline: the server's room code, for a phone) into offline.<hash>.js
//   5. adds the Socket.IO client, then writes the service worker with the new file names
// A missing include or a broken import stops the build, so a mistake never reaches the live site.
import { context } from 'esbuild';
import { encode } from 'uqr';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, watch, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { config } from './server/config.js'; // (which refuses a secret key where a public one belongs)

const SRC = 'src', PUBLIC = 'public', OUT = 'dist';
// Where the live server is, when it isn't this same site (see DEPLOY.md), and who runs the site (for the privacy page).
const LIVE_URL = (process.env.LIVE_URL || '').replace(/\/+$/, ''), OWNER = process.env.SITE_OWNER || '', CONTACT = process.env.SITE_CONTACT || '';
if (LIVE_URL && !/^https?:\/\/[\w.:-]+$/.test(LIVE_URL)) throw new Error('LIVE_URL should look like https://live.example.com');
// Where accounts live (Supabase). Both values are public; see supabase/README.md.
// The site's own address, for link previews and search engines. Vercel says it by itself.
const SITE = (process.env.SITE_ORIGIN || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '')).replace(/\/+$/, '');
const ACCOUNTS = config.supabaseUrl && config.supabaseKey ? `${config.supabaseUrl} ${config.supabaseKey}` : '';
const text = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const WATCH = process.argv.includes('--watch');
const hash = buf => createHash('sha256').update(buf).digest('hex').slice(0, 10);

/** Replaces <!-- @include path --> with the file (paths are relative to src/), keeping indentation. */
function assemble(file, seen = []) {
  if (seen.includes(file)) throw new Error(`@include loop: ${[...seen, file].join(' → ')}`);
  const html = readFileSync(path.join(SRC, file), 'utf8');
  return html.replace(/^([ \t]*)<!--\s*@include\s+([\w./-]+)\s*-->[ \t]*$/gm, (_, indent, inc) => {
    if (!existsSync(path.join(SRC, inc))) throw new Error(`${file}: can't find ${inc} (from <!-- @include ${inc} -->)`);
    return assemble(inc, [...seen, file]).trimEnd().split('\n').map(l => (l ? indent + l : l)).join('\n');
  });
}

/** Warns about feature folders that exist but aren't listed in features/registry.js. */
function checkRegistry() {
  const registry = readFileSync(path.join(SRC, 'features/registry.js'), 'utf8');
  for (const dir of readdirSync(path.join(SRC, 'features'))) {
    if (dir.startsWith('_') || !statSync(path.join(SRC, 'features', dir)).isDirectory()) continue;
    if (!registry.includes(`'./${dir}/index.js'`)) console.warn(`! src/features/${dir}/ isn't in features/registry.js, so it won't load.`);
  }
}

/** The jam without internet: the live server's own room code (server/rooms), with stand-ins for what only a server has. */
const STANDINS = { 'node:crypto': 'crypto', 'node:async_hooks': 'node', 'node:fs': 'node', ioredis: 'node', 'server/config.js': 'config', 'server/log.js': 'log', 'server/accounts.js': 'accounts', 'server/visitors.js': 'visitors', 'server/saving.js': 'accounts', 'server/sources/index.js': 'sources', 'server/sources/radio.js': 'sources' };
const offline = await context({
  entryPoints: { offline: `${SRC}/offline/main.js` },
  bundle: true, minify: true, format: 'iife', target: ['es2020'], outdir: `${OUT}/assets`, entryNames: '[name].[hash]', write: false, logLevel: 'silent',
  define: { __VERSION__: JSON.stringify(version) },
  inject: [`${SRC}/offline/shims/buffer.js`],
  plugins: [{
    name: 'standins',
    setup(build) {
      const shim = name => ({ path: path.resolve(SRC, 'offline/shims', `${name}.js`) });
      build.onResolve({ filter: /^(node:|ioredis$)/ }, a => STANDINS[a.path] && shim(STANDINS[a.path]));
      build.onResolve({ filter: /\.js$/ }, a => { const to = path.relative('.', path.resolve(a.resolveDir, a.path)).split(path.sep).join('/'); return STANDINS[to] && !a.importer.includes('shims') ? shim(STANDINS[to]) : undefined; });
    },
  }],
});
let offlineFile = '';

const esbuild = await context({
  entryPoints: { app: `${SRC}/main.js`, early: `${SRC}/early.js`, welcome: `${SRC}/welcome/main.js`, door: `${SRC}/welcome/door.js` },
  bundle: true,
  minify: true,
  sourcemap: 'linked',
  define: { __VERSION__: JSON.stringify(version) }, // the server says hello with its own; a mismatch offers a refresh
  format: 'iife',
  target: ['es2020'],
  outdir: `${OUT}/assets`,
  entryNames: '[name].[hash]',
  metafile: true,
  write: false,
  external: ['/fonts/*', '/icons/*', '/stage/*'], // url(/fonts/...) in CSS points at files served from public/
  logLevel: 'silent',
});

async function buildOnce() {
  const started = Date.now();
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(`${OUT}/assets`, { recursive: true });
  cpSync(PUBLIC, OUT, { recursive: true });

  const [result, extra] = await Promise.all([esbuild.rebuild(), offline.rebuild()]);
  const assets = {};
  for (const f of extra.outputFiles) { writeFileSync(f.path, f.contents); offlineFile = `/assets/${path.basename(f.path)}`; }
  for (const f of result.outputFiles) {
    writeFileSync(f.path, f.contents);
    const name = path.basename(f.path);
    const made = /^(app|early|welcome|door)\.\w+\.(js|css)$/.exec(name);
    if (made) assets[`${made[1]}.${made[2]}`] = `/assets/${name}`;
  }
  const io = readFileSync('node_modules/socket.io/client-dist/socket.io.min.js', 'utf8').replace(/\n\/\/# sourceMappingURL=.*$/m, '');
  assets['socket.io.js'] = `/assets/socket.io.${hash(io)}.js`;
  writeFileSync(path.join(OUT, assets['socket.io.js']), io);

  // The two pages of the site: the homepage (src/welcome), for whoever is new, and the app itself. Which of them / is: server/http.js
  const soonAt = [LIVE_URL && `<link rel="preconnect" href="${LIVE_URL}">`, ACCOUNTS && `<link rel="preconnect" href="${ACCOUNTS.split(' ')[0]}" crossorigin>`].filter(Boolean);
  const { size: dots, data } = encode(`${SITE || 'http://localhost:3000'}/`, { ecc: 'M', border: 0 }); // a code that really opens OneMeet, on the phone that "starts the jam"
  const page = file => assemble(file)
    .replace(/@asset:([\w.]+)/g, (m, name) => {
      if (!assets[name]) throw new Error(`${file} asks for @asset:${name}, which the build doesn't make`);
      return assets[name];
    })
    .replaceAll('@site/', `${SITE}/`)
    .replace('<meta name="jam-offline" content="">', `<meta name="jam-offline" content="${offlineFile}">`)
    .replace('<meta name="jam-live-url" content="">', `<meta name="jam-live-url" content="${LIVE_URL}">`)
    .replace('<meta name="jam-accounts" content="">', `<meta name="jam-accounts" content="${text(ACCOUNTS)}">`)
    .replace('<link rel="manifest"', m => [...soonAt, m].join('\n  '))
    .replace('@qrbox', `0 0 ${dots} ${dots}`).replace('@qr', data.map((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : '')).join('')).join(''));
  const html = page('index.html');
  writeFileSync(`${OUT}/jam.html`, html);
  writeFileSync(`${OUT}/welcome.html`, page('welcome/welcome.html')
    .replace('<meta name="jam-next" content="">', `<meta name="jam-next" content="${['/jam', assets['early.js'], assets['app.js'], assets['app.css'], assets['socket.io.js']].join(' ')}">`));
  if (SITE) {
    writeFileSync(`${OUT}/sitemap.xml`, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['', 'app', 'privacy', 'terms', 'contact'].map(p => `  <url><loc>${SITE}/${p}</loc></url>\n`).join('')}</urlset>\n`);
    writeFileSync(`${OUT}/robots.txt`, `${readFileSync(`${OUT}/robots.txt`, 'utf8').trim()}\nSitemap: ${SITE}/sitemap.xml\n`);
  }
  if (OWNER) for (const page of ['privacy.html', 'terms.html']) {
    const who = `${text(OWNER)}${CONTACT ? ` (${text(CONTACT)})` : ''}`;
    writeFileSync(`${OUT}/${page}`, readFileSync(`${OUT}/${page}`, 'utf8').replace(/<b data-owner="([^"]*)">[^<]*<\/b>/g, (_, line) => line.replace('@', who)));
  }

  // Service worker: caches the app shell so it opens instantly and works offline.
  const shell = ['/jam', assets['early.js'], assets['app.js'], assets['app.css'], assets['socket.io.js'], '/fonts/fraunces-560.woff2', '/fonts/geist.woff2', ...['who', 'me', 'round', 'round-me'].flatMap(kind => Array.from({ length: 8 }, (_, i) => `/stage/${kind}-${i + 1}.webp`)), '/stage/wash.webp', '/stage/grain.webp', '/stage/sleeve.webp', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon.svg', '/icons/mark.webp', '/icons/word.svg', '/offline.html', '/pages.css', offlineFile, '/ear.js', '/chirp.mp3'];
  const sw = readFileSync(`${SRC}/sw.js`, 'utf8').replace('__VERSION__', hash(JSON.stringify(shell) + html)).replace('__SHELL__', JSON.stringify(shell));
  writeFileSync(`${OUT}/sw.js`, sw);

  checkRegistry();
  const kb = n => `${Math.round(n / 1024)} KB`;
  const size = f => statSync(path.join(OUT, f)).size;
  console.log(`Built dist/ in ${Date.now() - started} ms: ${assets['app.js']} (${kb(size(assets['app.js']))}), ${assets['app.css']} (${kb(size(assets['app.css']))})`);
}

function explain(e) {
  const msg = e.errors?.length ? e.errors.map(x => `${x.location ? `${x.location.file}:${x.location.line}: ` : ''}${x.text}`).join('\n') : e.message;
  console.error(`✗ Build failed:\n${msg}`);
}

if (!WATCH) {
  try { await buildOnce(); } catch (e) { explain(e); process.exitCode = 1; }
  await Promise.all([esbuild.dispose(), offline.dispose()]);
} else {
  try { await buildOnce(); } catch (e) { explain(e); }
  // Rebuild on every save in src/ or public/.
  let timer;
  const rebuild = () => { clearTimeout(timer); timer = setTimeout(() => buildOnce().catch(explain), 120); };
  watch(SRC, { recursive: true }, rebuild);
  watch('shared', { recursive: true }, rebuild);
  watch(PUBLIC, { recursive: true }, rebuild);
  // The local server restarts by itself when server code changes (node --watch).
  const args = ['--watch', ...(existsSync('.env') ? ['--env-file=.env'] : []), 'jamroom-server.js'];
  const server = spawn(process.execPath, args, { stdio: 'inherit' });
  process.on('SIGINT', () => { server.kill(); process.exit(0); });
  console.log('Watching src/ and public/. Save a file and refresh the page.');
}
