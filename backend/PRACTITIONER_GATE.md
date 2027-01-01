# Pilot gate for clinicians at multiple practices

**Clinic onboarding lead, before enabling each listing:** reconcile the verified practitioner, council and registration evidence, approved practice, booking clinic UUID, doctor UUID, provider UUID and both consultation modes through checkout. Keep the mapping in restricted onboarding records. Never identify or combine people using a name, phone or registration string alone.

* For one person use one approved schedulable identity and one booking practice across modes. If two roster IDs may represent the same person, withhold duplicate booking paths including video until identity and routing are verified. If the authoritative listing is unclear, withhold both. Do not merge accounts or change existing bookings. A second active membership alone is insufficient.
* Two independent people with similar names or identical registration numbers from different councils may work concurrently. Escalate conflicting evidence to verification staff. Do not override uniqueness or infer ownership.
* Stop onboarding the affected practice if a second path accepts an overlap, the wrong clinician or location reaches checkout, or the same practitioner needs separately bookable clinics. Require a verified shared scheduling identity and transactional exclusion across all aliases before enabling that use case.

## Evidence on cc3724c

PracticeIdentityTest runs through AppointmentService with real transactions on an isolated PostgreSQL 17.11 database, Flyway V1–34, synthetic identities and a mock video capability. No HTTP or external room call. Run with Maven test selector PracticeIdentityTest (repository default embedded PostgreSQL is 18.3, local rehearsal used a temporary 17.11 binary BOM).

* One verified provider, active memberships A and B, roster doctor at A. B hold using A's UUID returned a 409 service exception. This is tenant exclusion, not proof of shared scheduling across two bookable locations.
* Two simultaneous 10:00 calls at A, one video and one in person, committed exactly one booking and rejected one with 409. 10:30 video succeeded. The earlier ffc68f0 SlotLifecycleTest separately covered a 15-minute shifted overlap.
* Another verified ID at B, same name and number, different council, booked 10:00 concurrently on the calendar. Three total slots. Changing its council to the same case-insensitive pair hit the V13 unique index. That index applies only when both fields are present. Distinct UUIDs do not share a lock.
* Independent providers use their own virtual clinic for video. Membership is not a doctor alias. This branch did not test an actual roster, independent video delivery or identity verification by an operator.

No runtime change. Existing doctor locks and clinic checks held for the tested identity. No cross-ID guarantee.
