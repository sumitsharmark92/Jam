// OneMeet front end. Loads the base styles, the shared pieces, then every feature (see features/registry.js).
import './utils/address.js';
import './ui/base.css';
import './ui/press.js';
import './ui/rest.js';
import { installErrorReporting } from './utils/report.js';
import { store } from './utils/storage.js';
import { emit } from './core/bus.js';
import { startViews } from './core/views.js';
import './core/config.js';
import './engine/index.js';
import './features/registry.js';

installErrorReporting();
for (const old of ['gl', 'listvideos', 'cover', 'pocket']) store.del(`jam:${old}`); // what older versions kept and nothing needs any more
startViews();
const waiting = window.early?.(); // what somebody pressed before all this was here (src/early.js)
emit('app:ready');
if (waiting?.isConnected) waiting.click();
document.querySelector('#stuck')?.remove();

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
