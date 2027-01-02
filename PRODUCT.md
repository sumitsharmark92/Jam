# OneMeet: what we’re making and why

1 January 2027

## What OneMeet is

OneMeet is a listening room for friends. One person starts a room and shares a link. Everyone hears the same song at the same second, each on their own phone, and can chat, talk and pick the next song together.

It comes in two forms: a **website** and an **Android app** for the Play Store. A friend without the app can still join from the link, on any phone.

```
        Music: Audius, live radio, your own files, YouTube videos
              │                                   │
              ▼                                   ▼
   Website                              Android app
   opens from any link,                 from the Play Store,
   on any phone or computer             also shares the screen
              ▲                                   ▲
              ▼                                   ▼
   Live server: keeps the time, runs the rooms, passes on the chat
                              │
                              ▼
   Database: user IDs, chats and songs, kept for one year
```

Until December 2026 it was called Humtaal, from *hum* (we, together) and *taal* (beat).

## What it’s for

OneMeet is for moments when friends want to listen or watch together and aren’t on the same speaker.

- **Friends in different cities.** A Friday evening with the same songs, chat and voice, as if in one room.
- **Hostel or college group.** Everyone adds songs and votes. No single person has to be the DJ.
- **Party without a big speaker.** Loud mode turns many phones into one speaker.
- **Travel or a weak network.** Songs play on with the phone locked. On a hotspot, a jam works without internet.
- **Watching together.** One person shares their screen, and the others watch and talk.
- **Birthdays and plans.** A planned party starts by itself, for everyone at once.

## What’s in it

The website has been live since 24 December 2026, until 6.4 with accounts. From 6.4 on a name is enough. Version 6 is online since 25 December 2026: the new look, YouTube in the search, and playlists from Spotify. The Android app is built and tested on virtual phones. A real phone comes next.

| Part | What it does | Status |
| --- | --- | --- |
| Same song, same second | The server keeps the time, so every device plays in step, also with the phone locked. A phone that's late says so, with the slider for it already open | Live |
| Music | Independent songs from Audius, live radio, links, your own files, and YouTube videos with the screen on | Live |
| The look | The song owns the screen. Its cover colours the room, and everybody is a light that moves to the kick. Flames and confetti for everyone at once | Live |
| The first screen | A dark room with five people in it. It asks for a name, and Start or Join leads straight into a room. The same for somebody new and for everybody else, with no menu and no cards | Live |
| Easy from the first tap | Your name, one button, and you're in a room where a song is already playing. Every key has its word, everything rare is under *More*, and each song says whether it plays in the background | Live |
| Two pauses | *Everyone* stops the room, *Just me* only this phone. The lock screen and earbuds stop only this phone while friends are there | Live |
| Reels together | Shorts by topic and shared Instagram reels, one swipe for the whole room | Live |
| Calling people back | A notification with the song's title to people from the host's earlier rooms, if they want it | Live |
| One picture at the end | Songs, names and how long it took, with one key to share it. No feed, no likes, no profile | Live |
| Music while YouTube can't play | Other songs on this phone until you're back from another app | Live |
| A video over other apps | In the Android app, the room's menu takes its YouTube video along in a small window | Live |
| Playlists | Everyone's own playlists from Spotify's data file or any list, with the same names and order | Live |
| The way to Spotify's app | A playlist or song opens in Spotify's own app, for yourself and outside the room. In a room, playing here comes first | Live |
| An honest music picker | Audius and radio first, YouTube last and marked *Screen on* before it's added. A playlist's songs are looked for on Audius; without a match it says so, and *Swap* shows what comes closest | Live |
| A Pocket room | Only music that plays with the phone locked. YouTube is refused | Live |
| A song in the link | Friends who tap the invite land in music: the song the link was sent with, or what the host plays | Live |
| No waiting | A song plays while the free server wakes up, and the room opens around it | Live |
| Your data, all of it | A page with every single thing that's saved, here and on the live server, each with a button to delete it | Live |
| Invite in any app | WhatsApp, Instagram, Telegram and others with one tap, right in the invite | Live |
| Everyone runs the music | Whoever comes in with the link can play, pause and change songs. The host can keep that to themselves | Live |
| Hard to knock over | Strict checks on everything that comes in, limits for everyone, and calm when a music service fails | Live |
| Choosing together | Shared queue, votes, co-hosts, and picks that fit everyone’s taste | Live |
| Talking | Chat, reactions, voice for up to 8 people, radio shows | Live |
| Playing | Guess the Song, dance floor, planned parties, loud mode, jam without internet | Live |
| Just a name | No sign-up and no password. Two people may have the same name | Live |
| Connect Spotify | Own playlists straight from Spotify, for the owner and five people they add (Spotify's limit) | Live |
| Accounts and history | User ID and password, a year of chats and songs, an admin page | Switched off in version 6.4, `SIGN_IN=on` brings them back |
| Safety | Report and block | Live |
| Android app | Shares the phone’s whole screen with its sound, opens invite links, and takes songs shared from other apps | Ready to try on a phone, not in the Play Store yet |

## What similar apps leave open

None of these five gives free listening in step, with voice, on any phone. That gap is OneMeet’s place.

| App | What it does well | Where it falls short |
| --- | --- | --- |
| [Spotify Jam](https://support.spotify.com/np-en/article/jam/) | Huge catalogue, shared queue, joining by link or QR code | Only Premium members can start one or join from afar. It ends for everyone when the host leaves. |
| [Apple SharePlay](https://www.macrumors.com/2026/05/07/apple-rave-app-store-lawsuit/) | Built into FaceTime calls | Not on Android or Windows |
| [Rave](https://www.macrumors.com/2026/05/07/apple-rave-app-store-lawsuit/) | Films and videos together, with chat and voice | Gone from the App Store since August 2025. People complained about chat rooms nobody moderated. |
| [Spotify with Discord](https://support.spotify.com/lv-en/article/discord-and-spotify) | Listen along with a friend from the friends list | Needs Premium, and stops working during a voice chat |
| [Teleparty](https://teleparty.com/support) | Netflix and others, in step, with chat | Made for films. Everyone needs a streaming account. |

India makes the gap bigger. Android runs on [about 95% of phones here](https://gs.statcounter.com/os-market-share/mobile-operating-system/india) (November 2026). India has [175 to 220 million people streaming music, and about 14.4 million paid subscriptions](https://bestmediainfo.com/insights/youtube-spotify-india-music-streaming-platform-competition-ey-imi-12200559) (2025). A jam that needs Premium leaves most friend groups out.

## What the research changes

Two findings shape the plan most: chat must be moderated from the first day, and sharing a phone’s screen needs a real app.

| What we found | What OneMeet does |
| --- | --- |
| Spotify’s jam needs Premium and ends when the host leaves | Free to start and join. The room lives on our server, so the music goes on without the host. |
| Google requires [terms, reporting and blocking](https://support.google.com/googleplay/android-developer/answer/9876937?hl=en) wherever people post | All three are built, with a filter for abusive words on top. |
| Rave was criticised for rooms full of strangers | Every room is private, and there is no list of rooms. Everyone can report and block, and hosts can remove people. |
| Phone browsers can’t share a screen, but an Android app can | The app gets screen sharing, always started by the person |
| Android runs on about 95% of phones in India | The app is made for Android. Everyone else uses the website. |
| From 2027 Android asks for [a verified developer](https://developer.android.com/blog/posts/android-developer-verification-2027) behind every app, also outside the Play Store | One Google developer account, with its ID check, covers the store and the file you send around |

## What the Play Store asks for

The APK is the file for trying the app directly on a phone. The Play Store takes a bundle (AAB) made from the same app.

| What | What Google wants |
| --- | --- |
| Who can publish | Someone 18 or older, after [an ID check](https://support.google.com/googleplay/android-developer/answer/6112435?hl=en) |
| What everyone sees | [Legal name, country and a contact email](https://support.google.com/googleplay/android-developer/answer/13628312?hl=en) |
| Before release | [12 testers for 14 days in a row](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en), then a review that usually takes a week or less |
| The file | [An app bundle](https://developer.android.com/guide/app-bundle), not an APK |
| Chat | [Terms to accept, reporting and blocking](https://support.google.com/googleplay/android-developer/answer/9876937?hl=en) |
| Accounts | None any more. For the ones from before there's [a web page to delete them](https://support.google.com/googleplay/android-developer/answer/13327111?hl=en) |
| Screen sharing | [A description and a demo video](https://support.google.com/googleplay/android-developer/answer/13392821?hl=en) |

## What it costs

The Play Store costs US$25 once. Running OneMeet can stay free while the group is small.

| What | Price | Needed? |
| --- | --- | --- |
| [Google developer account](https://support.google.com/googleplay/android-developer/answer/6112435?hl=en) | US$25, once | For the Play Store |
| Website and address sumit-labs.me | Free plan, plus the domain’s yearly renewal | Already running |
| [Live server](https://render.com/hosting/nodejs) | Free, or US$7 a month | The free one sleeps after 15 quiet minutes and needs about a minute to wake |
| [Database](https://supabase.com/pricing) | Free, or from US$25 a month | The free one pauses after a week without use. The paid one also makes daily backups. |

Advice: pay Google after trying the app on your own phone. Take the US$7 server on the day strangers start using OneMeet, since a one-minute wait loses them. The database can stay free until people use it every day and would miss their history.

## Where it stands, and what comes next

Since 24 December 2026 the website is live at [sumit-labs.me](https://sumit-labs.me), with user IDs, saved history, safety tools, the word filter and the admin page. The Android app is built and works on virtual phones with Android 8 to 16.

1. **Sumit** tries the APK on his Android phone: locked phone, earbuds, sharing the screen with a friend.
2. **Sumit** opens the Google developer account and pays the US$25.
3. **Sumit** invites at least 12 people to test for 14 days.
4. The app goes to the Play Store, with the texts and pictures prepared by Claude.

## What it can’t do

These limits come from other companies’ rules, not from missing work.

| Wish | Why not | What works instead |
| --- | --- | --- |
| One person’s Spotify for the whole room | [Spotify forbids](https://developer.spotify.com/policy) playing one source to several listeners | Your Spotify playlists come along as lists of names, and their songs play from Audius where artists have put them. For the others, *Swap* |
| Reading a Spotify playlist from its link | Spotify shares it only with registered apps, and those may have five users until a company applies | Spotify’s own “Download your data” file, which holds all of them |
| Netflix or Prime through one account | Their picture turns black when a screen is shared | Films you own, and YouTube videos |
| Scrolling Instagram’s own Reels feed inside OneMeet | [Instagram closed this to ordinary accounts](https://developers.facebook.com/blog/post/2024/09/04/update-on-instagram-basic-display-api/) in December 2024, and its API for businesses shows only a business’s own posts | Reels together: YouTube Shorts by topic, plus single Instagram reels by their link. For the real feed: sharing the phone’s screen from the app |
| YouTube with the phone locked | [YouTube forbids](https://developers.google.com/youtube/terms/developer-policies-guide) playing its videos in the background | Audius and radio go on with the phone locked, and other songs take over while a video can’t play |
| Every film song in the background | Big labels ask for licences and fees | Their songs play as YouTube videos, with the screen on, when somebody picks one |
| A promise that the Play Store says yes | Google decides after its own review | Meeting its written rules before sending |
