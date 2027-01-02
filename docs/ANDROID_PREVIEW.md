# MyDentalPlatform Android phone preview

This is a private sideload build of the shared Angular 20 app, package `com.mydentalplatform.preview`, version 1.21-preview (22). It uses Capacitor 7 and the existing Spring endpoints. The Android project lives on `android/test-apk` and requires no web or API deployment. The website build still uses its own index.

## Install on a test phone

1. Update Android System WebView and Chrome. The manifest allows API 23 or later. Use a recent Android version with a current WebView for Angular, secure cookies and WebRTC.
2. Download the APK directly from your private saved files. Compare its SHA-256 with the supplied checksum, for example with `sha256sum MyDentalPlatform-1.21-preview.apk` on a computer.
3. Open the file in Files. If prompted, temporarily allow that app to install unknown apps. Tap Update over any earlier preview, or Install on a new phone. If Android refuses the update, stop and keep the existing install. Turn that permission back off after installation or cancellation. Keep Play Protect enabled. On a development device, `adb install -r MyDentalPlatform-1.21-preview.apk` is an alternative.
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
CHROME_BIN=/usr/bin/chromium node scripts/android-booking.mjs "$out/assets/public"
CHROME_BIN=/usr/bin/chromium node scripts/android-video.mjs "$out/assets/public"
CHROME_BIN=/usr/bin/chromium node scripts/android-visits.mjs "$out/assets/public"
CHROME_BIN=/usr/bin/chromium node scripts/android-workspaces.mjs "$out/assets/public"
CHROME_BIN=/usr/bin/chromium node scripts/android-records.mjs "$out/assets/public"
CHROME_BIN=/usr/bin/chromium node scripts/android-discovery.mjs "$out/assets/public"
CHROME_BIN=/usr/bin/chromium node scripts/android-onboarding.mjs "$out/assets/public"
CHROME_BIN=/usr/bin/chromium node scripts/android-practice.mjs "$out/assets/public"
CHROME_BIN=/usr/bin/chromium node scripts/android-editors.mjs "$out/assets/public"
NORMAL_TEXT=1 CHROME_BIN=/usr/bin/chromium node scripts/android-editors.mjs "$out/assets/public"
CHROME_BIN=/usr/bin/chromium node scripts/android-clinic-options.mjs "$out/assets/public"
NORMAL_TEXT=1 CHROME_BIN=/usr/bin/chromium node scripts/android-clinic-options.mjs "$out/assets/public"
CHROME_BIN=/usr/bin/chromium node scripts/android-contact.mjs "$out/assets/public"
NORMAL_TEXT=1 CHROME_BIN=/usr/bin/chromium node scripts/android-contact.mjs "$out/assets/public"
CHROME_BIN=/usr/bin/chromium node scripts/android-branding.mjs "$out/assets/public"
NORMAL_TEXT=1 CHROME_BIN=/usr/bin/chromium node scripts/android-branding.mjs "$out/assets/public"
CHROME_BIN=/usr/bin/chromium node scripts/android-recovery.mjs "$out/assets/public"
NORMAL_TEXT=1 CHROME_BIN=/usr/bin/chromium node scripts/android-recovery.mjs "$out/assets/public"
CHROME_BIN=/usr/bin/chromium node scripts/android-renewal.mjs "$out/assets/public"
NORMAL_TEXT=1 CHROME_BIN=/usr/bin/chromium node scripts/android-renewal.mjs "$out/assets/public"
CHROME_BIN=/usr/bin/chromium node scripts/android-navigation.mjs "$out/assets/public"
CHROME_BIN=/usr/bin/chromium node scripts/android-patient-shell.mjs "$out/assets/public"
CHROME_BIN=/usr/bin/chromium node scripts/android-phone.mjs "$out/assets/public"
```

## Integration and test boundaries

- The packaging step selects the CSR index, hashed chunks, styles, local icons and assets. It excludes prerendered route pages. The launcher starts at /dentists. Offline mode displays a connection warning. It never queues a write or caches patient data for offline use.
- Capacitor serves packaged pages on the exact HTTPS origin mydentalplatform.com. The WebView client passes only same-origin /api/ subrequests through to normal HTTPS transport. Top-level API navigation is blocked. This keeps relative requests, credential handling, token refresh and Spring's HttpOnly, SameSite=Strict cookie path /api/auth intact. No CORS exception, cookie extraction, cleartext, third-party cookies or certificate overrides. The native client limits permission grants to this origin. External links leave the WebView.
- Camera, microphone and location use runtime permission prompts. In-page LiveKit relies on WebRTC and the existing server session. Remote frames are blocked, so embedded Daily calls and framed checkout are unsupported. No video, payments, messages or real account changes were tested. Back closes the account menu, dispatches dialog cancellation, uses history or minimizes at the root. The activity requests keyboard resizing and system bar, cutout and keyboard insets on Android 15+.
- Verified locally with the Android origin unit test and Chromium at 360 and 412 CSS pixels using the extracted APK files. Every request was intercepted. Checked directory startup, simulated Back callback, offline/online state, synthetic patient login, HttpOnly secure strict-cookie rotation on reload, bearer session, wrong-role guard and expired refresh. These checks do not exercise a real WebView, live cookies or physical permissions.

## 1.1 phone checks

- In Chromium fixtures at 360 CSS px the city field moved from y290 to y209 and results from y509 to y421. At 412 px results moved from y490 to y421. Location now requires an explicit tap. Denial focuses city entry.
- Reconnecting after a failed directory read now takes zero retry taps instead of one. The test counted one recovery read with search inputs preserved and no extra authentication requests. It also simulated the keyboard inset flag and account-menu Back.
- Android 14 x86_64 software emulator in airplane mode accepted 1.0 then 1.1 via adb install -r with identical firstInstallTime. Both APKs share signer SHA-256 2039e038972d16d911aee2e2887a993a1698b75f6dcab4dd94d26e425ba2fbd7.
- Native rendering remains unverified. Without KVM, Android System UI timed out and WebView 113.0.5672.136 failed on two launches of 1.1 and a clean control launch of 1.0. All three crashed at libwebviewchromium.so pc 0x191356a before directory display. This reproduces on the baseline. Root cause is unresolved.
- First check launch in airplane mode on a modern phone with up-to-date WebView. Verify the offline message, city entry above the keyboard, Back hiding keyboard and menu separately, and visibility around cutouts. When online check directory recovery and denied location. Test private sessions and media only against isolated staging before wider use.

## 1.2 Android filter review

- On the video directory in 1.1, selecting ₹500 then using Back left that filter applied. Reset all cleared both example search inputs. In 1.2 Back, Escape and Close restore the last applied filters, while View results shows the preview count and commits the selection. Reset affects only sheet fields. City, typed query and video mode remain. Pending edits are excluded from the existing directory reload preferences.
- The seven options needed 681 px inside a 543 px scroll area at both 360×820 and 412×820 in 1.1. All seven now fit in 454 px. Smaller windows retain scrolling. The action fit at 320×568 and 640×320. Measurements used Chromium, identical synthetic fixtures and default text size.
- The signed APK passed ZIP, alignment and v1/v2 signature checks with the same certificate as 1.1. Extracted assets passed scripts/android-smoke.mjs including synthetic sign-in and reload, wrong role, expiry, location denial, offline recovery and filter actions. Angular passed 428 tests. Lint, native origin unit test and asset smoke passed.
- A separate Chromium check fed only the public providers GET from live HTTPS into extracted assets, with all other requests local, intercepted or blocked. Video showed one match. No private service, booking, payment or media session was exercised.
- No connected device, KVM or newer system image was available. The repeated 1.0 and 1.1 native renderer crash above remains unresolved. This 1.2 build has not run on Android. Next check installation and offline launch on an updated physical WebView, system Back with a native picker open, keyboard resizing, cutouts and enlarged text. Check sign-in and media permissions against isolated staging before any clinical use.

## 1.3 booking and filter regression

- Booking navigation now follows the form in the Android phone layout. Back when comparing dates invokes Keep this time. Back in the expanded optional section closes it and restores focus. Native dialogs and open menus retain priority. The date strip shows available counts without opening each date. No date is booked automatically.
- Matched 360×740 Chromium views with synthetic data showed sign-in page height 877 → 834 CSS px and details 1,072 → 901. The selected time was above the viewport after sign-in in 1.2. In 1.3 its text starts at y81 and the request button ends at y597. Checking the original time now takes zero scroll gestures. Name and phone are still required and the patient must explicitly consent. One time tap still advances to sign-in. Returning from Change time does not require retyping the name.
- Reproduced a 1.2 picker race at 412 px. Selecting ₹1,000 and cancelling before the next paint could leave ₹1,000 displayed instead of ₹500. The Android sheet flushes pending changes before restoring applied values. Added a same-frame Back test.
- Extracted APK Chromium checks at 320, 360 and 412 px covered visible loading, two dates, time selection, sign-in, change and keep time, optional details, keyboard focus, synthetic holds, unavailable deep link, work account isolation and required unchecked consent. Requests were intercepted. No real booking, call, message, login or payment. The filter and account suite includes offline recovery, synthetic refresh, role guard and session expiry. Angular 428 passed, lint passed, native origin test task up to date, ZIP, alignment and v1/v2 signing verified.
- No attached device or KVM. Actual WebView rendering, gesture navigation, keyboard, cutouts and the upgrade to versionCode 4 need physical verification. Browser checks simulate reduced viewport space and the keyboard flag. See the 1.1 WebView 113 crash evidence above. Next investigate video permission denial and interrupted sessions with synthetic media, then simplify the patient, dentist and clinic dashboards.

## 1.4 video preparation and interruptions

- In 1.3 Join call could start device capture and connect in the same action. In 1.4 sharing requires Preview camera and mic or Test mic only, followed by Join call. Listen only still joins directly with capture off. This adds a deliberate step before sharing. Stop preview releases both devices.
- Capacitor's BridgeWebChromeClient keeps one pending permission listener. Android now requests camera and microphone in one media operation to avoid two concurrent callbacks. The OS may show two prompts. No origin, native grant, role, consent, room policy or backend changes.
- Going offline or hiding the document during setup stops the preview and invalidates pending device results. Returning does not start capture. Android Back uses the room's existing Escape path, including chat dismissal and leave confirmation. An established call still uses LiveKit's normal transient reconnect behavior. After a full disconnect the app releases tracks and requires a new explicit join. Room refresh and expiry checks still apply.
- Browser fixtures use local APK assets, fake Chromium devices and intercepted APIs. No socket, live room, real account, booking or external message. Checks cover denial, missing devices, microphone only, explicit stop, hidden document, offline return and Back at 320×568, 360×740 and 844×390. Mock SDK tests cover an expired room, late grants, disconnect and deliberate listen-only rejoin. Native origin test task is unchanged.
- No connected device or KVM. Native permission dialogs, Android background behavior, actual video transport, device routing, microphone and camera hardware need isolated staging on a current physical WebView. A real call was not attempted. Next review mobile patient appointment actions, then dentist and clinic dashboards.
- Final 1.4 checks passed for all 430 Angular tests, lint, extracted video, booking and directory suites, asset smoke, ZIP integrity, alignment and v1/v2 APK signatures. Version code 5 retains the 1.3 certificate.

## 1.5 patient appointments

- The first card keeps the existing appointment order. Its heading distinguishes today, a requested visit, the next visit and history. Book new is secondary. The visit status stays beside the clinic when space permits. The date and IST time share a line when they fit. A confirmed upcoming clinic address is visible without opening Visit details (one tap to zero). Video still requires the existing join flow, including the 1.4 device preview.
- At 360×740 in Chromium, the first visit time moved from y339 to y267 CSS px and Join video call from y566 to y424. At 320×740 the join action moved from y605 to y491. At 412×740 it moved from y548 to y424. The first card’s Change time and Cancel controls fit above navigation at all three widths.
- Opening cancellation focuses Keep appointment. Changing time focuses Date. Back and keyboard Escape use the existing non-submitting controls, restoring focus to the relevant trigger. A pending mutation cannot be dismissed via the disabled keep button. No changes to cancellation cutoff, eligibility, save or confirmation policies.
- scripts/android-visits.mjs intercepts every request. The account fixtures cover confirmed video, pending clinic, completed, same-day cancellation restriction, keyboard and simulated Back, refresh errors with retained cards, initial error and retry, empty state, and a work account with no patient session fetch. No real record, appointment change, call, payment, message or private service was used.
- No connected Android device or KVM. Native WebView startup, physical Back, keyboard, camera and microphone grants remain unverified. Next review dentist and clinic dashboard actions with synthetic fixtures.
- Final build passed 430 Angular tests, lint, extracted patient, video, booking and search tests, asset smoke, ZIP integrity, alignment and APK v1/v2 signature verification. Native origin test task was up to date. Version code 6 retains the same certificate.

## 1.6 dentist and clinic daily appointments

- The dentist Upcoming view groups the returned visits by date, with pending first within each date, then by time. In the fixture today's confirmed appointments now precede the later pending request. Pending across dates and Past visits are still separate views. The 200-record limit remains.
- At 360×740 the first dentist Confirm button moved from y506 to y379 CSS px. The first confirmed visit and its check-in action also fit above navigation. Clinic Review request moved from y389 to y329. The pending card started at y753 before and y623 after. The example name and pending status fit now, while its lower controls still require scrolling. Reviewing the request still takes one tap and does not confirm it.
- Both screens group sound and notification preferences under Call alerts, adding one tap to reach settings. Waiting patients and permission or connection errors remain visible outside that disclosure. No notification or sound was enabled by the tests. Clinic date, pending counts and search remain available.
- Simulated Android Back closes alert preferences, dentist details, empty decline forms and clinic filters or detail dialogs. With a typed reason, Back focuses Keep appointment so the dentist chooses whether to discard it. Existing safeguards and status transitions remain in place.
- Fixture runs from extracted assets at 320, 360 and 412 × 740 covered both roles, pending lists, keyboard, simulated Back, load errors, empty state and recovery. At 360 px both showed a synthetic waiting alert and blocked a patient session from reading the staff list. All requests were intercepted. No status changes, calls, messages, payments or real records.
- No attached device or KVM. Test WebView, keyboard, large text, physical Back and native notification support on isolated devices before wider use. Next assess long queues beyond the dentist list cap, restoring context after opening details, and making clinic filters easier to inspect on small screens.
- Final build passed 430 Angular tests, lint, all five extracted app suites, asset smoke, ZIP integrity, alignment and APK v1/v2 signature verification. Native origin test task was up to date. Version code 7 retains the original certificate.

## 1.7 staff appointment queues

Includes the 1.6 dashboard changes. Compared the two APKs with the same synthetic data at 320, 360 and 412 CSS pixels in Chromium. On long lists (eight or more visits), tap Pending or Confirmed under Today to narrow the list, then tap again or reset to return. The separate Pending tab still covers all loaded dates. Search narrows the selected list. Counts describe loaded appointments only. This release does not extend the dentist API's 200-record window.

- In the 200-visit fixture, 120 visits were today, with 40 pending and 80 confirmed. All-date Pending still showed 67. Both roles can now isolate either daily group in one tap. Previously the clinic used Filters, status and date, and the dentist had no combined daily status shortcut.
- In the dentist list the 08:00 confirmed visit moved from position 41 to first, ahead of the 08:05 request. Pending wins a same-minute tie. On the four-visit fixture the later Confirm button moved from y=379 to 590 at 360px because the earlier visit comes first. Short queues have no extra filter row.
- Keyboard-opened details at row 36 in searched confirmed results. Simulated Android Back returned focus to that row within 5px of the original scroll position with search and status intact. Synthetic checks cover empty, failed refresh, retry, waiting alerts, wrong-role redirects and no appointment writes.
- No connected handset or accelerated emulator. Verify native Back, keyboard and large text on a phone. Next review clinic Enquiries on a small screen, including unread status and returning from a thread. Separately assess server pagination for practices above the current limit.

Build checks passed for 1.7. Angular 430/430, ESLint, Gradle preview assembly and unit task, asset smoke, and extracted APK workspace, patient visits, video, discovery and booking simulations. APK signatures v1 and v2, alignment and ZIP integrity verified.

## 1.8 clinic enquiries and coverage

Android clinic dashboard → Enquiries opens a compact newest-first inbox. One tap filters unread messages. Name or phone search runs locally. Expand a summary to see message and contact actions. Opening details or WhatsApp does not mark a reply. The Android WhatsApp link omits the message and name. Staff explicitly mark read or responded, archive or restore. Refresh targets the active section. A failed refresh is distinguished from an empty list and disables status changes until retry.

ProviderWorkspaceController.inbox supports upcoming, pending and history, each limited to 200 in server date/time order. ContactController returns the latest 200 clinic contacts. Neither endpoint accepts a cursor or page. At the limit the app labels the scope of counts and searches, including empty searches. Older enquiries and visits outside a loaded view remain inaccessible through these endpoints. No backend changes. The dashboard unread badge counts loaded items.

Synthetic coverage uses 200 enquiries across four statuses and the existing 200-visit queue. Search narrows 50 unread messages to 25. Keyboard-opened item 14 retains query, focus and scroll within 5px after simulated Back. The first mock status PATCH fails, retry succeeds and unread count drops to 49. Refresh failure keeps prior results, then retry receives an empty fixture. Patient role redirect checks include forbidden contact requests. No contact actions were sent externally.

With the first unread message fourth in the fixture, the old list required scrolling. After tapping Unread the first result was visible without scrolling. At widths 320, 360 and 412 the first unread row moved from y=1414, 1224 and 1135 to y=371, 353 and 339 CSS pixels respectively. Opening a full message now takes one deliberate tap and the collapsed list keeps message text and phone numbers out of view.

Next audit clinic patient-list navigation and returning from a record using synthetic data. Native WebView rendering, hardware Back, external app handoff, keyboard and accessibility services still need a phone. ADB showed no device and this environment has no KVM acceleration.

1.8 validation passed Angular 430/430, ESLint, preview assembly and Gradle unit task, v1/v2 signatures, alignment, ZIP integrity, asset smoke and extracted Chromium fixtures for workspaces, visits, discovery, video and booking.

## 1.9 clinic patient directory

Clinic workspace → Patients now keeps the search field visible as the list scrolls. Search accepts name, email or a formatted phone number and reports matches among loaded records. The Android list shows name, last four digits for disambiguation, and a visit date or next appointment status. Open the existing history dialog for full contact information and balances. No added storage, URL parameters, analytics, or background data requests. The existing grouping by phone can combine family members sharing a number. Check the appointment identity before using a history. The app does not infer distinct patient identities from the booking list.

On 150 synthetic records, search moved from y=198 to 117 at 320, 360 and 412 CSS pixels. Six complete rows fit above the bottom navigation at 360×740, up from four. At 844×390 the first record starts at y=335 instead of 398. Search Enter focuses the first result without opening private history. Opening remains one tap. After narrowing to 100 records and opening row 51, simulated Back, Escape and Close each returned keyboard focus to the same row within 5px of prior scroll, retaining the query with one appointment read. Also checked zero matches, clear, load failure, retry, empty list and redirects without appointment fetch for trial clinics and patient accounts.

No ADB device or KVM available. Extracted Chromium testing cannot confirm native keyboard, TalkBack, physical Back, or Android task-switcher privacy. Next inspect clinic review moderation and settings navigation with fixtures, plus physical device checks for long lists and soft keyboard resizing. No real record access, calls or writes.

Verified Angular 430/430, lint, Gradle preview and unit tasks, APK v1/v2 signatures, alignment, ZIP and asset smoke. Extracted Chromium checks passed for records, staff workspaces, enquiries, visits, video, discovery and booking. The visits fixture twice sampled Save before rendering settled. It now waits up to two seconds for the same enabled button after selecting a slot and retains both disabled and enabled assertions.

## 1.10 patient discovery and video booking

Includes the 1.9 patient directory. Compare 1.9 (87eff5a) with this build using scripts/android-discovery.mjs, SHOTS set to an output prefix and BASELINE=1 only for the earlier APK. Each comparison shows 1.9 on the left and 1.10 on the right, in order from home through video listings, profile and booking. Both use intercepted synthetic records, no in-clinic matches, two video dentists, an initials fallback, ₹0 and ₹400 fees and tomorrow's slots. No network services or location permission needed. The original tooth illustration is decorative and static. The phone styles use the shared colour, typography and radius tokens.

| Width × 740 CSS px | Empty-state video action y | Profile action y | First booking time y |
| --- | --- | --- | --- |
| 320 | 704 → 600 | 335 → 320 | 481 → 493 |
| 360 | 704 → 607 | 335 → 320 | 433 → 465 |
| 412 | 610 → 596 | 315 → 300 | 433 → 445 |

The profile button grew from 44 to 48px. Up to three available times now appear directly, with All video times for the full picker. Choosing a displayed slot from the card takes one activation instead of expanding then choosing. The same booking route checks availability and requires sign-in. The selected 10:00 time survived navigation at all three widths. No additional typing changes. The expanded times make each card taller, showing less of the following card. The highlighted fee adds up to 32px above the booking times but all three sample times fit. Sampled text contrast was 8.86:1 on slot links and 6.14:1 for the primary card action. The script checks 44px targets on slots, reduced-motion rendering and no page overflow.

Package and certificate match both 1.8 and 1.9 with a higher version code. ADB listed no device and KVM was unavailable. Installation over an existing preview, native WebView, TalkBack, IME, camera, microphone and real external handoffs remain unverified. Next review long names, real photo crops using licensed fixtures, larger text, multilingual labels and multi-practice video choices. Clinic reviews and settings still need their own mobile passes.

1.10 checks passed Angular 430/430, ESLint, Gradle assembly and unit task, asset smoke, APK v1 and v2 signature, ZIP and alignment. All seven Android fixture scripts passed against extracted APK assets. The visits fixture initially used UTC yesterday during the first hours of the India clinic day. Switching the fixture to Asia/Kolkata restored its same-day and cancellation assertions without changing application rules.

## 1.11 clinic setup and dentist credentials

Compared extracted 1.10 (431da57) on the left with 1.11 on the right at 740 CSS pixels high. Each image shows clinic basics, services, hours and dentist credentials. Use BASELINE=1 for the older APK and SHOTS for the screenshot prefix. Synthetic accounts only.

| Width | Clinic Continue y | Monday opening y | Create free clinic y |
| --- | --- | --- | --- |
| 320 | 829 → 643 | 956 → 530 | 1893 → 1352 |
| 360 | 743 → 611 | 872 → 498 | 1765 → 1298 |
| 412 | 743 → 597 | 816 → 492 | 1705 → 1292 |

The first step retains name, suggested editable web address and phone. Google lookup is only offered when available. The Mili launcher moves below the form. Services initially show the same four suggestions instead of all 15 options. Other services cost one extra tap to reveal. Selected additions stay visible on collapse. Check suggestions before submitting. No changes to review eligibility, free or paid terms, identity or consent.

For a clinic changing all five weekdays to the same hours, edit two Monday fields then tap Copy once instead of editing ten time fields. The button lists only differing open weekdays through Friday. Closed days and weekends are untouched. Undo restores the prior values until the next time or open/closed edit. Each day remains editable. Android Back on services and plans uses the existing in-page Back control. Disabled recovery and submission states continue to block navigation through that control.

The first dentist draft offers explicit BDS, MDS and General dentistry shortcuts for blank fields only. Choosing BDS and General dentistry takes two taps with no typing instead of typing 20 characters manually. The existing datalist and custom inputs remain available. The shortcut row adds 48px before Save details only on an empty draft. Required registration, practice details and verification remain unchanged. No inferred credentials or new storage.

Tested selected-service visibility, field focus on invalid hours and missing registration, keyboard and simulated Back, undo and individual exceptions, blocked re-submission after a mock 503, preserved entries after mock 422 and account check, and patient role redirects. Native 12/24-hour pickers, hardware Back, accessibility services, physical upgrades and Google Places handoff still need a phone. Next inspect clinician practice-specific hours and breaks on small screens plus clinic settings and review navigation.

1.11 validation passed Angular 430/430, ESLint, Gradle preview assembly and unit task, asset smoke, v1/v2 signature verification, ZIP and alignment checks. Eight Android scripts reported 32 passing fixture cases against extracted assets. The signer SHA-256 matched 1.10. No ADB device or KVM was available.

## 1.12 practice hours, clinic settings and reviews

Each comparison pairs 1.11 (196e0f3, left) with 1.12 (right). Rows show hours, the new break, settings and reviews. Chromium used each APK's assets at 740 CSS pixels high with reduced motion, intercepted requests and synthetic accounts. Positions measure the top of the control from the document start, in CSS pixels.

| Width | Add break | Save hours after adding a break | First Write response, all → filtered |
| --- | --- | --- | --- |
| 320 | 633 → 531 | 1700 → 1423 | 1461 → 343 |
| 360 | 575 → 473 | 1600 → 1347 | 1341 → 319 |
| 412 | 489 → 473 | 1349 → 1347 | 1261 → 319 |

- A 15:00–20:00 shift previously inserted an invalid 13:00–14:00 break. Getting to 17:00–18:00 now takes Add alone instead of Add plus two field edits. Save remains explicit. The suggestion considers working hours and other breaks, leaves a 30-minute slot and falls back to blank inputs if no suitable suggestion exists. It cannot check existing bookings, so server safeguards still apply.
- Profile, Contact and Hours each take one tap instead of opening the picker and selecting an option. The shortcuts cost 68 pixels of vertical space. All ten sections remain available.
- The 40-review fixture starts with four answered reviews. One tap shows the eight unanswered reviews with Write response in view. All remains the default. Back keeps changed text in memory for the current page, returns focus and allows Resume or Discard. Leaving the page can lose drafts. Only explicit Publish sends a valid response.
- The new fixture checks keyboard entry, no horizontal overflow, overlapping and out-of-hours breaks, practice draft isolation, copy without overwriting weekends, failed save and identical retry, settings Back with unsaved edits, review focus, blank submission rejection and draft recovery. At 360 it also checks review retry to empty and patient-role redirects without extra protected reads. No review was published.
- No connected device or KVM. Browser callbacks simulate Back. Physical install and update, WebView layout, time picker, system keyboard and TalkBack still need device checks. Next check larger system text and landscape, then audit clinic service and dentist roster editing.

Validation passed 430 Angular tests, ESLint, asset smoke, Gradle preview assembly and unit task, 35 browser scenario groups across nine extracted-asset scripts, ZIP integrity, alignment and v1/v2 signatures with the original certificate. APK SHA-256 b85aa232c1258e49839dc8219f249bd5c9678d9076f6aecdb1fb26ff1a942999.

## 1.13 clinic roster and service editing

The comparison images show 1.12 (5244182) on the left and 1.13 on the right. Rows show the same synthetic doctor, the schedule editor opened with Enter and the state after adding a ninth service to an eight-service list. Portrait height was 740 CSS pixels and landscape was 844 × 390. Chromium used a 200% root font size, which scales relative text and spacing but does not emulate Android system font scaling or magnification exactly. Fixed-pixel text remains at its original size.

| Width | New service input top before | After |
| --- | ---: | ---: |
| 320 | 8,630 px | 329 px |
| 360 | 8,242 px | 329 px |
| 412 | 7,682 px | 329 px |
| 844 | 6,236 px | 221 px |

- Add Service previously left focus on Add. Reaching the new field took Add, a long scroll and a field tap. It now takes Add alone. A blank required name on Save returns to the first invalid service. Initial loading and suggested lists do not trigger the jump.
- At 320 the availability control obscured the doctor's name, navigation labels overlapped and Save Changes stacked letters vertically. Flexible rows now show the full name, credentials, availability and working days, without duplicating the day diagram. Editing still takes one action. At large text the four labeled destinations fit in two rows. In short windows the modal header and footer scroll with the form, trading a scroll to Save for usable field space. Taller phones retain sticky actions.
- Editor fixtures check the roster name, control and page widths, keyboard opening, blank doctor name, reachable Monday time input, Back dismissal, new and invalid service focus, no invalid write, retained values and identical payload on 503 retry. Trial access at 360 stays gated without a roster request. No live requests or record changes. Save Changes contrast measured 6.14 to 1.

Validation passed ESLint, 430 Angular tests, Gradle preview assembly and unit task, shell smoke, 43 Chromium scenario groups using extracted APK assets (35 earlier and eight editor runs at default and doubled root size), archive integrity, alignment and v1/v2 signing. Both APKs have the same certificate. APK SHA-256 65bdd52f9afbf6387931191fc9e094b8263e2730f36044fe176b86613a1e9c7d. No connected device or KVM. Physical upgrade, WebView text scaling, TalkBack, soft keyboard, system time picker and hardware Back remain unchecked. Next audit large-text settings outside these two editors, especially hours, video settings and remaining small fixed-size helper text.

## 1.14 clinic listing hours and video settings

Compare 1.13 (00d8e0d, left) to 1.14 (right) in the saved images. Rows show hours, video heading, fee, and interrupted video loading. Portrait height was 740 CSS pixels, landscape 390. The images use a 200% CSS root font in Chromium. This does not reproduce Android font scaling exactly.

| Width | Time field left edge before → after | Video heading width before → after |
| --- | --- | --- |
| 320 | 740 → 56 | 70 → 234 |
| 360 | 740 → 56 | 110 → 274 |
| 412 | 740 → 56 | 162 → 326 |
| 844 | 744 → 60 | 570 → 750 |

- The page reported no horizontal overflow even though hours inputs were outside the viewport. Check individual bounds. Day and time now stack in narrow containers with labels, a wrapping readback for long free text and a named remove action. Add Row alone moves focus to the new day instead of requiring a separate field tap. Removing a row focuses the next available row or Add Row. These are public listing hours. Dentist scheduling, copying and availability are separate and unchanged.
- Failed video reads previously left disabled Save and a page-refresh instruction. Try again reads only video settings, preserving a nearby unsaved service edit. Failed retries return focus to Retry. When a provider is unavailable, recovery skips the disabled enable control. Invalid fees return focus to the fee and show a linked error. No video device or call permission is requested.
- Synthetic checks include keyboard Tab and Enter, empty rows, Back with unsaved hours, 503 retry with identical hours and video payloads, invalid negative, fractional and excessive fees, zero fee, failed reload and unavailable-provider gating. At doubled root size the measured contrasts were 5.17:1 for Save Hours, 5.60:1 for Remove, 6.14:1 for Save video settings and 9.23:1 for fee help.

Validation passed ESLint, 430 Angular tests with two workers, Gradle assembly and preview unit task, shell smoke, 51 Chromium scenario groups against matching extracted APK assets, ZIP integrity, alignment and v1/v2 signatures. The earlier concurrent Angular run was killed. The final run was separate. The row-removal test waits for Angular to detach each removed input before asserting zero remain. APK SHA-256 0cf8301d31ea94e9495a4a8154535336e8c0a01988d588f7ec1301439321346e. Signing certificate matches 1.13.

No connected device or KVM. Physical installation, WebView font scaling, TalkBack, keyboard, hardware Back and camera/mic behavior remain unverified. Next investigate the floating Mili control overlapping text near the bottom of the 844 px landscape viewport, then audit large-text contact and plan screens. Long free-text values can still scroll inside their inputs. The wrapping preview below the narrow row shows the complete text.

## 1.15 Mili access, clinic contact and plan readability

Images compare 1.14 (f331a92, left) with 1.15 (right) at 200% CSS root font size. Rows show the invalid phone field, Pro comparison price, payment status and video introduction. Portrait height is 740 CSS pixels, landscape 390. The separate navigation strip shows Mili entry at each size. All account, contact and payment states are intercepted fixtures.

- At 844 × 390 the fixed Mili launcher covered the end of the video introduction and floated over plan details. Clinic workspace now has an inline Mili home link in its wide navigation. One activation still opens Mili once the header is visible. Scroll back to the header to reach it from lower down. On narrower screens the existing two actions remain Account → Mili home. The account menu stays within the viewport and scrolls. Back closes it and returns focus to Account.
- Submitting a two-character phone number previously focused the field but displayed no reason. The existing pattern error now appears next to it. The phone, address and city controls link to their own validation errors. Required fields and the accepted pattern are unchanged. At 320, the enlarged phone input grew from 198 to 234 CSS pixels wide.
- The plan comparison now adapts to available text width. The current badge no longer squeezes the price. The Pro card previously split ₹2,499/month across four lines at 844. Free remains ₹0 forever, Basic ₹999/month and Pro ₹2,499/month. An active Pro clinic sees “Switch to Basic” instead of “Upgrade to Basic”. Actions, eligibility, renewal terms, payment checks and confirmation logic remain unchanged.

Validation passed ESLint, 430 Angular tests, preview assembly and Gradle unit task, shell smoke, 59 sequential Chromium scenario groups on extracted APK assets, ZIP integrity, alignment and v1/v2 signatures. New fixtures cover default and doubled root text at 320, 360, 412 and 844 px, keyboard, Back, 503 contact retry with the same payload, exact price strings and one-line card prices. At 360 they also check pending and failed payment status reads and patient redirection with no billing read. No payment actions were invoked. At doubled text the phone error contrast was at least 5.44:1 and the three card prices were at least 6.14:1. The original signing certificate matches 1.14. APK SHA-256 80b88a01c85608486337f8effbccc5e854e43beda365768760ff0f49241cd89c.

No connected device or KVM. Physical upgrade, Android font scaling, TalkBack, native keyboard, gestures, permissions and hardware Back remain unverified. Next audit the clinic branding, logo upload and testimonial editors with large text and interrupted saves, plus Mili overlap outside clinic workspaces. No checkout, plan changes or live account activity were tested.

## 1.16 clinic branding, testimonials and dentist navigation

Compare the extracted 1.15 assets (051c9b5, left) with 1.16 (right). Rows show the logo picker, rejected file, first theme, testimonial rating and dentist practice hours. Portrait height is 740 CSS pixels and landscape height is 390. The large-text fixture doubles the CSS root size. Each run uses local assets, a generated solid-colour PNG and intercepted requests. No public listings, media, patient accounts or reviews are edited.

- At 320 with doubled root text the picker was 100 px wide and 1,434 px tall. The new picker is 220 px wide and 272 px tall. Its help lists all accepted formats and the existing 5 MB limit. The preview is local until Save & go live. Cancel returns focus to the file input. Failed saves retain the preview. Retry requires one more save, with no second file selection. Raster conversion releases the object URL on failure.
- The theme grid now allows long labels to wrap across the card. Theme selection is announced as pressed. During save, edits cannot race the request. Theme previews still revert on leaving without saving.
- At 320 the fifth star began at x=366 with doubled text. It now fits at x=226 with a 44 px target. The nested rating loop previously referenced the star index as the testimonial index. An explicit outer row index keeps the edit on the intended testimonial. The fixture checks that changing the fifth to four stars leaves the other four ratings at three. Adding a fifth review now focuses its name directly instead of requiring scrolling and another tap. At 320 the focused field moved from y=4,829 to y=337.
- The 844 px dentist workspace launcher covered Call alerts. The wide header now contains a Mili home link. Narrow screens keep Account → Mili home. Enlarged text uses wrapping header and bottom navigation rows. The trade-off is scrolling to the header from lower in the page.

### Android page inventory and outstanding checks

The full Angular route inventory remains in USER_JOURNEY_IMPROVEMENTS.md. This list identifies material Android gaps rather than marking unvisited pages as passed.

| Area | Covered by preview fixtures | Next material check |
| --- | --- | --- |
| Clinic settings | Profile, contact, hours, doctors, services, video, plan, theme, logo, testimonials | Social links and expired-plan recovery. Test interrupted editing across full app restart without persisting sensitive drafts. |
| Dentist workspace | Queue, profile, hours, Back, Mili navigation | Device camera and microphone denial, video-test return, profile photo picker, larger text during verification. |
| Patient | Discovery, booking, sign-in, visits, rescheduling and cancellation controls | Account recovery and interrupted session return at enlarged text, Android keyboard and autofill. |
| Clinic staff | Appointments, enquiries, patients, reviews | Shared-device logout and return, queue coverage beyond API limits. |
| Platform admin | Existing guarded routes only, no new admin-flow claims | Prioritize /business/dentists/verification and /business/patient-requests with synthetic evidence, dialogs and wrong-role access. Clinics, revenue, analytics, reviews and leads still need Android-specific coverage. |
| Other public screens | Directory and booking regressions | Inspect Mili overlap on clinic-specific public pages, consent forms and narrow landscape layouts. |

Validation passed ESLint, 430 Angular tests, Gradle assembly and preview unit task, shell smoke, 67 sequential Chromium scenario groups on extracted APK assets, ZIP integrity, alignment and v1/v2 signatures. The eight new runs cover 320/360/412 × 740 and 844 × 390 at normal and doubled root size, keyboard, Back, invalid file type, corrupt raster, synthetic PNG preview, cancel and reselect, saving controls, failed and identical retried payloads for logo, theme and testimonials, and Mili return. Oversize rejection ran at 320 and Free plan restrictions at 360. Logo error contrast measured 5.36:1 and the save action 5.17:1. The signature matches 1.15. APK SHA-256 4cf205c95b344b7403e96c1b8752d3369d898f7655912a00b40bb014fd12fda8.

No connected device or KVM. Chromium's file chooser and simulated Back do not verify Android's document provider, URI access, physical upgrade, system font scaling, keyboard, TalkBack, hardware Back or media permissions. SVG, GIF, WebP and JPEG decoding were not exercised. No real testimonial, image upload or publishing request was sent.

## 1.17 account recovery and clinic social links

Compare 1.16 (65ca517, left) with 1.17 (right). Rows show the start of account recovery, the reset action, signed-in code generation before entry, a rejected Facebook URL and the settings save action. Each pair uses the same viewport and task. The four PNGs use 200% root font size. The ZIP contains standard text comparisons.

- At 320 × 740 with enlarged text the first email field moved from y605 to y430 and Reset password from y1581 to y1189. The four required fields and single submission remain. Optional help collapses on simulated Android Back and returns focus. Navigation stays in flow.
- A synthetic failed reset previously displayed the server's arbitrary detail. Invalid attempts now get the same local guidance on 400 and 404. Throttling and outages have separate guidance. No automatic retries, new credential storage, OTP changes or rate-limit changes. Changing email clears the code and both passwords. Account changes clear standalone forms and generated codes, and generation checks the session before sending and on receipt.
- At the same size the Facebook input grew from 78 to 234 px and the save button shrank vertically from 240 to 96 px. One save still applies all links and analytics. Invalid URLs and analytics IDs block submission. The fields stay readable while saving. After an interrupted save the inline alert stays available and one manual retry reuses the edits.
- Inventory since 1.16 covers /account/recovery and /business/clinic/settings?tab=social. Next check business forgot/reset-password screens, interrupted session return, clinic expired-plan recovery and platform-admin verification and patient-request dialogs. Keep native autofill and keyboard checks separate.

At standard 320 px the first input moved from y297 to y236 and reset from y691 to y621. The Facebook field grew from 198 to 262 px. At 844 × 390 with doubled root size the email field moved from y730 to y487 and still requires scrolling. In the eight intercepted runs (320/360/412 × 740 and 844 × 390, both text sizes), measured contrast was 6.14:1 for reset, 5.17:1 for saving links and 5.86:1 for invalid URL text. Keyboard submission, error focus, dismissed code, help Back, patient exclusion from clinic settings, section Back with edits, invalid analytics ID, invalid scheme, credentials in URL, pending save, simulated 503 and identical retry were exercised.

These checks use Chromium against extracted assets and a simulated Capacitor callback. No device connected or KVM available. Physical upgrade, Android system text scaling, TalkBack, hardware Back, autofill, keyboard, live sessions, OTP delivery and backend throttling remain unverified. Only intercepted synthetic requests were used.

ESLint, 432 Angular tests, Gradle assembly and preview unit task, shell smoke, 75 sequential Chromium scenario groups, ZIP integrity, alignment and v1/v2 signatures passed. Certificate matches 1.16. SHA-256 7fecae9a300d681c434499151a33fab2694b5ad24030310e50fc772bec0562af.

## 1.18 business recovery and the clinic renewal gate

The left side of each comparison is the extracted 1.17 APK (d995601). The right side is 1.18. Rows show invalid recovery submission, the expired clinic landing view, status check, failed refresh, Basic and Pro. PNGs use doubled CSS root font size. The ZIP contains standard text at the same viewports.

- Both /business/forgot-password and /business/reset-password redirect to /account/recovery. The old standalone password email components are not the routed screens. Legacy parameters including token and email were carried into the address without being consumed. Both aliases now open the clean saved-code route. Lost-code help comes before the fields and closes with simulated Back. Invalid submission focuses the first invalid input with its own hint. Four fields, one submit, no new request or automatic retry.
- Expired clinic dashboard entry still runs the original role and subscription guard. On /business/clinic/expired the status now comes before the offers. Previously the screen described even expired plans as pending and could present a cancelled Free plan as active. A failed check hides stale status, focuses the error and offers the existing one-action retry. The component retains existing payment links, pricing and confirmation requirements. No checkout was created.
- The fixture intercepts requests and exercises keyboard input, recovery help Back and focus, blocked patient access, an expired Pro plan, a failed refresh, cancelled status, then an active response and return to the guarded dashboard. No real messages, accounts, payments or production data were involved.
- Next Android checks for /business/dentists/verification include queue filters, independent versus affiliated profiles, long evidence labels, keyboard and Back in decision and deletion dialogs, cancellation and focus return. For /business/patient-requests check long lists, failed status changes, safe retry without accidental contact and stale responses after account changes. Use synthetic records and preserve all role and evidence requirements.
- No connected device or KVM. Chromium with a simulated Capacitor callback does not establish physical upgrade, TalkBack, Android font scaling, IME, autofill, hardware Back, app links or actual provider return behavior. Checkout navigation, live subscription changes and live authentication are outside this test.

Position of Check payment status in CSS pixels from the top of the initial viewport, rounded. A short scroll remains in enlarged landscape. The action still requires one tap and never starts checkout.

| Viewport | Standard 1.17 → 1.18 | Doubled 1.17 → 1.18 |
|---|---|---|
| 320 × 740 | 1066 → 230 | 2757 → 454 |
| 360 × 740 | 1066 → 230 | 2717 → 414 |
| 412 × 740 | 992 → 230 | 2544 → 397 |
| 844 × 390 | 763 → 230 | 1583 → 405 |

The 320 px doubled-text check measured contrast of 16.57:1 for status check, 5.17:1 for Basic, 6.70:1 for Pro and 5.86:1 for the error. Both monthly prices were asserted, ₹999 and ₹2,499. All eight new scenario groups passed.

Passed ESLint, 433 Angular tests, Gradle preview assembly and unit task, shell smoke, all 83 Chromium scenarios, archive integrity, alignment and v1/v2 signatures. Certificate matches 1.17. SHA-256 7263af483a6be5c3f66283ef4ca4d9cca121f23a1c88b83786b7cd04dc7c6a02.

## 1.19 Android workspace navigation

Compare 1.18 at left and 1.19 at right. Rows are patient, dentist, clinic and platform administration using synthetic sessions and empty lists. Four PNGs use 200% root text and the ZIP uses standard text. No real records are loaded.

- At 320 × 720 doubled text, the patient Appointments label exceeded its 54 px tab by 51 px and the platform Dentists label exceeded its tab by 23 px. Patient navigation now uses Search and Visits with a two-column layout at large text sizes. The four enlarged patient tabs measure 150 × 48 each. The clinic Refresh action no longer wraps letter by letter, and dentist appointment filters stack at large sizes.
- Visits, hours, profile and settings remain one tap from their respective workspaces. Admin requests move from More → Patient dentist requests to one tap, while Leads now takes two taps in More. Desktop routes and all access guards remain unchanged.
- Bottom controls use the existing Activity inset handling. The keyboard signal hides the fixed tab bars for all roles and restores them on dismissal. Current tabs have a shared tonal highlight. Reduced motion disables the color transition. No changes to hardware listeners, permission prompts or subscription behavior.
- Chromium fixture matrix covers 320 × 720, 360 × 740, 412 × 840 and 740 × 360, each at two text sizes. All four role runs checked visible tab bounds, minimum 48 × 48 targets, active state and simulated IME. Also exercised keyboard focus, More sheet Back with focus return and the simulated root Back callback. These checks do not verify Android's actual insets, IME, app minimization, TalkBack, physical upgrade or hardware Back. No device or KVM was available. Large-text landscape still loses vertical space to the fixed bars. Check dense lists and account menus there next.
- This APK continues the existing login method. The phone identity service is isolated backend work and is not enabled in this build. See ANDROID_PHONE_IDENTITY.md.

Passed ESLint, 433 Angular tests, Gradle assembly and preview unit task, application shell smoke, 83 prior scenarios and four new navigation groups. The package passed archive integrity, alignment and v1/v2 signature checks with the 1.18 certificate. SHA-256 8a91ad7bff2239adbafee84693da795511d2a61d6b82d08e5a84ecd68aa1a395.

## 1.20 patient screen navigation

The comparison images show 1.19 on the left and 1.20 on the right. Rows show cold web-bundle entry at /, video discovery, the selected dentist and sign-in. All API results and identities are synthetic. The public APK uses existing services and retains working authentication. No phone capability or demo credentials are advertised.

- One header supplies context and Back on the dentist profile and account screen. It uses the previous in-app list when available, with a directory fallback for direct entry. The redundant All dentists row and website footer no longer compete with primary actions. Privacy, terms and both professional registration links are available through the menu. Those links now take two taps instead of scrolling to the footer and tapping once.
- The path to a video profile remains two taps, Video consultation then dentist. Another tap still starts booking. The consultation action moved from y319 to y273 at 320 px, 320 to 273 at 360, 300 to 253 at 412 and 318 to 271 at 740 × 360. The displayed fee and video limitations are preserved. In short landscape, profile and login tabs scroll with the page so they cannot cover the primary action. Sign-in still opens in one tap and the submit target grew from 44 to 48 px.
- Profile and account entry motion runs for 160 ms only when reduced motion is off. Android still supplies safe insets. The keyboard signal frees the toolbar from its sticky position and hides tabs. Menu Back still closes the active dialog. This is the shared Angular UI running in Capacitor.
- No connected Android device or KVM. Chromium checks exercise simulated Back and IME flags, keyboard focus, CSS motion preferences and fixture navigation. They cannot confirm native cold start, TalkBack, Android system bars, real hardware keyboard, physical upgrade or provider sessions. Next recheck larger system font scales on the patient profile, booking and login, including keyboard entry in landscape.

Validation passed ESLint, 433 Angular tests, Android assembly and preview unit task, archive integrity, alignment, v1/v2 signatures and application shell smoke. On final extracted assets 27 existing browser groups and four new patient journeys passed, including top and bottom hit tests on the profile action. This was a focused regression run. APK SHA-256 8b2c6003cc2001c378596978b90dfd72b889f3966d453e3b8674000215b73626.

## 1.21 conditional Android patient phone entry and checkout

The installed preview continues to use email sign-in on the current live backend. There is no test number, fixed OTP or local provider in the app. No public capability is enabled. See ANDROID_PHONE_IDENTITY.md for the server gates.

The comparison images use extracted APK assets on synthetic routes. Rows compare 1.20 with 1.21 on existing email sign-in, then the fixture-enabled number and code screens, then 1.20 checkout with fixture-enabled checkout. The separate doubled-text images show only the synthetic phone flow. The number and code views require the versioned header supplied only by the intercepted fixture.

- No capability means no new request, phone prompt or extra tap. The password visibility action is outside the input and the keyboard can move from invalid email or password to the field needing correction. Sign-in remains two entries and one submission. Phone mode uses two entries and two submissions, Send code then Verify and sign in. It adds one confirmation and avoids password entry. Email access remains one tap away for migration and work accounts.
- A single six-digit field supports one-time-code autofill hints. The masked number can be changed. Back returns to number entry before leaving the screen. Cooldown and expiry reflect elapsed time, including a visibility change after backgrounding. The app never auto-verifies, resends or creates a booking. The role and session-generation checks reject stale or privileged results. No phone, code or challenge ID is written into app storage or URLs.
- Checkout uses the same component and the existing resume path. The synthetic test verifies the selected time survives Android Back and sign-in and that required consent remains unchecked. The app does not infer patient identity from a booking contact.
- Native hardware, IME, autofill, deep sleep, actual SMS and in-place upgrade were not tested. No device or KVM was attached. All native signals and capability responses were simulated in Chromium with external traffic blocked. Server tests used isolated PostgreSQL. No live messages, appointments, account mutations or deployments were made.

Validation passed ESLint, 437 Angular tests, Gradle preview assembly and unit task, ZIP integrity, alignment, v1/v2 signatures with the 1.20 certificate and shell smoke. On final extracted assets 31 prior groups and four new fixture journeys passed, including keyboard, expiry, wrong role, cooldown, fallback and unselected consent. 27 focused Java tests passed. APK SHA-256 a2a7f5483595c1f7a0bc937eb75ec8f996965669a96e1df991966b6a45309274.

Use manual entry first. The manifest requests no SMS permissions. Restrict any approved pilot to existing, independently verified patient bindings. No new accounts or staff sign-in through phone. See ANDROID_PHONE_IDENTITY.md for rollout gates.

### Android 1.22-preview · versionCode 23

On signed-in patient visits the app menu, title and account controls share one toolbar. The Mili tab still opens home. Account actions expand in the layout instead of covering appointment details. The patient label, cancellation and change confirmations, existing sign-in, bottom tabs and role checks remain in place.

Comparison images show 1.21 on the left and 1.22 on the right. Top rows use normal text and bottom rows use 200% root text with Account open. Across 320, 360 and 412 × 740 and 740 × 360, appointment time moved from y264 to y211 in CSS pixels. The video action moved from y449 to y396 on the narrowest phone and y421 to y368 otherwise. Landscape still requires scrolling to join. Visits is one tap, Account opens in one tap and account recovery takes two via that menu or one via Security. No new motion.

Only isolated test PostgreSQL uses the new phone change code. See ANDROID_PHONE_IDENTITY.md for gates. No pilot or SMS capability is enabled. No physical device or KVM was present. Browser checks use extracted APK assets, intercepted responses, simulated Back and CSS text scaling. Native installation, hardware navigation, keyboard, TalkBack, system font scaling and live sessions remain unverified.

Verified ESLint, 437 Angular tests, 29 focused Java tests, Gradle assembly and preview unit task, application shell, 36 packaged browser groups, ZIP integrity, alignment, signing v1 and v2, and certificate continuity. SHA-256 c97a0db778607e37a9b6e37b80de5335b7a8dedd16ea7d77045ce7b15faa5c8f.

### Android 1.23-preview · versionCode 24

In 740 × 360 landscape the fixture's explicit Join video call action moved from y368 to y175 with a 52 px height. It fits above the y298 tab bar without scrolling. The clinic, status, time, doctor and join window remain visible. The visit still takes one deliberate tap to open the call flow. Nothing grants media permissions or changes session, eligibility, consent or booking behavior. A long label, open editor, extra notice or large font may require scrolling. The 320, 360 and 412 × 740 portrait positions are unchanged.

Visit details now has a 48 px disclosure target. Opening a detail brings it into view. Back closes the focused or latest open disclosure and returns focus instead of closing an unrelated earlier card. Call dialogs and pending changes retain priority. Comparisons show 1.22 left and 1.23 right, with normal, expanded detail and doubled root text rows. All captures use extracted app bundles and synthetic fixtures in Chromium with reduced motion. Native WebView, physical Back, IME, TalkBack, device font settings, permission prompts and installation are pending device checks.

The test-only delivery harness and provider acceptance checklist are described in ANDROID_PHONE_IDENTITY.md. Live access remains unchanged. No provider, pilot or deployment has been enabled.

At 200% a timing-sensitive focus check initially left Join below the fixed tabs. The shell now brings offscreen visit controls into view. The test waits for reflow after text changes and verifies Tab from details to Join. The settled baseline also passed this focus step. The third comparison row shows keyboard focus at doubled text. Long content can still require manual scrolling.

ESLint, 437 Angular tests, 32 focused Java tests, Gradle assembly and preview unit task, shell integrity, 36 final packaged browser groups, ZIP, alignment and original v1/v2 certificate checks passed. SHA-256 59041d86ac4d55e9100860e664640aee8ad4a796f22371385633ca9dc390d3a3.

### Android 1.24-preview · versionCode 25

The signed-out menu now groups information, workspace sign-in and registration by team. Opening the intended workspace sign-in from discovery takes two taps (Menu, then the team's Sign in) instead of three (Menu, team page, sign-in). Registration remains two taps. The shortcut targets the same account page with the same return route. Existing role guards decide the destination. A signed-in patient sees Account security and no staff sign-in shortcut. No identity, OTP, provider or rollout change.

The public /professional and /business entry pages use the contextual Android toolbar, simpler spacing and wrapping 48 px actions. The clinic review instructions refer to clinic details and hours. Dentist verification instructions remain on the dentist page. Launch branding, discovery and offline retry already exist and were retained. The menu adapts to short landscape viewports and enlarged text. Comparison images show 1.23 on the left, 1.24 on the right. Rows cover Menu, dentist entry, clinic entry and enlarged entry. Measurements are CSS pixels and simulated device signals in Chromium with intercepted data.

#### Remaining page checks

* Public clinic pages still need a dedicated Android pass for /services, /gallery, /testimonials, /contact, /appointment/confirmed and /my-appointment, including host context and Mili overlap.
* Staff dashboard navigation was outside this public-entry pass. Check shared-device logout and return from clinic patient records, the dentist photo picker and video-test return on hardware.
* Platform-admin review detail, patient requests, analytics, revenue and lead editor flows still need separate Android keyboard, enlarged-text and focus checks. See USER_JOURNEY_IMPROVEMENTS.md for the full web route inventory.
* Verify signed update, cold launch, TalkBack order, system font scaling, keyboard and gesture navigation on iQOO. Rotate while the menu is open, select a staff sign-in shortcut and press hardware Back without submitting credentials. Hardware, actual inset handling, real system connectivity and live sessions were not tested here.

The first Angular run hit a memory limit. A sequential single-worker rerun passed all 437 tests. ESLint, production shell check, Gradle preview assembly and unit task, ZIP integrity, alignment and v1/v2 signature checks passed. The final APK passed 40 intercepted browser scenario groups plus four launch checks. The 1.23 launch comparison also passed at all widths. At 320 px the dentist sign-in action moved from y388 to y301 and the clinic sign-in action from y365 to y250. Both grew from 44 to 48 CSS pixels high. With simulated disconnection and reduced motion the launch fixture retained the typed city on reconnect. SHA-256 a660042b7c0161d8805eaf4b31ab5cee40e2074ca7477e21d7ba87d6b3fb81e2.

### Android 1.25-preview · versionCode 26

The public clinic profile uses the existing Request appointment link beside the actual consultation fee. Android phones use a contextual Back toolbar and a single inline action instead of a second fixed bar above the tabs. This keeps long text scrollable. At 320 × 740 the fixture's action moved from y587 to y318. At 740 × 360 the clinic name, verified status, doctor, in-clinic fee and both booking actions fit together. Opening booking remains one tap. Long names, a photo and 200% text can require scrolling. Returning to the action from the end of a long profile now requires scrolling up. Existing paths, fee sources and accepting-patient checks are unchanged.

The clinic workspace now opens an Account dialog with the full tenant and signed-in email on demand. Sign out is the first account action. On 740 × 360 at doubled text its top moved from y463 (outside the viewport) to y198. It still requires two taps. The sheet contains keyboard focus, supports Escape and Back, and keeps settings, patient reviews and Mili accessible. No account state, draft or identity is newly persisted.

Evidence rows compare 1.24 left with 1.25 right for public profile, doubled text profile, account menu and doubled text account. Local intercepted fixtures include a ₹500 in-clinic fee, a ₹0 video fee, a closed-to-new-patients variant, and successful logout followed by Back and a second synthetic clinic loaded in the same browser context. This exercises UI transitions only. It does not prove server-side revocation, private-cache isolation across process death, failed logout or real device behavior.

#### Remaining route inventory

- The platform-origin APK supports /clinic/:slug. Clinic-subdomain services, about, gallery, testimonials, contact, and appointment confirmation remain outside its tenant context. The legacy my-appointment URL redirects to appointments, then to account for signed-out visitors. Privacy and terms open the platform legal routes. Do not fake a tenant or bypass clinicRequiredGuard to expose these screens.
- Still open for Android review are staff sign-out interruption and session expiry during editing, dentist account switching, and platform-admin patient requests, verification details, analytics and lead editing. Review sign-out failure separately before shared-device rollout. The existing logout service clears local state in finally and does not check the HTTP status, so successful server revocation cannot be assumed on errors.
- Verify the upgrade, hardware Back, TalkBack, system text scaling, gesture insets, keyboard and WebView lifecycle on an actual device. Browser tests simulate the bridge and font changes with synthetic data only.

Validation passed ESLint, all 437 Angular tests, Gradle preview assembly and unit task, shell integrity, 48 packaged Chromium scenario groups and nine host route checks. The initial guest lookup assertion was corrected to match the existing redirect. ZIP integrity, alignment and v1/v2 signing passed with the 1.24 certificate. SHA-256 88afd517e46b9232e7a0100b3780f3b4fc28eef9289e9d2b24c540ed1d91d17e.

### Android 1.26-preview · versionCode 27

An interrupted logout previously left the admin form and rejection draft readable. The synthetic server's unchanged session could be restored on reload. Staff exit now removes the routed workspace, clears local identity and blocks access until a non-redirected 204 from the existing logout endpoint. A failed request, timeout, lost response or unexpected response keeps the exit panel in place. Back minimizes while locked. Retry is explicit and serialized. Once confirmed, the app replaces the document before fresh sign-in. History cache restoration triggers a reload.

The only new persistent state is a one-character pending flag. A reserved zero supports a same-size write when storage fills. Inaccessible storage at startup blocks restoration. If storage access changes mid-session and writing fails, an in-memory lock remains and the app warns against closing it. No client-only implementation proves revocation after app data deletion, storage corruption, process failure before persistence, or a server reporting success without revoking a session. Do not hand over the phone until the account screen returns. No backend, provider or OTP rollout changes.

Pending dentist applications now open individually. One additional tap reveals the complete evidence, reason and original decisions. Back and Escape collapse the application without submitting. A draft stays within the active review component while collapsing. No approval, rejection or delete was submitted. The synthetic failure test uses a blank rejection reason to check validation. Testing covers simulated Back, not operating-system snapshots or process death.

Still open are physical iQOO tests for interrupted connectivity, process restart, Back cache and recents previews, plus TalkBack and IME behavior. Admin analytics, revenue and lead editors remain separate checks. Phone OTP scope is patient-only, with activation still gated separately.

ESLint, 440 Angular tests, signed Gradle preview assembly and unit task, shell integrity, ZIP, alignment, v1/v2 signatures and 52 packaged browser scenarios passed. Second review at 320/360/412/740 moved from y=1141/1045/970/775 to 340 CSS px. Initial bundle warning 11.82 kB above the 1.10 MB target. Images compare 1.25 left and 1.26 right, with failed sign-out, queue, and doubled-text queue. APK SHA-256 212154212683677543322b381cacdfaf4d7b8f2396e375be580543517bdbda4c.

### Android 1.27-preview · versionCode 28

Cumulative with 1.26. Discovery stays titled across both modes. The tooth and video artwork double as a 62 × 56 CSS px Next button. Swipe horizontally or use left/right keys to browse three short tips per mode. The carousel advances on demand only to avoid distracting readers or moving a control during booking. Reduced motion suppresses the slide transition. The existing directory filter and booking handlers are unchanged.

Extracted 1.26 vs 1.27 in intercepted Chromium, 320/360/412 × 740 and 740 × 360. The one-tap mode switch moved up by 56/62/71/71 CSS px before and 1 px after. First video slot y changed from 473/456/430/411 to 535/518/492/473. All portrait first slots remain visible. Landscape requires scrolling in both versions. At doubled root text the tabs stay within 3 px between modes. The existing brand truncates at large text, which needs separate toolbar review. Comparisons show clinic, video and enlarged video top to bottom with 1.26 left and 1.27 right. Synthetic records only.

Physical iQOO update, hardware Back, TalkBack announcements, keyboard, gesture navigation, system font scaling, background snapshots and interrupted network revocation still need device checks. Platform admin analytics, revenue and lead editing remain open. Phone OTP scope is limited to patients. Staff retain existing sign-in. No provider configuration or deployment.

ESLint, 440 Angular tests, signed APK build, Gradle preview unit task, alignment, ZIP integrity, v1/v2 verification, shell assets and 56 packaged Chromium scenario groups passed. Visits initially measured Cancel at y=829 immediately after resetting enlarged text. With up to 2 seconds for reflow it measured y=428 at 412 px, above the y=678 tabs. All four Visits cases reran with the original visibility and size assertion. Initial bundle warning remains 11.82 kB above target. SHA-256 0d94ce749f6d44e9d8ebdf95dc2aa622575f6d4fb1ff24d716f684ac57c845a7.

### Android 1.28 source checkpoint · versionCode 29 reserved

**Signing blocked.** The restart retained the workspace and original 1.27 APK but cleared the temporary SDK, Gradle home and debug keystore. No matching keystore was found in the mounted workspace or saved file search. Do not auto-generate a substitute or distribute this as a signed upgrade. Restore the original keystore securely outside Git and compare its signing certificate against SHA-256 2039e038972d16d911aee2e2887a993a1698b75f6dcab4dd94d26e425ba2fbd7 before assembling. 1.27 remains the signed fallback. No new signing identity or uninstall is authorized.

- Merged independent Android change ba81d50. The registration rehearsal is separate in f2a8f2b with 26 focused Java tests passed before restart. No live phone capability or staff login changes.
- Both home search modes now use the same full-width field and submit layout. Switch is still one tap. At 320/360/412/740 px, first video slot y moved from 535/518/492/473 to 682/682/655/637. Smaller windows require more scrolling. Mode switch movement stays within 1 CSS px.
- Account opens over My visits with unchanged heading coordinates, Escape/Back dismissal and outside click. Recovery uses a bottom-fixed tab bar and keyboard hiding. Registration, recovery and booking gain contextual Back. Hardware Back uses the same toolbar action after modal and checkout controls.
- Mili Home keeps its shortcuts. Find a dentist opens one focused request instead of a four-field search. One send can specify area, day, period and supported treatment. Explicit filter editing remains. The Android shortcut uses local rules for common terms and Hindi/Hinglish, not a general language model. Voice requires the existing authorized service. Guests can type. Video requests are directed to the video directory.
- Each page uses at most three verified clinic listings and one bounded availability GET per listing. The cards show practice consultation fees, not treatment quotes. No slot holds or auto-booking. Checkout reloads times and Back clears prior previews. A clinic may have multiple doctors, so a clinic time is not a guarantee of an individual practitioner. Further work includes practitioner-specific availability, broader language support, large-text navigation and real iQOO checks.

Validation used synthetic intercepted Chromium at 320/360/412 × 740 and 740 × 360. All 443 Angular tests, application shell, production asset build and 60 browser scenario groups passed, including 4 smoke checks after correcting the Capacitor config path. ESLint reported one template-string preference and its focused fix passed. Care checks covered simulated mic denial, no initial query, missing city, both example phrases, INR 0, unavailable lookup, empty results, stale slot, Back, 200% root text and simulated keyboard. No real device, microphone, SMS, live requests or signed 1.28 APK. Compare images left 1.27 and right candidate for search, account, recovery and Find. Final row is the candidate alone at normal and enlarged text.

### MDP Test Lab 1.28-lab · separate installation

The original certificate was rechecked on 1.27. The old keystore was absent, so the original preview remains at 1.27. Do not use a different signing identity for an in-place update. The optional Lab app uses com.mydentalplatform.preview.lab, versionCode 29, separate launcher label, provider authorities, storage and a distinct signing certificate. Both apps connect to the same live service. No credential or record migration is included.

After copying the tested Capacitor assets, build with :app:assembleLab, align and sign externally using only the matching Lab key. Certificate SHA-256 8f26db805b6da597f4e458e481783ba8ceaa23274f5024ffe618052b13ceaa07. No secret belongs in this repository. Retain a separate encrypted backup in an approved secret manager before relying on long-term upgrade continuity. No independent backup has been verified.

Signed APK SHA-256 8c97d869aec6a39aa771c48887e12da03b8cbd08e5ffadc3fb8396b07932e6e5. Verified v1 and v2 signatures, ZIP, alignment, package metadata, no cleartext or WebView debugging, unchanged Android permissions and exact match of 121 copied public files. Four smoke and four care groups passed against extracted assets in Chromium. No physical installation, camera, microphone, native Back or live backend verification.

### Post-1.28 patient registration UI · source only

Two independent Android capabilities are required. Without both, signup remains unchanged. Existing email login and work accounts remain available. First screen changes from three typed fields (email, password, confirmation) to one number and explicit consent. Next comes manual code entry and separate sign-in. This adds a verification action and does not claim fewer end-to-end taps. No automatic login, credential retention, SMS reading, real provider, public endpoint or new APK.

Targeted ESLint, production web asset build, 447 Angular tests, 28 Java tests and 15 synthetic browser groups passed. Registration covers 320/360/412/740 px, 200% root font, role switches, consent, focus, Back, neutral errors, fresh sign-in and fallback. Existing login, checkout and staff sign-out regressions used the same build. The browser and PostgreSQL fixtures were independent. No hardware or provider tests. See ANDROID_PHONE_IDENTITY.md for rollout gates.

### MDP Test Lab 1.29-lab (30)

Update for com.mydentalplatform.preview.lab 1.28 only. SHA-256 0286d5c2767e363aa8063eb52d761a711e2699c94e573fa18de770fca6c2d83e. Lab signing certificate 8f26db805b6da597f4e458e481783ba8ceaa23274f5024ffe618052b13ceaa07. Verified APK signature, ZIP alignment, manifest, release settings, no SMS permissions and byte equality of 121 assets.

With the synthetic login capability, patient sign-in starts with the mobile number and offers Continue with email in one tap. Retry uses the existing challenge without extending its lifetime. Work entry points stay on email. Current service has no capability so expect email. See ANDROID_PHONE_IDENTITY.md.

447 Angular tests and 29 focused Java tests passed. After the final dispatch freshness and eligibility guards, both widget tests passed, including the additional extracted asset → MockMvc → isolated PostgreSQL and loopback provider → My Visits scenario at 360px. 19 browser groups passed from the signed APK assets (phone, registration, booking, staff sign-out, smoke). Phone tests included 320/360/412/740px, enlarged text, keyboard, simulated Back, expiry, wrong role, resend and fallback. No device, native upgrade, WebView cookie transport or real SMS verification. On iQOO update Lab, open a dentist, use hardware Back and check Sign in without entering data.

### MDP Test Lab 1.30-lab (31)

Signed with the same Lab certificate as 1.29. APK SHA-256 fd4ebf54d822973cb80fa1c9ec901fbf6f84f21f16fadb79fec4bf8115bc9be5.

Reviewed Android route declarations and return controls statically. Marketplace profile, breadcrumb, checkout, retry and confirmation return links yield to the toolbar. Cold checkout uses the resolved profile when available. Kept step edits, alternate dentists, authentication recovery, work pages without a toolbar, embedded Mili tasks and modal exits. No changes to system Back interception. Guest home had no input on 1.29 at any tested width. On 1.30 the composer comes before suggestions and requires zero preliminary taps instead of one. Signed-in voice and typing share send(). Voice remains conditional on service and account access. Clinic and staff tasks stay separate.

447 Angular tests, one release build and 15 extracted Chromium groups passed (care 4, patient shell 4, booking 3, smoke 4). Synthetic 320/360/412 and 740×360 runs covered cold guest Hindi search with agent down, protected appointments redirect, patient Hinglish follow-up, microphone denial, 200% text, empty, stale and unverified slots, zero fee, menu, keyboard and simulated Back. Profile → booking → profile → video results and direct booking → profile passed. No real requests or provider changes. Signature, package, alignment and packaged asset equality verified. Static route audit does not imply device coverage of every page. Physical upgrade, voice transcription, native keyboard and hardware Back remain iQOO checks.

### Lab 1.31-lab (32)

Update over Lab 1.30, unchanged certificate and HTTPS host. SHA-256 4db068807f01ecb8b83037f852275a5b6443c8a5c8b162597bee03c1337aa43e. The patient Account menu adds Mobile sign-in. See ANDROID_PHONE_IDENTITY.md for the invitation, current password, consent and owner activation requirements. Live sending remains off.

447 Angular tests and 16 extracted browser groups (enrollment, phone, care, staff-exit across 320/360/412/740 px) passed. Tested enlarged text, Back, denied/expired SMS states, account menu focus, fallback and staff separation. At 320px with doubled text the Close label wraps, with the control still available. The additional 360px bridge against disposable Spring dcd569b and embedded PostgreSQL passed email sign-in, OPTIONS, wrong phone, consent, wrong code, 204 link, replay rejection, sign-out, anonymous capability refresh, fallback and OTP login. Two mocked sends, one verified binding. No real SMS, payments, patient data or production changes. Physical upgrade, native keyboard, WebView cookie continuity and provider delivery remain unverified.

### Lab 1.32-lab (33)

Package com.mydentalplatform.preview.lab and original Lab certificate. SHA-256 07c9b84783f47951d933f57191dd501e06d5216d7709fbcf2711d4c9d66fb662. Backend d24e481 defaults off. See ANDROID_PHONE_IDENTITY.md. Keep using email until the public capability is enabled.

Passed 448 Angular tests, then 24 focused tests following the mobile-only recovery warning. Extracted signed assets passed phone, registration, enrollment and staff-exit fixture journeys at 320, 360, 412 and 740 pixels. A separate Chromium journey connected to Spring with embedded PostgreSQL and simulated human check and SMS. It exercised signup, denied challenge, wrong code, replay, session restoration, logout, returning mobile login and email account linking. No live codes, external providers, native challenge or iQOO install tested.

### Lab 1.34 (35) — interrupted held booking

Architecture follow-up to backend/LAUNCH_REVIEW.md on main ffc68f0. Previously a second submit recalculated confirmationDeadline, and a network failure could look like a definite rejection. For Android marketplace checkout with a preselected held slot, the form now remains inert while sending. Ambiguous responses lead to My visits first. Explicit retry reuses the original serialized body and booking proof once, with a fresh authenticated transport for the same patient and no automatic 401 replay. A retry can create the request if the first attempt never arrived. No payments are retried.

The closure lives only on the active checkout. No disk, route or analytics copy of the attempt. The server rechecks receipt or hold in the booking transaction. A public availability check cannot tell whether a slot disappeared due to this patient's own success. No new time or hold is selected by retry. Fresh public fee and eligibility checks are advisory, not a locked price. Changed or unverifiable details, expired hold, session switch, guest checkout, reload or a second uncertain outcome require checking the visit separately. Returning to time selection checks availability again. No recovery across process death.

Tests use scripts/android-booking.mjs with and without INTERRUPTED=1 against extracted signed assets and synthetic responses. The interrupted path covers double submit, focus, offline, delayed synthetic receipt after timeout, unchanged payload, changed fee, expired hold and reload. Service tests cover account switching and unsupported guests/direct requests. Native shell reused from unsigned Lab 1.32 with rebuilt Angular assets and updated manifest. Verify physical Back, IME and suspend/resume on device. Next review video join authorization, expiry and reconnect.

### Lab 1.35 (36) — shared-device privacy

Lab 1.34 reproduced an interrupted patient logout leaving the synthetic account label in the DOM and restoring visits on reload. On Android, patient exits now use the existing staff revocation lock. A boolean survives reload, Back minimizes while locked and only an unredirected 204 releases the lock. The app restarts at /account without forwarding booking URLs or reusing the prior component tree. Retry explicitly if offline. Keep the device until sign-out finishes. Storage denial on startup blocks restoration. If storage permission disappears mid-exit the lock can only be guaranteed in memory.

Account, appointments and Mili views with a signed-in patient hide on offline notification. Recheck through a fresh account load or sign out. Visibility changes mask protected content and revalidate on return except during native video, which has independent access and media controls. A changed patient identity during refresh blocks the view. Authenticated patient requests reject late results across session generation or owner changes. Visit caches follow ownership, claim references are no longer persisted, and legacy local booking phone/reference keys are removed without clearing public preferences. The session cookie remains server-managed. An offline event cannot detect every network failure and a valid refresh cookie does not prove who holds an unlocked device.

451 Angular tests passed. Run scripts/android-patient-privacy.mjs via Node against extracted assets/public (BASELINE=1 for Lab 1.34). Signed assets passed 320/360/412/740 synthetic lost response, reload, simulated Back, second user, offline and changed identity on resume. Staff exit, phone, standard and interrupted booking, video, Mili and recovery scripts passed. Visits passed at all widths with a 360px 200% keyboard focus timeout on first run followed by two isolated passes. Investigate focus timing under load.

Reused the verified Lab 1.34 native shell with current Angular assets and updated binary version metadata. APK SHA-256 b39869827309b1e186c73997f11eda84fbfe6ee3cc614e16c2f7090f633f088c. Signature v1/v2, Lab certificate, package, alignment, ZIP and asset equality verified. No fresh native Gradle build. Browser visibility masking cannot guarantee Android task snapshot suppression. On iQOO verify Recents, process termination during offline exit, account switch, recovery code visibility and an active video interruption with synthetic accounts before claiming hardware protection. Next P1 is native task snapshot protection and WebView process-death validation. No live service changes.

### Lab 1.36 (37) — native task privacy

The single exported launcher activity previously depended on web visibility notifications. OS snapshots can precede those events. On API 33+ the activity now calls [setRecentsScreenshotEnabled(false)](https://developer.android.com/reference/android/app/Activity#setRecentsScreenshotEnabled(boolean)) during creation. Foreground screenshots remain available. On API 23–32 the activity applies FLAG_SECURE on pause only if absent and clears its own flag after resume. This best-effort fallback may temporarily suppress captures while paused in split-screen or a permission prompt. Snapshot timing and OEM behavior vary. Neither path protects an unlocked foreground phone or removes previously captured screenshots.

The WebView opts out of parent view-state saves. Capacitor still receives lifecycle callbacks and plugin state. This does not delete cookies. Fresh web startup must check the pending sign-out marker before restoring a session. Normal process death without sign-out may restore a valid cookie. Reconnect and finish sign-out before handing over the device. Never treat JavaScript visibility or a Recents placeholder as authentication.

Build with the 1.35 web assets and Gradle :app:testLabUnitTest :app:assembleLab. Package com.mydentalplatform.preview.lab. APK SHA-256 7d09d795f24ab9b5b04460d899012695b271471fbc8823489bef7a6147495bf0. Signing certificate SHA-256 8f26db805b6da597f4e458e481783ba8ceaa23274f5024ffe618052b13ceaa07. No added permissions. The signed package retains disabled WebView debugging, disabled backup and disabled cleartext. Inspect the compiled activity with dexdump after packaging.

Run scripts/android-process-restart.mjs with Node and the extracted assets/public path. It closes and reopens Chromium using one disposable synthetic profile. This is an orderly browser restart, not an Android force-stop. Verify on iQOO with a synthetic account before relying on OEM behavior. Check Recents from visits and recovery, normal foreground screenshots on public discovery, permission dialogs, Back and rotation. Interrupt sign-out offline, kill the background process, reopen offline and verify only the retry lock appears. Reconnect, retry and verify another user cannot see the previous workspace. Repeat on API 32 for the fallback. No physical device or emulator was available.

Next P1 is measuring synthetic API latency and query plans on PostgreSQL 17 at representative queue sizes, including cold-start effects, before proposing indexes or infrastructure changes.

Verified with Gradle 8.11.1, JDK 21 and API 35. Origin unit test and release lint passed. Signed DEX contained the Recents switch, WebView opt-out and pause/resume flag handling. Extracted assets matched 1.35 except empty Cordova placeholders. Restart, patient privacy, staff exit, patient navigation and simulated video checks passed using intercepted fixtures. The unchanged Angular suite last passed 451 tests in 1.35.

### Lab 1.37 (38) — discovery request budget

The directory previously fetched seven days of availability and full published reviews for every clinic at launch. Availability resolves the practice, accepting practitioners, schedules and booked slots. Repeating this work for off-screen results competes with checkout. ClinicQueryService already returns published rating aggregates maintained by ReviewController. Use those on Android and keep individual reviews on demand. Mili already limits its preview to three matches after an explicit request.

Keep every verified listing page searchable. Request times for the first three eligible results and near-screen cards, group by slug and limit concurrency to four. Abort obsolete reads on filter changes or navigation. Explicit today/earliest still checks all eligible matches, with partial failure and retry states. Times are hints only. Checkout still re-reads availability and the server arbitrates holds. No persistent slot cache or API change.

Run scripts/android-directory-load.mjs with Node and the extracted assets/public path (BASELINE=1 for 1.36). Intercepted Chromium at 360×740, 80 ms simulated per detail call, synthetic clinics, empty independent list. Single navigation to first visible slot per signed bundle per mode, milliseconds.

| Clinics | List reads | Availability + reviews before → after | Clinic ms | Video ms |
|---|---:|---|---|---|
|10|2|20 → 3|1590 → 1082|1255 → 959|
|50|3|100 → 3|1827 → 1120|1764 → 1014|
|100|4|200 → 3|1950 → 1163|1963 → 1263|

The request reduction is repeatable. Timings depend on host load (100 rows took 2371/2394 ms during a concurrent build). No production latency, SQL timing or device claim. Checks include last-card scroll, zero fee, published count, failed times and retry, today completeness and changing search during earliest sort. Next measure full-list sorting and multi-location practitioner availability on isolated PostgreSQL before considering a batch endpoint.

### Lab 1.38 (39) · patient demonstration

* **Account.** The same 1.37 alert appeared in intercepted config, cancellation, timeout, server rejection and transport cases. In 1.38 the first action moved from y=414 to 253 at 360px. Same one number and one tap. Recovery is below email. The native dialog distinguishes cancellation and timeout and checks both the widget field and its response API. Treat the value as opaque JSON data and keep server proof validation mandatory. No raw exception, number, token or response body in diagnostics.
* **Incident remains open.** M0 missing bridge, M1 config, M2 cancelled, M3 timed out, M4 server rejection, M5 uncertain transport, M6 security check unavailable, M7 service error. The production public config responded v2 and the site identifier matched expected syntax. No real challenge, SMS or session attempted. Do not infer delivery from HTTP 202. Eligibility, binding collisions, send limits and provider failure can suppress delivery after acceptance. To investigate the existing incident correlate only route/status/time from sanitized ingress logs, with no request bodies or identifiers. If absent, record installed version and whether the dialog opened. Do not request repeat sends.
* **Mili.** Three landing shortcuts removed. Guests type immediately. Authenticated voice uses the same handler when available. The backend agent permits navigation and dentist search, not autonomous booking. Local search works without an AI call. Recognized treatments use serviceId because query only matches names. Tomorrow is IST. One city follow-up for an undirected appointment, no follow-up for the tested named video request. One selection instead of reselecting the slot. Three time lookups per page, then exact doctor, timestamp and practice recheck. Final authentication, consent and submission stay in checkout. My appointments goes through protected navigation. Free-form dates, ambiguous names and arbitrary actions are not guaranteed. No live OpenAI or voice proof.
* **Packaged checks.** 89 Angular checks, Gradle Lab unit and assemble tasks, 40 synthetic Chromium viewport scenarios. Start failures 4, Mili 4, discovery/profile 3, checkout 3, phone 4, visits 4, video 3, recovery 4, registration 4, privacy 4, interrupted submission 3. Includes 320/360/412, selected landscape, enlarged text, keyboard, Back, stale/empty/error and permission denial. The before/after PDF uses synthetic screenshots. Physical iQOO, real Turnstile, provider delivery and native permissions remain open gates.
* **Scope.** Guided synthetic demo only. See the [30-clinic rehearsal](https://github.com/ishivamsoni150299/sneha-dental/blob/75997f4/backend/PILOT.md). No patient launch sign-off. Signed APK SHA-256 aa65ba71e7218c15d608ca035e03eee21e1b5dcad070acd7bfdfbfaad4ff3010.

Lab 1.39 RC (40) reuses the signed 1.38 native shell with updated manifest version, rebuilt Angular assets including 73dd745, zipalignment and fresh Lab signature. Extracted Chromium care regression passed 320/360/412/740. At 360 a synthetic signed-in Rath request for Dr Example tomorrow 19:00 IST video ₹400 produced zero appointment posts before consent/submit and one matching c1/d1 request after double tap, BK-RATH receipt. Intercepted queue only. Device installation, native Turnstile and delivery still pending.

### Queued after 1.39 · My Visits → Change time / Cancel

Extracted 1.39 at 320/360/412 showed all 21 default times as available without a dentist or live lookup. Android now labels these preferences requiring clinic confirmation. Exclude elapsed and unchanged times. Same taps. With a synthetic 10:00 visit the rebuilt CSR assets showed 20 preferences. Assigned dentist 503 → Retry returned 11:30 only from [10:00,11:30]. Keep current time and dismiss cancellation issued no writes. android-care passed 320/360/412 and 740 landscape including account, search and Mili. No device or live confirmations. Bundle next release. Next verify interrupted PATCH followed by failed lookup and reconciliation before retry.

### My Visits · uncertain changes after 1.39

Android now bounds visit writes and status checks at 20 seconds per fetch and disables automatic 401 replay of PATCH/cancel. A failed write or failed/mismatched follow-up lookup removes stale cards and reloads the authenticated patient's current visits. Only the same appointment, requested IST date/time and pending or confirmed status support a positive reschedule notice. Cancel requires cancelled status. Failed reconciliation leaves Refresh, no writable stale form. This is current-state verification, not server idempotency or proof of which request caused a change. Recovery intent stays in component memory only.

Run node scripts/android-visit-recovery.mjs after generating Android assets. Seven synthetic Chromium cases cover timeout after commit (shortened deadline), aborted or stale follow-up lookup, failed status read then manual refresh, unchanged time, interrupted cancellation, and denied write/read. Each submits twice rapidly and asserts exactly one mutation. No production requests, device install or real clinic confirmation tested. Next check delayed server completion after an initially unchanged read, especially across process restart.

### Lab 1.40 RC · versionCode 41

After delayed server completion and a failed manual refresh, 4878469 still exposed one stale Change time control. Now zero. Refresh clears open change/cancel forms and failed reads remove old cards. A synthetic reload showed the later pending 11:30 time and switching to a second fixture account via reload displayed no previous visit. Exactly one write. No persisted recovery data. Existing 1.39 native shell repackaged with rebuilt CSR, updated manifest, zipaligned and signed with the Lab certificate. SHA-256 c9f02d70fc336e2efcd3ca622588e937accd2d126b3402efe256cc3be29ae3bb.

Extracted Chromium fixtures passed android-visit-recovery (7), android-care (320/360/412/740 including My Visits Join 503 → explicit retry 403 → close), android-video (320/360/412/844 prejoin, denial, mic only, offline, background, Back). Browser reload simulates reopening. Physical process death, OS permission dialogs, genuine provider rejoin, OTP and installation not verified.

### After Lab 1.40 · role-specific profile setup

The packaged Angular app still contains /professional/profile (dentist) and /business/signup (incomplete signup). Synthetic patient redirected from both at 360 with no staff reads/writes. No new navigation. Dentist draft has five required details. With account name supplied, BDS and General dentistry need two choices, two registration entries and one save. Photo, experience, phone, languages and biography stay optional. First practice adds name, street, city and fee (locality optional), with a combined save and hours action. Draft is not verification or publication. Clinic step one requires name, phone and a generated available slug. Two typed fields, Continue and Create free clinic with defaults. Optional colours stay folded.

android-onboarding.mjs · extracted 1.40 versus rebuilt Android assets at 320/360/412 × 740. Failed professional details PATCH was above screen (y −56 all widths). Focused inline alert now at 289/301/301. Same one retry tap, zero repeated fields, identical synthetic payloads and saved feedback at y 177. No horizontal overflow. Clinic invalid hours, Back, copy/undo, 422 then uncertain 503 → check workspace retained services and hours. No successful publication or real accounts. Next check combined Save and set hours when credentials succeed but practice creation response is interrupted. Physical keyboard and TalkBack unverified.

### Lab 1.41 RC · 42 · first practice recovery

After credentials save, a lost location response on 58b8332 left one write, zero subsequent reads and no hours editor at 360. Now the app checks the same provider's active owned locations without cache. Only one matching address/name, fee, acceptance, empty phone and empty schedule qualifies. No automatic create retry. Existing server serialization and matching-settings conflict rules remain authoritative. One Save and set hours action with four required practice fields (name, street, city, fee including zero), optional locality. Exact recovery saves one manual retry and leaves verification separate.

14 Angular profile tests passed. Reused 1.40 native shell with updated manifest and rebuilt assets, zipaligned and Lab signed. Extracted Chromium onboarding and practice checks passed at 320/360/412. Double click and lost response produced one POST, two profile reads including hours load, correct Rath editor, no POST on reload. Different fee, multiple matches or saved hours kept address in form with no editor. Checked Back after conflict, schedule isolation, clinic service and hours retention and patient redirects. Draft retention is in memory only. Process death, device installation, live DB concurrency and provider writes untested. Next check navigation away during the outstanding read and return after session expiry.

### After 1.41 · setup session isolation · include before sharing a new candidate

Reproduced on extracted 1.41 with synthetic /business/signup. One Create free clinic tap returned 401, refreshed to another incomplete account and issued a second POST. No evidence of an actual live write. Android clinic onboarding and dentist details/location writes now verify identity across refresh without automatically replaying. Account/role/tenant mismatch hides the view. The same account can move from incomplete to clinic admin, with the returned clinic ID checked before success. Same-owner uncertain clinic saves retain inputs for a read-only workspace check. No durable draft. Late responses after leaving cannot trigger setup completion or a profile reload.

Rebuilt assets: android-setup-session.mjs at 360 passed eight intercepted cases (changed user, denied refresh, same owner, successful creation, clinic exit, dentist exit, sign-out, changed role), one write each. android-staff-exit passed 320/360/412/740. 50 focused Angular tests passed. No device, provider or live record activity. Next check delayed clinic workspace status and successful return after an interrupted create with a changed clinic assignment.

### Lab 1.42 RC · 43 · clinic queue

On extracted 1.41, after a synthetic pending → cancelled update and two list reads, the open appointment still exposed Confirm. Now the Android drawer reconciles status, date, time, dentist, mode and service on each refresh. A materially changed active visit requires Review actions, terminal visits lose the old action, missing rows close the drawer, failed sync offers Refresh visit. Unchanged flow adds zero taps. Old out-of-order poll results cannot supersede newer results. No push or shorter polling. Changes between polls remain possible and server checks remain authoritative.

45 focused dashboard/service tests passed. Reused Lab 1.41 native shell with versioned manifest, rebuilt Angular assets, zipalignment and original signer. Extracted Chromium CLINIC_SYNC=1 node scripts/android-workspaces.mjs at 320/360/412: five reads per width, failed sync → moved time → explicit review → cancellation → missing row, zero writes. Eight setup-session cases passed including switched identity, expiry, departure and sign-out, one write each. Existing 48d80ec evidence: 50 Angular tests and four staff sign-out widths. No real device, provider or clinic access. Next verify a clinic status write whose response is lost and races a poll.

### After Lab 1.42 — clinic status recovery (queued)
At 360px on extracted 1.42 assets a lost confirmation reply and late old poll left Confirm enabled and 2 pending instead of 1. Android now retires that poll before writing and checks the current authenticated queue after either outcome. A matching time and status establish current state only. No automatic PATCH retry.

Built Android assets, intercepted Chromium fixtures via scripts/android-workspaces.mjs. STATUS_LOSS=1 double taps and drops replies for decline (320), confirm (360), cancel (412). Each produced one PATCH, three reads including stale poll, one pending and correct detail. STATUS_LOSS=unchanged retained two pending with a warning. STATUS_LOSS=role switched to patient on 401 and hid clinic data without replay. CLINIC_SYNC=1 covered unavailable, changed time, keyboard review, cancellation and removal at all three widths. 47 focused Angular checks passed. No device or live writes. Next investigate concurrent time changes between final read and server update, which client checks cannot exclude.

### Clinic status precondition — queued after f6aef93
PG 17.11 synthetic Spring HTTP test on main reproduced a 09:00 review, patient move to 09:30 and stale confirmation returning 204. Backend 9ece2bf compares the optional exact updatedAt string under the existing clinic-scoped appointment lock. Stale confirm/decline/cancel now return 409, preserving the pending visit and slot. A refreshed version succeeded once, replay returned 409, another clinic received 404. Older clients omitting expectedUpdatedAt retain the old race. No migration. Roll out the server first and retain it during app rollback.

The Android clinic queue sends the reviewed value without date conversion. STATUS_LOSS=moved and STATUS_LOSS=1 against dist/android passed at 320/360/412 (decline/confirm/cancel). One PATCH per double tap. After 409 the refreshed time is visible with two pending and keyboard Review actions does not resend. A lost response after actual fixture success leaves one pending. Unchanged records keep the same action count. Browser mocks only, no physical device, no standalone APK. Other editors including clinic reschedule itself still need separate review.

### Lab 1.43 (44) — clinic rescheduling
Main cc3724c extends the optional reviewed version to rescheduling. Synthetic PG 17.11 HTTP before: clinic 11:30 overwrote a patient move from 09:00 to 09:30 (204). After: 409 for stale time, status and clinician. Two concurrent moves on one version produced 204/409 and one slot. Foreign clinic 404. Legacy unversioned requests remain compatible and susceptible to stale edits. No migration. Keep server support during client rollback.

Android now shows the current clinician in the drawer and checks the fresh queue before reporting time, including lost replies. 17 backend and 47 Angular tests passed. Extracted APK Chromium fixtures at 320/360/412 covered clinician/time/status conflicts, explicit keyboard review and a deliberate retry at 360 with lost success reply, plus moved and lost-response status scenarios and a role switch. Existing 1.42 native shell repackaged with fresh assets, manifest version and same verified signer. No device, live writes or provider calls. Next check conflicts in clinical notes editing independently.
APK SHA-256 9c1976c08a6926c725dc0a4cca35fb498ad9b402c7d1ebe03224934f7356dcb1

### After 1.43 — patient entry, queued
On Visits → Sign in the only Create account switch followed Send code, email and backup at y=476/456/456 on 320/360/412 px. Android mobile v2 now presents the same choice before the number at y=122 (48 px target), with distinct number labels. No added tap. The Visits fixture in scripts/android-patient-entry.mjs exercised keyboard selection, signup consent, signup and login start through code entry, preserved /appointments destination, email fallback and capability off. Synthetic browser only. No code redemption or SMS. This does not establish which path the earlier device request used.

### Lab 1.44 (45) — IST scheduling and patient entry
1.43 dropped explicit 2028-01-01 (no availability from parameter). Mili now uses YYYY-MM-DD and Indian D/M/YYYY, rejects past and impossible dates, and preserves the locality. Quick dates and slot cutoff use IST, excluding current-minute and elapsed options even on UTC devices. IST_BOUNDARY=1 android-care.mjs on extracted assets (360px, UTC) verified 23:59 Dec 31 tomorrow and 00:01 Jan 1 today, ISO and day-first requests, clinic details with intercepted hold, video sign-in gate and two invalid/past cases. Patient entry passed 320/360/412. 64 Angular tests passed. A temporary UTC JVM test with mocked clock/DB/video confirmed service rejection of current and elapsed times for both modes and holds across midnight. No backend change. Existing native shell re-signed with new assets and version. No physical-device check, live providers or real booking. Free-form date phrases outside these formats remain unsupported.

### After 1.44 — Visits cold start (queued)
Extracted 1.44 at 360px showed only email after a 30s refresh timeout, even at 54s when the simulated server had recovered. Android patient account entry now explains that the mobile check failed and offers a user-triggered page reload while the form is pristine. It preserves the Visits return URL. A normal 401 without mobile capability remains email-only.

Run scripts/android-cold-start.mjs against dist/android normally (51s delay) and with DOWN=1 (503). Both runs recovered Search, a typed Mili Noida search and Visits mobile entry with no non-refresh POSTs. Search recovered automatically after delay. Mili has a working retry but its timeout message still uses browser wording. Patient privacy fixtures passed 320/360/412/740 for interrupted logout, reload, Back, offline and different account on resume. Synthetic Chromium only, no live cold start or device test.

### Lab 1.45 (46) — Mobile configuration recovery
From Visits, a patient tapping Send code previously spent the same 85s budget on configuration, security check and submission. Allow 110s total for the read, then a fresh 85s for proof and submission. Retry only the public config GET once after 1s on transport failure or 502/503/504 without Retry-After. Cancellation and persistent failure preserve number and consent. No automatic proof replay or POST retry.

Reused signed 1.44 native shell with refreshed assets and versioned manifest. Run SLOW=1 node scripts/android-mobile-connection.mjs and node scripts/android-start-check.mjs with the extracted assets/public path and CHROME_BIN. Chromium passed six same-session Visits sign-in → signup fixtures (100s config plus 4s proof, drop, transient and persistent 503, cancel, 429) at 320/360/412 across the set, and error recovery at 320/360/412/740. Each successful switch used two distinct synthetic proofs and one POST per mode. No physical WebView, live challenge or SMS test. Earlier provider rejection remains unresolved.
APK SHA-256 5a22702aafd5a6837bc2b3375c38fc47b54b20754333dfd16c2bc0e1221eb519
