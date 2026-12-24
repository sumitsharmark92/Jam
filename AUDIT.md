# What was tested

Version 5.1.0, 24 December 2026. Only things that were really run are listed. What couldn't be tested is at the end.

**Version 5.1.0 has been online since 24 December 2026.** Before that it was tested on test computers, and afterwards on the real site: see "The real site" below.

## New in 5.1.0: a backend that takes a beating

Each of these was first made to go wrong with 5.0.0, and then fixed. All but the evening and the million messages, which were measured once, are now tests that run on every push.

| What happens | 5.0.0 | 5.1.0 |
|---|---|---|
| The live server dies without a word | what was said, played and reported in the last seconds is lost | written down in Redis, and saved by another copy or the next server |
| The server makes a mistake nobody expected | the last seconds are lost | it saves first, then the host starts a fresh one |
| Somebody sends half an emoji | from then on nobody's history is saved any more | saved, for everyone |
| The storage (Redis) hangs, without going away | no button works for anyone | 2.5 seconds once, then rooms go on from memory |
| 15 people come in at the same moment | 50 of 150 saw an incomplete list of who's there | nobody |
| Something is said in the very moment somebody leaves | they could read 12 of 300 such messages later | none |
| One person sends made-up addresses along | no limit works for them, and 3,000 tries close sign-up for everyone for a day | counted like anybody else |
| One person adds 2,000 songs nobody has looked up yet | everyone else's search waits for minutes | searches take turns |
| One vote in a room with 100 songs | 53 KB for everyone in it | 2 KB |
| An evening of 20 people, 40 songs and 200 messages | 258 MB out of the server | 17 MB |
| The busiest person looks back, with a million messages in the database | 1.5 seconds a page | 0.01 |
| The server stops for an update, with a phone without signal in a room | takes 5 seconds | takes 1 |
| The free room storage is full and lets go of a room with people in it | nothing saves it again until somebody does something there | saved again within a minute |
| The host ends a room while another copy of the server can't reach the storage | whoever is on that copy stays in it | they're sent home once the storage answers |

## Accounts, saved history, safety

| Test | Result |
|---|---|
| Database rules, on a real Postgres: who may sign up, who can read what, blocking, reports, the admin, deleting an account, one year, saving things late, twice or in any order | 26 of 26 |
| Accounts over real connections: genuine and forged tokens, saving, the database being away, suspended accounts, the word filter, closing a room | 16 of 16 |
| One person against everyone: made-up addresses, floods of connections, songs, searches and buttons | 4 of 4 |
| Servers that die or stop: with one copy, with two, while the database is asleep, after a mistake | 5 of 5 |
| The word filter: every word on the list, words dressed up, innocent words | 6 of 6 |
| All server tests together | 210 of 210 |
| **On the genuine Supabase** (its Postgres, sign-in, API and functions, running here in Docker): the database rules, accounts and dying servers once more, and a backup brought back into an empty project | 48 of 48, and Supabase's own check for open doors has nothing to warn about |
| Account screens in Chrome: signing up, a forgotten password, history, reports, the admin's page, deleting an account, the web pages, and the check of the real site, tried here first | 83 of 83, on the genuine Supabase as well |
| The whole app with everyone signed in | 191 of 191 |
| The whole app without accounts | 192 of 192 |
| Music on a locked phone | 27 of 27 |
| Nine screen sizes, 320 to 1440 pixels wide | 1175 of 1175 |
| The Docker image: built, started, killed with people in a room (back after 1.4 seconds, with the room), stopped | 5 of 5 |

One of these tests found a real hole before anyone could use it: a browser could claim someone else's place in a room by naming their account. It's closed, and several versions of the trick are now tests.

## The real site

After the update to 5.1.0, a real Chrome on one of GitHub's computers in America visited sumit-labs.me three times, with real music from the internet and throwaway accounts that it deleted again (`tests/browser/live.mjs`, Actions, **Live site**). The site passed everything. The first visit stopped halfway because of a mistake in the test itself; the third passed 50 of 50.

| What | Result |
|---|---|
| Home filled with music | 1.1 seconds |
| Shelves on Home | all 13 have music, 19 to 40 songs or stations each |
| Covers of the 40 trending songs | all load, 3 to 9 of them from a spare server |
| One tap on a song until sound, signed in | 1.9 to 2.6 seconds |
| Somebody new taps a song, makes an account and hears it | 5 to 6.4 seconds after the last button. From America: the database is in Mumbai |
| What they write is in their history | after 8.5 to 11.4 seconds |
| They delete their account on the page | gone at once |
| Getting an account past Humtaal's own sign-up | refused |
| Pretending to come from another internet address | not believed, by the live server or by sign-up |
| A friend opened the link and heard it | 1.4 seconds |
| Difference between the two of them | 9 to 74 thousandths of a second |
| Music with the page hidden, like a locked phone | played on |
| Next song while hidden | started by itself from its first note, already loaded. No silence over 0.12 s |
| Live Bollywood stations while hidden | 4 or 5 of 5 played |
| Loud mode on two devices | 2 to 12 thousandths apart, by the clocks of their sound cards |
| A planned party | link and calendar say when, and the music started by itself. Phones knew 1.4 s ahead |
| Friends, a guest who only adds songs, a radio show, the dance floor | worked |
| Voice with Bluetooth earbuds, on a pretend phone | the friend and the real song were both heard, and the song played on after leaving voice |
| The site with the internet really switched off | opened, two phones joined by scanning, a song played 2 to 3 thousandths apart |
| Chat, search, reactions on the line, group picks, invite preview, www address | worked |
| The first visitor while the free live server sleeps (once, with 4.2.6) | was told it's waking up, and the song started by itself 18 seconds after the page was opened |

YouTube couldn't be judged there. It refuses that computer, even on an empty page.

Earlier visits, with version 4, also found mistakes that no test at home had shown. In a lively room, going on air could leave the microphone off. And some shelves were empty, because Audius turns down too many questions at once. Both are fixed, and there are now tests that put the server far away and a pretend Audius that says "too many".

## On test computers, with generated music

| Test | Checks | Covers |
|---|---|---|
| Server | 132 | rooms, queue, votes, chat, games, limits, who may do what, parties, loud mode, friends, radio shows, music sources, nonsense sent to every event |
| Two server copies sharing Redis | 19 | twenty people adding songs at the same instant, one copy killed mid-song, both restarting, Redis going down, hanging, full, or forgetting everything, a room ended while nobody can be told |
| The watch over the real site | 2 | the owner hears once when something is wrong, in words, and once when all is well again |
| Locked phone | 27 | real hidden tab in Chrome: songs changing, lock-screen buttons, host pausing, server and internet gone, a party starting, a radio show |
| Whole app | 192 | several people in separate browsers: sync, chat, queue, own files, films, YouTube stand-in, radio, game, voice, earbuds on a pretend phone, slow internet, radio show, screen sharing, loud mode, dance floor, friends, guests, a jam without internet, a server restart, waking a sleeping server |
| Whole app, server 0.24 s away | 192 | the same, as if the server were on another continent |
| Screens | 1175 | nine sizes from 320 to 1440 pixels wide, long titles, touch targets, readable text, accessibility (axe) |

GitHub repeats them on every push, except the one with the far server.

**Bluetooth earbuds** were reported by a person: with earbuds, the music went silent while everything else could be heard. On a pretend phone that follows Chrome's rules for Android, joining voice sent the music nowhere. After leaving voice, it came out of the ear speaker. Both are fixed there. The same test showed that earbuds which take over half a second to start made the player jump every 2.5 seconds. Now it settles after one or two jumps. The first version of that fix (4.2.4) also learned from slow downloads, so on slow internet the next song began up to a second early. 4.2.5 learns only from songs that are already on the phone, and a test with slow downloads guards it.

**Readable text** is now measured on every screen, because axe gives up on the way these colours are written. It found two buttons that were nearly invisible: “Join back in” after a pause, and “Listen” when a browser holds the sound back. Both are fixed.

**Between two songs** on a hidden page, counted in the sound itself: 9 to 20 thousandths of a second of silence, and every song starts from its first note.

**Lining up phones by ear** was tested in a pretend room: two phones made late by 60 and early by 25 thousandths were measured exactly. Real speakers and microphones will be less exact. About one recording in ten slipped by 10 thousandths halfway, which Chrome does when it's busy, and then up to 5.0.0 it said it couldn't hear the phones. Now it finds the moment where that happened: 16 of 16 were right on a busy computer, two of them with a slip.

## Load

Pretend people for 30 seconds, on a 4-core test machine that also played the people:

| | 100 rooms of 10, one server | 100 rooms of 10, two copies with Redis | 3 rooms of 200, one server |
|---|---|---|---|
| A host's button reached everyone in the room (95 of 100 times within) | 2 ms | 5 ms | 10 ms |
| Coming into a room (95 of 100 times within) | 88 ms | 223 ms | 386 ms |
| Processor use | 6% of one core | 8 and 7% | 8% |
| Memory | 128 MB | 150 and 152 MB | 148 MB |
| Failed actions, lost connections | 0 | 0 | 0 |

Times leave out the internet between people. The free server is slower than this machine (a tenth of one core) and was not load-tested.

**Nothing piles up.** Twenty people came and went 120 times each, with songs, covers, chat and votes. After 2,400 visits the server held as much in memory as after 400: 18 MB.

## Speed and safety

- Lighthouse, on the home page of this version: phone 95 to 98 for speed in five runs, laptop 100. Accessibility, best practices and SEO 100 on both.
- `npm audit`: no known vulnerabilities.
- Only this site's own pages can open a live connection. Every action is checked on the server. Songs are looked up again at their source. Messages are shown as text, never run.
- A specially made message could stop the live server in versions 4.0 and 4.1. Now every message is handled so that a mistake stays with whoever sent it, and a test sends nonsense to all events.
- A page that nobody touches lets the phone rest. Placeholders on Home used to keep a processor about 30% busy; now it's 6% on the test machine.

## Not tested

- **Real phones.** Everything above is Chrome on computers, set up like a phone. Try a locked Android phone and an iPhone first.
- **Real earbuds.** The fix follows Chrome's own source code, but only a real phone can confirm it.
- **iPhone at all.** Safari can't run on these machines. Apple has open bugs where Home Screen web apps stop between songs, so the advice is to use Safari itself.
- **Loud mode in a real room**, with real speakers and microphones. Bluetooth speakers are the hardest case.
- **A real hotspot.** The phones in the test shared one computer. Some phones keep the devices on their hotspot apart, and then they can't find each other.
- **Films in MP4.** The test films are WebM. MP4 plays where the browser can play it, which is nearly everywhere; MKV mostly isn't.
- **YouTube playing on the real site**, see above.
- **Voice, radio shows and screen sharing between two different networks.** Without a TURN server some strict networks will block them.
- **Google sign-in, Jamendo and YouTube search**, which need keys that aren't set.
- **Many people at once on the real servers.** Supabase and Render were tried with a handful of visitors at a time. The free live server has a tenth of one processor. With two people in a room it used 0.3% of one, and 65 MB of memory.
- **The Android app.** The one in `android/` is an old version that was never built. The new one isn't written yet.

## Known limits

- Songs come from Audius, where artists upload their own music, so film songs are mostly covers and remixes. Uploads that look copied are left out, but some will slip through. Original Bollywood is on the radio stations and YouTube.
- YouTube stops when the phone locks. That's YouTube's rule, and Humtaal follows it.
- Netflix, Prime Video, Hotstar, Spotify and Apple Music don't let other apps play their films and songs. Humtaal doesn't try to get around that.
- When a phone is so busy that its sound stumbles, loud mode notices after about 4 seconds and catches up slowly, so that nobody hears it happen. For up to 9 seconds that phone can be a fiftieth of a second off.
- The last third of a second of each song is left out on purpose: if a song reached its very end, some phones would put the page to sleep.
- One free server is one point of failure. If it restarts, phones keep playing and come back by themselves.
