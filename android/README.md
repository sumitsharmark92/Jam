# JamRoom for Android

**Optional, and not built or tried on a phone yet for version 4 of the site.** Music on a locked phone doesn't need it: the website does that by itself. This app is only for sharing a phone's screen.

Phone browsers (Chrome, Firefox, Samsung Internet, Safari) cannot capture the screen, so a website alone can't share a phone screen. This small app fixes that on Android 8.0 and newer:

- It opens your JamRoom site in a full-screen WebView, so it's the same JamRoom. Set the address when building: `gradle assembleRelease -PjamHost=your-site.vercel.app` (or the `JAM_HOST` repository variable on GitHub). Without it, it opens sumit-labs.me.
- **Share my screen** asks Android's built-in permission ("Start recording or casting?"), then captures the whole phone screen with the MediaProjection API.
- Frames (JPEG, about 9 per second, 540 px short side) go to the page through `window.JamAndroid`, which relays them to everyone in the room. Viewers on any device see it live.
- Sharing keeps running while you switch to other apps (foreground service with a **Stop sharing** notification).
- Room invite links open straight in the app. The back button on the home screen keeps the room and music running in the background.

Plain Java, no libraries: the APK is small and builds fast.

## Build

**On GitHub (easiest):** Actions, **Build Android app**, **Run workflow**. It builds the app and attaches `jamroom.apk` to a new release. The button appears once the code is on the `main` branch.

**Android Studio:** open the `android` folder, let it sync, then Build → Build APK(s).

**Command line** (JDK 17, Android SDK 34, Gradle 8.7+):
```bash
cd android
gradle assembleRelease
# output: app/build/outputs/apk/release/app-release.apk
```

## Install on a phone
Download the APK on the phone, open it and allow "Install unknown apps" for your browser when Android asks. To offer it from the website, put the file at `public/jamroom.apk` and deploy: the **Share my screen** button on Android phones then shows a download link automatically.

## Limits
- The release build is signed with the build machine's debug key, which is fine for sideloading. For the Play Store, create your own signing key.
- Phone audio isn't shared, only the picture.
- Streaming apps with DRM (Netflix, Prime Video, Hotstar) show black when captured. Android blocks it on purpose.
- iPhone needs a separate native app with a ReplayKit broadcast extension, built on a Mac with Xcode and a paid Apple developer account.
