// OneMeet front end. Loads the base styles, the shared pieces, then every feature (see features/registry.js).
import './ui/base.css';
import { installErrorReporting } from './utils/report.js';
import { emit } from './core/bus.js';
import { startViews } from './core/views.js';
import './core/config.js';
import './engine/index.js';
import './features/registry.js';

installErrorReporting();
startViews();
emit('app:ready');
document.querySelector('#stuck')?.remove();

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
