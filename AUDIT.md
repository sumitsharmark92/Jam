# What was tested

Version 5.0.0, 24 December 2026. Only things that were really run are listed. What couldn't be tested is at the end.

**Version 5.0.0 isn't online yet.** It was tested on test computers only, with a stand-in for Supabase's sign-in service. The section "The real site" below is about version 4.2.6, which is what sumit-labs.me runs.

## New in 5.0.0: accounts, saved history, safety

| Test | Result |
|---|---|
| Database rules, on a real Postgres: who may sign up, who can read what, blocking, reports, the admin, deleting an account, one year | 20 of 20 |
| Accounts over real connections: genuine and forged tokens, saving, the database being away, suspended accounts, the word filter, closing a room | 13 of 13 |
| The word filter: every word on the list, words dressed up, innocent words | 6 of 6 |
| All server tests together | 150 of 150 |
| Account screens in Chrome: signing up, a forgotten password, history, reports, the admin's page, deleting an account, the web pages | all passed |
| The whole app with everyone signed in | 185 of 185 |
| The whole app without accounts | 182 of 184. The two were fixed and passed when run again |
| Music on a locked phone | 27 of 27 |
| Nine screen sizes, 320 to 1440 pixels wide | 1175 of 1175 |

One of these tests found a real hole before anyone could use it: a browser could claim someone else's place in a room by naming their account. It's closed, and several versions of the trick are now tests.

## The real site

A real Chrome on one of GitHub's computers visited sumit-labs.me with real music from the internet (`tests/browser/live.mjs`, Actions, **Live site**). Typical results of several runs:

| What | Result |
|---|---|
| Home filled with music | 0.8 to 2.5 seconds |
| Shelves on Home | all 13 have music, 19 to 40 songs or stations each |
| Covers of the 40 trending songs | all load, 1 to 6 of them from a spare server |
| One tap on a song, no sign-up, until sound | 2 to 3 seconds |
| A friend opened the link and heard it | 1.5 to 2 seconds |
| Difference between the two of them | 2 to 64 thousandths of a second |
| Music with the page hidden, like a locked phone | played on |
| Next song while hidden | started by itself from its first note, already loaded. No silence over 0.12 s, once 0.15 s |
| Live Bollywood stations while hidden | 4 or 5 of 5 played |
| Loud mode on two devices | 2 to 10 thousandths apart, by the clocks of their sound cards |
| A planned party | link and calendar say when, and the music started by itself. Phones knew 1.4 s ahead |
| Friends, a guest who only adds songs, a radio show, the dance floor | worked |
| Voice with Bluetooth earbuds, on a pretend phone | the friend and the real song were both heard, and the song played on after leaving voice |
| The site with the internet really switched off | opened, two phones joined by scanning, a song played 0 to 3 thousandths apart |
| Chat, search, reactions on the line, group picks, invite preview, www address | worked |
| The first visitor while the free live server sleeps (once) | was told it's waking up, and the song started by itself 18 seconds after the page was opened |

YouTube couldn't be judged there. It refuses that computer, even on an empty page.

These runs also found mistakes that no test at home had shown. In a lively room, going on air could leave the microphone off. And some shelves were empty, because Audius turns down too many questions at once. Both are fixed, and there are now tests that put the server far away and a pretend Audius that says "too many".

## On test computers, with generated music

| Test | Checks | Covers |
|---|---|---|
| Server | 98 | rooms, queue, votes, chat, games, limits, who may do what, parties, loud mode, friends, radio shows, music sources, nonsense sent to every event |
| Two server copies sharing Redis | 13 | twenty people adding songs at the same instant, one copy killed mid-song, both restarting, Redis itself going down |
| Locked phone | 27 | real hidden tab in Chrome: songs changing, lock-screen buttons, host pausing, server and internet gone, a party starting, a radio show |
| Whole app | 186 | several people in separate browsers: sync, chat, queue, own files, films, YouTube stand-in, radio, game, voice, earbuds on a pretend phone, slow internet, radio show, screen sharing, loud mode, dance floor, friends, guests, a jam without internet, a server restart, waking a sleeping server |
| Whole app, server 0.24 s away | 186 | the same, as if the server were on another continent |
| Screens | 1175 | nine sizes from 320 to 1440 pixels wide, long titles, touch targets, readable text, accessibility (axe) |

GitHub repeats them on every push, except the one with the far server.

**Bluetooth earbuds** were reported by a person: with earbuds, the music went silent while everything else could be heard. On a pretend phone that follows Chrome's rules for Android, joining voice sent the music nowhere. After leaving voice, it came out of the ear speaker. Both are fixed there. The same test showed that earbuds which take over half a second to start made the player jump every 2.5 seconds. Now it settles after one or two jumps. The first version of that fix (4.2.4) also learned from slow downloads, so on slow internet the next song began up to a second early. 4.2.5 learns only from songs that are already on the phone, and a test with slow downloads guards it.

**Readable text** is now measured on every screen, because axe gives up on the way these colours are written. It found two buttons that were nearly invisible: “Join back in” after a pause, and “Listen” when a browser holds the sound back. Both are fixed.

**Between two songs** on a hidden page, counted in the sound itself: 9 to 20 thousandths of a second of silence, and every song starts from its first note.

**Lining up phones by ear** was tested in a pretend room: two phones made late by 60 and early by 25 thousandths were measured exactly. Real speakers and microphones will be less exact.

## Load

Pretend people for 30 seconds, on a 2-core test machine that also played the people:

| | 100 rooms of 10, one server | 100 rooms of 10, two copies with Redis | 3 rooms of 200, one server |
|---|---|---|---|
| A host's button reached everyone in the room (95 of 100 times within) | 2 ms | 4 ms | 7 ms |
| Processor use | 4% of one core | 5 to 6% each | 7% |
| Memory | 120 MB | 153 and 142 MB | 136 MB |
| Failed actions, lost connections | 0 | 0 | 0 |

Times leave out the internet between people. The free server is slower than this machine but was not load-tested.

## Speed and safety

- Lighthouse, on the home page: phone 89 to 98 for speed in five runs, laptop 100. Accessibility, best practices and SEO 100 on both.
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
- **Accounts on the real Supabase service.** The stand-in follows its documented answers, but only the real one can confirm it.
- **The far server with version 5.0.0.** The last full run was with 4.2.6.
- **The Docker image**, which was never built.
- **The Android app.** The one in `android/` is an old version that was never built. The new one isn't written yet; see HANDOFF.md.

## Known limits

- Songs come from Audius, where artists upload their own music, so film songs are mostly covers and remixes. Uploads that look copied are left out, but some will slip through. Original Bollywood is on the radio stations and YouTube.
- YouTube stops when the phone locks. That's YouTube's rule, and Humtaal follows it.
- Netflix, Prime Video, Hotstar, Spotify and Apple Music don't let other apps play their films and songs. Humtaal doesn't try to get around that.
- The last third of a second of each song is left out on purpose: if a song reached its very end, some phones would put the page to sleep.
- One free server is one point of failure. If it restarts, phones keep playing and come back by themselves.
