-- No backfill. Contact numbers are never sign-in credentials.
create table phone_enrollment_proof (
  proof_id uuid primary key, user_id uuid not null references users(id) on delete cascade, family_id uuid not null,
  phone_key bytea not null, reauthenticated_at timestamptz not null,
  verified_at timestamptz not null, consent_at timestamptz not null,
  expires_at timestamptz not null, consumed_at timestamptz
);
create table phone_login_binding (
  phone_key bytea primary key, user_id uuid unique not null references users(id) on delete cascade,
  version uuid unique not null, proof_id uuid unique not null references phone_enrollment_proof(proof_id),
  challenge uuid unique, valid_until timestamptz, revoked_at timestamptz,
  client_key bytea, delivered boolean not null default false,
  attempts smallint not null default 0 check(attempts between 0 and 5),
  attempt_id uuid, redeemed_at timestamptz, widget_request text unique,
  widget_retries smallint not null default 0 check(widget_retries between 0 and 2)
);
create table phone_login_event (bucket bytea not null, spent_at timestamptz not null);
create index phone_login_window on phone_login_event(bucket, spent_at);
create table phone_widget_redemption (digest bytea primary key, redeemed_at timestamptz not null default clock_timestamp());
create table phone_enrollment_challenge (
  actor uuid primary key references users(id) on delete cascade, family uuid not null, challenge uuid unique not null,
  phone_key bytea not null, request_id text, issued_at timestamptz not null default clock_timestamp(),
  attempts smallint not null default 0 check(attempts between 0 and 5)
);
revoke all on phone_login_binding, phone_login_event, phone_widget_redemption, phone_enrollment_proof, phone_enrollment_challenge from public;

-- Independent emergency stop and a lifetime ceiling, even across restarts.
create table phone_pilot_control (
  singleton boolean primary key default true check(singleton),
  suspended boolean not null default false, sends integer not null default 0 check(sends>=0)
);
insert into phone_pilot_control(singleton) values (true);
revoke all on phone_pilot_control from public;
alter table phone_pilot_control enable row level security;
alter table phone_login_binding enable row level security;
alter table phone_login_event enable row level security;
alter table phone_widget_redemption enable row level security;
alter table phone_enrollment_proof enable row level security;
alter table phone_enrollment_challenge enable row level security;

-- Supabase can grant privileges to API roles via schema defaults.
do $$
declare api_role text;
begin
  for api_role in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop
    execute format('revoke all on phone_pilot_control, phone_login_binding, phone_login_event,
      phone_widget_redemption, phone_enrollment_proof, phone_enrollment_challenge from %I', api_role);
  end loop;
end $$;
