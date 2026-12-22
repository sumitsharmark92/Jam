# JamRoom audit and overhaul (27 Nov 2026)

## 1. What JamRoom is built on

| Layer | What it uses |
|---|---|
| Front end | Plain HTML, CSS and JavaScript in feature folders (`src/features/*`), bundled by esbuild. No framework. |
| Realtime | Socket.IO 4.8 over WebSocket only, NTP-style clock sync, host heartbeat every 2 s. |
| Server | Node 22. On Vercel it runs as a Function (`api/socket-io.js`); `jamroom-server.js` runs the same app on one always-on server. |
| Storage | Optional Redis (Upstash): rooms, chat, queue, game and presence, shared between server copies. Without it, rooms live in memory. |
| Accounts | Guests by default (a random id kept in the browser). Optional Google sign-in (signed session tokens). |
| Media | YouTube iframe player and direct audio/video links. Search uses the YouTube Data API when a key is set, otherwise YouTube's public results page. |
| Peer-to-peer | WebRTC for screen sharing and voice chat; STUN by default, TURN when configured. |
| Hosting | Vercel (static site + Functions), deployed from GitHub on every push. |

## 2. Findings and what changed

### Security
| Finding | Risk | Fix |
|---|---|---|
| The WebRTC signalling relay forwarded messages to any connection id, even in other rooms | Anyone could send screen-share offers to strangers | Relays only between people in the same room, rate-limited (`tests/smoke.mjs` checks it) |
| A co-host could make themselves host or demote the host | Privilege escalation inside a room | Only the owner or host can change roles |
| No limit on join attempts | Room codes could be guessed by brute force | 40 joins/previews a minute per visitor |
| No limit on `/api/search` | JamRoom could be used as a free search proxy | 60 searches a minute per visitor |
| `Permissions-Policy` blocked the microphone for the site itself | Voice chat could never work | `microphone=(self)` (camera stays blocked) |
| Room permissions existed only as "host or not" | No way to lock down chat, adding or reordering | Per-room permissions checked on the server for every action |
| Ban list | Hosts couldn't see or undo bans | Moderation list shows names and public ids only (never the private keys), with Unban |

Checked and fine: chat and names are always inserted as text (no HTML), invite pages escape everything, a strict Content-Security-Policy is set on both hosts, sessions are HMAC-signed and compared in constant time, Google tokens are checked for audience, issuer and expiry, guests' private ids never reach other people (only a hash does), and no secrets are sent to the browser.

**Still worth knowing:**
- A room code is a shared secret: anyone who has the link can join unless the room is locked. Lock private rooms once everyone is in.
- Set `SESSION_SECRET`, otherwise each server copy makes its own and Google sign-ins don't carry across copies.
- Rooms, their last 150 chat messages and recap statistics are kept for 30 days after the last activity, then deleted automatically. Ending a room deletes them straight away.

### Reliability and sync
- **Stale updates:** every room update now carries a revision number, and browsers ignore anything older than what they have, which matters after a reconnect.
- **Shared state:** Guess the Song, skip votes, screen share, voice and playback position are all shared between server copies through Redis. That was found and fixed by testing two server copies side by side.
- **Reconnecting:** a banner explains it ("Reconnecting… your messages will send when you're back"), the player shows a *Reconnecting…* state, and unsent chat waits in an outbox.
- **Host leaves:** a countdown appears, then a co-host takes over, otherwise the person who's been there longest.

### UX and UI
- **Design:** a charcoal design system with spacing, type, radius and shadow scales, plus tooltips, skeletons, spinners, empty states, a dropdown menu and dialogs.
- **Header:** a compact room header with the room's picture, privacy status, number of listeners, Copy link, Invite, Settings and Leave.
- **Player:** a now-playing card with the artwork, source and playback state. "Song unavailable" shows a clear next step, and there's a Previous button.
- **Phones:** a bottom navigation bar, a compact player whose controls expand, a chat box that sits on the keyboard, and no sideways scrolling at any width from 320 px up.
- **Room entry:** invite links preview the room before you join, and "not found", "locked", "full" and "removed" each get a clear screen. You can name the room and choose its privacy when you start it.

### Features added or completed
- **Search:** results appear as you type, recent searches, clear, Play next, retry on errors, results cached for 5 minutes.
- **Queue:**
  - Now playing, Next, Up next and Recently played (with "Add again").
  - Drag-and-drop on desktop, and a ⋯ menu to move songs anywhere, including on phones.
  - Duplicates are refused.
- **Chat:**
  - Avatars for everyone and grouped messages.
  - Reactions on messages; you can delete your own messages, and hosts can delete any.
  - Shift+Enter adds a new line, and joins and leaves fold into one line.
- **Song reactions:** heart, fire, laugh, wow, sad and dance, with live counts for each song.
- **Guess the Song:** round length (10, 20 or 30 s) and difficulty (easy and normal give a first-letters clue part-way through; hard gives none). It also adds streak bonuses and an end-of-game summary (winner, longest streak, fastest answer).
- **People:** listening, here, muted or away; voice and speaking indicators; and an Invite button.
- **Voice chat:**
  - Real peer-to-peer audio for up to 8 people, with mute and microphone choice.
  - Speaking rings, and helpful messages when the microphone is blocked or missing.
- **Settings:** General, Permissions, Moderation, Playback, Appearance (including reduce motion and album-art background, saved on your device) and Advanced (capacity, diagnostics, end the room).
- **Screen sharing:** a privacy note comes before the browser's picker, and nothing is ever shared automatically.

## 3. What needs your configuration

| Feature | Needs | Without it |
|---|---|---|
| Rooms that survive restarts and multiple server copies | Upstash Redis in Vercel (`REDIS_URL`/`KV_URL`) | Works, but rooms are lost on redeploys and people can occasionally land on different server copies |
| Reliable official search | `YOUTUBE_API_KEY` | Falls back to YouTube's public results page |
| Google sign-in | `GOOGLE_CLIENT_ID`, `SESSION_SECRET` | Guests only |
| Voice and screen sharing through strict networks | `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL` | Works on most home and mobile networks; some office or campus networks block it |
| Android phone screen sharing | Building the app on GitHub (`JAM_HOST` variable) and putting it in `public/jamroom.apk` | Phone browsers see a clear explanation |

## 4. Deliberately not built

- **Synced lyrics and "guess from lyrics":** these need a licensed lyrics provider (e.g. Musixmatch). Showing lyrics without a licence isn't allowed.
- **"Guess the decade" and "guess the artist":** YouTube results don't reliably say the year or the artist. Answers already accept the song, film or artist.
- **Friends, following, profiles and listening history:** these need a user database and accounts. Today identity is a guest name or Google sign-in, and nothing about your listening is stored beyond the room itself.
- **Volume sync:** each person controls their own volume by design.
- **Voice for more than 8 people:** this needs a media server such as LiveKit, which brings its own account and keys.
- **Netflix and other DRM services:** these can't be embedded or shared; browsers show black.

## 5. Testing (what was actually run)

| Test | Result |
|---|---|
| `npm test`: server + page smoke test, 31 checks including every security fix | All pass. It runs on every push in GitHub Actions. |
| `tests/browser/room.py`: 3 browsers (2 laptops, 1 phone), every room flow listed in its README | 29 checks pass |
| `tests/browser/voice.py`: 3 people with fake microphones | Connect, speaking rings, mute and leave all pass |
| `tests/browser/screen_share.py`, `phone_share.py` | Pass |
| `tests/browser/viewports.py`: 9 widths from 320 to 1440 px | No sideways scrolling at any width |
| axe accessibility scan: landing, room (laptop and phone), settings, people and voice, game setup, invite preview | 0 problems |
| Lighthouse | Desktop 100 / 100 / 100 / 100; phone 98 / 100 / 100 / 100 (performance, accessibility, best practices, SEO) |
| Redis with two server copies (earlier round) | Passed after the shared-state fixes |

**Not tested here:**
- Real YouTube playback: the test machine can't reach YouTube, so tests use a local video file through the same player code paths except the YouTube iframe.
- Real Google sign-in, which needs your client ID.
- TURN relays, which need credentials.
- Voice and screen sharing between two different networks.
- Real phones; phone sizes were tested with Chrome's phone mode.
