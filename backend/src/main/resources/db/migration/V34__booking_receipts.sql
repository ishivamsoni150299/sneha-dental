-- No contact, token, verification proof or booking payload stored.
create table booking_receipts (
    request_key bytea primary key,
    fingerprint bytea not null,
    appointment_id uuid not null unique references appointments(id) on delete cascade,
    booked_version timestamptz not null,
    expires_at timestamptz not null default (clock_timestamp() + interval '20 minutes')
);
create index booking_receipts_expiry on booking_receipts(expires_at);
alter table booking_receipts enable row level security;
revoke all on booking_receipts from public;
do $$
declare api_role text;
begin
  for api_role in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop
    execute format('revoke all on booking_receipts from %I', api_role);
  end loop;
end $$;
