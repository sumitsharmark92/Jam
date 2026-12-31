# What was tested

Version 8.1.0, 31 December 2026. Only things that were really run are listed. What couldn't be tested is at the end.

**Version 5.1.0 has been online since 24 December 2026.** Before that it was tested on test computers, and afterwards on the real site: see "The real site" below. **Version 6.0.0 has been online since the evening of 25 December 2026.** Right after the update a real Chrome on GitHub's computers visited the real site twice, with real music and throwaway accounts, and everything passed. YouTube's search was asked on the real site and answered with the right songs; whether its videos play couldn't be judged there, because YouTube refuses that computer.

## New in 8.1.0: a homepage that is a room

The owner wrote down how the homepage has to look, feel and move. Somebody new now finds a dark room with five people in it, and is asked for nothing but a name. Everybody else goes straight to the app, as before.

| What happens | Result |
|---|---|
| Somebody new opens the site | one headline, one line, one form. No menu, no prices, no account |
| The beat | 92 to the minute, hard on one and softer on three. The lights rise within two pictures of the kick |
| The two clocks in the corner | show the room's time, a few thousandths of a second apart |
| The sound | never by itself. After a tap it comes in where the room is: what's heard lands on the beat that's seen, less than a thousandth of a second apart, counted in the sound itself. It ends after twelve seconds |
| Name and *Start* | they're in a room of their own, under that name |
| Name, code and *Join* | they're in that room, and nobody asks again. While the code is typed it says which room it is and what plays there, and the page takes the colour of that song |
| A code that no room has, or half a code | it says so, and goes nowhere |
| A slow line | *Start* says that the room is opening, and shows no other start page on the way |
| Somebody who has been here before, the installed app, the Android app, an invite link, a song from another app | the app at once. Rehearsed with 8.0.1 stored in the browser on the day this version replaces it: the app every time, under the same name, also before the new version is stored, and without internet |
| Only a keyboard, no mouse | the Tab key gets to everything, the speaker in the corner too; Page Down goes from scene to scene |
| No movement wanted (a setting of the phone) | the strongest moment of the beat, standing still |
| Sizes from 320 to 2560 pixels wide, upright and lying | everything is inside the window, nothing lies over anything else, every key is large enough for a finger (44 points), all text is readable, and the accessibility checker finds nothing. Measured at eleven sizes, looked at in fourteen |

**It's light:** 180 kB in 15 files, pictures and type included. With the processor slowed down six times the headline stands there after 0.3 seconds, and every scene needs less than 16 thousandths of a second for a picture, so it runs at full speed. Before that was measured, two of the five scenes only managed half of it: every scene drew, also those nobody could see.

**Found on the way and mended:** a friend's question that comes while the phone is locked, or while another app is open, slides in when you're back. It could be answered while it still moved, so a tap meant for something else could say yes, and a real yes could miss its key. Now it counts once it stands still in front of you.

**Not tested:** real phones, how the twelve seconds of music sound to an ear, and the look on a poor screen in the sun.

## New in 8.0.1: a shared screen is large

The owner reported that friends see a shared screen very small, and that the big view doesn't make it larger. Both were true. On a phone held upright a laptop's screen was 390 points wide in the room and 390 in the "full size", because full screen only added black above and below. Now it lies on its side and is 693 wide, more than three times the area, with two fingers it gets up to six times larger, and a tap on the picture is enough. In the room it's larger too, most of all beside a YouTube video (300 before, 390 now) and on a laptop (676 before, 769 now).

`ws`, which carries the live connections, is a newer version: since the end of December 2026 it's publicly known how to slow down or stop a server with the older one.

## New in 8.0.0: everybody is a bar of light, and an easier app

The owner asked for a better and easier look, worked out from research. In a room the song's cover fills the top, every friend is a bar of light in front of it, every key has its word, and one bar at the bottom holds *Songs, Chat, Add song, People* and *More*.

| What happens | Result |
|---|---|
| Somebody new opens OneMeet | a name is the only thing it asks for, and without one it says why no room starts |
| A friend taps the link | the first picture already says whose room it is and what plays there, with the cover; then the lights of the people in there come on, and nothing moves |
| Somebody presses a button before the program has arrived | a light runs through it, and it's done as soon as it can be, with the name typed in the meantime |
| A list changes between pressing and letting go | the press counts, and never for a song or a friend that moved there |
| The first song in a silent room | takes whoever tapped it into the room, to see it light up; *+* leaves them in the search |
| The song plays | the bars dance in its tempo, on every phone the same step within 3 thousandths of a second; they stand still when it does |
| Somebody writes, laughs, sends flames | it rises from their own bar, on every screen |
| A friend asks to come in | the question stands above the keys, not on them, and a tap that was meant for something else isn't a yes |
| A song in the search | says *Keeps playing with your phone locked* or *Needs the screen on* |
| A video | nothing lies over it, not the friends, not their words |
| Long titles, nine sizes from 320 to 1440 pixels wide | nothing cut off, nothing spills sideways, everything large enough for a finger, all text readable |
| Movement switched off on the phone | the bars stand still, and the page doesn't move in secret either |

**A slow phone**, that is Chrome with the processor slowed down four times and six people in the room: 60 pictures a second with music, with flames, with the chat open. The next song's name is there after 0.09 seconds. The concert hall from before needed the graphics chip; the new room is ordinary page, and a test looks that it never asks for one.

Found on the way and mended: a friend's question covered the play keys on phones; with accounts on, a visitor was asked for a name and an account at once; choosing a room colour ended in an error; for whoever has movement switched off, every new song started over 6,000 tiny changes, now a handful; songs without a cover could come out olive or brown.

Two more came to light at the very end. **A room's video in the small window was 1.6 to 3 seconds behind the room, on every phone.** The app told the window's page how long ago the tap was, but the page only starts after Android has got it ready, and that time was missing. Now it's told the moment itself, and after a slow start of the video it catches up once. **The soft light behind a room drifted by half a dot a second.** Nobody saw it, and a phone had to draw the whole screen anew for it sixty times a second. It stands still now, and all that stands still lies in one layer under the dancing lights. Drawing a room takes 17% of one processor core instead of 40%, measured here on a computer without a graphics chip (7.5.1: 10%).

**Sharing a phone's screen could end by itself right after it began.** Android tidies up the page with the question when another app opens, and the app took that for "OneMeet was swiped away". It happened on a slow virtual phone in about one of five tries, and it was in earlier versions too. Now only swiping away OneMeet itself ends it, and closing the small video window doesn't either.

**“Join” could be half hidden in the Android app.** Chrome counts its address bar into the height unit `dvh` for the first seconds, though the app has none. So the page was 56 points too tall, and its lowest button lay behind Android's bar. In the app the heights come from `svh` now, which is right from the start.

**The first seconds**, on a slow line (0.3 seconds away, 200 kB a second) and with a phone slowed down four times: whoever taps an invite link sees whose room it is and what plays there after 1.5 seconds. In 7.5.1 it's 4 seconds, and until then a dark page and another one. Home used to be a page with a hole in it until the program arrived, without the start button and the name field. Now it stands there complete in the first picture.

**Not tested:** real phones. How the new look feels under a thumb, in the sun, or on an iPhone, only people can say.

## New in 7.6.0: a room's video in a small window

In the Android app, the room's menu has *Keep this video if I switch apps*. The owner asked for it. It opens the room's YouTube video in a window of the app, and that becomes a small one over other apps. Tried on virtual phones with Android 11, 14 and 16, with a stand-in for YouTube's player.

| What happens | Result |
|---|---|
| *Keep this video if I switch apps* | the window opens where the room is in the video; the page is quiet on this phone only, and the room plays on |
| Home, or straight into another app | the video comes along and plays on |
| The screen goes off | it waits, and then goes on where it would be by now |
| *Join back in*, in the room | the window closes, and the phone is back in step with everyone |
| The video ends, or Back | the window closes |
| A link with anything but a video | opens nothing |
| A phone without Android System WebView | says so; before the fix, the app crashed there |
| An older app, a browser, or a song that plays with the phone locked | the menu doesn't have it |

Found on the way and mended: opened from the room, the small window was a black corner on Android 14. It has a place of its own in Android's stack now (`taskAffinity` in the manifest).

YouTube's real player, in the signed app on Android 14 and 15: it loaded each of ten times, and the window stayed. In an earlier try on Android 14 the window had gone away once by itself; the reason isn't known, and it didn't happen again.

**Not tested:** a real YouTube video playing in it. YouTube asks test computers to sign in, so only a real phone can show that. The window plays one video and doesn't follow the room when somebody skips or pauses.

## New in 7.5.1: a tap in a room stays in the room

The main button for a Spotify song opened Spotify's app, so the song left the room and only one person heard it. The owner found that.

| What happens | Result |
|---|---|
| A song that isn't on Audius is tapped | the main button plays its video here for everyone; *Leave for the Spotify app* comes second, and says that only you hear it there |
| A playlist from Spotify | *Play together here* is the first and only big button |
| *Connect Spotify* | says that it brings lists of songs, and that Spotify's own music plays only in the Spotify app |
| `/api/sources` asks a station | with a name now: one that every listener heard answered 401 to nobody |

**Not possible:** Spotify's music in the room itself. [Its rules](https://developer.spotify.com/policy) forbid apps that mix it with other services' music, copy one of Spotify's own features (its Jam) without written permission, or play one source to several people.

## New in 7.5.0: nobody can knock it over

A look at the whole app for security, many people at once, and things that fail. What was found, what changed and what to set is in [SECURITY.md](SECURITY.md).

| What happens | Result |
|---|---|
| A guest sends the longest nonsense there is | everybody else's answers still come in well under a second |
| A guest floods the connection | that one is cut off, nobody else notices |
| Something too big, too deep, too slow, of the wrong kind, or from another site | refused, with a short answer that shows nothing of the inside |
| Every kind of message and address | has a strict form; the browser tests also look that the page itself is never refused |
| A music service is down | after five failures it's left alone for a while, and the last good answer is shown |
| Somebody tries to send the server to a private address | it never connects |
| The page's own code doesn't arrive | it says so, with a way to try again |

Found on the way and fixed: the lock screen's *previous* and moving along the line did nothing on some phones; a friend's earbuds, taken out, now pause only that friend's phone. After somebody pressed *Delete everything*, the others’ screens weren’t told (since 7.3.0; the deleting itself worked).

**Not tested:** a real attack from many computers at once.

## New in 7.4.0: send the link in any app, and friends run the music too

| What happens | Result |
|---|---|
| *Invite* | a row of apps: WhatsApp, Instagram, Telegram, Messages, Email, and *More* for the phone's own share sheet. Each opens with the words and the link, and there you pick who gets it |
| Instagram | it takes no ready-made text from a website, so the link is copied, its messages open, and you paste |
| A friend taps the link | any name, and they're in |
| They press play, pause, next, back, move along the line, tap a song | it happens for everyone, and the others read who paused or skipped |
| *Sound*, *Pause just for me* | only this phone is quiet |
| An open room, where strangers can come in | the music stays with the host, unless they switch it on |
| *Room settings*, *Play, pause and change songs* off | only hosts, and a vote to skip for the others, as before |
| Songs are approved first | "Play now" from a friend waits for a yes as well |

Still only for hosts: room settings, removing or muting people, ending the room, radio shows, loud mode, emptying the queue.

Found on the way and fixed: a paused YouTube video often didn't start again when clicked, because the page stopped it while it was still loading; a phone that leaves the page stops its video, and that can no longer pause the room; pausing and playing on a phone now always opens the sound anew, which helps when earbuds went quiet; on a small phone the hint beside a YouTube video filled the page and pushed the play button out of sight (online for hosts since 6.2.0), now it's small; the laptops in the browser tests said they were Android phones.

**Not tested:** whether WhatsApp, Instagram, Telegram and the others really open on a real phone. The addresses are the official ones of [WhatsApp](https://faq.whatsapp.com/5913398998672934/) and [Telegram](https://core.telegram.org/widgets/share). Instagram publishes none for its messages, so the ones used here are commonly known ones, and that's why the link is copied as well.

## The owner's logo

On 27 December 2026 the owner sent their own logo: an open ring, half gold, half light, around an M made of sound bars. It replaces the two beams everywhere: header, menu, small pages, browser tab, Home Screen icons, notifications, link preview, screenshots, and the Android app (icon, one-colour icon, start screen), which is why there's an app 7.3.0. Large places show the original picture (`public/icons/mark.webp`, the PNG icons), the lettering is traced from it (`word.svg`), and tiny places use the same shapes redrawn (`icon.svg`, `favicon.ico`, `badge.png`), because the picture blurs below about 40 pixels. Addresses of changed icons end in `?2`, so nobody keeps the old one from their cache.

## New in 7.3.0: a name in lights, and everything that's saved

| What happens | Result |
|---|---|
| Somebody types their name | it goes up in lights over the stage, as large as it fits |
| They come back, or open an invite | nobody asks for the name again. Until now every invite did |
| *You*, *See everything that's saved* | every single thing in the browser has a line, also one that nobody described; files, permissions, and what the live server knows |
| *Delete everything* | this device, and on the live server the messages, likes and notification address, and the name in the lists of hosts. Until now only this device |
| Somebody asks the live server about a room they were never in | it tells nothing, not even that the room exists |

## New in 7.2.0: nobody waits

| What happens | Result |
|---|---|
| Somebody taps a song while the live server sleeps | the song plays, a small pill says that the room is opening, everything else stays usable |
| The server wakes up | the room opens around the song at the same place, without a break |
| They call it off | music and room are off |
| A shelf on Home doesn't load | once more, then what stood there last time, then radio. No error box |
| *Only music that plays in the background*, beside *Start a room* | the room leaves YouTube out from the start |
| The browser holds the sound back | one large button, *Jump back in* |

## New in 7.1.0: Spotify playlists play in Spotify, YouTube only when asked

| What happens | Result |
|---|---|
| *Play in Spotify* on a playlist or a song | opens it in Spotify's own app or page, and the room pauses for that person only |
| *Play together here* | only songs that go on in the background; none goes to YouTube by itself |
| A song that isn't on Audius | a choice: Spotify, its YouTube video, or nothing. Never another song in its place |
| Somebody pastes a YouTube link | plays at once, if that takes nobody's song |
| A link to a page with its own player (Vimeo, Facebook, X …) | a short word why, and the way to share the screen |

Of 16 well-known songs, tried with the real Audius on this day, 7 had a match there.

**Not tested:** Spotify's own app on a phone.

## New in 7.0.0: OneMeet, and everyone brings a light

The app was called Humtaal until this version. Name, logo, icons and pages are new. Rooms, libraries, settings, the site's address and the Android app's package stay, so nobody loses anything.

| What happens | Result |
|---|---|
| Somebody new types a name | their light comes on, in the colour they pick |
| The room's buttons | a word under each, also said to people who use their voice or a screen reader |
| An empty room | its code stands on the big screen |

One mistake was found by the tests: with words under them, two buttons were called something else for people who use their voice.

**Not tested:** real phones.

## New in 6.4.0: just a name, and Connect Spotify

| What happens | Result |
|---|---|
| Somebody new opens the site | asked for a name, nothing else; without one no room starts, and it says why |
| Two people called Sumit in one room | two people, one owner |
| Reporting and blocking without an account | the report arrives, the blocked person's words disappear |
| Back from Spotify with a yes | 55 songs of one playlist and the liked ones come along, a closed playlist is mentioned, no secret is sent, nothing stays behind |
| An answer from Spotify that belongs to another browser | refused |
| Somebody who isn't on Spotify's list | told so, and shown the way that works for everybody |

One mistake was found this way: after typing a name, a tap on *Start a room* missed, because the page moved under the finger.

**Not tested:** Spotify itself. Its page and answers were a stand-in here, built from its documentation.

## New in 6.3.0: other music while YouTube can't play

| What happens | Result |
|---|---|
| Somebody watching a video switches to another app: Chrome on a computer, page really hidden | the video stops, other music starts after 0.4 seconds |
| The same on virtual phones with Android 14, 15 and 16 | other music after 1.8 to 4.5 seconds, and it goes on: 6 of 6 runs |
| That song ends | another one follows |
| *Next* and *pause* on the lock screen meanwhile | change only this phone, the others go on watching |
| The room moves on to a song that may play in the background | the room's own music again, in step |
| Coming back | the other music stops, the video goes on a tenth of a second from where the room is |
| Switched off in *Listening options* | quiet, as before |

**Not tested:** a real phone, and iPhones, where the system may not let a page start other music by itself. Then it stays quiet, as before.

## New in 6.2.0: calling people back, and a tidy Home

| What happens | Result |
|---|---|
| The encryption of a notification, against the example in the standard (RFC 8291) | letter by letter the same |
| A host calls: a pretend push service gets the letter, a pretend browser opens it | right words, right room, signed by this site |
| Somebody who never turned calls on, an address that's gone, a guest who tries to call, the same person twice | nothing sent |
| A call reaches Chrome with OneMeet in the background | shows as a notification that leads into the room |
| A room that has ended | leaves *Your rooms* by itself. Any other goes with one tap |
| The signed Android app with the real site, on virtual phones with Android 14, 15 and 16 | full screen, no address bar |
| A framed video when the phone's Home button is pressed, full screen before (Android 15) | Chrome stops it. So YouTube can't go on in a small window |

**Not tested:** a call through Google's or Apple's real service, and the app on a phone whose default browser isn't Chrome.

## New in 6.1.0: reels together, and the way to the Android app

| What happens | Result |
|---|---|
| One tap on *Reels together*: three people see the same Short, with the music paused | yes, under 0.3 seconds from where they should be |
| Two people swipe at the same moment | one reel further, not two |
| A swipe that ends over the video | counts |
| A link to an Instagram reel, pasted below the reel, in the search, or sent with *Share* from another app | comes next for everybody, in Instagram's own frame |
| Nine points of the reel, on a phone and two laptops | nothing covers it |
| Reels end | the music goes on |
| YouTube's search asked with the real key, two topics | 50 Shorts each, 9 to 29 seconds long |

Until 6.0.0 the site told people on a phone that the Android app can share the screen, but not where to get it. Now there's a page for it, `/app`.

**Not tested:** real Shorts and real Instagram reels playing, because neither YouTube nor Instagram can be reached from the test computers.

## New in 6.0.0: the new look, YouTube in the search, playlists from Spotify

| What happens | Result |
|---|---|
| The hall hangs the song's cover exactly where the page has room for the big screen, and a friend's flames burn on everybody's screen | yes |
| A phone without a graphics chip, or with "Less motion", shows the same hall as a picture | yes |
| A graphics chip that never finishes its first picture, or needs an eighth of a second for each | the plain picture stays or takes over, and the phone remembers it for a month |
| A swipe over the big screen turns it to the next song, for everyone. A small nudge changes nothing | yes |
| Friends and their words stand in front of a YouTube video, never over it: 15 points of the player, on a phone | nothing covers it |
| A song that only YouTube has is found without pressing Enter, comes first, and one tap adds it. A song that's on Audius comes first, because it plays with the phone locked | yes |
| Spotify's own file (made up here, in the shape Spotify uses) dropped on the window, zipped or not: the same playlists, names, songs and order, other files in the zip aren't opened | yes |
| *Play* on such a playlist: the first song starts, the others follow a few at a time, the one that nobody has is left out | yes |
| Tables from export tools, .m3u, and lists copied as text, in any script | 6 of 6 |
| Work for the processor while the hall moves, on this computer slowed to a quarter | busy about an eighth of the time, with 54 to 60 pictures a second |
| Somebody comes in mid-song on a weak computer (two processor cores for four browsers, no graphics chip): how far their sound is behind at first, middle of 9 people, measured twice | 5.2.0: 106 and 127 thousandths of a second. Now: 65 and 64 |
| Lighthouse on Home, phone / laptop | speed 93 / 100, accessibility, best practices and SEO 100 on both |

Checking it on nine sizes and with the old tests found mistakes before anyone saw them: messages lay over the buttons under the stage, the play button above an open sheet took no taps, on a laptop friends' heads reached a little into a video, and a very large Spotify library would have been sent to the account again and again without ever fitting. All are fixed.

**The new look first made people late.** On a weak computer, somebody who came in mid-song started about 180 thousandths of a second behind, and one in five more than 600 for a moment; before the new look it was 110 to 160. The room was being drawn just when the sound should start. Now the picture comes first, then the sound, at the place where the room is by then. The gap is about half of what it was in 5.2.0.

The drawing was seen here on a computer that only pretends to have a graphics chip. How smooth it is, and how warm it makes a phone, only a real one can say.

**Android 16 on a virtual phone.** Virtual phones have no graphics chip; the processor does its work. With Android 16 and the software that's normally used for it (SwiftShader), the whole virtual phone died in most runs with the new look, and never with the old one (8 of 8 fine). Leaving out single parts of the design didn't change that, leaving out everything that's painted did. With three other kinds of drawing software the phone stayed alive in 9 of 9 short runs, but 4 of them ran out of time. So the crash belongs to SwiftShader, and the new look gives a phone more to draw. Android 8, 11, 14 and 15 pass everything. **A real phone with Android 16, and a cheap one, should be tried early.**

## New in 5.2.0: the Android app

The whole app runs on virtual phones on GitHub's computers, with a live server and with friends in real Chrome windows who watch (`tests/android`, Actions, **Android app**). On every change, a phone is operated like a person would: tapping, saying yes to Android's own questions, opening other apps.

| What happens | Android 8 | 11 | 14 | 16 |
|---|---|---|---|---|
| The question says which room will see the screen, whose ticket it is and how many people are there, before anything is shown | yes | yes | yes | yes |
| Friends see the whole phone, upright, also when another app opens. Until they see it: 0.1 to 0.3 seconds | yes | yes | yes | yes |
| They hear what that app plays, left and right as it should be | Android can from 10 on | yes | yes | yes |
| Somebody comes in while nothing moves on the phone, and sees it within about a second | yes | yes | yes | yes |
| The phone is turned, and the picture turns | yes | yes | yes | yes |
| Wi-Fi is cut and mobile data takes over: the picture is back by itself, 0.3 seconds after Android has found the new network (Android itself takes about a second for that, once almost three) | can't be tried | yes | yes | yes |
| Five friends watch, and each gets a smaller picture. When four leave, the fifth gets the full one again | yes | yes | yes | yes |
| Packed as H.264, through the code that drives a real phone's video chip: right colours, turning, coming in later, five friends | yes | yes | yes | yes |
| A video chip that takes every picture and delivers nothing: the processor takes over, and friends see the screen after 8 to 9 seconds | yes | yes | yes | yes |
| A film moves the whole time. Different pictures a second, packed by the processor / as H.264. (Virtual phones have no video chip, so everything here is done by a few slow processors) | 15 / 14 | 11 / 3 | 13 / 7 | 8 / 4 |
| Sharing is started and stopped eight times in a row, and friends see it every time. The slowest start | 0.3 s | 1.7 s | 1.7 s | 1.7 s |
| The phone is locked and opened again, and the picture goes on | yes | yes | yes | yes |
| *Stop sharing* in the notice ends it for everyone | yes | yes | yes | yes |
| A made-up link leads nowhere | yes | yes | yes | yes |
| The site in the app: full screen, no address bar. *Share your screen* in a room opens the app's question | no Chrome there | no Chrome there | Chrome 113 | Chrome 133 |
| The room's music plays on while she's in another app, and friends don't hear it twice | | | yes | yes |
| Invite links open in the app, and *Share* in another app lands in the search | | | yes | yes |

On a fifth phone, with Android 15, the app exactly as people get it opened the real site and found the real live server.

These were found on the virtual phones, and fixed. Otherwise the first real ones would have found them:

- The app crashed the moment sharing began: a part that the video library needs had been left out to save space. It also crashed when opening the site.
- *Share, OneMeet* in other apps only opened Home, on the website as well. Browsers leave out a mark that the site was waiting for.
- On Android 16 a new room was bright blue instead of golden brown: that colour lies a hair outside what a screen can show.
- After Wi-Fi was cut, friends saw a still picture for five seconds.
- On Android 14, sharing often began without a picture: Android says yes and then sends nothing. Now the app notices after a second and sets the capture up again, which it had to do up to five times in eight starts.
- With H.264 on Android 14 and 16, the picture could freeze as soon as nothing had moved for a moment.
- When the very first request for a picture got lost, the friend never saw anything. And all shared sound arrived in mono, from laptops too.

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
| A phone's screen as the live server sees it: tickets, lost signals, two copies of the server, everything that may end it | 11 of 11 |
| All server tests together | 265 of 265 |
| **On the genuine Supabase** (its Postgres, sign-in, API and functions, running here in Docker): the database rules, accounts and dying servers once more, and a backup brought back into an empty project | 48 of 48, and Supabase's own check for open doors has nothing to warn about |
| Account screens in Chrome: signing up, a forgotten password, history, reports, the admin's page, deleting an account, the web pages, and the check of the real site, tried here first | 83 of 83, on the genuine Supabase as well |
| The whole app with everyone signed in | 276 of 276 |
| The whole app with just a name | 301 of 301 |
| Music on a locked phone | 34 of 34 |
| Nine screen sizes, 320 to 1440 pixels wide | 1217 of 1217 |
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
| Getting an account past OneMeet's own sign-up | refused |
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
| Server | 270 | rooms, queue, votes, chat, games, limits, who may do what, parties, loud mode, friends, radio shows, music sources, nonsense sent to every event, floods, a crash. Also two server copies sharing Redis: twenty people adding songs at the same instant, one copy killed mid-song, both restarting, Redis going down, hanging, full, or forgetting everything, a room ended while nobody can be told. And the watch over the real site: the owner hears once when something is wrong, in words, and once when all is well again |
| Locked phone | 36 | real hidden tab in Chrome: songs changing, lock-screen buttons, host pausing, server and internet gone, a friend's question from meanwhile, a party starting, a radio show |
| Whole app | 388 | several people in separate browsers: the homepage and the way from there into a room, sync, chat, queue, own files, films, YouTube stand-in, radio, game, voice, earbuds on a pretend phone, slow internet, radio show, screen sharing, loud mode, dance floor, friends, guests, a jam without internet, a server restart, waking a sleeping server |
| Whole app, server 0.24 s away | 388 | the same, as if the server were on another continent. Lining up phones in loud mode needed a second try: the test's pretend microphone had lost 10 ms of sound |
| Screens | 1989 | nine sizes from 320 to 1440 pixels wide, the homepage at two more, long titles, touch targets, readable text, accessibility (axe) |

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

- `npm audit`: no known vulnerabilities.
- Only this site's own pages can open a live connection. Every action is checked on the server. Songs are looked up again at their source. Messages are shown as text, never run.
- A specially made message could stop the live server in versions 4.0 and 4.1. Now every message is handled so that a mistake stays with whoever sent it, and a test sends nonsense to all events.
- A page that nobody touches lets the phone rest. Placeholders on Home used to keep a processor about 30% busy; now it's 6% on the test machine.

## Not tested

- **Real phones.** Everything above is Chrome on computers, set up like a phone, or a virtual phone. Try a locked Android phone and an iPhone first.
- **The Android app on a real phone.** Its real video chip, how warm it gets, and what it costs the battery. Some makers (Xiaomi, Oppo, Vivo) close apps in the background to save power, which may end a share.
- **A shared phone screen between two real networks,** for example mobile data and a friend's Wi-Fi. Without a TURN server some pairs of networks won't connect, and the friend sees nothing.
- **Real earbuds.** The fix follows Chrome's own source code, but only a real phone can confirm it.
- **iPhone at all.** Safari can't run on these machines. Apple has open bugs where Home Screen web apps stop between songs, so the advice is to use Safari itself.
- **Loud mode in a real room**, with real speakers and microphones. Bluetooth speakers are the hardest case.
- **A real hotspot.** The phones in the test shared one computer. Some phones keep the devices on their hotspot apart, and then they can't find each other.
- **Films in MP4.** The test films are WebM. MP4 plays where the browser can play it, which is nearly everywhere; MKV mostly isn't.
- **YouTube playing on the real site**, see above.
- **Voice, radio shows and screen sharing between two different networks.** Without a TURN server some strict networks will block them.
- **Google sign-in and Jamendo**, which need keys that aren't set.
- **Somebody's real Spotify file.** The readers follow the shape that others have described.
- **Many people at once on the real servers.** Supabase and Render were tried with a handful of visitors at a time. The free live server has a tenth of one processor. With two people in a room it used 0.3% of one, and 65 MB of memory.

## Known limits

- Songs come from Audius, where artists upload their own music, so film songs are mostly covers and remixes. Uploads that look copied are left out, but some will slip through. Original Bollywood is on the radio stations and YouTube.
- YouTube stops when the phone locks. That's YouTube's rule, and OneMeet follows it. In other apps, a video can come along in a small window (Android app).
- Netflix, Prime Video, Hotstar, Spotify and Apple Music don't let other apps play their films and songs. OneMeet doesn't try to get around that.
- When a phone is so busy that its sound stumbles, loud mode notices after about 4 seconds and catches up slowly, so that nobody hears it happen. For up to 9 seconds that phone can be a fiftieth of a second off.
- The last third of a second of each song is left out on purpose: if a song reached its very end, some phones would put the page to sleep.
- One free server is one point of failure. If it restarts, phones keep playing and come back by themselves.
