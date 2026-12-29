package com.mydentalplatform.auth;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.support.TransactionTemplate;

import static com.mydentalplatform.auth.Msg91Widget.unavailable;

/** One approved destination and one existing account. No self-selected mapping or replacement. */
final class PatientEnrollment {
    private final JdbcTemplate db;
    private final TransactionTemplate tx;
    private final JdbcPhoneIdentityStore store;
    private final PasswordEncoder encoder;
    private final Msg91Widget widget;

    PatientEnrollment(JdbcTemplate db, TransactionTemplate tx, JdbcPhoneIdentityStore store,
                      PasswordEncoder encoder, Msg91Widget widget) {
        this.db=db;
        this.tx=tx;
        this.store=store;
        this.encoder=encoder;
        this.widget=widget;
    }

    private String current(UUID actor, UUID family) {
        return db.queryForObject("""
            select u.password_hash from users u where u.id=? and u.enabled and u.role='patient'
             and u.clinic_id is null and not u.password_migration_required and u.password_hash is not null
             and exists(select 1 from refresh_tokens r where r.family_id=? and r.user_id=u.id
               and r.revoked_at is null and least(r.expires_at,r.family_expires_at)>clock_timestamp())
             and not exists(select 1 from phone_login_binding where user_id=u.id)
            """, String.class, actor, family);
    }

    UUID start(UUID actor, UUID family, String phone, String password) {
        if (!store.active() || !store.spend("enroll:"+actor,5,900)
                || !encoder.matches(password,current(actor,family)) || !store.spend("cool:"+phone,1,60))
            throw unavailable();
        UUID id=UUID.randomUUID();
        db.update("""
            insert into phone_enrollment_challenge(actor,family,challenge,phone_key) values (?,?,?,?)
            on conflict(actor) do update set family=excluded.family, challenge=excluded.challenge,
              phone_key=excluded.phone_key, issued_at=clock_timestamp(), attempts=0, request_id=null
            """,actor,family,id,store.phoneKey(phone));
        store.authorizeSend();
        String request=widget.send(phone);
        db.update("update phone_enrollment_challenge set request_id=? where challenge=?",request,id);
        return id;
    }

    void complete(UUID actor, UUID family, String phone, UUID id, String code) throws NoSuchAlgorithmException {
        if (!store.active() || code==null || !code.matches("[0-9]{6}")) throw unavailable();
        byte[] digest=store.phoneKey(phone);
        String request=db.queryForObject("""
            update phone_enrollment_challenge set attempts=attempts+1
            where actor=? and family=? and phone_key=? and challenge=? and request_id is not null
              and attempts<5 and issued_at>clock_timestamp()-interval '5 minutes' returning request_id
            """,String.class,actor,family,digest,id);
        String token=widget.prove(request,code,phone);
        if (!store.burnProviderProof(MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.US_ASCII))))
            throw unavailable();
        tx.executeWithoutResult(status -> {
            current(actor,family);
            if (!store.active() || db.update("""
                insert into phone_enrollment_proof(proof_id,user_id,family_id,phone_key,reauthenticated_at,
                    verified_at,consent_at,expires_at)
                select challenge,actor,family,phone_key,issued_at,clock_timestamp(),issued_at,issued_at+interval '5 minutes'
                from phone_enrollment_challenge where actor=? and family=? and challenge=? and phone_key=?
                  and issued_at>clock_timestamp()-interval '5 minutes' for update
                """,actor,family,id,digest)!=1 || !store.enroll(actor,family,id,phone)) throw unavailable();
            db.update("update phone_enrollment_challenge set request_id=null where challenge=?",id);
        });
    }
}
