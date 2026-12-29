-- Isolated PostgreSQL test schema only. No backfill from users or appointments.
create table phone_enrollment_proof (
  proof_id uuid primary key, user_id uuid not null references users(id), family_id uuid not null,
  phone_key bytea not null, reauthenticated_at timestamptz not null,
  verified_at timestamptz not null, consent_at timestamptz not null,
  expires_at timestamptz not null, consumed_at timestamptz
);
create table phone_login_binding (
  phone_key bytea primary key, user_id uuid unique not null references users(id),
  version uuid unique not null, proof_id uuid unique not null references phone_enrollment_proof(proof_id),
  challenge uuid, valid_until timestamptz, revoked_at timestamptz
);
create table phone_login_event (bucket bytea not null, spent_at timestamptz not null);
create index phone_login_window on phone_login_event(bucket, spent_at);
alter table phone_login_binding
  add column client_key bytea,
  add column delivered boolean not null default false,
  add column attempts smallint not null default 0 check(attempts between 0 and 5),
  add column attempt_id uuid,
  add column redeemed_at timestamptz;
create unique index phone_login_challenge on phone_login_binding(challenge) where challenge is not null;
alter table phone_login_binding drop constraint phone_login_binding_user_id_key;
create unique index one_current_phone on phone_login_binding(user_id) where revoked_at is null;
create table phone_change_receipt (
 id uuid primary key, actor uuid not null, family uuid not null, previous uuid,
 destination bytea not null, resulting_version uuid not null, accepted_at timestamptz default clock_timestamp()
);
-- Test harness only. No destination, credential or code in job metadata.
create table fixture_dispatch (
  job uuid primary key, tries integer not null default 0,
  available_at timestamptz not null default clock_timestamp(),
  deadline timestamptz not null default clock_timestamp()+interval '5 minutes',
  outcome text
);

-- Separate proof provenance for synthetic passwordless registration.
create unique index fixture_phone on users(phone_e164) where phone_e164 is not null;
create table fixture_registration (
 receipt uuid primary key, patient uuid unique not null references users(id),
 client uuid not null, verified_at timestamptz not null, consent_version text not null,
 accepted_at timestamptz not null default clock_timestamp()
);
alter table phone_login_binding alter column proof_id drop not null,
 add column registration uuid unique references fixture_registration(receipt),
 add constraint exactly_one_proof check (num_nonnulls(proof_id,registration)=1);

-- Test-only registration transactions. No plaintext phone, codes or session tokens.
create table fixture_registration_challenge (
  destination bytea primary key, challenge uuid unique not null, client uuid not null,
  consent text not null, expires_at timestamptz not null,
  attempts int not null default 0 check(attempts between 0 and 5),
  consumed boolean not null default false
);

-- Local MSG91 contract only. One current provider request per challenge.
alter table phone_login_binding add column widget_request text unique;
create table fixture_widget_redemption (digest bytea primary key, redeemed_at timestamptz default clock_timestamp());

alter table phone_login_binding add column widget_retries smallint not null default 0
  check (widget_retries between 0 and 2);
