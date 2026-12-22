# How JamRoom works

## The one big idea

Nobody's phone is in charge of the music. The server writes down four things about each room: the song, whether it's playing, a position, and the moment that position was true (`at`). From those, every device works out for itself where the song is right now.

That one line of thinking gives most of the good behaviour:

- **Phones can sleep.** A locked phone doesn't have to receive anything to know what to play.
- **The host can leave.** Hosts send commands; they aren't the clock.
- **The server can restart.** Phones know the queue, so they start the next song by themselves, at the same moment the server would have.

The maths is in `shared/timeline.js`, used by the server and the browser alike, so they can't disagree.

```
        phone                     live server                    other phones
 tap "pause"  ───── player:pause ────►  checks who's asking
                                        changes the timeline
              ◄──── state (play) ─────  saves it  ───── state (play) ────►
 stops at 1:07                                             stop at 1:07
```

## Where things are

```
src/                 the website
  core/              what every feature uses: events, room state, connection, clock, pages
  engine/            playing music: audio, video, early loading, own files, lock screen
  features/          one folder per feature, each with its code, styles and HTML
  ui/                shared pieces: colours and type (base.css), menus, faces, covers
  utils/             small helpers without any interface
shared/timeline.js   the timeline maths, for server and browser
server/              the live server
  rooms/             what happens in rooms: playback, queue, chat, people, game, sharing
  sources/           where music comes from: audius, radio, youtube, jamendo
  store.js           Redis, when there is one
api/                 the same routes as small Vercel Functions
jamroom-server.js    website and live server as one program
build.mjs            src/ and public/ into dist/
tests/               see "Check it" in the README
```

## Music on a locked phone

Browsers let a page keep playing in the background as long as sound keeps coming. So `src/engine/`:

1. **Unlocks one `<audio>` element inside your first tap** and never replaces it. A new element would need another tap.
2. **Loads the next songs early**, whole, into memory. A sleeping phone's network is slow.
3. **Changes song 0.3 s before the end** (`HANDOVER_MS`). If the element ever reached the end, some phones would put the page to sleep right there. Starting takes each device a blink, so it learns how long and begins that much early (`headStart`): the first note is on time and nothing of it is lost.
4. **Counts time in a worker** (`ticker.js`), because page timers slow to once a minute in the background.
5. **Corrects small drift by changing speed** by a fraction of a percent. Jumping would click.
6. **Hands the lock screen its buttons** (`lockscreen.js`). Hosts control the room there; for guests, pause means "just me" and next is a vote.

YouTube is the exception, on purpose: its rules require the player to be visible, so it stops when the screen locks and slides back in step when you return.

## Rooms and several servers

The server sends a room in slices (`meta`, `play`, `queue`, `people`, `game`, `history`), so a vote sends the queue and nothing else. Browsers keep the newest version of each slice.

With Redis, any number of server copies can share the work. Two people can then act on one room at the same moment on different copies, so every change goes through `exclusive(room, fn)` in `server/rooms/model.js`: take the room's turn, start from the newest saved version, change it, save it, give the turn back. Answers go out only after saving. **Look things up on the internet before calling it, never inside**, or the whole room waits.

If Redis goes away, rooms carry on from memory and agree again when it's back. If a server copy dies, the others notice within a minute, and its people reconnect on their own.

Without Redis, one server keeps rooms in memory. After a restart, the first person back brings the room with them. Everyone holds a signed pass that says who they were, so nobody can come back as the host who wasn't.

## Rules the code follows

- **The server decides.** Browsers hide buttons you can't use, but every action is checked again on the server.
- **Features don't import each other's insides.** They use events (`core/bus.js`); each feature's first lines say which it sends and listens for.
- **Nothing is trusted because a browser said it.** Songs are looked up again at their source, names are cleaned, and text is only ever added to the page as text.
- **Logs never hold** names, messages, room codes or addresses.

## Adding a feature

1. Copy `src/features/_template/` to `src/features/<name>/` and add its line to `src/features/registry.js`.
2. If it needs the server, add `server/rooms/<name>.js` with a `register(on)` function and list it in `FEATURES` in `server/jam.js`:

   ```js
   on('poll:start', async (room, payload, reply, user) => {
     room.poll = { by: user.pid, question: clean(payload.question, 100) };
     touch(room);                       // new version, saved for you
     broadcast(room, 'poll', 'meta');   // tell everyone, naming the slice that changed
     reply({ ok: true });
   }, { control: true });               // hosts and co-hosts only
   ```

   Anything to be saved with the room also goes into `SAVED` in `server/rooms/model.js`.
3. Add a test next to the ones in `tests/realtime.test.mjs`, then `npm run check`.

## Adding a music source

Write `server/sources/<name>.js` with `search`, `track` and, if it has one, `trending`, each returning songs shaped like the ones in `audius.js`. Set `bg: false` if its rules don't allow playing in the background. Then list it in `server/sources/index.js`. Only add sources whose terms allow this kind of use.
