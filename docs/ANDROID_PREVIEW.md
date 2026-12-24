# MyDentalPlatform Android phone preview

This is a private sideload build of the shared Angular 20 app, package `com.mydentalplatform.preview`, version 1.0-preview (1). It uses Capacitor 7 and the existing Spring endpoints. The Android project lives on `android/test-apk` and requires no web or API deployment. The website build still uses its own index.

## Install on a test phone

1. Update Android System WebView and Chrome. The manifest allows API 23 or later. Use a recent Android version with a current WebView for Angular, secure cookies and WebRTC.
2. Download the APK directly from your private saved files. Compare its SHA-256 with the supplied checksum, for example with `sha256sum MyDentalPlatform-preview.apk` on a computer.
3. Open the file in Files. If prompted, temporarily allow that app to install unknown apps. Tap Install, then turn that permission back off. Keep Play Protect enabled. On a development device, `adb install MyDentalPlatform-preview.apk` is an alternative.
4. Open MyDentalPlatform. Check the directory, profile, keyboard, Back and offline indicator. Location is optional. Decline camera and microphone unless testing a permitted call. Stop before submitting forms, requesting codes, starting calls or entering booking flows that can create holds.

**The installed app uses live services.** Synthetic fixtures exist only in automated tests. Use no real patient information. Do not use this preview for clinical care. The non-debuggable build uses a local Android debug signing key for testing. It has no store listing or automatic updates. A later build signed with another key requires uninstalling the preview first, which clears local app data.

## Reproduce

Use Node 22, JDK 21, Android SDK platform 35, build tools 34 and 35, platform tools and the included Gradle wrapper. Set ANDROID_HOME and JAVA_HOME. Use a private development machine. No signing key is committed.

```sh
npm ci
npm run android:apk
cd android
./gradlew :app:testPreviewUnitTest
cd ..
apk=android/app/build/outputs/apk/preview/app-preview.apk
"$ANDROID_HOME/build-tools/35.0.0/apksigner" verify --verbose --print-certs "$apk"
"$ANDROID_HOME/build-tools/35.0.0/zipalign" -c 4 "$apk"
"$ANDROID_HOME/build-tools/35.0.0/aapt" dump badging "$apk"
out=$(mktemp -d)
unzip -q "$apk" 'assets/*' -d "$out"
CHROME_BIN=/usr/bin/chromium node scripts/android-smoke.mjs "$out/assets/public"
```

## Integration and test boundaries

- The packaging step selects the CSR index, hashed chunks, styles, local icons and assets. It excludes prerendered route pages. The launcher starts at /dentists. Offline mode displays a connection warning. It never queues a write or caches patient data for offline use.
- Capacitor serves packaged pages on the exact HTTPS origin mydentalplatform.com. The WebView client passes only same-origin /api/ subrequests through to normal HTTPS transport. Top-level API navigation is blocked. This keeps relative requests, credential handling, token refresh and Spring's HttpOnly, SameSite=Strict cookie path /api/auth intact. No CORS exception, cookie extraction, cleartext, third-party cookies or certificate overrides. The native client limits permission grants to this origin. External links leave the WebView.
- Camera, microphone and location use runtime permission prompts. In-page LiveKit relies on WebRTC and the existing server session. Remote frames are blocked, so embedded Daily calls and framed checkout are unsupported. No video, payments, messages or real account changes were tested. Back dispatches dialog cancellation, uses history or minimizes at the root. The activity requests keyboard resizing and Capacitor automatic edge-to-edge inset handling.
- Verified locally with the Android origin unit test and Chromium at 360 and 412 CSS pixels using the extracted APK files. Every request was intercepted. Checked directory startup, simulated Back callback, offline/online state, synthetic patient login, HttpOnly secure strict-cookie rotation on reload, bearer session, wrong-role guard and expired refresh. These checks do not exercise a real WebView, live cookies or physical permissions.
- No Android device or emulator was attached and hardware virtualization was unavailable. Next test on-device startup, offline launch, Back, keyboard and cutouts, then validate cookies, media and location against an isolated staging backend before wider distribution.
