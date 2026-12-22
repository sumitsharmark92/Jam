// "Waking up": shown when starting or joining a room has to wait for a sleeping live server.
// Sends: live:cancel. Listens: live:waiting, live:over
import './wake.css';
import { $ } from '../../ui/dom.js';
import { emit, on } from '../../core/bus.js';

const dialog = $('#wakeDialog');
on('live:waiting', () => { if (!dialog.open) dialog.showModal(); });
on('live:over', () => { if (dialog.open) dialog.close(); });
$('#wakeCancel').onclick = () => emit('live:cancel');
dialog.addEventListener('cancel', () => emit('live:cancel')); // the Escape key or the phone's back gesture
