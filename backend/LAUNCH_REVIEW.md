# India launch architecture review

Evidence from main d24e481 and Android 3d1058c. Owner reports OTP enabled and a 30-send rolling allowance. Actual billing, traffic, proxy trust, database plan, deployed video provider, backups and recovery time are unverified.

| Priority | Evidence and exposure | Decision |
|---|---|---|
| P0 | Angular AuthFacade discovers v2 on refresh. V33 mobile-only users lack both fields required by RecoveryCodeController. A spent SMS budget blocks new sessions. | Reuse V20 hashed one-use recovery with a distinct purpose, optional fresh OTP enrollment, durable limits and private threshold logs. Keep legacy email and staff routes isolated. No contact matching. |
| P0 | MobileAccessController checks Turnstile and Origin, uses last forwarded IP. MobileIdentity serializes reservations before asynchronous MSG91 sends. Queue loss means accepted does not imply delivered. | Confirm trusted ingress and direct vendor restrictions. Keep private keys server-side and 30-attempt limit. Monitor warnings and provider billing independently. No silent resend. Lost/recycled numbers still need a separately verified suspension and rebind process. |
| P1 | AppointmentService holdSlot and creation use transactions. V1/V18 unique keys cover clinic, doctor, date and time within each table. Separate hold and appointment keys alone cannot serialize cross-table writes. | Race hold, direct confirmation, expiry and reschedule on isolated PostgreSQL before adding locks. Verify overlap across clinics, duplicate retry after response loss and V9 index plans. No automatic booking retries. |
| P1 | VideoRoomClient has Daily and LiveKit implementations. V31 adds waiting state. | Test join authorization at cancellation, reconnect and expiry. Bound external failures, never log room credentials. Confirm actual hardware permission denial, Back and resume. |
| P1 | Render blueprint uses Docker, Singapore, free plan and API health. Spring pool defaults to 8. Flyway, RLS, VerifiedSessionFilter and role checks are server boundaries. | Verify Supabase restore in isolation and document RPO/RTO before scaling. Retain additive schema on rollback. Preserve mobile session support. Check database connections and cold-start latency before adding replicas. |
| P2 | Spring package boundaries already separate appointment, auth, billing and video. RateLimitingFilter is process-local. GlobalExceptionHandler and Android staff exit guard handle different failure modes. | Keep one service. Measure queue rejects, latency and failures without identifiers. Cache public static assets only, never auth or live availability. Recheck shared-device logout offline and old APK compatibility. |

Release gate is isolated provider and database tests, signed asset check, CI browser and marketplace jobs, then read-only health and capability checks. No external alert delivery configured here. A code grants a session, not a verified phone change. Disable compromised numbers with operator identity review, never a booking detail.

## First release decision

Mobile backup v1 uses 48 random bytes from TokenService. Only a phone-only patient with an active unrotated OTP family under three minutes old can explicitly issue a code. Never trust a client-supplied user agent on rotation. After issuance only the purpose-separated digest remains in V20. Code expiry is 180 days. Replacement requires a new OTP sign-in. The conditional consume, session revocations and new session are one transaction. Treat backup codes like passwords. Never ask for one in support or log request bodies. An interrupted redemption can consume the code even if the response is lost. A recovered session cannot mint another code. Signing in with a code does not disable the phone.

The refresh header X-MDP-Mobile-Backup advertises capability even at zero SMS capacity. No balances are exposed. Operators should check private Render logs for "Patient SMS budget low" after a reservation leaves five or fewer sends. Warnings track local attempts, not vendor credits, and do not change limits. Previous APKs ignore the header. Rollback to d24e481 preserves V20 and V33 but stops backup access, so coordinate before rollback. No new schema, flags or services.

## Recovery and slot concurrency follow-up

Backup redemption now changes the mobile binding version inside the same transaction as code consumption, session revocation and replacement login. An outstanding OTP referencing an older version fails before provider verification. A verdict already in flight must still match the locked binding at commit. If the OTP login commits first, recovery revokes its family. This does not disable the phone or block a fresh request. No changes to spend, contact data, credentials or staff workflows.

### P0 lost or reassigned number runbook

1. Give a neutral response. Never ask for a backup code, OTP, patient details, screenshots or passwords. Direct patients with a saved code to redeem it privately in Lab. Warn that this ends sessions but cannot secure a recycled number permanently. Existing email patients should use their original login. A newly issued SIM is not evidence of the old account owner's identity.
2. Escalate privately to designated security reviewers. Require an independently established pre-loss identity channel and a second reviewer before targeting an account. A visit, new phone, support assertion or recovered session alone is insufficient. Record a restricted case reference, reviewer decisions and timestamps, never raw proofs. No lookup or reassignment from an appointment.
3. No verified independent channel or viable route back means no self-service transfer or automatic freeze. For confirmed compromise use the authorized incident process only. Require a documented return path before any suspension. An authorized operator must scope to the exact verified patient ID and binding, freeze login, revoke all refresh families and invalidate challenges atomically. Never delete an identity or release a number to a claimant. Confirm session denial and preserve the audit trail. This release exposes no such operator mutation. Escalate suspected disclosure for privacy review.
4. Before enabling replacement, establish a pre-loss independent factor. A subscriber who controls the old number can sign in and issue a new backup code, so a recently created code cannot be the sole transfer proof. Require independent approval plus fresh strong proof, explicit confirmation and a new-number OTP through the existing bot and quota checks. Lock both identities in deterministic order, reject any collision including legacy accounts, reserve retired numbers, version the binding, consume proofs and revoke sessions together. Retain patient ID and history. Test concurrent transfer, interrupted commit, old APK, rollback and safe re-entry. Never restore an old number on rollback.

### P1 isolated PostgreSQL findings

SlotLifecycleTest reproduced direct booking succeeding during an uncommitted hold with no assigned doctor. The null-doctor path had no doctor row to lock. It now uses a transaction advisory lock per clinic, date and exact time in the shared validation path. Active holds use wall time after waiting. Assigned bookings still use doctor row locks. A retry returns conflict with one committed visit, not a replay of the original success. A failed reschedule preserves its original slot. Independent clinics can use the same time. This does not prove that different doctor IDs representing one practitioner cannot overlap. Next investigate provider mapping and interval semantics before imposing cross-clinic exclusions. Add scoped request idempotency for lost responses before any automatic retry.

No migration or app change. Rollback to 45084ed retains data and rotated UUIDs but reopens the pending-code and booking races. Avoid rollback without an incident decision.

## P1 assignment, overlaps and interrupted submissions

* Identity boundary. Doctors.id is global, doctors.clinic_id is singular, and DoctorController creates the corresponding provider with the same UUID. Independent video visits use the provider's virtual clinic. A membership does not create another schedulable doctor. The PostgreSQL test exercised a concurrent foreign-clinic hold with the same ID and got 409. Equal times for separate clinics remain allowed. No name, registration string or phone heuristic can safely collapse different doctor IDs into one person. A verified alias model remains necessary if distinct rosters are to share capacity.
* Assignment. Rescheduling updated doctor_id without provider_id. ProviderWorkspaceController and video access depend on the provider ID. Move both in one transaction. The pre-release production aggregate found zero non-null doctor IDs disagreeing with the joined provider's legacy doctor ID or provider ID. No existing visits were inspected individually or changed.
* Duration. ScheduleRules supports 30 minutes only. A synthetic shifted grid allowed 10:15 over a 10:00 booking. The test injected the schedule directly, since normal schedule editors guard existing visits. Check half-open intervals under the existing doctor lock for holds, direct booking and moves. A supplied hold must still match exactly. Public reads exclude overlapping appointments. Temporary holds remain authoritative at checkout, since anonymous reads cannot distinguish the caller's own hold. Do not introduce variable durations without persisting duration per reservation.
* Recovery. V34 adds only server-side receipts with RLS and revoked public API grants. POST /api/public/appointments serializes authenticated retries by create operation, patient and original random hold token. An exact repeat of the parsed request and verification proof within 20 minutes returns the same pending reference without consuming another proof or triggering another notification. A changed payload, proof, status or appointment version cannot replay the success. No payment or automatic retry. Only hashes, appointment ID and timestamps persist. Expired receipts are pruned on subsequent held patient bookings. Legacy guests and submissions without holds retain their previous semantics.
* Client follow-up. Lab 1.33 recalculates confirmationDeadline on a new submit. A newly generated request is not an exact replay. Check My visits before starting again. Next, retain a single immutable in-memory attempt through connection loss, offer an explicit status check and discard on logout, edit or account switch. Do not replay a newly selected slot silently.
* Rollback. Retain V34. A rollback build must retain the migration for Flyway validation. Reverting the handler removes reference replay and restores the previous conflict behavior. Do not drop the table or rewrite existing bookings.

## P1 · Appointment video grants

* Evidence. The legacy phone and reference route accepted a different patient with the same verified phone. Account visits already checked ownership. Both provider clients could complete after cancellation, rescheduling or sign-out. A same-time reassignment previously kept the same room.
* Decision. Linked visits require the patient UUID even on the legacy route. Unlinked legacy visits still require verified phone and reference. Match clinic admins by tenant and dentists by active assignment. Require confirmed or checked-in video visits from 10 minutes before to strictly less than 60 minutes after the scheduled IST start. Re-read appointment scope and active session family after provider work before returning credentials. Keep external I/O outside locks. Waiting presence grants no room access.
* Isolation. Room names include appointment, start and an assignment discriminator. Daily must return the matching private HTTPS room. LiveKit cleanup also checks scoped leases for reassignment. Session string rendering redacts credentials. Keep authorization headers and request/response bodies out of diagnostics. Provider failures require explicit retry.
* Limits. Provider join tokens are bearer credentials for up to 120 seconds. Checks cannot revoke an already delivered token synchronously or eliminate the final response race. Daily room expiry, client access checks and LiveKit lease cleanup are separate layers. Verify actual provider eviction, refreshed connection tokens, simultaneous clients and device background/resume before claiming immediate termination. During rollout or rollback both parties may need to leave and rejoin the same build. No schema change. Keep the ownership checks in any rollback.
* Next P1. Verify backup retention and perform an isolated restore rehearsal with outbound integrations disabled. Measure recovery point and elapsed recovery time, check schema version, grants and session invalidation before serving restored data.

## P1 · Patient visit query cost

At 3319fb5, GET /api/patient/account/session fetched up to 100 references and then did one global lookup per visit, uppercasing the reference and normalizing phone digits in SQL. References are unique per clinic only. Two clinics with the same reference and contact could break the entire list. Fetch summaries by authenticated patient UUID once, using the same clinic, doctor and optional review projection and patient-safe mapper. Keep newest date first and limit 100. Break ties by later time then descending UUID. Unlinked contacts cannot enter this list. Legacy verified-phone and individual reference lookups remain separate.

### Measured locally

Java 25, embedded PostgreSQL 17.12, V1–34, Hikari maximum 4, minimum idle 1. One synthetic clinic, eight linked visits, one review, remaining rows completed guest history. The render.yaml pool override is 4 versus application default 8 with a 20-second acquisition timeout. Effective deployed values are unknown. One sequential caller alternating old JDBC service path against the new controller method, five warmups and 30 timed samples each per size, nearest-rank milliseconds. Includes local JDBC, joins and mapping. Excludes HTTP, authentication filter, JSON serialization, socket distance to Supabase, startup, contention and real traffic.

| Total appointments | Old p50 | New p50 | Old p95 | New p95 | Visit statements |
| --- | ---: | ---: | ---: | ---: | --- |
| 2,000 | 10.936 | 0.665 | 13.130 | 1.282 | 9 → 1 |
| 30,000 | 90.983 | 0.568 | 117.741 | 1.553 | 9 → 1 |

EXPLAIN (ANALYZE, BUFFERS, TIMING OFF) after ANALYZE showed one old detail lookup scanning 30,000 rows, removing 29,999, hitting 669 shared buffers. The entire replacement hit 5 shared buffers and used appointments_patient_created_idx to find eight rows. At 2,000 rows the corresponding hits were 47 and 5. No migration, cache, pool increase or new service. Rollback is code-only and would reintroduce repeated scans and ambiguous-reference failures.

Reproduce from backend with a disposable test POM to select PG17 without changing the default build. Run in an isolated checkout with Maven dependencies available. AccountVisitsTest creates a fresh embedded server and has no production connection input.

```sh
set -eu
test ! -e perf-local.xml
trap 'unlink perf-local.xml' EXIT
sed 's/<version>18.3.0<\/version>/<version>17.12.0<\/version>/' pom.xml >perf-local.xml
./mvnw -f perf-local.xml -Dvisits.measure=true -Dtest=AccountVisitsTest,PatientAccountControllerTest,SlotLifecycleTest test
```

The ordinary test skips timing and scale seeding. It checks empty lists, identical projected values including review, no staff notes or billing fields, shared phone/reference across accounts, ordering and the cap. The other tests cover wrong roles, ownership and concurrent holds. The measurement is a warm synthetic comparison with skewed patient distribution. Do not extrapolate production percentiles.

### Next measured risk

Android 7a8d316 opens discovery, restores auth and loads verified clinics in pages of 50 alongside providers. DentistDirectoryComponent subsequently fans out seven-day availability and reviews per clinic, then availability per independent provider. ClinicQueryService orders active verified clinics by rating, name and UUID and MarketplaceApiService counts matches separately. Availability gathers slot rows by clinic and date range using a V9 index candidate, then computes schedules. Displayed availability is advisory. Booking still rechecks holds under doctor or unassigned-slot locks and retains V34 receipt replay. No changes to discovery filters, slot rules or booking writes here.

Next measure cold and warm local directory requests, peak concurrent reads and time to first actionable result at 10/50/100 verified clinics with slow and failed replies. Compare bounded viewport loading while preserving search completeness and zero-fee/verification semantics. Avoid caching mutable availability or increasing database capacity on the strength of this single-user benchmark.

### Directory pagination and independent video identity

DirectoryPagingTest exercises the public controller against migrated synthetic PostgreSQL 17.12. Deliberately tied names, two practice cities per clinician, 50 rows per page. Before the unique provider/location tie-breakers, just 115 of 120 and 763 of 1,000 locations appeared across pages. Afterward all appeared once. Local controller traversal took 123 → 145 ms and 627 → 826 ms respectively (single run including connection overhead, no HTTP). This trades some work for correctness. Offset reads still assume a stable dataset between requests.

Independent provider availability and appointment writes use one slug and the first active accepting membership ordered by city, name and location UUID. Only this practice now advertises video. City filtering cannot promote a second fee or schedule. All practices remain in the profile and search response. The synthetic 1,000 rows now have 500 eligible video practices. Affiliated clinics retain existing routing. Revert the code commit to roll back without DDL.

Lab 1.37 intercepted 100-clinic traces at 360px in each mode checked fee sort across pages (zero first, missing last), root canal + Noida, empty location and widening to India. Initial three time requests became 100 total on explicit earliest sort, four concurrent, one injected 503 with partial-results warning. Completion took 6.75 s clinic and 4.61 s video at simulated 80 ms per detail read, with variable host load. No production benchmark. Existing checkout rechecks doctor, date and time. This does not pin a location across concurrent practice edits. Independent and clinic groups still sort separately. Avoid promising globally earliest order or per-location independent booking until the API can bind a location through checkout.

Next gate: check device feedback on both visit modes, stale time rejection, Back, offline and shared-device privacy. Confirm backup custody separately. Consider a compact availability summary only if realistic filtered result sizes still make explicit sorting too slow.
