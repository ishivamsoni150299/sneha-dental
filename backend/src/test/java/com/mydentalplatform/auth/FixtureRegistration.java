package com.mydentalplatform.auth;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Fixture only. A login, enrollment or booking proof cannot satisfy this purpose. */
final class FixtureRegistration {
    interface Provider extends PhoneIdentityLogin.Provider {
        // An authenticated provider adapter must attest this exact client, intent and number.
        Instant registrationVerifiedAt(UUID receipt, UUID client, String destination);
    }

    private final JdbcTemplate db;
    private final TransactionTemplate tx;
    private final JdbcPhoneIdentityStore store;
    private final Provider provider;
    private final BooleanSupplier registrationReady;

    FixtureRegistration(JdbcTemplate db, PlatformTransactionManager manager, JdbcPhoneIdentityStore store,
                        Provider provider, BooleanSupplier registrationReady) {
        this.db = db;
        this.tx = new TransactionTemplate(manager);
        this.store = store;
        this.provider = provider;
        this.registrationReady = registrationReady;
    }

    // No role, account, appointment or session identifier from the form. The client ID is server-held.
    // Internal result for assertions only. No HTTP response or token issuance.
    boolean complete(UUID client, UUID receipt, String input, String consentVersion) {
        if (client == null || receipt == null || !"patient-v1".equals(consentVersion) || provider == null) return false;
        try {
            if (!registrationReady.getAsBoolean()) return false;
            String phone = IndianPhoneNumber.parse(input).e164();
            if (!store.spend("registration-client:"+client, 5, 900)
                    || !store.spend("registration-phone:"+phone, 5, 900)) return false;
            Instant verified = provider.registrationVerifiedAt(receipt, client, phone);
            if (verified == null) return false;
            return Boolean.TRUE.equals(tx.execute(status -> {
                UUID patient = UUID.randomUUID();
                if (db.update("""
                    insert into users(id,role,phone_e164,phone_verified,enabled,password_migration_required)
                    values (?,'patient',?,true,true,false) on conflict do nothing
                    """,patient,phone) != 1) return false;
                if (db.update("""
                    insert into fixture_registration(receipt,patient,client,verified_at,consent_version)
                    values (?,?,?,?,?) on conflict do nothing
                    """,receipt,patient,client,Timestamp.from(verified),consentVersion) != 1
                    || db.update("""
                    insert into phone_login_binding(phone_key,user_id,version,registration)
                    values (?,?,?,?) on conflict do nothing
                    """,store.phoneKey(phone),patient,UUID.randomUUID(),receipt) != 1) {
                    status.setRollbackOnly();
                    return false;
                }
                Instant now = db.queryForObject("select clock_timestamp()", Timestamp.class).toInstant();
                if (!registrationReady.getAsBoolean() || verified.isAfter(now) || !verified.isAfter(now.minusSeconds(300))) {
                    status.setRollbackOnly();
                    return false;
                }
                return true;
            }));
        } catch (RuntimeException unavailable) {
            return false;
        }
    }
}
