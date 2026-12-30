package com.mydentalplatform.auth;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

import static com.mydentalplatform.auth.Msg91Widget.unavailable;

/** One outstanding proof per number. Neither an OTP nor a contact number is an account binding. */
final class MobileIdentity {
    private final JdbcTemplate db;
    private final TransactionTemplate tx;
    private final JdbcPhoneIdentityStore store;
    private final Msg91Widget provider;
    private final ClinicLoginService sessions;
    private final int cap;

    MobileIdentity(JdbcTemplate db,TransactionTemplate tx,JdbcPhoneIdentityStore store,Msg91Widget provider,
                   ClinicLoginService sessions,int cap) {
        this.db=db;
        this.tx=tx;
        this.store=store;
        this.provider=provider;
        this.sessions=sessions;
        this.cap=cap;
    }

    record Owner(UUID user,UUID family) {}
    record Claim(UUID user,UUID binding,String request) {}
    record Operation(String purpose,String phone,UUID id,UUID client,Owner actor) {
        @Override public String toString() { return "[mobile operation]"; }
    }

    boolean open() {
        return store.active() && db.queryForObject("""
            select count(*) from patient_sms_attempt where spent_at>clock_timestamp()-interval '30 days'
            """,Integer.class)<cap;
    }

    // Shared transaction lock also serializes the first spend on an empty database.
    private Boolean reserve(Operation op,byte[] source) {
        db.query("select pg_advisory_xact_lock(4512003314)",(rs,n)->true);
        if (!open()) return false;
        db.update("delete from patient_sms_attempt where spent_at<=clock_timestamp()-interval '30 days'");
        db.update("delete from patient_mobile_challenge where issued_at<=clock_timestamp()-interval '5 minutes'");
        byte[] phone=store.phoneKey(op.phone());
        if (Boolean.TRUE.equals(db.queryForObject("""
            select count(*) filter(where phone_key=? and spent_at>clock_timestamp()-interval '60 seconds')>0
                or count(*) filter(where phone_key=?)>=3 or count(*) filter(where source_key=?)>=6
                or count(*) filter(where spent_at>clock_timestamp()-interval '1 hour')>=8
            from patient_sms_attempt where spent_at>clock_timestamp()-interval '24 hours'
            """,Boolean.class,phone,phone,source))) return false;
        var match=db.query("""
            select m.user_id,m.binding from patient_mobile m join users u on u.id=m.user_id
            where m.phone_key=? and m.revoked_at is null and u.role='patient' and u.enabled
             and not u.password_migration_required and u.clinic_id is null
             and (m.registered or u.password_hash is not null)
            """,(rs,n)->new Claim(rs.getObject(1,UUID.class),rs.getObject(2,UUID.class),null),phone);
        UUID user=null, binding=null, family=null;
        if (op.purpose().equals("login")) {
            if (match.size()!=1) return false;
            user=match.getFirst().user();
            binding=match.getFirst().binding();
        } else {
            if (op.actor()!=null) {
                user=op.actor().user();
                family=op.actor().family();
            }
            if (conflict(op.phone(),phone,user)) return false;
        }
        db.update("""
            insert into patient_mobile_challenge(phone_key,challenge,client_key,purpose,owner_id,family,binding)
            values (?,?,?,?,?,?,?) on conflict(phone_key) do update set challenge=excluded.challenge,
            client_key=excluded.client_key,purpose=excluded.purpose,owner_id=excluded.owner_id,family=excluded.family,
            binding=excluded.binding,provider_id=null,issued_at=clock_timestamp(),attempts=0,attempt_id=null,consumed=false
            """,phone,op.id(),store.key("browser:"+op.client()),op.purpose(),user,family,binding);
        db.update("insert into patient_sms_attempt(challenge,phone_key,source_key) values (?,?,?)",op.id(),phone,source);
        return true;
    }

    private boolean conflict(String number,byte[] key,UUID owner) {
        // Never attach an old record by a phone match, including a legacy or staff phone.
        return Boolean.TRUE.equals(db.queryForObject("""
            select exists(select 1 from patient_mobile where phone_key=? or user_id=?)
                or exists(select 1 from phone_login_binding where phone_key=? or user_id=?)
                or exists(select 1 from users where phone_e164 in (?,?) and id is distinct from ?::uuid)
            """,Boolean.class,key,owner,key,owner,number,number.substring(3),owner));
    }

    void dispatch(Operation op,byte[] source) {
        try {
            if (!Boolean.TRUE.equals(tx.execute(status->reserve(op,source))) || !store.active()) return;
            int remaining=cap-db.queryForObject("select count(*) from patient_sms_attempt where spent_at>now()-interval '30 days'",Integer.class);
            if (remaining<=5) org.slf4j.LoggerFactory.getLogger(MobileIdentity.class).warn("Patient SMS budget low. Remaining reservations {}",remaining);
            String request=provider.send(op.phone());
            db.update("""
                update patient_mobile_challenge set provider_id=? where challenge=? and not consumed
                and issued_at>clock_timestamp()-interval '5 minutes'
                """,request,op.id());
        } catch (RuntimeException ignored) { /* No automatic provider retry or refund after ambiguous delivery. */ }
    }

    // Called inside backup redemption. A proof in flight also checks binding under lock before login.
    void invalidatePendingLogins(UUID user) {
        if (db.update("update patient_mobile set binding=? where user_id=? and registered and revoked_at is null",
                UUID.randomUUID(),user)!=1) throw unavailable();
    }

    ClinicLoginService.LoginResult verify(Operation op,String code,String name) throws Exception {
        if (!store.active() || code==null || !code.matches("[0-9]{6}")) throw unavailable();
        if ("signup".equals(op.purpose()) && (name==null || name.isBlank() || name.length()>80 || name.chars().anyMatch(Character::isISOControl))) throw unavailable();
        UUID attempt=UUID.randomUUID();
        byte[] key=store.phoneKey(op.phone());
        var claim=db.queryForObject("""
            update patient_mobile_challenge set attempts=attempts+1,attempt_id=?
            where phone_key=? and challenge=? and client_key=? and purpose=? and not consumed
              and (purpose<>'login' or exists (select 1 from patient_mobile m
                  where m.user_id=patient_mobile_challenge.owner_id and m.binding=patient_mobile_challenge.binding
                  and m.revoked_at is null))
              and attempt_id is null and provider_id is not null and attempts<5 and issued_at>clock_timestamp()-interval '5 minutes'
              and family is not distinct from ?::uuid and (?::uuid is null or owner_id=?)
            returning owner_id,binding,provider_id
            """,(rs,n)->new Claim(rs.getObject(1,UUID.class),rs.getObject(2,UUID.class),rs.getString(3)),
            attempt,key,op.id(),store.key("browser:"+op.client()),op.purpose(),
            op.actor()==null?null:op.actor().family(),op.actor()==null?null:op.actor().user(),op.actor()==null?null:op.actor().user());
        String proof;
        try { proof=provider.prove(claim.request(),code,op.phone()); }
        catch (Exception denied) {
            db.update("update patient_mobile_challenge set attempt_id=null where challenge=? and attempt_id=?",op.id(),attempt);
            throw unavailable();
        }
        if (!store.burnProviderProof(MessageDigest.getInstance("SHA-256").digest(proof.getBytes(StandardCharsets.US_ASCII))))
            throw unavailable();
        return tx.execute(status->{
            if (!store.active() || db.update("""
                update patient_mobile_challenge set consumed=true,provider_id=null where challenge=? and attempt_id=?
                 and not consumed and issued_at>clock_timestamp()-interval '5 minutes'
                """,op.id(),attempt)!=1) throw unavailable();
            UUID user=claim.user();
            boolean signup="signup".equals(op.purpose());
            if ("login".equals(op.purpose())) {
                if (db.query("""
                    select 1 from patient_mobile where user_id=? and binding=? and phone_key=? and revoked_at is null for update
                    """,(rs,n)->1,user,claim.binding(),key).isEmpty()) throw unavailable();
            } else {
                if (conflict(op.phone(),key,user)) throw unavailable();
                if (signup) {
                    user=UUID.randomUUID();
                    // Do not set legacy phone_verified, which authorizes phone-based appointment lookup.
                    db.update("insert into users(id,role,phone_e164,phone_verified) values (?,'patient',?,false)",user,op.phone());
                } else if (op.actor()==null || db.query("""
                    select 1 from refresh_tokens where user_id=? and family_id=? and revoked_at is null
                     and least(expires_at,family_expires_at)>clock_timestamp() for update
                    """,(rs,n)->1,user,op.actor().family()).isEmpty()) throw unavailable();
                db.update("""
                    insert into patient_mobile(phone_key,user_id,binding,registered,display_name,consent_version)
                    values (?,?,?,?,?,'mobile-v2')
                    """,key,user,UUID.randomUUID(),signup,signup?name.strip():null);
            }
            var account=db.queryForObject("""
                select u.* from users u join patient_mobile m on u.id=m.user_id where u.id=? and u.enabled
                and u.role='patient' and u.clinic_id is null and not u.password_migration_required
                and m.revoked_at is null and ((m.registered and u.email is null and u.phone_e164=?)
                or (not m.registered and u.password_hash is not null)) for update of u,m
                """,AuthUserRepository::mapUser,user,op.phone());
            return "link".equals(op.purpose()) ? null : sessions.verifiedLogin(account,"android-mobile");
        });
    }
}
