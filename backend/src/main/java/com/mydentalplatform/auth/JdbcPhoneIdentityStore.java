package com.mydentalplatform.auth;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Function;
import javax.crypto.Mac;
import javax.crypto.SecretKey;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import com.mydentalplatform.auth.PhoneIdentityLogin.Binding;

/** Local integration only. No bean, controller, automatic enrollment or production migration. */
final class JdbcPhoneIdentityStore implements PhoneIdentityLogin.SharedStore {
    private final JdbcTemplate db;
    private final SecretKey lookupKey;
    private final TransactionTemplate transaction;
    private final TransactionTemplate quota;

    JdbcPhoneIdentityStore(JdbcTemplate db, PlatformTransactionManager manager, SecretKey lookupKey) {
        this.db = db;
        this.lookupKey = lookupKey;
        transaction = new TransactionTemplate(manager);
        quota = new TransactionTemplate(manager);
        quota.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        quota.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    private byte[] key(String value) {
        try {
            var mac = Mac.getInstance("HmacSHA256");
            mac.init(lookupKey);
            return mac.doFinal(value.getBytes(StandardCharsets.UTF_8));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Phone identity unavailable", e);
        }
    }

    byte[] phoneKey(String phone) {
        return key("binding:" + IndianPhoneNumber.parse(phone).e164());
    }

    // Only an independently verified provider callback can supply a proof. The caller
    // must supply the authenticated actor and session family from server context.
    boolean enroll(UUID actor, UUID family, UUID proof, String phone) {
        byte[] digest = phoneKey(phone);
        return Boolean.TRUE.equals(transaction.execute(tx -> {
            var eligible = db.query("""
                select u.id from users u join refresh_tokens r on r.user_id=u.id
                where u.id=? and r.family_id=? and r.revoked_at is null
                  and least(r.expires_at,r.family_expires_at)>clock_timestamp()
                  and u.enabled and u.role='patient' and not u.password_migration_required
                  and u.password_hash is not null for update of u,r
                """, (row,n) -> row.getObject(1, UUID.class), actor, family);
            if (eligible.isEmpty()) return false;
            if (db.queryForObject("select exists(select from phone_login_binding where user_id=?)", Boolean.class, actor)) return false;
            int used = db.update("""
                update phone_enrollment_proof set consumed_at=clock_timestamp()
                 where proof_id=? and user_id=? and family_id=? and phone_key=? and consumed_at is null
                   and expires_at>clock_timestamp()
                   and least(reauthenticated_at,verified_at,consent_at)>clock_timestamp()-interval '5 minutes'
                   and greatest(reauthenticated_at,verified_at,consent_at)<=clock_timestamp()
                """, proof, actor, family, digest);
            if (used != 1) return false;
            return db.update("""
                insert into phone_login_binding(phone_key,user_id,version,proof_id)
                values (?,?,?,?) on conflict do nothing
                """, digest, actor, UUID.randomUUID(), proof) == 1;
        }));
    }

    @Override public boolean spend(String name, int max, int seconds) {
        byte[] bucket = key("quota:" + name);
        return Boolean.TRUE.equals(quota.execute(tx -> {
            // Transaction-scoped lock serializes even the first spend for an empty bucket.
            db.query("select pg_advisory_xact_lock(?)", (rs,n) -> true, ByteBuffer.wrap(bucket).getLong());
            db.update("delete from phone_login_event where bucket=? and spent_at<=clock_timestamp()-make_interval(secs=>?)",
                bucket, seconds);
            if (db.queryForObject("select count(*) from phone_login_event where bucket=?", Integer.class, bucket) >= max)
                return false;
            db.update("insert into phone_login_event values (?,clock_timestamp())", bucket);
            return true;
        }));
    }

    @Override public Optional<Binding> lookup(String phone) {
        return db.query("select user_id,version from phone_login_binding where phone_key=? and revoked_at is null",
            (rs,n) -> new Binding(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class)), phoneKey(phone))
            .stream().findFirst();
    }

    @Override public Optional<Binding> reserve(String phone, UUID challenge, UUID client) {
        return db.query("""
            update phone_login_binding b set challenge=?, client_key=?, attempts=0, attempt_id=null, delivered=false,
             widget_request=null, widget_retries=0, redeemed_at=null, valid_until=clock_timestamp()+interval '5 minutes'
            from users u where b.phone_key=? and b.revoked_at is null and u.id=b.user_id and u.clinic_id is null
             and u.role='patient' and u.enabled and u.password_hash is not null and not u.password_migration_required
            returning b.user_id,b.version
            """, (rs,n) -> new Binding(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class)),
            challenge, key("client:" + client), phoneKey(phone)).stream().findFirst();
    }

    Optional<String> beginRetry(String phone, UUID challenge, UUID client) {
        return db.query("""
            update phone_login_binding b set delivered=false, attempt_id=null, widget_retries=widget_retries+1
            from users u where b.user_id=u.id and u.enabled and u.role='patient' and u.clinic_id is null
              and not u.password_migration_required and u.password_hash is not null
              and b.challenge=? and b.phone_key=? and b.client_key=? and b.delivered
              and b.revoked_at is null and b.valid_until>clock_timestamp() and b.attempts<5
              and b.widget_retries<2 and b.widget_request is not null returning b.widget_request
            """,(rs,n)->rs.getString(1),challenge,phoneKey(phone),key("client:"+client)).stream().findFirst();
    }

    void attachProvider(UUID challenge,String providerId) {
        db.update("""
            update phone_login_binding set widget_request=?, delivered=true
            where challenge=? and revoked_at is null and valid_until>clock_timestamp() and not delivered
            """,providerId,challenge);
    }

    Optional<String> providerRequest(UUID challenge,UUID attempt) {
        return db.query("""
            select widget_request from phone_login_binding where challenge=? and attempt_id=?
              and delivered and widget_request is not null and valid_until>clock_timestamp() and revoked_at is null
            """,(rs,n)->rs.getString(1),challenge,attempt).stream().findFirst();
    }

    boolean burnProviderProof(byte[] digest) {
        return Boolean.TRUE.equals(quota.execute(tx ->
            db.update("insert into fixture_widget_redemption(digest) values (?) on conflict do nothing",digest)==1));
    }

    @Override public void delivered(UUID id) {
        db.update("update phone_login_binding set delivered=true where challenge=? and revoked_at is null", id);
    }

    @Override public void invalidate(UUID id) {
        db.update("update phone_login_binding set challenge=null, client_key=null, widget_request=null, attempt_id=null where challenge=?", id);
    }

    @Override public Optional<Binding> claim(String phone, UUID id, UUID client, UUID attempt) {
        // Commit before any provider call. A newer attempt invalidates older in-flight verdicts.
        return quota.execute(tx -> db.query("""
            update phone_login_binding set attempts=attempts+1, attempt_id=?
             where challenge=? and phone_key=? and client_key=? and attempts<5 and delivered
              and valid_until>clock_timestamp() and revoked_at is null and redeemed_at is null
            returning user_id,version
            """, (rs,n) -> new Binding(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class)),
            attempt, id, phoneKey(phone), key("client:" + client)).stream().findFirst());
    }

    // Quarantine only. Support must never transfer a binding by knowing a phone number.
    boolean quarantine(UUID actor, UUID family, UUID version) {
        return Boolean.TRUE.equals(transaction.execute(tx -> {
            var live = db.query("""
                select r.user_id from refresh_tokens r join users u on r.user_id=u.id
                 where r.user_id=? and r.family_id=? and r.revoked_at is null and u.enabled and u.role='patient'
                  and least(r.expires_at,r.family_expires_at)>clock_timestamp() for update of r,u
                """, (rs,n) -> true, actor, family);
            return !live.isEmpty() && db.update("""
                update phone_login_binding set revoked_at=clock_timestamp(), challenge=null, client_key=null, widget_request=null,
                  attempt_id=null, delivered=false where user_id=? and version=? and revoked_at is null
                """, actor, version)==1;
        }));
    }

    @Override public Optional<AuthUser> currentEligibleOwner(String phone, Binding expected) {
        return db.query("""
            select u.* from users u join phone_login_binding b on b.user_id=u.id
             where b.phone_key=? and b.user_id=? and b.version=? and b.revoked_at is null
              and u.enabled and u.role='patient' and not u.password_migration_required and u.password_hash is not null
             for update of u,b
            """, AuthUserRepository::mapUser, phoneKey(phone), expected.userId(), expected.version()).stream().findFirst();
    }

    @Override public ClinicLoginService.LoginResult redeem(String phone, Binding binding, UUID challenge, UUID attempt,
            Function<AuthUser, ClinicLoginService.LoginResult> issue) {
        return transaction.execute(tx -> {
            var owner = currentEligibleOwner(phone, binding).orElseThrow(() -> new AuthException("Unavailable"));
            if (db.update("""
                update phone_login_binding set challenge=null, valid_until=null, client_key=null, widget_request=null,
                  redeemed_at=clock_timestamp(), delivered=false, attempt_id=null
                 where phone_key=? and version=? and challenge=? and attempt_id=? and delivered and valid_until>clock_timestamp() and revoked_at is null
                """, phoneKey(phone), binding.version(), challenge, attempt) != 1) throw new AuthException("Unavailable");
            return issue.apply(owner);
        });
    }
}
