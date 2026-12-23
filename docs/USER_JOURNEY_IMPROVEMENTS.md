# Patient journey and workspace review

Baseline 9036088 includes the shorter professional onboarding. Merge b76d63b carries the three browser-only corrections from PR #2 through 0c742de (filter dialog, inline video login, claim confirmation). Keep those assertions when changing the journeys.

## Decisions and backlog

**Improved · clinic gallery.** The grid relied on clicks on figures and the enlarged image was an overlay with no focus management. The featured image and grid tiles now have labeled buttons. The shared native modal handles Escape, backdrop dismissal, background isolation and focus return. The close control is 44 px. The illustrative-image disclaimer is unchanged. Synthetic tenant checks at 320, 390, 740 landscape and 1440 px covered Enter, Space, click, Escape, close, backdrop, focus and overflow. Lint, build, artifact checks and 381 Angular tests passed.

**Improved · keyboard access.** Removing an individual filter left focus on the document body at both 390 and 1440 px. It now focuses the named results section, like Clear all. Change location now honors reduced motion. Playwright verified focus, retained search controls and instant area scrolling with reduced motion at both widths. All 380 Angular tests, lint, production build and artifact checks passed.

**Improved · Mili home.** The guest Find a dentist shortcut opens a separate embedded booking flow. Its no-match message previously offered only advice. It now lets patients widen an area search, preserving the query, date and period, or open the existing consent-based help form with the applied area and query. This remains a request for contact. It does not select a dentist or reserve a time. Check unsaved edits when leaving this form in the next pass.

**Also improved · assistance.** On /dentists/root-canal/noida, removing the treatment left the original treatment in the help form because the breadcrumb falls back to route metadata. Prefill now uses only active filters and keeps manual edits. When the directory has no listings, the disclosure explains that requesting help does not book a visit.

1. **Improved · empty results.** The primary reset erased the treatment, format and preferences even when only distance was too restrictive. On /book and the dentist directory, Search all Delhi NCR uses the existing location selector logic, drops the radius or area and focuses results. Clear all remains available. An entirely empty directory still offers assistance, and video-only supply still offers video. No changes to who can be listed or booked.
2. **High · completeness.** ClinicController returns the first 50 via ClinicQueryService.findMarketplace(region), while MarketplaceService loads every provider page. Reproduce with 51 verified clinics and a match on the last page. Prevent misleading zero results and check retry on partial failure before changing pagination.
3. **High · appointment continuity.** Exercise back, refresh and expired slots between verified profile, date selection, inline login, request and confirmation. Separate pending requests from confirmed visits. Verify guest claim with email code and rejected cross-account access. Keep personal details out of URLs and telemetry.
4. **High · access and guidance.** Check the path from / (Mili) to search with keyboard and denied microphone access. Keep urgent guidance, professional advice limits and non-AI navigation visible when optional services fail. Check sign-in return destinations after recovery and role switches.
5. **Next · onboarding.** Test practice-save failure after credentials save, retry without duplicate practice, verification pending/rejected, free clinic hours corrections and the paid review boundary. Never imply that saving publishes a listing. Stop before external checkout.

## Route coverage

**Live keyboard follow-up.** After 1350e27, a GET-only directory check at 390 and 1440 px waited for Angular to finish initial loading, selected an area and entered a synthetic unmatched query. Removing just the area preserved the query. Both that action and Clear all focused the results section. CI for ac3008c passed both workflows' jobs, including the extended sweep.

**Live check after ac3008c.** Production / returns HTTP 308 to /dentists in PrerenderedPageController. The client-only route test starts on Mili instead. From the production directory, followed the home link into Mili at 390 and 1440 px, opened Find a dentist, waited for initial search, searched Gurugram, verified the help form prefill and widened the area while retaining the evening preference. Both searches returned 200 and focus returned to step guidance. GET requests only. Keep a production-entry check in addition to client routing. Investigate the platform-host clinic resolver 404 separately before classifying it as a fault.

**Second pass through d89a7fe.** Integrated the visit format changes from 44beccc. The first deployment (8027551) showed the updated assistance text at 390 and 1440 px via read-only GETs. No verified supply appeared, so booking and widening used fixtures only. First CI read the location before Angular rendered and a local audit attempted to open a second page in a single-page patient context. The test now waits for the rendered value and opens an explicit context. A development server reload interrupted the 320 px login redirect, so the repeat sweep uses a static build.

- Lint, 380 Angular tests, build and artifact smoke passed. In the combined build, keyboard activation from / → Mili → Find a dentist at 320, 390 and 1440 px reached the help form, carried the area and query, then widened to a verified fixture while retaining the evening preference. Focus landed on step guidance. Simulated directory loading, 503, retry and corrected prefill passed again at 390 and 1440 px.
- Separate isolated sessions at 390 and 1440 px checked 18 wrong-role navigations. Patient, dentist, clinic and platform accounts could not stay on another role’s professional workspace, clinic dashboard or platform clinic list. The clinic doctor editor and patient history dialogs received focus, had no horizontal overflow and restored opener focus on Escape at both widths. This checks UI routing only. No permissions were changed.
- All 530 layout probes passed on the static build through 69fd6b5 (public 320, signed-in patient 15, clinic 85, platform 70, dentist 40). This covers the inventory below, including redirect destinations, across five sizes. The full booking suite passed in the same run. The later merge with 44beccc received the combined checks above.
- An active clinic visiting /business/clinic/expired redirects to its dashboard. A separate local test simulated expired clinic and billing responses and verified the renewal heading and page width at 390 and 1440 px. Signed-out renewal access was checked in the booking suite. No checkout.
- Tested all 11 legacy patient paths on a local tenant hostname at 390 and 1440 px with a synthetic clinic resolver. Headings rendered without page overflow. The direct confirmation URL showed the unverified-request state. /my-appointment redirected to /appointments.

**Tested through a1404a2** including main 3ee6a8e. Lint, 377 Angular tests, production build, artifact smoke and compiled Playwright journeys passed. Backend suite on unchanged Java code passed 198 with ProductionStartupTest skipped. The compiled browser run used a second disposable database and covered all three signup types, unverified exclusion, booking, claim, rescheduling, cancellation, review moderation and independent video booking without media. At 390 and 1280 px the new action retained the search and focused the verified results. At 390 and 1440 px a separate simulated 503 and retry confirmed loading, assistance, corrected prefill and preserved edits. Extended layout sweep in progress, tracked separately from the release journeys.

Source reviewed against app.routes.ts and business.routes.ts. Braces enumerate separate paths. Empty children share their parent URL. Check both route files on each pass. Browser checks in scripts/browser-e2e.mjs use isolated PostgreSQL, captured email and synthetic accounts. A layout pass checks a heading, response, overflow and uncaught errors at 320, 390, 740 landscape, 768 and 1440 px. Redirects can pass on their destination. It does not establish correct permissions, screen reader output or completion of every state.

| Audience | Paths reviewed |
| --- | --- |
| Entry | / (production → /dentists, client-only → /mili), /mili, /book, /workspace, /account (login and patient, dentist, clinic signup), /account/recovery, /video-test, /coming-soon, ** |
| Search | /dentists, /dentists/{noida,delhi,gurugram,ghaziabad,faridabad,noida/sector-75,delhi/south-delhi,gurugram/cyber-city} |
| Treatment | /dentists/{root-canal,dental-implants}/{delhi,noida,gurugram}, /dentists/{braces,teeth-whitening,cleaning-scaling,emergency}/{delhi,noida} |
| Profile and patient | /dentists/:slug, /dentists/:slug/book, /dentist/:slug, /clinic/:slug, /appointments, signed-in /workspace and /mili |
| Tenant and legacy | / (tenant), /services, /about, /appointment, /appointment/confirmed, /my-appointment, /gallery, /testimonials, /contact, /privacy, /terms, /admin, /admin/login, /admin/settings |
| Dentist | /professional, /professional/{signup,login,profile,workspace,video-test}, workspace tabs appointments/profile/availability, /workspace, /mili |
| Business entry | /business, /business/{signup,login,forgot-password,reset-password,privacy,terms}, /platform/login |
| Clinic | /business/clinic, /business/clinic/{expired,dashboard,settings,doctors,patients,reviews}, settings tabs contact/hours/services/testimonials/social/theme/logo/subscription, /workspace, /mili |
| Platform | /business (guarded default), /business/{clinics,clinics/new,clinics/:id/edit,dentists/verification,revenue,analytics,patient-requests,reviews,leads,leads/discover,leads/new,leads/:id/edit}, /workspace, /mili |

## Dialog and state ledger

- Search and account checks cover mobile platform menu Escape and focus restoration, filter dialog open/close, no matches, assistance disclosure, unverified exclusion, verified success, sign-in, guest claim and rescheduling. Check comparison, unavailable time slots and focus after retries.
- Source inventoried, pending full keyboard, focus return, narrow-screen and error tests: clinic mobile navigation, receptionist call, private video room, platform more menu, clinic owner login, clinic removal, dentist deletion, lead call review/control, doctor removal and appointment detail/reschedule/cancel. The platform menu also has a 320 px interaction check in the browser suite.
- For every row, treat loading, empty, error, success, keyboard order, visible focus, zoom and wrong-role denial as unverified unless explicitly recorded. Real media, payment and outbound delivery remain outside this audit. Do not infer real service readiness from a mocked success.
