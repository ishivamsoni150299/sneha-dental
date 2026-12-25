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
