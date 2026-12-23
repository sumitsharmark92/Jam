# Humtaal: what we’re making and why

24 December 2026

## What Humtaal is

Humtaal is a listening room for friends. One person starts a room and shares a link. Everyone hears the same song at the same second, each on their own phone, and can chat, talk and pick the next song together.

It comes in two forms with one account behind them: a **website** and an **Android app** for the Play Store. A friend without the app can still join from the link, on any phone.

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

The name joins *hum* (we, together) and *taal* (beat).

## What it’s for

Humtaal is for moments when friends want to listen or watch together and aren’t on the same speaker.

- **Friends in different cities.** A Friday evening with the same songs, chat and voice, as if in one room.
- **Hostel or college group.** Everyone adds songs and votes. No single person has to be the DJ.
- **Party without a big speaker.** Loud mode turns many phones into one speaker.
- **Travel or a weak network.** Songs play on with the phone locked. On a hotspot, a jam works without internet.
- **Watching together.** One person shares their screen, and the others watch and talk.
- **Birthdays and plans.** A planned party starts by itself, for everyone at once.

## What’s in it

The listening part is live on the website. Accounts and saved history are written and tested, but not online yet. The Android app comes next.

| Part | What it does | Status |
| --- | --- | --- |
| Same song, same second | The server keeps the time, so every device plays in step, also with the phone locked | Live |
| Music | Independent songs from Audius, live radio, links, your own files, and YouTube videos with the screen on | Live |
| Choosing together | Shared queue, votes, co-hosts, and picks that fit everyone’s taste | Live |
| Talking | Chat, reactions, voice for up to 8 people, radio shows | Live |
| Playing | Guess the Song, dance floor, planned parties, loud mode, jam without internet | Live |
| Accounts | User ID and password for everyone, with a recovery code | Built, not online |
| History | Chats and songs of your rooms, kept for one year, with search | Built, not online |
| Safety | Report, block, delete your account, and an admin page | Built, not online |
| Android app | Installs from the Play Store and shares the phone’s screen | Next |

## What similar apps leave open

None of these five gives free listening in step, with voice, on any phone. That gap is Humtaal’s place.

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

| What we found | What Humtaal does |
| --- | --- |
| Spotify’s jam needs Premium and ends when the host leaves | Free to start and join. The room lives on our server, so the music goes on without the host. |
| Google requires [terms, reporting and blocking](https://support.google.com/googleplay/android-developer/answer/9876937?hl=en) wherever people post | All three are built, with a filter for abusive words on top. |
| Rave was criticised for rooms full of strangers | Rooms are private unless their host opens them. Even then people need an account, everyone can report and block, and the admin can close the room. |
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
| Accounts | [Deleting the account in the app and on a web page](https://support.google.com/googleplay/android-developer/answer/13327111?hl=en) |
| Screen sharing | [A description and a demo video](https://support.google.com/googleplay/android-developer/answer/13392821?hl=en) |

## What it costs

The Play Store costs US$25 once. Running Humtaal can stay free while the group is small.

| What | Price | Needed? |
| --- | --- | --- |
| [Google developer account](https://support.google.com/googleplay/android-developer/answer/6112435?hl=en) | US$25, once | For the Play Store |
| Website and address sumit-labs.me | Free plan, plus the domain’s yearly renewal | Already running |
| [Live server](https://render.com/hosting/nodejs) | Free, or US$7 a month | The free one sleeps after 15 quiet minutes and needs about a minute to wake |
| [Database](https://supabase.com/pricing) | Free, or from US$25 a month | The free one pauses after a week without use. The paid one also makes daily backups. |

Advice: pay Google after trying the app on your own phone. Take the US$7 server on the day strangers start using Humtaal, since a one-minute wait loses them. The database can stay free until people use it every day and would miss their history.

## Where it stands, and what comes next

On 24 December 2026 the website runs version 4.2.6 at [sumit-labs.me](https://sumit-labs.me), without accounts. User IDs, saved history, safety tools, the word filter and the admin page are written and pass their tests, but are not online yet. The Android app is not built yet.

1. **Claude** puts accounts, history and safety online under the new name.
2. **Claude** builds the Android app, tests it on a virtual phone and hands over the APK.
3. **Sumit** tries the APK on his Android phone: locked phone, earbuds, screen sharing.
4. **Sumit** opens the Google developer account and pays the US$25.
5. **Sumit** invites at least 12 people to test for 14 days.
6. The app goes to the Play Store, with the texts and pictures prepared by Claude.

## What it can’t do

These limits come from other companies’ rules, not from missing work.

| Wish | Why not | What works instead |
| --- | --- | --- |
| One person’s Spotify for the whole room | [Spotify forbids](https://developer.spotify.com/policy) playing one source to several listeners | The room’s own music: Audius, radio, your files, YouTube |
| Netflix or Prime through one account | Their picture turns black when a screen is shared | Films you own, and YouTube videos |
| Scrolling one person’s Instagram feed together | [Instagram closed this to ordinary accounts](https://developers.facebook.com/blog/post/2024/09/04/update-on-instagram-basic-display-api/) in December 2024 | Sharing the phone’s screen from the app |
| YouTube with the phone locked | [YouTube forbids](https://developers.google.com/youtube/terms/developer-policies-guide) playing its videos in the background | Audius and radio go on with the phone locked |
| Every film song in the background | Big labels ask for licences and fees | Their songs play as YouTube videos, with the screen on |
| A promise that the Play Store says yes | Google decides after its own review | Meeting its written rules before sending |
