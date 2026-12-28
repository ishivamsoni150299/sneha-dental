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
        void sendRegistration(UUID challenge, UUID client, String phone);
        UUID verifyRegistration(UUID challenge, UUID client, String phone, String code);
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

    // No Spring registration. Synthetic transport outcomes model 202, 204 and a generic failure.
    PhoneLoginContract.Accepted start(UUID client, String input, String consent) {
        if (client == null || provider == null || !"patient-v1".equals(consent)
                || !registrationReady.getAsBoolean()) return null;
        String phone = IndianPhoneNumber.parse(input).e164();
        UUID id = UUID.randomUUID();
        if (!store.spend("registration-start:"+client, 5, 900)
                || !store.spend("registration-resend:"+phone, 1, 60)
                || !store.spend("registration-window:"+phone, 5, 900)) return null;
        db.update("""
            insert into fixture_registration_challenge(destination,challenge,client,consent,expires_at)
            values (?,?,?,?,clock_timestamp()+interval '5 minutes')
            on conflict(destination) do update set challenge=excluded.challenge,client=excluded.client,
                consent=excluded.consent,expires_at=excluded.expires_at,attempts=0,consumed=false
            """, store.phoneKey(phone),id,client,consent);
        provider.sendRegistration(id,client,phone);
        return new PhoneLoginContract.Accepted(id,300,60);
    }

    boolean verify(UUID client, UUID challenge, String input, String code, String consent) {
        if (client == null || challenge == null || provider == null || !"patient-v1".equals(consent)
                || !registrationReady.getAsBoolean() || code == null || !code.matches("[0-9]{6}")) return false;
        String phone = IndianPhoneNumber.parse(input).e164();
        if (!store.spend("registration-attempt:"+client, 10, 900)
                || !store.spend("registration-number:"+phone, 10, 900)) return false;
        if (db.update("""
            update fixture_registration_challenge set attempts=attempts+1
             where challenge=? and client=? and destination=? and consent=? and attempts<5
               and not consumed and expires_at>clock_timestamp()
            """,challenge,client,store.phoneKey(phone),consent)!=1) return false;
        UUID receipt = provider.verifyRegistration(challenge,client,phone,code);
        if (receipt == null || !registrationReady.getAsBoolean()) return false;
        Instant verified = provider.registrationVerifiedAt(receipt,client,phone);
        if (verified == null) return false;
        // Burn the challenge independently of account conflicts or subsequent rollback.
        if (db.update("""
            update fixture_registration_challenge set consumed=true
             where challenge=? and client=? and destination=? and not consumed and expires_at>clock_timestamp()
               and ?::timestamptz between expires_at-interval '5 minutes' and clock_timestamp()
            """,challenge,client,store.phoneKey(phone),Timestamp.from(verified))!=1) return false;
        // Acknowledgement of possession alone. Never report account creation, conflict or owner.
        complete(client,receipt,phone,consent);
        return registrationReady.getAsBoolean();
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
