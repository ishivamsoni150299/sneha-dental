-- A login identity does not confer the legacy phone-based appointment lookup right.
create table patient_mobile (
    phone_key bytea primary key, user_id uuid not null unique references users(id) on delete cascade,
    binding uuid unique not null, registered boolean not null, display_name varchar(80),
    consent_version text not null, verified_at timestamptz not null default clock_timestamp(),
    revoked_at timestamptz, check (not registered or display_name is not null)
);
create table patient_mobile_challenge (
    phone_key bytea primary key, challenge uuid unique not null, client_key bytea not null,
    purpose text not null check (purpose in ('login','signup','link')),
    owner_id uuid, family uuid, binding uuid, issued_at timestamptz not null default clock_timestamp(),
    provider_id text unique, attempts int not null default 0 check(attempts between 0 and 5),
    attempt_id uuid, consumed boolean not null default false
);
create table patient_sms_attempt (
    challenge uuid primary key, phone_key bytea not null, source_key bytea not null,
    spent_at timestamptz not null default clock_timestamp()
);
create index patient_sms_window on patient_sms_attempt(spent_at);
alter table patient_mobile enable row level security;
alter table patient_mobile_challenge enable row level security;
alter table patient_sms_attempt enable row level security;
revoke all on patient_mobile, patient_mobile_challenge, patient_sms_attempt from public;
do $$
declare api_role text;
begin
  for api_role in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop
    execute format('revoke all on patient_mobile,patient_mobile_challenge,patient_sms_attempt from %I', api_role);
  end loop;
end $$;
