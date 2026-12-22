alter table patient_dentist_requests
    alter column preferred_date drop not null,
    alter column preferred_time drop not null,
    add constraint dentist_request_complete_preference
        check ((preferred_date is null) = (preferred_time is null));
