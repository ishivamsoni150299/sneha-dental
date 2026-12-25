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

    @Override public Optional<Binding> reserve(String phone, UUID challenge) {
        return db.query("""
            update phone_login_binding b set challenge=?, valid_until=clock_timestamp()+interval '5 minutes'
            from users u where b.phone_key=? and b.revoked_at is null and u.id=b.user_id
             and u.role='patient' and u.enabled and u.password_hash is not null and not u.password_migration_required
            returning b.user_id,b.version
            """, (rs,n) -> new Binding(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class)),
            challenge, phoneKey(phone)).stream().findFirst();
    }

    @Override public Optional<AuthUser> currentEligibleOwner(String phone, Binding expected) {
        return db.query("""
            select u.* from users u join phone_login_binding b on b.user_id=u.id
             where b.phone_key=? and b.user_id=? and b.version=? and b.revoked_at is null
              and u.enabled and u.role='patient' and not u.password_migration_required and u.password_hash is not null
             for update of u,b
            """, AuthUserRepository::mapUser, phoneKey(phone), expected.userId(), expected.version()).stream().findFirst();
    }

    @Override public ClinicLoginService.LoginResult redeem(String phone, Binding binding, UUID challenge,
            Function<AuthUser, ClinicLoginService.LoginResult> issue) {
        return transaction.execute(tx -> {
            var owner = currentEligibleOwner(phone, binding).orElseThrow(() -> new AuthException("Unavailable"));
            if (db.update("""
                update phone_login_binding set challenge=null, valid_until=null
                 where phone_key=? and version=? and challenge=? and valid_until>clock_timestamp() and revoked_at is null
                """, phoneKey(phone), binding.version(), challenge) != 1) throw new AuthException("Unavailable");
            return issue.apply(owner);
        });
    }
}
