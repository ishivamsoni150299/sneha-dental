# Release acceptance — 4 October 2026

This ledger records evidence, not a percentage-based launch certification.
Passing source tests or pushing a commit does not establish deployed acceptance.

## Verification in this pass

- Read-only checks against `https://mydentalplatform.com` passed for discovery,
  locality discovery, appointments, account/recovery and business routes,
  Spring/PostgreSQL health, marketplace JSON and anonymous API rejection.
- The deployment checker now verifies referenced same-origin entry scripts and
  stylesheets, rejecting missing assets, empty content and HTML fallback pages.
  Six regression scenarios passed. These checks do not exercise browser code,
  lazy-loaded chunks, identity, payment or message delivery.
- CI on `6149c28` passed Marketplace verification but failed browser E2E because
  its mobile test still targeted the removed header Sign in link. The test now
  exercises the menu, touch-target size, Escape/focus return and sign-in route.
  The video booking test also now uses the simplified request form directly.
- The full local verification uses the installed supported JDK with a
  process-local JAVA_HOME override. No global Java configuration was changed.
- All 253 Angular tests passed in this run. The production build and compiled
  artifact smoke checks passed. The live main bundle filename matches the
  local build (`main-W5TFZ54H.js`); this is frontend evidence, not backend release
  or migration provenance.

## Mandatory acceptance gates

| Gate | Required evidence | State |
| --- | --- | --- |
| Latest commit verification | Full local gate and both CI jobs pass | In progress |
| Actual deployed version | Identify release and migration version; repeat affected journeys | Open |
| Real clinic/provider journey | Genuine verification, published schedule, patient booking through completion | Open |
| Isolation and ownership | Two clinics and two patients; denied cross-access and revoked sessions | Automated coverage exists; deployment acceptance open |
| Monthly billing | Controlled checkout, signed activation, failure/cancellation/renewal, reconciliation | Local coverage exists; provider acceptance open |
| Email | Controlled inbox receives recovery, booking and reminder messages; failed queue monitored | Open |
| Mobile hardware | iPhone Safari and Android Chrome with keyboard, slow network, reload and back navigation | Responsive checks passed; hardware open |
| Video | Two physical devices, permissions, reconnect, chat and prescription sharing | Open if included at launch |
| Backup and rollback | Restore an actual backup to an isolated database; verify records and recovery time; rehearse rollback | Open |
| Operations | Named support/alert owner, tested alert delivery, documented incident response | Open |
| Public content | Genuine credentials, prices, consent and contact information; labelled QA records reviewed | Open |

Do not mark a gate complete from configuration alone. Record the date, release,
environment and result without storing credentials or private patient records.

Live testing needs a genuine clinic/provider and a controlled test inbox.
Use synthetic patient details. Do not publish fictional clinicians, charge
without a defined authorized transaction, send messages to uncontrolled numbers,
or restore/roll back production as a test. The existing QA ledger identifies
live test records; this pass has not cleaned up or changed those records.

AI voice and yearly subscriptions remain unavailable. Keep them excluded from
launch promises. The unassigned preferred-time/closed-day policy remains a
documented product decision; do not silently change scheduling contracts.

## Operational rehearsal procedure

1. Record the deployed frontend/backend release IDs, database migration version,
   current backup timestamp and incident contact. Keep credentials out of this
   document and logs.
2. Restore a recent backup into a separate isolated database with outbound email,
   payment and video disabled. Never point a restore command at production.
3. Compare critical table counts and sampled relationships, migration history,
   tenant ownership and payment references. Use the same application release to
   check health and read-only account/appointment access against the restore.
4. Measure backup age and restoration duration against agreed recovery targets.
   A successful backup job alone does not pass this test.
5. Rehearse the previous application release on staging. Confirm compatibility
   with the current schema before approving rollback; do not reverse an applied
   Flyway migration as an improvised rollback.
6. Trigger a controlled staging error and confirm the named owner receives the
   alert. Check notification failures, payment reconciliation and support intake.
   Record pass/fail and remediation for each check.
