# How OneMeet works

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
  front/             the first screen: five scenes in one dark room, and the one question, your name
  welcome/           the homepage, for somebody new: the first screen as a page of its own, without the app
  early.js           runs before the first picture, while the program itself is still on its way
  core/              what every feature uses: events, room state, connection, clock, pages
  engine/            playing music: audio, video, early loading, own files, lock screen
  features/          one folder per feature, each with its code, styles and HTML
  offline/           the live server's room code, packed for a phone (jam without internet)
  ui/                shared pieces: colours and type (ground.css, base.css), menus, covers and their light (glow.js), people as lights (capsules.js), the kick they move to (kick.js)
  utils/             small helpers without any interface
shared/              for server and browser: the timeline maths, how rooms are packed, the eight lights, the words of an invitation, who gets which page, and the word filter
server/              the live server
  rooms/             what happens in rooms: playback, the first song (opening.js), queue, chat, people, game, plans, shows
  invite.js          the page behind an invite link: the app with that room already written into it
  friends.js         who is online among friends. Keeps nothing
  accounts.js        who somebody is: checks the token their browser got when they signed in
  saving.js          writes what happens in rooms to the database, and finishes the job of servers that died
  sources/           where music comes from: audius, radio, youtube, jamendo
  store.js           Redis, when there is one
supabase/            the database: tables, rules, and the sign-up function
android/             the Android app: the site full screen, sharing the phone's whole screen, a room's video in a small window, and the way to the battery's page
api/                 the same routes as small Vercel Functions
jamroom-server.js    website and live server as one program
build.mjs            src/ and public/ into dist/: welcome.html is the homepage, jam.html the app
tests/               see "Check it" in the README
```

## The look: people are lights

The song owns the screen. Its cover, far out of focus, colours the whole room, and in front of it stand the people: each a tall tube of light with a dark figure in it, shoulders up. On your own phone you always stand in the middle, in white; your friends see you in the light you picked. The lights come up on the song's kick, everybody's on the same one.

It's made of ordinary page parts, pictures and CSS. Nothing needs a graphics chip, so a cheap phone and a television show the same room.

1. **The wash** (`ui/glow.js`, `features/scene/index.js`). A cover is fetched once. Two small, soft copies of it are made by drawing it shifted over itself, and after that the browser only stretches them. How dark the ground under the words is follows from the cover's own brightness. A song without a cover gets its first letters, large, in a light of its own.
2. **The people** (`ui/capsules.js`). Every figure is one picture in its own light (`public/stage/who-1.webp` to `who-8.webp`, and `me-1.webp` to `me-8.webp` for yourself). On the kick the tube gets 3.5% larger and the shade over it goes, then both settle; each person is 40 thousandths of a second behind their neighbour. That's one endless movement of one bar, tied to the room's clock (`ui/kick.js`), so it needs no script while it runs. The same code draws the room, the invitation and the television, and in a game the lights are the score. With more people than places, the last place says how many more there are.
3. **What flies** after a reaction (`features/scene/index.js`): flames, confetti, hearts, phone lights. That's one small canvas, and it's gone again when the last spark is.

Somebody who never picked a light gets one that nobody in the room has (`freeLight` in `shared/looks.js`). The choice travels as a coloured heart, which servers and databases from before already understood. The server knows it too, so an invitation can show the lights of who's inside, without their names.

Rules it follows:

- **Songs, chat, people and everything else are closed until they're tapped.** Few keys stand in the room, each with its word; the rest is one step away under *More*, with a line that says what it does.
- **Motion only on the beat.** Everything else gets from one place to the next in 200 thousandths of a second, on one curve (`--go`, `--ease` in `ui/ground.css`), and nothing bounces. Only `transform` and `opacity` move: both cost next to nothing. Whatever measures the page waits for the next picture (`utils/frame.js`), so a message from the server makes the browser work out the layout once, not five times.
- **Nothing ever lies over a YouTube video.** With a video the people stand below it.
- **A message never lies over a key.** On a phone it stands at the top, over the upper ends of the lights; on a laptop at the bottom right (`features/shell/shell.css`, `ui/knock.css`).
- **What fills the whole screen shuts the rest away** (`ui/over.js`): under the dance floor, loud mode, reels, the television or a shared screen nothing can be reached with the Tab key or by a screen reader, and closing it gives the keyboard its place back.
- **Words stand on a dark ground, and every key is at least 44 points large.** `tests/browser/screens.mjs` measures both at nine sizes, the keys the way a thumb meets them. Every gesture has a button that does the same.
- **Less motion** (the phone's setting or OneMeet's own): the strongest moment of the beat, standing still, everything in the same place.

## At rest

While music plays, the lights move for hours. A browser can do that on the side: it moves pictures it has already drawn, and the page itself sleeps. But one thing too many in the page, and Chrome wakes all of it 60 times a second for as long as anything moves, which a phone's battery feels. Nothing on the screen shows it. These things do it, each one measured alone on an empty page:

- **a link that could ever be seen**, also after it was put away. So a key that leads to a website is a `<button>` that opens it, and links that can't be seen any more are taken out and put back in their place (`ui/rest.js`), which makes Chrome forget them.
- **an `IntersectionObserver` that keeps watching.** `core/near.js` looks once after a scroll or a new page, and stops. The first screen puts its own away while a room or another page is there (`putAway` in `front/clock.js`).
- **a picture with `loading="lazy"`** that hasn't come yet. Covers further down are loaded through `near.js` too.
- **a `<video>` in the page**, also an empty one. It's only there while something is shown in it (`fileVideo` in `engine/video.js`).
- **two movements pulling at the same part at once**, for ever, even when one of them is long over. So a flare on top of the beat ends with the beat beginning anew (`once` in `ui/capsules.js`).
- **a movement that a style overrules**, with `!important` for example. What doesn't move gets no movement (`dance` in `features/floor/dancer.js`).
- **an endless movement on something that's gone or hidden.** Whoever puts something away stops what moves in it (`rest` in `ui/capsules.js`, `still` in `features/floor/dancer.js`).
- **many small movements one after the other.** The line under the song is one long movement from the song's start to its end, not four steps a second (`glide` in `features/line/`).

In a room with music the page's own work went from about 11% of a processor to 3% with this. `tests/browser/app.mjs` ("The page rests while the lights move") counts how often the page is woken, also after a flame, a link in the chat, the dance floor, the television and loud mode.

## The first picture

On a slow line the program (125 KB) arrives a second or more after the page. Nobody should see a hole until then, or press a button that does nothing.

- **The page stands there as it will be.** The headline, five lights, the name field, the button. `src/early.js` (2 KB, right behind the styles) looks what the phone knows and marks the page: somebody new, somebody whose name is known, an invitation, or a refresh inside a room. The styles do the rest (`.early` in `home.css` and `join.css`).
- **Dark at once, then all of it.** The page's own dark ground stands in the first line of `<body>` and the styles behind it, so nobody looks at a white screen while they're on their way. The rest is shown when the page has been read to its end: half of it would jump when the other half comes.
- **An invite link brings its room along.** `/r/CODE` is the same page, and `server/invite.js` has written whose room it is into it, with the song and its cover. The program recognises that (`data-room`) and clears nothing away. Both take the words from `shared/invite.js`, so nothing changes in front of anybody. The cover comes in as a whole, and it stays the very same picture (`hanger` in `ui/glow.js`): a second copy would leave a gap. What day and hour a party starts, `early.js` writes: only the phone knows its time zone.
- **Nothing behind Android's bar.** Heights are written as `calc(100 * var(--dvh))`, never as `100dvh`: in the Android app that unit is too tall for the first seconds (`ui/heights.css` says why).
- **A press counts, however early.** `early.js` keeps the last one and lets a light run through the button. `main.js` does it as soon as everything is there.
- **It also counts when a list changes under the finger** (`ui/press.js`). In a room something changes all the time, and a list that's drawn anew between pressing and letting go takes the click with it, or hands it to whoever stands there now.

`tests/browser/app.mjs` holds the program back (`slowly`), looks at the page, lets it go and measures that nothing has moved.

## The first screen

The first screen is the room: a dark one with five people in it, and the only question is a name. It's the same for everybody (`src/front/`), and no other start page exists: no menu, no cards. Five scenes of one window each, one below the other: the room, the second, the night, no internet, and the start.

It stands on two pages:

- **The homepage** (`src/welcome/`), for somebody new: the first screen and nothing else, about 180 KB with its pictures and type. It contains nothing of the app. *Start* leaves a word in this tab for the app (`jam:go`), *Join* goes to the room's address. While somebody types, the app is already being fetched, and the live server has been woken when the page came.
- **The app** (`src/features/home/`), for whoever has been here before. *Start* opens the room right there.

**Who gets which.** At `/` the server gives the homepage, unless

- the address says something to the app: a room, the installed app, a song from another app (`APP_WORDS` in `server/http.js`), or
- the browser wants a tap on each page before that page may sound: Safari, Firefox, and every browser on an iPhone (`TAPS_AGAIN` in `shared/door.js`). There a tap on *Start* has to happen on the page that plays. Chrome carries a tap's permission over to the next page of the same site.

`vercel.json` has the same two rules, and a test compares them. The homepage's first script, `door.js`, sends on whoever has been here before, because their name is on the device, and that before anything is drawn. So no cookie is needed. The app itself lies at `/jam`, and once it's there the address says `/` again (`utils/address.js`). At `/welcome` everybody can look at the homepage.

How it works:

- **One clock** (`front/clock.js`). Everything that moves asks it what time it is: the lights, the line under the headline, the two clocks in the corner, the waveforms, the television. It counts the time of day, not the time since the page was opened, so two phones side by side beat together. `kick()` says how hard the beat is felt right now, from 0 to 1, and the styles make size and light of it (`--k`).
- **One form** (`front/pill.js`), at the top and again in the last scene. Both hold the same words. *Start* becomes *Join* with the first character of a code, and while the code is typed it says which room that is and what plays there.
- **Sound only after a tap** (`front/sound.js`). Twelve seconds of four bars that were made for this page. The music comes in at the place where the room is at that moment, reckoned by what really leaves the speaker.
- **One colour** (`welcome/cover.js`, `ui/light.js`). What answers a hand has the colour of the record that's on.
- **On a phone** the form stands at the bottom edge, in the thumb's reach, and keeps clear of the keyboard; the lights reach out of the picture behind the headline.
- **What nobody can see rests.** A scene draws only while it's on the screen, its canvases are put away otherwise, and a picture that hasn't changed isn't drawn again. In a room this clock stands still: a song of their own is on.
- **Less motion:** the strongest moment of the beat, standing still. That's a few lines at the end of `front.css`, and the clock doesn't run.
- **Opened from a Home Screen icon on an iPhone**, one line by the form says to open it in Safari (`front/icon.js`): Apple stops such an app between two songs.

Your own things (friends, parties, rooms from before, your songs, settings) lie behind your own light in the corner (`features/you/`).

`tests/browser/homepage.mjs` measures the beat, the sound against the beat, and the way into a room.

## In step, and seen to be

The maths keeps every device in step. What people see of that is next to nothing, on purpose:

- **Within 150 thousandths of a second a phone says nothing.** Further off for three seconds, one quiet line says *This phone is late*, with the setting that helps already open under it (`features/late/`). It speaks only when somebody else is in the room. What no browser can measure is the delay of a Bluetooth speaker that the phone doesn't tell it about, so the same slider is also in *Listening options*.
- **After a lost connection or a restart of the server** the sound goes back to where the room is without a tap, and *Caught up* stands there for half a second.
- **Two pauses, never one for the other.** The large key is *Everyone* and moves the room's clock; the small one is *Just me* and touches only this phone (`pressEveryone`, `pressMe` in `src/engine/`). Whoever may not pause the room has *Just me* as the large key. A key that changed its meaning by itself ignores taps for half a second.
- **What isn't a key on the page is careful.** The lock screen, earbuds, the space bar and a tap on the video stop only this phone while friends are in the room.

## The first song

Nobody walks into silence (`server/rooms/opening.js`).

- **Who starts a room** hears a song at once: one that they like, otherwise one that's popular this week. It's looked up before the room is there. While the free live server is still waking up, the website finds a song and it plays already; the room then opens around that very song, at the place where it is.
- **A link can carry a song** (`/r/CODE?song=audius.D7KyD`), and the one sent from a room with music does. If nothing is on when a friend arrives, that song starts; if something is, it waits in the queue, once. Without a song in the link, the friend hears what the host plays.
- A link can be written by anybody. So a song that's new in the room counts only from somebody who may add songs there, a Pocket room takes only songs that play with the phone locked, and nobody brings more than one song that way.

## Reels together

`server/rooms/reels.js` keeps one list per room and the moment the current reel began. Each reel loops, so where everybody is follows from the clock alone: `(now - at) % length`. A swipe names the reel it was made on, so two people who swipe at once move one step. People get only the current reel and the next one, not the list. The room's music pauses and comes back; starting music or a game ends the reels.

Shorts come from YouTube's search (one of the day's 100 searches brings 50, kept for half a day). A reel from Instagram is shown in Instagram's own frame, which needs no key and can't be started or steered from outside, so there everyone presses play. Nothing lies over either, which is why swiping happens on the panel below.

## Calling people back

`server/rooms/call.js` remembers for 90 days who was in a host's rooms, and which browsers may be called. A call goes out as Web Push: `server/push.js` encrypts it for that one browser and signs it with this site's key, and the browser's own service delivers it, also when OneMeet is closed. `src/sw.js` shows it: the friend's name above, and as the text the title of the song that's playing. People turn calls on themselves, a host can't call the same person twice in half an hour, and blocked hosts can't call at all. Hosts see names and whether somebody can be called, never an address. The server only knocks at the known services of the browser makers.

## When a room ends

One picture is left: the songs that played, who was there and how long it took (`features/recap/`). It's drawn on the phone itself, 1080 by 1350, with one key, *Share*. Nothing is uploaded, and there's no page where others could see it.

For that the room keeps the names and lights of whoever was in it, 60 at most, until it ends (`wasHere` in `server/rooms/lifecycle.js`). Somebody the host removes isn't in the picture, and neither is who deletes their data.

## Songs known only by name

Playlists from Spotify's data file, or from any list, are read in the browser (`features/bring/read.js`, `zip.js`); the file goes nowhere. What comes in is the names and their order. Their songs have the source `find`.

`/api/match` looks for each one on **Audius, and nowhere else**. A song only counts as found when title and artist are right (`server/sources/match.js`). Then the playlist holds the real song under the name it always had. Without one it says *No match*, and the song is left out when the list is played: it never goes to YouTube by itself. In an open list the songs on the screen are looked up, a few at a time (`features/library/matching.js`), and one without a match is asked for again after a week.

**Swap** is the way out of a wrong match, and of none (`features/swap/`). It stands beside every song that was found by name, in the list, in the queue and on the stage, and shows what comes closest. Whoever wants can look on YouTube there, and has to choose the video themselves. In a room the new song takes the old one's place (`queue:swap`). What somebody has picked stays theirs and is never looked up again.

**Open in Spotify** is for the person who tapped it, outside the room. OneMeet never plays Spotify's sound.

A long playlist follows into the room's queue a few songs at a time, so it doesn't bury what friends add.

## Searching

Audius and the radio come first, YouTube last. A video says *Screen on* before anybody adds it, and so does a pasted link, which takes one more tap. In a **Pocket room** (`settings.source` is `audio`) the server takes only what plays with the phone locked, whoever asks and however; switching it on takes the videos out of the queue and, when nothing else waits, starts a song.

## Music on a locked phone

Browsers let a page keep playing in the background as long as sound keeps coming. So `src/engine/`:

1. **Unlocks one `<audio>` element inside your first tap** and never replaces it. A new element would need another tap.
2. **Loads the next songs early**, whole, into memory. A sleeping phone's network is slow.
3. **Changes song 0.3 s before the end** (`HANDOVER_MS`). If the element ever reached the end, some phones would put the page to sleep right there. Starting takes each device a blink, so it learns how long and begins that much early (`headStart`): the first note is on time and nothing of it is lost.
4. **Counts time in a worker** (`ticker.js`), because page timers slow to once a minute in the background.
5. **Corrects small drift by changing speed**, usually by less than 1%, without changing the pitch. Jumping would click.
6. **Hands the lock screen its buttons** (`lockscreen.js`). Pause there means "just me" as long as friends are in the room, for hosts too: a phone in a pocket shouldn't stop everybody's music. Next is the room's for hosts, and a vote for guests.

Android wants two things from its owner: lock-screen controls, and a battery setting that doesn't stop Chrome. One sheet says both, once, when the first song plays (`features/lock/`); in the Android app its key opens the right page of the settings (`BatteryActivity`).

YouTube is the exception, on purpose: its rules require the player to be visible, so it stops when the screen locks and slides back in step when you return. So that it isn't silent meanwhile, `src/engine/away.js` picks other music for this phone alone (songs from Audius that are in the queue anyway, then the *desi* shelf, then a radio station), loads the first one while you're still watching, and hands over as soon as the page is hidden. The lock-screen buttons then belong to this phone, not to the room. The room's next song, or coming back, ends it.

## Rooms and several servers

The server sends a room in slices (`meta`, `play`, `queue`, `people`, `pins`, `loud`, `game`, `history`), so a vote sends the queue and nothing else. Browsers keep the newest version of each slice.

A list of 100 songs is still a lot to send for one vote. So a song or a person goes out once, under a name made from what it says, and lists only hold the names (`shared/parcel.js`). A vote in that room is 2 KB for each person instead of 53. A browser that finds an unknown name in a list has missed something, and asks for the whole room (`room:state`). Someone who comes back after a lost signal says which names and messages they still have, and gets the rest. The song that's playing is never packed: it's the most urgent thing there is.

**Covers from people's own phones** are pictures, not addresses, and a hundred of them are megabytes. Songs only name them (`~` and a fingerprint). The room keeps each picture once (`server/rooms/covers.js`), and phones fetch the ones they're about to show, a few at a time (`src/core/covers.js`). When a picture is lost, the server asks a phone in the room that still has it.

With Redis, any number of server copies can share the work. Two people can then act on one room at the same moment on different copies, so every change goes through `exclusive(room, fn)` in `server/rooms/model.js`: take the room's turn, start from the newest saved version, change it, save it, give the turn back. Answers go out only after saving. **Look things up on the internet before calling it, never inside**, or the whole room waits.

If Redis goes away, or just stops answering for three seconds, rooms carry on from memory. Once it's back the copies agree again: the newest version of a room counts for the music and the queue, but everything that was said on any copy stays, and what was deleted on any copy is gone (`talk()` in `server/rooms/model.js`). Everyone is then told what they missed. If a server copy dies, the others notice within a minute, and its people reconnect on their own.

When Redis is full, it lets go of what nobody has used for longest (`volatile-lru`, see `render.yaml`). So every copy marks the rooms with people in them as in use every 15 seconds, and if one is dropped all the same, the copy with the newest version of it saves it again (`inUse()` in `server/store.js`). If Redis takes nothing at all any more, that's the same as if it had gone away.

A room that was ended stays ended. Redis refuses to save it again, so a copy that didn't hear of it can't bring it back: it sends its people home instead. If Redis itself can't be told, the copy keeps trying.

Without Redis, one server keeps rooms in memory. When it restarts, or when Redis itself loses everything, the server answers "lost" to whoever comes back, their phone sends the room as it knows it, and the room is set up again. Everyone holds a signed pass that says who they were, so nobody can come back as the host who wasn't, and nobody can bring back a room its host ended.

## Loud mode: many phones as one speaker

In one room, 20 thousandths of a second between two phones already sounds like an echo. An `<audio>` element can't be steered that finely, so `src/engine/loud.js` plays the song through Web Audio, asks the sound card which sample is leaving it right now, and changes speed by at most 0.4% until that matches the room's timeline.

What no browser can know is the delay after the sound card: the amplifier, or Bluetooth. **Line up the phones** measures it. Each phone plays a chirp in turn, one phone records them, and `chirp.js` finds each chirp in the recording and works out who is late. The recording never leaves that phone.

When the screen locks, a phone goes back to the ordinary player, which may run in the background.

## Earbuds and microphones

Android treats an open microphone as a phone call. Bluetooth earbuds have one link for music and one for calls, and while the call link is open the music link is parked. A song that was already playing stays on the parked link, so you'd hear your friends but no music.

**The big view of a shared screen** is `src/features/share/big.js`. The box moves out of the room to the end of the page and fills it; full screen comes on top where it exists. On a phone the picture is turned with CSS, not the phone with `orientation.lock`: after letting go, Android 14 and 16 left the room lying on its side. The back button closes it.

`src/utils/microphone.js` avoids the call. With Bluetooth earbuds it opens the phone's own microphone with echo cancelling off, and the music keeps its full sound. When earbuds come or go during a talk, it opens the microphone the other way. A phone decides where a sound goes when that sound starts, so afterwards voices, shared screens and music start again (`afterMicrophone()` in `src/engine/index.js`). Some browsers hide the names of microphones. If OneMeet can't tell whether there are earbuds, it starts the sounds again to be safe. The same happens when someone presses pause and play, or **Start the sound again**.

No test computer has earbuds. `tests/browser/pretend-phone.js` stands in for them. It follows Chrome's own rules for where each sound goes.

## A phone's whole screen

A laptop's browser can share its screen. No browser on a phone can, so the Android app does it (`android/`), and the site stays the same for everyone.

1. The page asks the live server for a **ticket** and hands it to the app in a link. The ticket is a note signed by the server: this person, this room, for five minutes.
2. The app shows it to the server and asks the person in plain words: which room will see the screen, and how many people are there. All of that comes from the server, so a link can't pretend to be something else.
3. Then the app comes into the room **on a connection of its own** (`server/rooms/screen.js`). It isn't a person: it isn't counted, it's told nothing of what is said, and it may do nothing but show this one screen. Android can close the browser meanwhile, and the picture goes on.
4. To the friends' browsers it looks like a laptop that shares: the same introductions, then picture and sound straight from the phone to each of them (WebRTC).

The phone sends the picture to each viewer by itself, so it sends less to each when more people watch, and half on mobile data. When its network is cut and another takes over, everyone gets a new connection at once, and the picture is back in about a second.

The share keeps its name through a lost signal or a change of network, with a pass it got when it came in. When it's really over, everyone hears the same message, whether the person tapped Stop, left the room, or the phone ran out of battery.

## A planned party needs no server memory

A party's day, name and host are inside its link, sealed with `SESSION_SECRET`. So a link sent a week ahead still opens a room, even if the server has forgotten everything since. Phones that are already waiting start the first song on their own clocks.

## A jam without internet

`src/offline/` packs the room code of the live server (`server/rooms/`, unchanged) into a file the browser keeps. The host's phone runs it. The few things a browser doesn't have, like Node's crypto, come from small stand-ins in `src/offline/shims/`.

```
 the app ── core/socket.js ──┬── live server          (normally)
                             └── a line to the host   (no internet)
```

`core/socket.js` is the only place that knows the difference, so no feature had to change.

It takes three taps: *Jam without internet*, *Start on this phone*, *Now scan theirs*; a friend needs two. The phones find each other by scanning a code from each other's screen (`link.js`): it holds what WebRTC needs to connect them over the hotspot. A code of the wrong kind is refused with a reason, and a try that fails leaves the jam as it is. Songs, chat and votes then go through that connection. It takes 256 KB in one go and drops the rest without a word, so longer messages travel in pieces.

## When a song isn’t on every phone

A song from somebody's own phone goes straight from phone to phone (`src/engine/files.js`), and whoever has it can pass it on. Only when two networks can't connect do small pieces go through the server, which keeps nothing. As long as a phone can't play it, everybody sees whose phone that is: *Priya's phone doesn't have this song.* When nobody has it any more, because the friend who brought it has left, the room goes on with the next song and says why, in one sentence. With and without internet it's the same.

## Accounts and saved history

**The real site has no accounts since 6.4.** Everyone is a guest with a name. Who somebody is, to a room, isn't their name but a random number their browser made up once and tells only the server; others see a hash of it. So two people with one name stay two people, and nobody becomes the host by typing the host's name. Blocking is remembered in the browser. A report is a letter to the owner, through the database's `contact` door (table `app.reports`), and names a room's code only if the room is open to all. A room that was started with an account gets a new owner when its next host is chosen.

`SIGN_IN=on` on both hosts brings accounts back, with `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. What follows is about that. Tests run both ways.

```
 browser ── user ID and password ──► Supabase Auth ── signed token ──► browser
 browser ── token ──► live server   (checks the signature, never sees a password)
 live server ── what happened in rooms, every 10 s ──► database
 browser ── "my history, please", with the token ──► database
```

- **No email needed.** Supabase Auth wants one, so the sign-up function makes one up from the user ID (`sumit@users.sumit-labs.me`). Nothing is ever sent there.
- **The database has three doors** and no others: `api` for people, `record` for the live server, `account` for the sign-up function. Each checks who's asking before anything else. See [supabase/README.md](supabase/README.md).
- **You can read what you could see at the time.** `visits` notes when somebody was in a room. History shows the chat and songs of those moments, never what was said before or after.
- **Rooms don't wait for the database.** Everything that happens is an entry on one list (`server/saving.js`), and every ten seconds the list goes to the database in pieces of 500. If the database is away, the list grows (up to 5,000 entries) and is tried again, and the music doesn't notice.
- **With Redis, a server can die without losing what was said.** The list is written down there too, before anyone gets the answer to what they did. Every copy looks for lists left behind by copies that are gone, and finishes their job. That can mean something is sent twice or late, so `record` in the database doesn't mind either: every message, song and report has its own id, and `came` says which visit is meant.
- **One entry can't hold up the rest.** When the database refuses a piece, it goes again in halves, until the entry it can't take is found and left out. Texts are made fit to be stored on the way: Postgres can't keep half an emoji, or the character with the number 0.
- **A page of history costs the same with a hundred messages or a million.** The database goes back one visit at a time and stops when the page is full (`history_chat` and `history_songs`), instead of collecting everything someone may read and then cutting off a page.
- **Big steps ask for the password again:** a new recovery code, deleting an account, suspending someone.
- **The word filter** (`shared/words.js`) runs on the live server before anyone sees a message or a name. The database has the same list for names and user IDs.

## Friends

Two people who add each other share a random key, kept in their browsers (and, with accounts, in their own saved library). While both are online they wait at the same address on the server, which is a hash of that key, and tell each other what they're playing. The server passes it on and keeps nothing. Joining a friend always takes a yes, unless they've said friends can walk in.

## When something breaks

- **A mistake nobody expected** ends that copy of the server: it saves what it has, lets everyone go, and exits with an error, so that the host starts a fresh one. Phones keep playing and come back by themselves. Carrying on would mean carrying on with nobody knowing what else is broken.
- **A mistake in a timer** only spoils that one run. Everything that happens by the clock, or because another copy said so, goes through `safely(event, fn)` in `server/log.js`, which writes the mistake down and counts it.
- **Stopping takes a second.** Deploys and restarts save first, then say goodbye. Whoever doesn't answer the goodbye, like a phone without signal, isn't waited for.
- **The owner hears when it's down.** GitHub asks every three hours whether everything answers (`tests/up.mjs`), and writes an email when it doesn't.
- **You can see how it's doing.** The owner's page (Numbers, "The live server") says in words whether it answers, saves and has its storage. `/readyz` says the same for a program. `/metrics` has the numbers for Prometheus or Grafana: how long people wait for an answer, for the storage and for the database, how busy and how full the server is, and how many mistakes there were.

## What comes in

Everything from outside goes through one of two doors before a feature sees it.

- **Live messages:** `server/messages.js` has the shape of every message. `server/jam.js` refuses what doesn't fit and drops fields nobody knows. `server/lines.js` watches how much each connection sends. A new message needs a line there, or it's refused; a test finds forgotten ones.
- **Web requests:** `route()` in `server/door.js` checks method, origin, fields, how often and how long, and turns every mistake into the same short answer with a `ref` that finds the full story in the log.

Limits come from `server/limits.js` (in one copy's memory) or `store.spend` (one token bucket in Redis for all copies). Going out, `server/sources/util.js` only asks the services it knows, `server/breaker.js` leaves one in trouble alone for a while, and `server/sources/probe.js` refuses private addresses. More in [SECURITY.md](SECURITY.md).

## Rules the code follows

- **The server decides.** Browsers hide buttons you can't use, but every action is checked again on the server.
- **Features don't import each other's insides.** They use events (`core/bus.js`); each feature's first lines say which it sends and listens for.
- **Nothing is trusted because a browser said it.** Songs are looked up again at their source, names are cleaned, and text is only ever added to the page as text. A test sends nonsense to every event, and finds new events by itself.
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
   }, { control: true });               // hosts and co-hosts only. { perm: 'play' }: whoever may play music in this room
   ```

   Anything to be saved with the room also goes into `SAVED` in `server/rooms/model.js`.
3. Add a test next to the ones in `tests/realtime.test.mjs`, then `npm run check`.

## Adding a music source

Write `server/sources/<name>.js` with `search`, `track` and, if it has one, `trending`, each returning songs shaped like the ones in `audius.js`. Set `bg: false` if its rules don't allow playing in the background. Ask it no faster than it allows (`turn()` in `audius.js`). Then list it in `server/sources/index.js`. Only add sources whose terms allow this kind of use.
