# Android phone identity rollout and navigation checkpoint

Design only. 1.18 still uses existing sign-in. Do not ship the synthetic model as an identity method. No production SMS, schema, route or access policy change is included.

## Identity boundary

The Spring account ID owns records. Never use booking-contact verification, legacy operator OTP, a form phone, a public listing or an email match to establish ownership. Keep existing Argon2id login, recovery and session revocation working for migration. No public role selection. Higher assurance accounts, especially administrators, must retain existing step-up requirements and have a separately approved migration before phone-only access.

1. Behind a disabled server flag, introduce a purpose-specific phone identity service. Use server-side number parsing and canonical E.164 validation. For authenticated enrollment require recent reauthentication, consent and a live user/session pair from Spring Security. Bind challenges to user, session, purpose, phone and initiating client. No client-supplied user ID. Do not auto-import phone fields. For unbound accounts provide verified enrollment through the existing authenticated web account or reviewed support before removing Android email entry.
2. Proposed POST start accepts a phone and login or enroll intent. Return the same 202 response shape for every syntactically valid number including unknown, disputed, suspended and throttled numbers. Use an opaque high-entropy challenge handle and uniform resend timer. Enqueue delivery asynchronously so provider results cannot identify an account. Use independent source-wide abuse controls with neutral Retry-After. Never send an account hint. Do not write handles, codes, tokens or raw numbers to URLs, logs, analytics or device storage.
3. The server alone calls a managed verification provider. Start and verify are separate operations. Keep provider IDs server-side and verify the provider's final result for the exact transaction, destination and purpose. Require authenticated transport, secrets in managed storage, idempotent sends, bounded timeouts, redacted monitoring and fail-closed handling of ambiguous outcomes. No fallback to a fixed code, booking verification or development endpoint. No client SMS-reading permission.
4. Example policy for review, always retaining stricter existing limits. Five-minute expiry by server time, 60-second resend floor, three sends per phone per hour, ten per source per hour, five attempts per challenge and ten checks per phone and twenty per source per fifteen minutes. Shared atomic limits across instances and restarts including IP, client, account and keyed number buckets, with global spend caps. Reserve attempts before provider calls. Resend supersedes old challenges. Never automatically resend after timeout, Back or resume.
5. Proposed POST verify accepts the opaque handle and code over HTTPS. Recheck purpose, client, expiry, attempt budget, account eligibility and enrollment session. On provider approval consume once with a conditional atomic update, rechecking latest challenge and binding version under lock. Never reopen a consumed challenge. A binding operation only links an existing account. A login operation only invokes the current session issuer for that bound, eligible account. Use the existing short-lived JWT, Secure HttpOnly refresh cookie, rotation, family revocation, server-issued role, clinic membership, subscription and verification checks. Return uniform failures. Never issue a session after a provider outage or partial write.
6. Require separately reviewed storage with unique active phone lookup and user constraints, versioned encrypted numbers, keyed lookup indexes and an audit trail without secrets. Never merge conflicting accounts. Handle changed or recycled numbers with existing-account proof, independent recovery and review, revoke old sessions and outstanding challenges, and quarantine disputed bindings. Apply additional risk checks for SIM changes. Preserve records by immutable account ID. Do not enable for users without a safe migration path.

## Android delivery gates

- Enable phone-only UI only after server readiness, provider configuration, approved migration, recovery and rollback rehearsal. Until then retain the functioning preview. One phone field with country code, one Send code action, then a single accessible numeric one-time-code input, explicit Verify, Change number and server-timed Resend. Clear sensitive state on exit or identity change. Preserve only safe booking context and revalidate holds on return.
- Run `node scripts/phone-identity-model.mjs` offline. The model's numeric handles and equality checks represent fixture verdicts only. It tests policy transitions, not real verification, authentication or persistence. Next test concurrent claims and resends in an isolated database, provider outages, stale session changes, out-of-order callbacks, enumeration resistance, cookie rotation and authorization for every role. Production requires separate backend, DB and SMS approval.

## Native shell acceptance pass

Use 1.18 a5bda3d for the visual baseline. Check 320, 360, 412 and short landscape with doubled text, touch targets of at least 48 CSS pixels, TalkBack order, contrast, Android insets and reduced motion. Keep a single task header, one visible primary action, full-height content and compact route-aware bottom navigation. Keep role destinations guarded. Suppress obstructing bottom controls while the keyboard is present. Measure taps and first relevant action positions before and after. Never replay a submission on connectivity recovery.

| Surface | First native check |
|---|---|
| Patient and guest | Discovery, appointment details, keyboard and the recovery form. Check tab duplication and scroll restoration. |
| Dentist | Practice switch with edits, pending visit and video entry. Back must respect drafts and media consent. |
| Clinic | Today's requests, settings and expired-plan checks. A renewal gate must never be bypassed by a tab. |
| Platform admin | More sheet, verification evidence and decision dialogs, request status retry. Back closes the top layer and restores focus without acting on a record. |

Do not replace the shell's existing modal, visit, booking, filter or setup Back handling with unconditional history navigation. Test native WebView launch, IME, system bars, hardware Back and upgrade on an attached device separately from Chromium.

## Local backend integration after 1.18

PhoneIdentityLogin is an unregistered Java service. No HTTP endpoint, Spring bean, database change, new credential or provider configuration is present. A provider must explicitly approve the transaction and normalized Indian destination. The store contract requires a separately enrolled binding and a fresh eligible owner check. A missing provider or binding, changed owner, revoked binding, outage, lockout, expired challenge, untrusted client or privileged role cannot issue a session. The integration is deliberately limited to eligible existing patient accounts with a password. It never creates accounts, trusts a contact number, upgrades a role or sets a verified flag.

Run from backend with JDK 25 and Maven using `./mvnw -Dtest=PhoneIdentityLoginTest,IndianPhoneNumberTest,ClinicLoginServiceTest,TestPhoneOtpTest test`. The identity tests exercise ClinicLoginService.verifiedLogin and TokenService using an ephemeral local JWT key, simulated provider and binding records, and a mocked refresh repository. They do not test the HTTP cookie, durable writes or a live SMS service.

Do not register this prototype in a production context. Synchronous provider dispatch can disclose a timing difference and blocks the single-process lock. Process-local limits reset on restart. Before connecting a client, implement the uniform queue, bounded distributed storage, independent audited enrollment and reauthentication, atomic version checks inside the session transaction, risk controls and multi-instance tests above. Retain password access until migration, recovery and privileged-role assurance are separately approved.

Offline validation passed 16 policy model assertions and 17 focused Java tests including seven PhoneIdentityLogin cases. Two concurrent redemptions issued only one synthetic session family.
