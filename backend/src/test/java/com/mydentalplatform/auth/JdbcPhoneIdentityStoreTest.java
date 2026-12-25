package com.mydentalplatform.auth;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.time.Clock;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.crypto.KeyGenerator;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.transaction.support.TransactionTemplate;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class JdbcPhoneIdentityStoreTest {
    private EmbeddedPostgres pg;
    private JdbcTemplate db;
    private JdbcPhoneIdentityStore one, two;
    private DataSourceTransactionManager manager;
    private final UUID actor = UUID.randomUUID(), family = UUID.randomUUID();
    private final String phone = "+919000000000";

    @BeforeAll void start() throws Exception {
        pg = EmbeddedPostgres.builder().setPort(0).start();
        var ds = pg.getPostgresDatabase();
        db = new JdbcTemplate(ds);
        manager = new DataSourceTransactionManager(ds);
        db.execute("""
            create table users(id uuid primary key, clinic_id uuid, role text, email text, phone_e164 text,
              password_hash text, email_verified boolean, phone_verified boolean, enabled boolean,
              password_migration_required boolean);
            create table refresh_tokens(user_id uuid, family_id uuid, revoked_at timestamptz,
              expires_at timestamptz, family_expires_at timestamptz)
            """);
        account(actor, family, "patient");
        var key = KeyGenerator.getInstance("HmacSHA256").generateKey();
        one = new JdbcPhoneIdentityStore(db, manager, key);
        two = new JdbcPhoneIdentityStore(new JdbcTemplate(ds), new DataSourceTransactionManager(ds), key);
        new ResourceDatabasePopulator(new ClassPathResource("phone/identity.sql")).execute(ds);
        assertTrue(one.lookup(phone).isEmpty(), "Existing contact data cannot enroll an identity");
    }

    @AfterAll void stop() throws Exception { if (pg != null) pg.close(); }

    @BeforeEach void isolate() {
        db.execute("truncate phone_login_binding, phone_enrollment_proof, phone_login_event, refresh_tokens, users");
        account(actor, family, "patient");
    }

    private void account(UUID user, UUID session, String role) {
        db.update("insert into users values (?,null,?,'fixture@example.test',?,'fixture',true,false,true,false)",
            user, role, user.equals(actor) ? phone : null);
        db.update("insert into refresh_tokens values (?,?,null,now()+interval '1 hour',now()+interval '1 hour')",
            user, session);
    }

    private UUID proof(UUID user, UUID session) {
        UUID id = UUID.randomUUID();
        db.update("insert into phone_enrollment_proof values (?,?,?,?,now(),now(),now(),now()+interval '5 minutes',null)",
            id, user, session, one.phoneKey(phone));
        return id;
    }

    @Test void bindingSurvivesNewStoreButNeverTransfers() {
        var id = proof(actor,family);
        assertFalse(one.enroll(actor,UUID.randomUUID(),id,phone));
        assertFalse(one.enroll(actor,family,id,"9000000001"));
        assertTrue(one.enroll(actor,family,id,"9000000000"));
        assertFalse(two.enroll(actor,family,id,phone));
        var other = UUID.randomUUID();
        var session = UUID.randomUUID();
        account(other,session,"patient");
        assertFalse(two.enroll(other,session,proof(other,session),phone));
        assertEquals(actor,two.lookup(phone).orElseThrow().userId());
        assertEquals(2, db.queryForObject("select count(*) from users where not phone_verified and password_hash='fixture'", Integer.class));
        assertEquals(2, db.queryForObject("select count(*) from refresh_tokens where revoked_at is null", Integer.class));
    }

    @Test void rejectsExpiredProofRevokedSessionAndAdmin() {
        var id = proof(actor,family);
        db.update("update phone_enrollment_proof set expires_at=now()");
        assertFalse(one.enroll(actor,family,id,phone));
        db.update("update refresh_tokens set revoked_at=now()");
        assertFalse(two.enroll(actor,family,proof(actor,family),phone));
        var admin = UUID.randomUUID();
        var session = UUID.randomUUID();
        account(admin,session,"platform_admin");
        assertFalse(two.enroll(admin,session,proof(admin,session),phone));
        assertTrue(one.lookup(phone).isEmpty());
    }

    @Test void independentTransactionsShareSlidingBudget() throws Exception {
        var barrier = new CyclicBarrier(8);
        try (var workers = Executors.newFixedThreadPool(8)) {
            var futures = new java.util.ArrayList<java.util.concurrent.Future<Boolean>>();
            for (int i=0; i<8; i++) {
                var store = i%2 == 0 ? one : two;
                futures.add(workers.submit(() -> {
                    barrier.await(10,TimeUnit.SECONDS);
                    return store.spend("number:"+phone,3,3600);
                }));
            }
            int accepted = 0;
            for (var f : futures) if (f.get(15, TimeUnit.SECONDS)) accepted++;
            assertEquals(3,accepted);
        }
        assertFalse(one.spend("number:"+phone,3,3600));
        db.update("update phone_login_event set spent_at=now()-interval '61 minutes'");
        new TransactionTemplate(manager).executeWithoutResult(tx -> {
            assertTrue(one.spend("number:"+phone,1,3600));
            tx.setRollbackOnly();
        });
        assertFalse(two.spend("number:"+phone,1,3600));
    }

    @Test void revokedAndSupersededChallengesCannotIssue() {
        assertTrue(one.enroll(actor,family,proof(actor,family),phone));
        var first = UUID.randomUUID();
        var second = UUID.randomUUID();
        var binding = one.reserve(phone,first).orElseThrow();
        two.reserve(phone,second).orElseThrow();
        assertThrows(AuthException.class, () -> one.redeem(phone,binding,first,user -> fail()));
        db.update("update phone_login_binding set revoked_at=now()");
        assertThrows(AuthException.class, () -> two.redeem(phone,binding,second,user -> fail()));
    }

    @Test void issuerAndRedemptionRollbackTogether() {
        assertTrue(one.enroll(actor,family,proof(actor,family),phone));
        var id = UUID.randomUUID();
        var binding = one.reserve(phone,id).orElseThrow();
        assertThrows(IllegalStateException.class, () -> one.redeem(phone,binding,id,user -> {
            db.update("update refresh_tokens set revoked_at=now()");
            throw new IllegalStateException("fixture rollback");
        }));
        assertEquals(1,db.queryForObject("select count(*) from refresh_tokens where revoked_at is null",Integer.class));
        assertEquals(id, db.queryForObject("select challenge from phone_login_binding",UUID.class));
        two.redeem(phone,binding,id,user -> new ClinicLoginService.LoginResult("fixture",1,null,user));
        assertThrows(AuthException.class, () -> one.redeem(phone,binding,id,user -> fail()));
    }

    @Test void separateLoginInstancesShareCooldownAndRecheckRole() {
        assertTrue(one.enroll(actor,family,proof(actor,family),phone));
        var provider = mock(PhoneIdentityLogin.Provider.class);
        var sessions = mock(ClinicLoginService.class);
        var login = new PhoneIdentityLogin(Optional.of(provider),one,sessions,Clock.systemUTC());
        var other = new PhoneIdentityLogin(Optional.of(provider),two,sessions,Clock.systemUTC());
        var client = UUID.randomUUID();
        var id = login.start(phone,client);
        other.start("9000000000",UUID.randomUUID());
        verify(provider,times(1)).sendLogin(any(),eq(phone));
        when(provider.approvedLogin(id,phone,"123456")).thenReturn(true);
        db.update("update users set role='platform_admin'");
        assertThrows(AuthException.class, () -> login.finish(id,client,"123456","fixture"));
        verifyNoInteractions(sessions);
    }
}
