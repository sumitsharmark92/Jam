# What was tested

Version 4.0.0, 22 December 2026. Only things that were really run are listed. What couldn't be tested is at the end.

## The real site

A real Chrome on one of GitHub's computers visited sumit-labs.me with real music from the internet (`tests/browser/live.mjs`, Actions, **Live site**). Several runs, typical results:

| What | Result |
|---|---|
| Home filled with music | 1.5 to 2.5 seconds |
| One tap on a song, no sign-up, until sound | 2 to 3 seconds |
| A friend opened the link and heard it | 1.5 to 2 seconds |
| Difference between the two of them | 2 to 64 thousandths of a second |
| Music with the page hidden, like a locked phone | played on |
| Next song while hidden | started by itself from its first note, already loaded, no silence over 0.12 s |
| Live Bollywood stations while hidden | 5 of 5 played |
| Chat, search, invite preview, www address | worked |

YouTube couldn't be judged there. It refuses that computer, even on an empty page.

## On test computers, with generated music

| Test | Checks | Covers |
|---|---|---|
| Server | 59 | rooms, queue, votes, chat, games, limits, who may do what, copied uploads |
| Two server copies sharing Redis | 13 | twenty people adding songs at the same instant, one copy killed mid-song, both restarting, Redis itself going down |
| Locked phone | 21 | real hidden tab in Chrome: songs changing, lock-screen buttons, host pausing, server and internet gone |
| Whole app | 97 | several people in separate browsers: sync, chat, queue, own files, YouTube stand-in, radio, game, voice, screen sharing, settings, a server restart, waking a sleeping server |
| Screens | 548 | nine sizes from 320 to 1440 pixels wide, long titles, touch targets, accessibility (axe) |

All passed on the final code. GitHub repeats them on every push.

**Between two songs** on a hidden page, counted in the sound itself: 0 to 12 thousandths of a second of silence, and every song starts from its first note. With the computer kept badly overloaded: 38 to 148.

An earlier build also ran 8 more minutes hidden, across 5 songs, without a stop.

## Load

Pretend people for 30 seconds, on a 2-core test machine that also played the people:

| | 100 rooms of 10, one server | 100 rooms of 10, two copies with Redis | 3 rooms of 200, one server |
|---|---|---|---|
| A host's button reached everyone in the room (95 of 100 times within) | 2 ms | 4 ms | 10 ms |
| Processor use | 4% of one core | 5% each | 6% |
| Memory | 107 MB | 133 and 131 MB | 126 MB |
| Failed actions, lost connections | 0 | 0 | 0 |

Times leave out the internet between people. The free server is slower than this machine but was not load-tested.

## Speed and safety

- Lighthouse, on the home page: phone 88 to 97 for speed in five runs (once 78, while the machine was busy), laptop 100. Accessibility, best practices and SEO 100 on both.
- `npm audit`: no known vulnerabilities.
- Only this site's own pages can open a live connection. Every action is checked on the server. Songs are looked up again at their source. Messages are shown as text, never run.

## Not tested

- **Real phones.** Everything above is Chrome on computers, set up like a phone. Try a locked Android phone and an iPhone first.
- **iPhone at all.** Safari can't run on these machines. Apple has open bugs where Home Screen web apps stop between songs, so the advice is to use Safari itself.
- **YouTube playing on the real site**, see above.
- **Voice and screen sharing between two different networks.** Without a TURN server some strict networks will block them.
- **The free server waking from real sleep.** The waking message was tested with a server that was off.
- **Google sign-in, Jamendo and YouTube search**, which need keys that aren't set.
- **The Docker image and the Android app**, which were never built.

## Known limits

- Songs come from Audius, where artists upload their own music, so film songs are mostly covers and remixes. Uploads that look copied are left out, but some will slip through. Original Bollywood is on the radio stations and YouTube.
- YouTube stops when the phone locks. That's YouTube's rule, and JamRoom follows it.
- The last third of a second of each song is left out on purpose: if a song reached its very end, some phones would put the page to sleep.
- One free server is one point of failure. If it restarts, phones keep playing and come back by themselves.
