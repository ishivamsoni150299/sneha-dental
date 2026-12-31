# 30-clinic demonstration decision

**Go for a guided synthetic demonstration only. Hold patient intake.** This is an operating restriction, not a new production feature flag. Owner controls the invite list. Use public browsing without entering personal information and isolated synthetic sessions for all actions. Do not distribute production-backed access as an isolated pilot. Where access cannot be isolated, use screenshots or a presenter-controlled offline walkthrough. Do not submit live forms, enter patient records, start video rooms or follow checkout links.

## Evidence on backend bb6ba13

Run PilotCapacityIT and AccountVisitsTest explicitly with Maven on a disposable host. Embedded PostgreSQL starts its own instance. This run used a temporary POM selecting embedded PG 17.12 instead of the repository default. All 34 migrations ran. No production data or external provider.

30 synthetic verified clinics, one doctor and one patient identity each, 3,000 historical visits. 16 concurrent workers, Hikari maximum 8, 120 calls each, no think time. Milliseconds inside each worker, including DB pool wait but excluding worker queue, HTTP, device, provider and hosted network latency.

| Operation | p50 | p95 |
|---|---:|---:|
| Treatment directory | 13.45 | 89.25 |
| Seven-day availability | 37.06 | 154.61 |
| Active refresh-session lookup under lock | 9.51 | 90.42 |
| 100 patient visits | 20.58 | 111.32 |

480/480 expected results. Separate 16-way same-slot race had one winner and 15 conflicts. Release and reacquire succeeded. Cross-clinic doctor rejected. All eight connections held caused a deliberate ninth timeout (one-second test threshold), then directory recovered. AccountVisitsTest checks patient scope. These are service calls, not full HTTP authorization, SMS, sustained peak or production SLO evidence. Keep the modular service. Measure real pool wait and cold starts before any tuning.

## Release checks

1. Owner and Android QA record build, width and sanitized failure stage. The reported phone-start failure is unresolved without device evidence. An accepted request does not prove delivery. Do not solicit repeated codes. Prove approved delivery, security check and trusted proxy boundary separately. The 30-attempt rolling monthly budget cannot support 30 registrations plus repeat sign-ins.
2. Clinic lead checks verified practice, dentist, fee and time before confirming any pilot expansion. Reject stale times or reassignment. Withhold payments and video until the respective provider gates pass.
3. [Launch gate](https://github.com/ishivamsoni150299/sneha-dental/blob/c119a4e/backend/LAUNCH_GATE.md) remains binding. Recovery work is paused. No verified production backup, recycled-number protection or real-device privacy sign-off.
4. Stop on wrong identity, wrong fee, unintended write, duplicate hold success or disclosure. Stop sharing the build, preserve sanitized evidence and require isolated regression before reopening. Keep schema and financial history intact.
