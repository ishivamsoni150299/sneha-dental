create table video_waiting (
    appointment_id uuid primary key references appointments(id) on delete cascade,
    connection_id uuid not null,
    scheduled_at timestamp not null,
    expires_at timestamptz not null
);
create index video_waiting_expiry on video_waiting(expires_at);
