# OneMeet

Listen together: the same song at the same second on every phone, even with the phone locked. The song's cover fills the room and lights it, and everybody in it is a bar of light that dances to the beat.

**Live at [sumit-labs.me](https://sumit-labs.me)**

<img src="public/screens/room.jpg" width="300" alt="A room on a phone: the song’s cover, friends as bars of light, the buttons below">

**[An Android app](android/README.md)** shows the site full screen and can share your phone's whole screen, live for the room.

## What it does

**It keeps playing with the phone locked.** The server keeps the time, not somebody's phone, and the next songs are already on your device. So music carries on in your pocket, in another app, through a tunnel, and even while the server restarts. Play, pause and skip work from the lock screen.

**It stays in step.** Every device checks the server's clock and nudges its speed by amounts nobody can hear. If a Bluetooth speaker sounds late, there's a slider for that device.

**Music from places that allow it**
- Songs from [Audius](https://audius.co), where artists share their own music
- Thousands of radio stations through [Radio Browser](https://www.radio-browser.info), with Hindi, Punjabi, Tamil and more on the front page
- Songs from your own phone, sent straight to your friends' phones in private rooms
- YouTube videos, found right in the search (with the screen on, which is YouTube's rule), and direct links to audio or video files
- **Your playlists from Spotify,** just as they are. OneMeet finds each song on Audius for everyone in the room, and on YouTube if you want the videos. Spotify’s own app is one tap away, for you alone

**Easy to invite, and everyone runs the music.** Send the link with WhatsApp, Instagram, Telegram or any other app. Friends type any name, and they can play, pause, change songs and share their screen too. The host can keep the music to themselves; in open rooms it starts that way.

**A room that runs itself:** votes move songs up, where only hosts play half the room can skip a song, "take turns" mixes everyone's songs fairly, and autoplay carries on when the queue runs out. Hosts can add co-hosts, approve songs first, lock the room, mute or remove people.

**Things to do together**
- **Never silent.** YouTube has to stop when you switch apps. Then other songs play on your phone until you're back, and the video goes on where the room is. In the Android app you can take the video along in a small window instead (in the room's menu)
- **Call people back.** Start a room and send a notification to those who were in your rooms before: one tap and they're in. Only for people who want that
- **Reels together.** Shorts by topic, and any reel you share from Instagram: everyone sees the same one, and one swipe moves the whole room
- **Reactions that light up the room.** Flames, confetti, phone lights: everybody sees them at the same moment, and they come back at that second of the song
- **Group picks:** songs chosen from what everyone in the room likes, with "Mix us" to queue a whole set
- **Planned parties:** pick a day and time, friends say they're coming, and the music starts by itself
- **Loud mode:** phones lying in one room play as one big speaker, and the sound can walk around them
- **Radio shows:** talk over the music while everyone listens; listeners can ask to speak
- **Dance floor:** everybody's light, large, moving to the song's own beat. Good on a TV
- **Films you all have:** each person picks their own copy, and they play in step, with chat over the picture
- **Your screen, live:** share it from a laptop's browser, or your phone's whole screen with its sound from the Android app
- Chat, voice, Guess the Song, a big-screen party view, and a recap at the end

**No account.** Type any name, also one that somebody else has, then start a room or join one. Liked songs, playlists and friends are kept in your browser.

**Friends:** add someone you met in a room, see what they're playing on Home, and ask to join. One switch makes you invisible.

**A decent place:** abusive words are dotted out, and anyone can report or block someone.

**A party code for guests:** they scan it, add songs and vote, and their phones stay silent.

**No internet?** One phone turns on its hotspot, the others scan a code from its screen, and songs travel from phone to phone. Chat, votes and reactions work too. Everyone needs to have opened the site once before.

**Things for just you:** pause only yourself and slide back in, sleep timer, use the phone as a remote, liked songs and playlists.

## Run it on your computer

You need [Node.js](https://nodejs.org) 22.

```bash
npm ci
npm run dev      # http://localhost:3000, rebuilds when you save a file
```

Somebody new sees the homepage; once you've typed a name, the address opens the app. The homepage is always at `/welcome`. Everything works without any settings. `.env.example` lists the optional ones: YouTube search, “Connect Spotify”, accounts with saved history (`SIGN_IN=on`, off on the real site), Redis, call relays.

To try it on your phone, open `http://<your computer's address>:3000` on the same Wi-Fi. Voice, screen sharing and installing need HTTPS, so those work only on the real site.

## Check it

```bash
npm run check          # code mistakes, build, and the server's tests
npm run test:phone     # music on a locked phone, in real Chrome
npm run test:app       # the whole app, several people in real browsers (ACCOUNTS=1 for everyone signed in)
npm run test:accounts  # signing up, history, reports, the admin's page, deleting an account
npm run test:far       # the same with a server far away: finds mistakes in timing
npm run test:screens   # nine screen sizes and accessibility
npm run test:load      # a thousand people at once
npm run test:docker    # the Docker image: starts it, kills it with people in a room, and sees them back
npm run test:supabase  # accounts on the genuine Supabase, in Docker, and a backup brought back
```

The Android app has its own tests, on virtual phones: see [android/README.md](android/README.md).

On Linux without a screen, put `xvfb-run -a` in front of the browser tests. Results from the last full run are in [AUDIT.md](AUDIT.md). What protects the app, and how to test that, is in [SECURITY.md](SECURITY.md).

## Good to know

- **YouTube stops when the phone locks.** YouTube allows playback only while its player can be seen. The app marks those songs "Screen on", and a host can turn on a "Pocket room" that leaves them out. In the Android app, a video can come along to other apps in a small window, as long as the screen is on.
- **On an iPhone, use Safari** rather than the Home Screen icon. Apple has open bugs where installed web apps stop between songs.
- **This isn't Spotify's catalogue.** Spotify, Apple Music and others don't let other apps play their songs. Paste a song's link, or bring your playlists as a file, and OneMeet looks for the songs by name instead.
- **Voice, radio shows and screen sharing connect people directly.** A few strict office and college networks block that. A TURN server fixes it (`TURN_URL`).
- **A radio show has up to 30 listeners per speaker,** because each speaker's own phone sends their voice.
- **Streaming films can't be shared.** Netflix, Prime Video and others lock their videos. A shared screen shows them black, so OneMeet plays files that everyone has.

## Find your way around

[PRODUCT.md](PRODUCT.md) is what OneMeet is for and where it's going. [ARCHITECTURE.md](ARCHITECTURE.md) is the map of the code and how to add a feature. [supabase/README.md](supabase/README.md) is the database. [android/README.md](android/README.md) is the Android app. [DEPLOY.md](DEPLOY.md) is how the site is hosted, how to update it, and how to undo an update. [AUDIT.md](AUDIT.md) is what was tested and what wasn't.
