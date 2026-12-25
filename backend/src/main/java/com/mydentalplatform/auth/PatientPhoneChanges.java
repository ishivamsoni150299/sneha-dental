package com.mydentalplatform.auth;

import java.time.Instant;
import java.util.UUID;
import java.util.function.Supplier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Isolated pilot. Session and verified receipts come exclusively from trusted server adapters. */
final class PatientPhoneChanges {
    record Session(UUID actor, UUID family) {}
    // Provider must attest new number possession and, for a change, current number
    // possession for this same intent. No login or booking OTP is eligible.
    record Intent(Session session, UUID previous, String destination) {
        @Override public String toString() { return "[phone change]"; }
    }
    enum Possession { CURRENT, DESTINATION }
    interface Proofs {
        Instant verifiedAt(UUID receipt, Intent expected, Possession required);
    }
    private final JdbcTemplate db;
    private final JdbcPhoneIdentityStore store;
    private final TransactionTemplate tx;
    private final PasswordEncoder passwords;
    private final Supplier<Session> principal;
    private final Supplier<PhoneLoginCapability> gate;
    private final Proofs proofs;

    PatientPhoneChanges(JdbcTemplate db, PlatformTransactionManager manager, JdbcPhoneIdentityStore store,
            PasswordEncoder passwords, Supplier<Session> principal, Supplier<PhoneLoginCapability> gate, Proofs proofs) {
        this.db=db;
        this.store=store;
        this.passwords=passwords;
        this.principal=principal;
        this.gate=gate;
        this.proofs=proofs;
        tx=new TransactionTemplate(manager);
    }

    private String hash(Session s, boolean lock) {
        return db.query("""
            select u.password_hash from users u join refresh_tokens r on u.id=r.user_id
             where u.id=? and r.family_id=? and r.revoked_at is null and u.enabled
               and u.role='patient' and not u.password_migration_required and u.password_hash is not null
               and least(r.expires_at,r.family_expires_at)>clock_timestamp()
            """ + (lock ? " for update of u,r" : ""), (rs,n)->rs.getString(1),s.actor(),s.family())
            .stream().findFirst().orElse(null);
    }

    private String authenticate(Session s, String password) {
        if (s==null || password==null || !store.spend("change:"+s.actor(),10,900)) return null;
        String hash=hash(s,false);
        return hash!=null && passwords.matches(password,hash) ? hash : null;
    }

    // Emergency suspension remains possible when delivery or rollout is disabled.
    boolean suspend(String password, UUID current) {
        Session s=principal.get();
        String hash=authenticate(s,password);
        return hash!=null && Boolean.TRUE.equals(tx.execute(t -> hash.equals(hash(s,true))
            && store.quarantine(s.actor(),s.family(),current)));
    }

    boolean apply(String password, boolean consent, UUID previous, String number, UUID receipt) {
        gate.get().requireEnabled();
        Session s=principal.get();
        if (!consent || receipt==null) return false;
        String hash=authenticate(s,password);
        if (hash==null) return false;
        Instant fresh=db.queryForObject("select clock_timestamp()",java.sql.Timestamp.class).toInstant();
        String phone=IndianPhoneNumber.parse(number).e164();
        Intent intent=new Intent(s,previous,phone);
        Instant proof=proofs.verifiedAt(receipt,intent,Possession.DESTINATION);
        Instant current=previous==null ? proof : proofs.verifiedAt(receipt,intent,Possession.CURRENT);
        if (proof==null || current==null) return false;
        byte[] key=store.phoneKey(phone);
        return Boolean.TRUE.equals(tx.execute(t -> {
            if (!hash.equals(hash(s,true))) return false;
            gate.get().requireEnabled();
            Instant now=db.queryForObject("select clock_timestamp()",java.sql.Timestamp.class).toInstant();
            if (current.isAfter(now) || !current.isAfter(now.minusSeconds(300))
                    || proof.isAfter(now) || !proof.isAfter(now.minusSeconds(300)) || !fresh.isAfter(now.minusSeconds(300))) return false;
            UUID version=UUID.randomUUID();
            if (db.update("""
                insert into phone_change_receipt(id,actor,family,previous,destination,resulting_version)
                values (?,?,?,?,?,?) on conflict do nothing
                """,receipt,s.actor(),s.family(),previous,key,version)==0) {
                return db.queryForObject("""
                    select exists(select from phone_change_receipt c join phone_login_binding b
                      on b.version=c.resulting_version where c.id=? and c.actor=? and c.family=?
                      and c.previous is not distinct from ?::uuid and c.destination=? and b.revoked_at is null)
                    """,Boolean.class,receipt,s.actor(),s.family(),previous,key);
            }
            if (previous==null) {
                if (db.queryForObject("select exists(select from phone_login_binding where user_id=?)",
                        Boolean.class,s.actor())) return false;
            } else if (!store.quarantine(s.actor(),s.family(),previous)) return false;
            db.update("""
                insert into phone_enrollment_proof values (?,?,?,?,?,?,clock_timestamp(),
                  clock_timestamp()+interval '5 minutes',clock_timestamp())
                """,receipt,s.actor(),s.family(),key,java.sql.Timestamp.from(fresh),java.sql.Timestamp.from(proof));
            if (db.update("""
                insert into phone_login_binding(phone_key,user_id,version,proof_id) values (?,?,?,?)
                on conflict do nothing
                """,key,s.actor(),version,receipt)==1) return true;
            t.setRollbackOnly();
            return false;
        }));
    }
}
