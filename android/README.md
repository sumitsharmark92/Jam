# OneMeet for Android

The app shows the website full screen, in the phone's own browser. So everything works exactly as on the site, music goes on with the phone locked, and most updates arrive without a new app.

Two things are written for Android itself, because no browser on a phone can do them: **sharing the phone's whole screen, with its sound, live for the room**, and **taking the room's YouTube video along in a small window** when you go to another app.

Android 8 or newer. Package name `me.sumitlabs.humtaal`. The version is the one in the project's `package.json`.

## How sharing works

```
 The room's page (Chrome)          The app                        Live server            Friends
        │                             │                               │                     │
        │── "screen:ticket" ──────────┼──────────────────────────────►│                     │
        │◄─ a ticket, good 5 minutes ─┼───────────────────────────────│                     │
        │── humtaal://screen?ticket ─►│                               │                     │
        │                             │── "screen:look" ─────────────►│                     │
        │                             │   says which room will see it │                     │
        │                             │   you agree, Android asks too │                     │
        │                             │── "screen:join" ─────────────►│── a screen is on ──►│
        │                             │◄──────── introductions ───────┼────────────────────►│
        │                             │══════════ picture and sound, straight to each ═════►│
```

- **Only the live server can make a ticket**, and the app talks to no other server. What stands in the question (the room, how many people, whose name) comes from that server, never from the link. So a trick link can't pretend to be a room of yours.
- **The share belongs to the person, not to their page.** Android may close the browser in the background; the picture goes on.
- **It ends** with *Stop sharing* in the notice or on the page, when you leave the room or it ends, five minutes after the last person has left, when Android ends it (newer versions do when the phone is locked), and after a lost connection of 36 seconds as seen by the server.
- **A new network** (Wi-Fi to mobile data and back) needs nothing from anyone.
- **Sound** is what other apps play: films, games, videos. Android 10 or newer. Never the microphone, and not the browser, because the room's own music comes from there. Apps can forbid it, and many film apps do. They also show friends a black picture. That's their right, and the app doesn't work around it.
- **How much:** 720p with 30 pictures a second for up to 2 people, less for more, at most 12 people. Half of that on mobile data, up to 0.6 GB an hour for each friend. The question says so.
- **The phone's video chip** packs the picture (H.264), which saves battery and heat. There are hundreds of different ones, and some take every picture and deliver nothing. The app notices after six seconds, and the processor takes over (VP8).

## How the small window works

- **It opens from the room's menu,** *Keep this video if I switch apps*. The page pauses for this phone only and hands the app the video and the second the room is on (`humtaal://watch?v=…&t=…`).
- **It's YouTube's own player** in a window of the app (`WatchActivity.kt`). Home, or another app, makes it small. Its X, Back, and the end of the video close it. With the screen off it waits, and then goes on where it would be by now.
- **It has a place of its own in Android's stack** (`taskAffinity` in the manifest). Lying on the room's page, it was a black corner on Android 14.
- **It doesn't follow the room.** It plays this one video, on this phone alone. *Join back in*, in the room, closes it and puts you back with everyone.
- **Any page can make such a link,** so only a video's ID and a time get through. Nothing else can be opened with it.
- **The page knows the app's version** (`?app=70600` in the address the app opens), so an app from before 7.6.0 doesn't offer it.

## Android's battery page

With the phone locked, Android may stop the browser after a while to save battery, and the music with it. *Unrestricted*, on Android's own page about the browser, prevents that. A web page can't open it, so the room's sheet (once, after the first song that plays locked) asks the app to: `humtaal://battery` (`BatteryActivity.kt`). It opens the page of whichever browser plays the music, and Back leads to the room. The link carries nothing, so nobody can open anything else with it. Apps from before 9.0.0 don't have it: there the sheet says where the setting is.

## The files

| File | What it does |
|---|---|
| `App.kt` | The site, full screen (Google's helper library does it, from what the manifest says) |
| `WatchActivity.kt` | A room's video in a window that comes along to other apps |
| `BatteryActivity.kt` | Opens Android's page about the browser, where *Unrestricted* is |
| `ScreenActivity.kt` | The question before anything is shown |
| `ScreenService.kt` | Keeps a share going while you're in other apps, with the notice |
| `Show.kt` | One share, from its ticket to its end |
| `Caster.kt` | The picture, sent to each viewer |
| `Packer.kt` | Makes video of it, with the phone's chip or without |
| `PhoneSound.kt` | What the phone plays |
| `Live.kt`, `Wire.kt` | The line to the live server |
| `Work.kt` | The one thread that a share lives on |
| `Quality.kt`, `Notes.kt` | How much for how many; tickets and ways through home networks |
| `src/trial` | Only for tests: a server on the computer next to it, a coloured "other app" that plays two tones and shows a film, and something that plays the video chip, because virtual phones don't have one |

For sharing, the live server's part is `server/rooms/screen.js`, the website's part `src/features/share` and `src/utils/android.js`. For the small window it's `src/engine/background.js`.

## Building it

Needs JDK 21 and the Android SDK (`ANDROID_HOME`). In this folder:

```bash
./gradlew lintRelease testTrialUnitTest assembleRelease bundleRelease
```

GitHub does the same on every change here (**Actions**, *Android app*) and attaches the files to the run. They aren't signed.

## Testing it

```bash
node tests/android/line.mjs
```

runs the app's own connection code against a real live server, without a phone. The whole app runs on virtual phones on GitHub, with friends in real Chrome windows. With a phone on a cable (USB debugging on), the same test runs at home, in the project's main folder:

```bash
npm run build && xvfb-run -a node tests/android/app.mjs android/app/build/outputs/apk/trial/app-trial.apk pictures
```

A word at the end runs only the parts with that word in their name, for example `film`. On GitHub the same goes for *Run workflow* under **Actions**, *Android app*: one version of Android, and only some parts of the test.

## Signing it

Phones and the Play Store only take an app that's signed, always with the same key. **The key isn't in this project and must never be.** Whoever has it can publish as you; whoever loses it can't update the app any more. For a file to install directly:

```bash
$ANDROID_HOME/build-tools/36.0.0/apksigner sign --ks humtaal-upload.jks --out onemeet.apk app-release-unsigned.apk
```

For the Play Store:

```bash
jarsigner -keystore humtaal-upload.jks -signedjar humtaal.aab app-release.aab upload
```

The key's public fingerprint stands in `public/.well-known/assetlinks.json`. That's how Chrome knows that this app and the site belong together. Without it, the app shows an address bar and invite links open in the browser. A new key needs its fingerprint there, too:

```bash
keytool -list -v -keystore humtaal-upload.jks -alias upload | grep SHA256
```

## The Play Store

1. In the Play Console, make the app `me.sumitlabs.humtaal` and upload the signed `.aab`.
2. Google signs what people install with a key of its own. Copy its SHA-256 from **Setup, App signing** into `assetlinks.json`, next to the first one, and put the site online again. (Or give Google this key during setup. Then the file you send around and the one from the store are the same app to a phone.)
3. Under **App content**, describe sharing the screen (*foreground service, media projection*) and link a short video of it.
4. Set `ANDROID_APP_URL` on Vercel to the app's page in the store. Before that, it can be the site's own page `/app`, whose button downloads `public/onemeet.apk`, the signed app. Put a new one there when `android/` has changed. Then the site offers the app to people on Android.

A second upload of the same version needs a higher number: add `-Pagain=1` when building.
