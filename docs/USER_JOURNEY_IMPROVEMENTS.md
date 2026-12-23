# Patient journey and workspace review

Baseline 9036088 includes the shorter professional onboarding. Merge b76d63b carries the three browser-only corrections from PR #2 through 0c742de (filter dialog, inline video login, claim confirmation). Keep those assertions when changing the journeys.

## Decisions and backlog

**Also improved · assistance.** On /dentists/root-canal/noida, removing the treatment left the original treatment in the help form because the breadcrumb falls back to route metadata. Prefill now uses only active filters and keeps manual edits. When the directory has no listings, the disclosure explains that requesting help does not book a visit.

1. **Improved · empty results.** The primary reset erased the treatment, format and preferences even when only distance was too restrictive. On /book and the dentist directory, Search all Delhi NCR uses the existing location selector logic, drops the radius or area and focuses results. Clear all remains available. An entirely empty directory still offers assistance, and video-only supply still offers video. No changes to who can be listed or booked.
2. **High · completeness.** ClinicController returns the first 50 via ClinicQueryService.findMarketplace(region), while MarketplaceService loads every provider page. Reproduce with 51 verified clinics and a match on the last page. Prevent misleading zero results and check retry on partial failure before changing pagination.
3. **High · appointment continuity.** Exercise back, refresh and expired slots between verified profile, date selection, inline login, request and confirmation. Separate pending requests from confirmed visits. Verify guest claim with email code and rejected cross-account access. Keep personal details out of URLs and telemetry.
4. **High · access and guidance.** Check the path from / (Mili) to search with keyboard and denied microphone access. Keep urgent guidance, professional advice limits and non-AI navigation visible when optional services fail. Check sign-in return destinations after recovery and role switches.
5. **Next · onboarding.** Test practice-save failure after credentials save, retry without duplicate practice, verification pending/rejected, free clinic hours corrections and the paid review boundary. Never imply that saving publishes a listing. Stop before external checkout.

## Route coverage

**Tested through a1404a2** including main 3ee6a8e. Lint, 377 Angular tests, production build, artifact smoke and compiled Playwright journeys passed. Backend suite on unchanged Java code passed 198 with ProductionStartupTest skipped. The compiled browser run used a second disposable database and covered all three signup types, unverified exclusion, booking, claim, rescheduling, cancellation, review moderation and independent video booking without media. At 390 and 1280 px the new action retained the search and focused the verified results. At 390 and 1440 px a separate simulated 503 and retry confirmed loading, assistance, corrected prefill and preserved edits. Extended layout sweep in progress, tracked separately from the release journeys.

Source reviewed against app.routes.ts and business.routes.ts. Braces enumerate separate paths. Empty children share their parent URL. Check both route files on each pass. Browser checks in scripts/browser-e2e.mjs use isolated PostgreSQL, captured email and synthetic accounts. A layout pass checks a heading, response, overflow and uncaught errors at 320, 390, 740 landscape, 768 and 1440 px. Redirects can pass on their destination. It does not establish correct permissions, screen reader output or completion of every state.

| Audience | Paths reviewed |
| --- | --- |
| Entry | / (platform redirects to /mili), /mili, /book, /workspace, /account (login and patient, dentist, clinic signup), /account/recovery, /video-test, /coming-soon, ** |
| Search | /dentists, /dentists/{noida,delhi,gurugram,ghaziabad,faridabad,noida/sector-75,delhi/south-delhi,gurugram/cyber-city} |
| Treatment | /dentists/{root-canal,dental-implants}/{delhi,noida,gurugram}, /dentists/{braces,teeth-whitening,cleaning-scaling,emergency}/{delhi,noida} |
| Profile and patient | /dentists/:slug, /dentists/:slug/book, /dentist/:slug, /clinic/:slug, /appointments, signed-in /workspace and /mili |
| Tenant and legacy | / (tenant), /services, /about, /appointment, /appointment/confirmed, /my-appointment, /gallery, /testimonials, /contact, /privacy, /terms, /admin, /admin/login, /admin/settings |
| Dentist | /professional, /professional/{signup,login,profile,workspace,video-test}, workspace tabs appointments/profile/availability, /workspace, /mili |
| Business entry | /business, /business/{signup,login,forgot-password,reset-password,privacy,terms}, /platform/login |
| Clinic | /business/clinic, /business/clinic/{expired,dashboard,settings,doctors,patients,reviews}, settings tabs contact/hours/services/testimonials/social/theme/logo/subscription, /workspace, /mili |
| Platform | /business (guarded default), /business/{clinics,clinics/new,clinics/:id/edit,dentists/verification,revenue,analytics,patient-requests,reviews,leads,leads/discover,leads/new,leads/:id/edit}, /workspace, /mili |

## Dialog and state ledger

- Search and account checks cover mobile platform menu Escape and focus restoration, filter dialog open/close, no matches, assistance disclosure, unverified exclusion, verified success, sign-in, guest claim and rescheduling. Check remaining focus after individual chip removal, slow loading, request failures, retry, comparison and unavailable time slots.
- Source inventoried, pending dedicated keyboard, focus return, narrow-screen and error tests: clinic mobile navigation, gallery viewer, receptionist call, private video room, platform more menu, clinic owner login, clinic removal, dentist deletion, lead call review/control, doctor editor/removal, appointment detail/reschedule/cancel and patient history.
- For every row, treat loading, empty, error, success, keyboard order, visible focus, zoom and wrong-role denial as unverified unless explicitly recorded. Tenant host variants need a separate tenant fixture. Real media, payment and outbound delivery remain outside this audit. Do not infer real service readiness from a mocked success.
