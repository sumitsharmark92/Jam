// TEMPLATE: copy this folder to src/features/<your-feature>/, rename the files, then add
//   import './<your-feature>/index.js';
// to src/features/registry.js. Folders starting with "_" are never loaded.
//
// A feature owns its files and talks to the rest of the app only through:
//   S (core/state.js)              read the room: S.room, S.isCtl, S.myPid …
//   on / emit (core/bus.js)        react to 'render', 'tick', 'room:entered', 'room:left' …
//   ask / socket (core/socket.js)  talk to the server
//   engine/index.js                what's playing on this device: nowPlaying(), position(), isPlaying()
//   ui/ and utils/                 el(), icon(), cover(), face(), toast(), openMenu(), changed() …
import './template.css';
import { $, setText } from '../../ui/dom.js';
import { on } from '../../core/bus.js';
import { people } from '../../core/state.js';

// Runs on every room update. Keep it cheap, or check utils/changed.js first.
on('render', () => setText($('#templateBox'), `${people().length} people here`));
