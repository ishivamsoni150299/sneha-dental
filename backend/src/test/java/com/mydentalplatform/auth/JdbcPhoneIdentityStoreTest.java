package com.mydentalplatform.auth;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.time.Clock;
import java.time.Duration;
import java.net.InetSocketAddress;
import java.net.URI;
import com.sun.net.httpserver.HttpServer;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import tools.jackson.databind.ObjectMapper;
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
    private final UUID clientId = UUID.randomUUID(), attempt = UUID.randomUUID();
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
            create table refresh_tokens(id uuid, token_hash text, user_agent text, user_id uuid, family_id uuid, revoked_at timestamptz,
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
        db.execute("truncate fixture_widget_redemption, fixture_registration_challenge, fixture_registration, fixture_dispatch, phone_change_receipt, phone_login_binding, phone_enrollment_proof, phone_login_event, refresh_tokens, users");
        account(actor, family, "patient");
    }

    private void account(UUID user, UUID session, String role) {
        db.update("insert into users values (?,null,?,'fixture@example.test',?,'fixture',true,false,true,false)",
            user, role, user.equals(actor) ? phone : null);
        db.update("insert into refresh_tokens(user_id,family_id,revoked_at,expires_at,family_expires_at) values (?,?,null,now()+interval '1 hour',now()+interval '1 hour')",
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
        var binding = one.reserve(phone,first,clientId).orElseThrow();
        two.reserve(phone,second,clientId).orElseThrow();
        assertThrows(AuthException.class, () -> one.redeem(phone,binding,first,attempt,user -> fail()));
        two.delivered(second);
        assertTrue(one.claim(phone,second,clientId,attempt).isPresent());
        assertFalse(one.quarantine(actor,UUID.randomUUID(),binding.version()));
        assertTrue(one.quarantine(actor,family,binding.version()));
        assertFalse(one.enroll(actor,family,proof(actor,family),phone));
        assertThrows(AuthException.class, () -> two.redeem(phone,binding,second,attempt,user -> fail()));
    }

    @Test void issuerAndRedemptionRollbackTogether() {
        assertTrue(one.enroll(actor,family,proof(actor,family),phone));
        var id = UUID.randomUUID();
        var binding = one.reserve(phone,id,clientId).orElseThrow();
        one.delivered(id);
        assertTrue(two.claim(phone,id,clientId,attempt).isPresent());
        assertThrows(IllegalStateException.class, () -> one.redeem(phone,binding,id,attempt,user -> {
            db.update("update refresh_tokens set revoked_at=now()");
            throw new IllegalStateException("fixture rollback");
        }));
        assertEquals(1,db.queryForObject("select count(*) from refresh_tokens where revoked_at is null",Integer.class));
        assertEquals(id, db.queryForObject("select challenge from phone_login_binding",UUID.class));
        two.redeem(phone,binding,id,attempt,user -> new ClinicLoginService.LoginResult("fixture",1,null,user));
        assertThrows(AuthException.class, () -> one.redeem(phone,binding,id,attempt,user -> fail()));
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
        assertThrows(AuthException.class, () -> login.finish(id,client,phone,"123456","fixture"));
        verifyNoInteractions(sessions);
    }

    @Test void restartAndReplayUseSharedChallenge() {
        assertTrue(one.enroll(actor,family,proof(actor,family),phone));
        var provider = mock(PhoneIdentityLogin.Provider.class);
        var issuer = mock(ClinicLoginService.class);
        var first = new PhoneIdentityLogin(Optional.of(provider),one,issuer,Clock.systemUTC());
        var id = first.start(phone,clientId);
        var restarted = new PhoneIdentityLogin(Optional.of(provider),two,issuer,Clock.systemUTC());
        when(provider.approvedLogin(id,phone,"123456")).thenReturn(true);
        when(issuer.verifiedLogin(any(),any())).thenAnswer(inv -> new ClinicLoginService.LoginResult(
            "fixture",60,null,inv.getArgument(0)));
        assertThrows(AuthException.class, () -> restarted.finish(id,UUID.randomUUID(),phone,"123456","fixture"));
        assertThrows(AuthException.class, () -> restarted.finish(id,clientId,"9000000001","123456","fixture"));
        assertEquals(actor,restarted.finish(id,clientId,phone,"123456","fixture").user().id());
        assertThrows(AuthException.class, () -> first.finish(id,clientId,phone,"123456","fixture"));
        verify(issuer,times(1)).verifiedLogin(any(),any());
        assertEquals(1,db.queryForObject("select count(*) from phone_login_binding where redeemed_at is not null and challenge is null",Integer.class));
    }

    @Test void attemptsPersistAcrossWorkersAndSupersedeLateVerdicts() throws Exception {
        assertTrue(one.enroll(actor,family,proof(actor,family),phone));
        var id = UUID.randomUUID();
        var binding = one.reserve(phone,id,clientId).orElseThrow();
        assertTrue(two.claim(phone,id,clientId,attempt).isEmpty());
        one.delivered(id);
        assertTrue(two.claim(phone,id,clientId,attempt).isPresent());
        var barrier = new CyclicBarrier(8);
        try (var workers = Executors.newFixedThreadPool(8)) {
            var results = new java.util.ArrayList<java.util.concurrent.Future<Boolean>>();
            for(int i=0;i<8;i++) {
                var store = i%2==0 ? one : two;
                results.add(workers.submit(() -> {
                    barrier.await(10,TimeUnit.SECONDS);
                    return store.claim(phone,id,clientId,UUID.randomUUID()).isPresent();
                }));
            }
            int count=0;
            for(var result:results) if(result.get(15,TimeUnit.SECONDS)) count++;
            assertEquals(4,count);
        }
        assertThrows(AuthException.class, () -> one.redeem(phone,binding,id,attempt,user -> fail()));
        assertEquals(5,db.queryForObject("select attempts from phone_login_binding",Integer.class));
        var newer = UUID.randomUUID();
        two.reserve(phone,newer,clientId);
        two.delivered(newer);
        db.update("update phone_login_binding set valid_until=now()");
        assertTrue(one.claim(phone,newer,clientId,attempt).isEmpty());
    }

    @Test void capabilityDefaultsOffAndRequiresEveryGate() {
        assertThrows(AuthException.class,PhoneLoginCapability.OFF::requireEnabled);
        for(int i=0;i<128;i++) {
            var policy = new PhoneLoginCapability((i&1)>0,(i&2)>0,(i&4)>0,(i&8)>0,(i&16)>0,(i&32)>0,(i&64)>0);
            assertEquals(i==127,policy.advertisedVersion().isPresent());
        }
    }

    @Test void killSwitchIsCheckedOnBothOperationsAndHandlesAreNeutral() {
        var gates = new java.util.concurrent.atomic.AtomicReference<>(PhoneLoginCapability.OFF);
        var provider = mock(PhoneIdentityLogin.Provider.class);
        var sessions = mock(ClinicLoginService.class);
        var contract = new PhoneLoginContract(gates::get,
            new PhoneIdentityLogin(Optional.of(provider),one,sessions,Clock.systemUTC()));
        assertThrows(AuthException.class, () -> contract.start(clientId,phone));
        verifyNoInteractions(provider);
        gates.set(new PhoneLoginCapability(true,true,true,true,true,true,true));
        assertTrue(one.enroll(actor,family,proof(actor,family),phone));
        var unknown = contract.start(clientId,"9000000001");
        var known = contract.start(clientId,phone);
        var throttled = contract.start(clientId,phone);
        for (var reply : java.util.List.of(unknown,known,throttled)) {
            assertNotNull(reply.challengeId());
            assertEquals(300,reply.expiresInSeconds());
            assertEquals(60,reply.resendAfterSeconds());
        }
        verify(provider,times(1)).sendLogin(known.challengeId(),phone);
        gates.set(PhoneLoginCapability.OFF);
        assertThrows(AuthException.class, () -> contract.verify(clientId,known.challengeId(),phone,"123456","fixture"));
        verifyNoMoreInteractions(provider);
        verifyNoInteractions(sessions);
    }
    @Test void changeRequiresIndependentScopedProofAndRecoveryCannotTransfer() throws Exception {
        var session = new PatientPhoneChanges.Session(actor,family);
        var principal = new java.util.concurrent.atomic.AtomicReference<>(session);
        var passwords = mock(org.springframework.security.crypto.password.PasswordEncoder.class);
        when(passwords.matches("fresh","fixture")).thenReturn(true);
        var proofs = mock(PatientPhoneChanges.Proofs.class);
        var gate = new java.util.concurrent.atomic.AtomicReference<>(PhoneLoginCapability.OFF);
        var changes = new PatientPhoneChanges(db,manager,one,passwords,principal::get,gate::get,proofs);
        UUID id = UUID.randomUUID();
        assertThrows(AuthException.class,()->changes.apply("fresh",true,null,phone,id));
        gate.set(new PhoneLoginCapability(true,true,true,true,true,true,true));
        assertFalse(changes.apply("fresh",true,null,phone,id));
        when(proofs.verifiedAt(id,new PatientPhoneChanges.Intent(session,null,phone),PatientPhoneChanges.Possession.DESTINATION)).thenReturn(java.time.Instant.now());
        assertFalse(changes.apply("fresh",false,null,phone,id));
        assertFalse(changes.apply("bad",true,null,phone,id));
        var other = new PatientPhoneChanges.Session(UUID.randomUUID(),UUID.randomUUID());
        account(other.actor(),other.family(),"patient");
        principal.set(other);
        assertFalse(changes.apply("fresh",true,null,phone,id));
        principal.set(session);
        try (var workers=Executors.newFixedThreadPool(2)) {
            var start=new CyclicBarrier(2);
            java.util.concurrent.Callable<Boolean> apply=()->{
                start.await(5,TimeUnit.SECONDS);
                return changes.apply("fresh",true,null,phone,id);
            };
            var a=workers.submit(apply);
            var b=workers.submit(apply);
            assertTrue(a.get(10,TimeUnit.SECONDS));
            assertTrue(b.get(10,TimeUnit.SECONDS));
        }
        assertEquals(1,db.queryForObject("select count(*) from phone_enrollment_proof",Integer.class));
        UUID version=two.lookup(phone).orElseThrow().version();
        UUID change=UUID.randomUUID();
        String next="+919000000001";
        var intent=new PatientPhoneChanges.Intent(session,version,next);
        when(proofs.verifiedAt(change,intent,PatientPhoneChanges.Possession.DESTINATION)).thenReturn(java.time.Instant.now());
        assertFalse(changes.apply("fresh",true,version,next,change));
        when(proofs.verifiedAt(change,intent,PatientPhoneChanges.Possession.CURRENT))
            .thenReturn(java.time.Instant.now().minusSeconds(301),java.time.Instant.now());
        assertFalse(changes.apply("fresh",true,version,next,change));
        assertTrue(changes.apply("fresh",true,version,next,change));
        assertTrue(one.lookup(phone).isEmpty());
        assertFalse(changes.apply("fresh",true,null,phone,id));
        UUID latest=one.lookup(next).orElseThrow().version();
        gate.set(PhoneLoginCapability.OFF);
        assertTrue(changes.suspend("fresh",latest));
        assertTrue(two.lookup(next).isEmpty());
        assertFalse(one.enroll(other.actor(),other.family(),proof(other.actor(),other.family()),phone));
        assertFalse(one.enroll(actor,family,proof(actor,family),phone));
    }
    @Test void occupiedDestinationRollsBackAndRoleOrSessionLossDuringProofStopsWrite() {
        var session=new PatientPhoneChanges.Session(actor,family);
        var other=UUID.randomUUID();
        var otherFamily=UUID.randomUUID();
        account(other,otherFamily,"patient");
        assertTrue(one.enroll(other,otherFamily,proof(other,otherFamily),phone));
        var passwords=mock(org.springframework.security.crypto.password.PasswordEncoder.class);
        when(passwords.matches("fresh","fixture")).thenReturn(true);
        var ready=new PhoneLoginCapability(true,true,true,true,true,true,true);
        var proofs=mock(PatientPhoneChanges.Proofs.class);
        var changes=new PatientPhoneChanges(db,manager,one,passwords,()->session,()->ready,proofs);
        when(proofs.verifiedAt(any(),any(),any())).thenAnswer(call->java.time.Instant.now());
        String mine="+919000000009";
        assertTrue(changes.apply("fresh",true,null,mine,UUID.randomUUID()));
        var original=one.lookup(mine).orElseThrow();
        assertFalse(changes.apply("fresh",true,original.version(),phone,UUID.randomUUID()));
        assertEquals(original,two.lookup(mine).orElseThrow());
        assertEquals(other,two.lookup(phone).orElseThrow().userId());
        String next="+919000000008";
        when(proofs.verifiedAt(any(),any(),any())).thenAnswer(call->{
            db.update("update users set role='dentist' where id=?",actor);
            return java.time.Instant.now();
        });
        assertFalse(changes.apply("fresh",true,original.version(),next,UUID.randomUUID()));
        db.update("update users set role='patient' where id=?",actor);
        doAnswer(call->{
            db.update("update refresh_tokens set revoked_at=now() where family_id=?",family);
            return java.time.Instant.now();
        }).when(proofs).verifiedAt(any(),any(),any());
        assertFalse(changes.apply("fresh",true,original.version(),next,UUID.randomUUID()));
        assertTrue(two.lookup(next).isEmpty());
        assertEquals(original,two.lookup(mine).orElseThrow());
    }

    @Test void dispatchRetriesOncePerLeaseAndRejectsStaleJobs() {
        assertTrue(one.enroll(actor,family,proof(actor,family),phone));
        var enabled=new PhoneLoginCapability(true,true,true,true,true,true,true);
        var gate=new java.util.concurrent.atomic.AtomicReference<>(enabled);
        var audit=new java.util.ArrayList<FixtureDispatch.Result>();
        var sent=new java.util.ArrayList<UUID>();
        var queue=new FixtureDispatch(db,gate::get,job->{
            sent.add(job);
            return sent.size()==1 ? FixtureDispatch.Result.RETRY : FixtureDispatch.Result.ACCEPTED;
        },audit::add);
        var unknown=UUID.randomUUID();
        queue.enqueue(unknown);
        queue.run(unknown);
        assertTrue(sent.isEmpty());
        var job=UUID.randomUUID();
        var binding=one.reserve(phone,job,clientId).orElseThrow();
        queue.enqueue(job);
        queue.run(job);
        queue.enqueue(job);
        queue.run(job);
        assertEquals(1,sent.size());
        assertTrue(two.claim(phone,job,clientId,attempt).isEmpty());
        db.update("update fixture_dispatch set available_at=now() where job=?",job);
        queue.run(job);
        queue.run(job);
        assertEquals(java.util.List.of(job,job),sent);
        assertTrue(two.claim(phone,job,clientId,attempt).isPresent());
        for (String reason:java.util.List.of("expiry","disabled","suspended")) {
            var stale=UUID.randomUUID();
            one.reserve(phone,stale,clientId).orElseThrow();
            queue.enqueue(stale);
            if (reason.equals("expiry")) db.update("update fixture_dispatch set deadline=now() where job=?",stale);
            if (reason.equals("disabled")) gate.set(PhoneLoginCapability.OFF);
            if (reason.equals("suspended")) assertTrue(two.quarantine(actor,family,binding.version()));
            queue.run(stale);
            gate.set(enabled);
            queue.run(stale);
            assertTrue(one.claim(phone,stale,clientId,attempt).isEmpty());
        }
        assertEquals(2,sent.size());
        assertEquals("[DROPPED, RETRY, ACCEPTED, DROPPED, DROPPED, DROPPED]",audit.toString());
    }

    @Test void lateAcceptanceAndProviderExceptionsNeverUnlockOrLeak() {
        assertTrue(one.enroll(actor,family,proof(actor,family),phone));
        var ready=new PhoneLoginCapability(true,true,true,true,true,true,true);
        var audit=new java.util.ArrayList<FixtureDispatch.Result>();
        var queue=new FixtureDispatch(db,()->ready,job->{
            if (audit.isEmpty()) throw new IllegalStateException("sensitive provider response");
            two.quarantine(actor,family,two.lookup(phone).orElseThrow().version());
            return FixtureDispatch.Result.ACCEPTED;
        },audit::add);
        for (int i=0;i<2;i++) {
            var job=UUID.randomUUID();
            one.reserve(phone,job,clientId).orElseThrow();
            queue.enqueue(job);
            queue.run(job);
            assertTrue(one.claim(phone,job,clientId,attempt).isEmpty());
        }
        assertEquals("[FAILED, DROPPED]",audit.toString());
    }

    @Test void concurrentDeliveryUsesOneLeaseAndStopsAfterThreeAttempts() throws Exception {
        assertTrue(one.enroll(actor,family,proof(actor,family),phone));
        var ready=new PhoneLoginCapability(true,true,true,true,true,true,true);
        var calls=new java.util.concurrent.atomic.AtomicInteger();
        var events=new java.util.concurrent.ConcurrentLinkedQueue<FixtureDispatch.Result>();
        var queue=new FixtureDispatch(db,()->ready,job->{
            calls.incrementAndGet();
            return FixtureDispatch.Result.RETRY;
        },events::add);
        var job=UUID.randomUUID();
        one.reserve(phone,job,clientId).orElseThrow();
        queue.enqueue(job);
        try (var workers=Executors.newFixedThreadPool(2)) {
            var start=new CyclicBarrier(2);
            java.util.concurrent.Callable<Void> claim=()->{
                start.await(5,TimeUnit.SECONDS);
                queue.run(job);
                return null;
            };
            var a=workers.submit(claim);
            var b=workers.submit(claim);
            a.get(10,TimeUnit.SECONDS);
            b.get(10,TimeUnit.SECONDS);
        }
        assertEquals(1,calls.get());
        for (int i=0;i<4;i++) {
            db.update("update fixture_dispatch set available_at=now() where job=?",job);
            queue.run(job);
        }
        assertEquals(3,calls.get());
        assertEquals("[RETRY, RETRY, FAILED]",events.toString());
        assertTrue(two.claim(phone,job,clientId,attempt).isEmpty());
    }

    @Test void registrationRequiresFreshIndependentProofAndConsent() {
        var provider = mock(FixtureRegistration.Provider.class);
        var ready = new java.util.concurrent.atomic.AtomicBoolean(false);
        var signup = new FixtureRegistration(db,manager,one,provider,ready::get);
        var receipt = UUID.randomUUID();
        String destination = "+919000000009";
        assertFalse(signup.complete(clientId,receipt,destination,"patient-v1"));
        ready.set(true);
        assertFalse(signup.complete(clientId,receipt,destination,null));
        verifyNoInteractions(provider);
        when(provider.registrationVerifiedAt(receipt,clientId,destination))
            .thenReturn(java.time.Instant.now().minusSeconds(301),java.time.Instant.now().plusSeconds(60))
            .thenAnswer(invocation -> { ready.set(false); return java.time.Instant.now(); });
        assertFalse(signup.complete(UUID.randomUUID(),receipt,destination,"patient-v1"));
        assertFalse(signup.complete(clientId,receipt,destination,"patient-v1"));
        assertFalse(signup.complete(clientId,receipt,destination,"patient-v1"));
        assertFalse(signup.complete(clientId,receipt,destination,"patient-v1"));
        assertEquals(1,db.queryForObject("select count(*) from users",Integer.class));
        assertTrue(one.lookup(destination).isEmpty());
    }

    @Test void registrationCannotClaimExistingContactStaffOrQuarantinedBinding() {
        var provider = mock(FixtureRegistration.Provider.class);
        when(provider.registrationVerifiedAt(any(),any(),any())).thenReturn(java.time.Instant.now());
        var signup = new FixtureRegistration(db,manager,one,provider,()->true);
        assertFalse(signup.complete(clientId,UUID.randomUUID(),phone,"patient-v1"));
        assertTrue(one.enroll(actor,family,proof(actor,family),phone));
        var binding=one.lookup(phone).orElseThrow();
        db.update("update users set phone_e164=null where id=?",actor);
        db.update("update phone_login_binding set revoked_at=now()");
        assertFalse(signup.complete(clientId,UUID.randomUUID(),phone,"patient-v1"));
        db.update("update users set role='platform_admin', phone_e164='+919000000009'");
        assertFalse(signup.complete(clientId,UUID.randomUUID(),"9000000009","patient-v1"));
        assertEquals(binding.version(),db.queryForObject("select version from phone_login_binding",UUID.class));
        assertEquals(1,db.queryForObject("select count(*) from users where password_hash='fixture'",Integer.class));
        assertEquals(0,db.queryForObject("select count(*) from fixture_registration",Integer.class));
    }

    @Test void concurrentRegistrationCreatesOnlyOneNewPatientAndNoSession() throws Exception {
        var provider = mock(FixtureRegistration.Provider.class);
        var receipt = UUID.randomUUID();
        var barrier = new CyclicBarrier(2);
        when(provider.registrationVerifiedAt(any(),any(),any())).thenAnswer(invocation -> {
            barrier.await(5,TimeUnit.SECONDS);
            return java.time.Instant.now();
        });
        var signup = new FixtureRegistration(db,manager,one,provider,()->true);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var a=pool.submit(()->signup.complete(clientId,receipt,"9000000009","patient-v1"));
            var b=pool.submit(()->signup.complete(clientId,UUID.randomUUID(),"9000000009","patient-v1"));
            assertNotEquals(a.get(10,TimeUnit.SECONDS),b.get(10,TimeUnit.SECONDS));
        }
        var used=db.queryForObject("select receipt from fixture_registration",UUID.class);
        doReturn(java.time.Instant.now()).when(provider).registrationVerifiedAt(any(),any(),any());
        assertFalse(signup.complete(clientId,used,"9000000008","patient-v1"));
        assertEquals(1,db.queryForObject("select count(*) from users where role='patient' and clinic_id is null and password_hash is null and phone_verified",Integer.class));
        assertEquals(2,db.queryForObject("select count(*) from users",Integer.class));
        assertEquals(1,db.queryForObject("select count(*) from refresh_tokens",Integer.class));
        assertTrue(one.reserve("9000000009",UUID.randomUUID(),clientId).isEmpty());
    }

    @Test void registrationTransportIsNeutralAndNeverSignsIn() {
        var provider = mock(FixtureRegistration.Provider.class);
        var enabled = new java.util.concurrent.atomic.AtomicBoolean(false);
        var signup = new FixtureRegistration(db,manager,one,provider,enabled::get);
        var consent = "patient-v1";
        assertNull(signup.start(clientId,phone,consent));
        enabled.set(true);
        assertNull(signup.start(clientId,phone,null));
        verifyNoInteractions(provider);
        for (String number : java.util.List.of(phone,"+919000000009")) {
            var start = signup.start(clientId,number,consent);
            assertEquals(300,start.expiresInSeconds());
            assertEquals(60,start.resendAfterSeconds());
            assertNull(signup.start(clientId,number,consent));
            var id = start.challengeId();
            var receipt = UUID.randomUUID();
            when(provider.verifyRegistration(id,clientId,number,"123456")).thenReturn(receipt);
            when(provider.registrationVerifiedAt(receipt,clientId,number)).thenReturn(java.time.Instant.now());
            assertFalse(signup.verify(UUID.randomUUID(),id,number,"123456",consent));
            assertFalse(signup.verify(clientId,id,number,"123456",null));
            enabled.set(false);
            assertFalse(signup.verify(clientId,id,number,"123456",consent));
            enabled.set(true);
            assertTrue(signup.verify(clientId,id,number,"123456",consent));
            assertFalse(signup.verify(clientId,id,number,"123456",consent));
        }
        assertTrue(one.lookup(phone).isEmpty());
        assertEquals(1,db.queryForObject("select count(*) from fixture_registration",Integer.class));
        assertEquals(1,db.queryForObject("select count(*) from refresh_tokens",Integer.class));
    }

    @Test void registrationStopsAfterFiveFailuresAndExpiry() {
        var provider = mock(FixtureRegistration.Provider.class);
        var signup = new FixtureRegistration(db,manager,one,provider,()->true);
        var id = signup.start(clientId,phone,"patient-v1").challengeId();
        for (int i=0;i<6;i++) assertFalse(signup.verify(clientId,id,phone,"111111","patient-v1"));
        var next = signup.start(clientId,"9000000009","patient-v1").challengeId();
        db.execute("update fixture_registration_challenge set expires_at=now()");
        assertFalse(signup.verify(clientId,next,"9000000009","111111","patient-v1"));
        verify(provider,times(5)).verifyRegistration(any(),any(),any(),any());
        assertEquals(0,db.queryForObject("select count(*) from fixture_registration",Integer.class));
    }
    @Test void widgetStagingRequiresIsolatedProfileApprovalAndServerSecrets() {
        var spring = new org.springframework.mock.env.MockEnvironment();
        var ready = new PhoneLoginCapability(true,true,true,true,true,true,true);
        var env = new java.util.HashMap<String,String>();
        env.put("MDP_PATIENT_OTP_ENABLED","true");
        env.put("MSG91_WIDGET_ID","mock");
        env.put("MSG91_AUTHKEY","fixture");
        assertTrue(Msg91Staging.provider(spring,ready,env::get).isEmpty());
        spring.setActiveProfiles("otp-staging","prod");
        assertTrue(Msg91Staging.provider(spring,ready,env::get).isEmpty());
        spring.setActiveProfiles("otp-staging");
        assertTrue(Msg91Staging.provider(spring,PhoneLoginCapability.OFF,env::get).isEmpty());
        for (String name : java.util.List.copyOf(env.keySet())) {
            String saved = env.remove(name);
            assertTrue(Msg91Staging.provider(spring,ready,env::get).isEmpty());
            env.put(name," ");
            assertTrue(Msg91Staging.provider(spring,ready,env::get).isEmpty());
            env.put(name,saved);
        }
        assertTrue(Msg91Staging.provider(spring,ready,env::get).isPresent());
    }

    @Test void widgetRetriesBoundToOriginalChallengeAcrossWorkers() {
        assertTrue(one.enroll(actor,family,proof(actor,family),phone));
        var id = UUID.randomUUID();
        assertTrue(one.reserve(phone,id,clientId).isPresent());
        one.attachProvider(id,"initial");
        assertTrue(two.beginRetry(phone,id,UUID.randomUUID()).isEmpty());
        assertEquals("initial",two.beginRetry(phone,id,clientId).orElseThrow());
        assertTrue(one.beginRetry(phone,id,clientId).isEmpty());
        two.attachProvider(id,"next");
        assertEquals("next",one.beginRetry(phone,id,clientId).orElseThrow());
        one.attachProvider(id,"last");
        assertTrue(two.beginRetry(phone,id,clientId).isEmpty());
        var fresh = UUID.randomUUID();
        assertTrue(two.reserve(phone,fresh,clientId).isPresent());
        two.attachProvider(fresh,"new");
        assertEquals("new",one.beginRetry(phone,fresh,clientId).orElseThrow());
        one.attachProvider(fresh,"newer");
        db.execute("update phone_login_binding set valid_until=clock_timestamp()-interval '1 second'");
        assertTrue(two.beginRetry(phone,fresh,clientId).isEmpty());
        assertTrue(one.claim(phone,fresh,clientId,UUID.randomUUID()).isEmpty());
    }

    @Test void widgetMvcBindsProviderProofToExistingPatientAndSpringSession() throws Exception {
        runWidget(false);
    }

    @Test
    @org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable(named="MDP_APK_ASSETS", matches=".+")
    void widgetPackagedPatientLogin() throws Exception {
        runWidget(true);
    }

    private void runWidget(boolean browser) throws Exception {
        assertTrue(one.enroll(actor,family,proof(actor,family),phone));
        var json=new ObjectMapper();
        var provider=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        var calls=new java.util.concurrent.CopyOnWriteArrayList<String>();
        var identity=new java.util.concurrent.atomic.AtomicReference<>("919000000001");
        var mode=new java.util.concurrent.atomic.AtomicReference<>("success");
        provider.createContext("/api/v5/widget/", exchange -> {
            String op=exchange.getRequestURI().getPath().substring("/api/v5/widget/".length());
            calls.add(op);
            try (exchange) {
                var body=json.readTree(exchange.getRequestBody());
                var expected=switch(op) {
                    case "sendOtp" -> java.util.Map.of("widgetId","mock","identifier","919000000000");
                    case "retryOtp" -> java.util.Map.of("widgetId","mock","reqId","first");
                    case "verifyOtp" -> java.util.Map.of("widgetId","mock","reqId",browser ? "first" : "second","otp","123456");
                    case "verifyAccessToken" -> java.util.Map.of("access-token","fixture.payload.signature");
                    default -> throw new AssertionError();
                };
                if (!"POST".equals(exchange.getRequestMethod()) || !"fixture".equals(exchange.getRequestHeaders().getFirst("authkey"))
                        || !body.equals(json.valueToTree(expected))) {
                    exchange.sendResponseHeaders(400,-1);
                    return;
                }
                String message=switch(op) {
                    case "sendOtp" -> "first";
                    case "retryOtp" -> "second";
                    case "verifyOtp" -> "fixture.payload.signature";
                    default -> identity.get();
                };
                var bytes=json.writeValueAsBytes(java.util.Map.of("type",mode.get(),"message",message));
                exchange.sendResponseHeaders(200,bytes.length);
                exchange.getResponseBody().write(bytes);
            }
        });
        provider.start();
        try {
            var key=KeyGenerator.getInstance("HmacSHA256").generateKey();
            var tokens=new TokenService(NimbusJwtEncoder.withSecretKey(key).algorithm(MacAlgorithm.HS256).build(),
                "isolated",Duration.ofMinutes(5),Duration.ofDays(1));
            var sessions=new ClinicLoginService(null,new RefreshTokenRepository(db),null,tokens);
            var widget=new Msg91Widget("mock","fixture",URI.create("http://127.0.0.1:"+provider.getAddress().getPort()+"/api/v5/widget/"));
            var ready=new PhoneLoginCapability(true,true,true,true,true,true,true);
            var gate=new java.util.concurrent.atomic.AtomicReference<>(ready);
            var tasks=new java.util.ArrayDeque<Runnable>();
            var login=new Msg91PatientLogin(widget,one,sessions,gate::get,tasks::add);
            var mvc=MockMvcBuilders.standaloneSetup(new LocalWidgetController(login,new AuthController(sessions,null,null,true))).build();
            var client=new MockHttpSession();
            String url="/api/auth/phone-login/";
            if (browser) {
                identity.set("919000000000");
                var child=new ProcessBuilder("node","../scripts/android-widget-bridge.mjs",System.getenv("MDP_APK_ASSETS"))
                    .redirectError(ProcessBuilder.Redirect.INHERIT).start();
                try {
                    var input=child.inputReader();
                    var output=child.outputWriter();
                    for (String op:java.util.List.of("start","verify")) {
                        String line=input.readLine();
                        assertNotNull(line);
                        var payload=json.readTree(line);
                        assertEquals(url+op,payload.path("path").asString());
                        var result=mvc.perform(post(url+op).session(client).contentType("application/json")
                            .content(json.writeValueAsBytes(payload.path("body")))).andReturn().getResponse();
                        assertEquals(op.equals("start") ? 202 : 200,result.getStatus());
                        if (op.equals("start")) tasks.remove().run();
                        output.write(json.writeValueAsString(java.util.Map.of("status",result.getStatus(),
                            "body",json.readTree(result.getContentAsByteArray())))+"\n");
                        output.flush();
                    }
                    assertTrue(child.waitFor(25,java.util.concurrent.TimeUnit.SECONDS));
                    assertEquals(0,child.exitValue());
                    assertEquals(java.util.List.of("sendOtp","verifyOtp","verifyAccessToken"),calls);
                } finally { child.destroyForcibly(); }
                return;
            }
            var response=mvc.perform(post(url+"start").session(client).contentType("application/json")
                .content(json.writeValueAsBytes(java.util.Map.of("phone",phone)))).andReturn().getResponse();
            assertEquals(202,response.getStatus());
            assertTrue(calls.isEmpty());
            UUID id=UUID.fromString(json.readTree(response.getContentAsByteArray()).path("challengeId").asString());
            tasks.remove().run();
            var retry=json.writeValueAsBytes(java.util.Map.of("phone",phone,"challengeId",id));
            for(int i=0;i<2;i++){
                if(i==1) db.execute("update phone_login_event set spent_at=spent_at-interval '61 seconds'");
                assertEquals(202,mvc.perform(post(url+"retry").session(client).contentType("application/json")
                    .content(retry)).andReturn().getResponse().getStatus());
                assertEquals(i,tasks.size());
            }
            tasks.remove().run();
            assertEquals(java.util.List.of("sendOtp","retryOtp"),calls);
            byte[] payload=json.writeValueAsBytes(java.util.Map.of("phone",phone,"challengeId",id,"code","123456"));
            var wrong=new MockHttpSession();
            wrong.setAttribute("widget-client",UUID.randomUUID());
            assertEquals(400,mvc.perform(post(url+"verify").session(wrong).contentType("application/json")
                .content(payload)).andReturn().getResponse().getStatus());
            assertEquals(2,calls.size());
            UUID owner=(UUID)client.getAttribute("widget-client");
            gate.set(PhoneLoginCapability.OFF);
            assertThrows(AuthException.class,()->login.verify(owner,id,phone,"123456","fixture"));
            gate.set(ready);
            mode.set("error");
            assertThrows(AuthException.class,()->login.verify(owner,id,phone,"123456","fixture"));
            mode.set("success");
            assertThrows(AuthException.class,()->login.verify(owner,id,phone,"123456","fixture"));
            identity.set("919000000000");
            var verified=mvc.perform(post(url+"verify").session(client).contentType("application/json")
                .content(payload)).andReturn().getResponse();
            assertEquals(200,verified.getStatus());
            String cookie=verified.getHeader("Set-Cookie");
            assertTrue(cookie.contains("Secure") && cookie.contains("HttpOnly") && cookie.contains("SameSite=Strict"));
            String token=json.readTree(verified.getContentAsByteArray()).path("accessToken").asString();
            var jwt=NimbusJwtDecoder.withSecretKey(key).macAlgorithm(MacAlgorithm.HS256).build().decode(token);
            assertEquals(actor.toString(),jwt.getSubject());
            assertEquals("patient",jwt.getClaimAsString("role"));
            assertEquals(1,db.queryForObject("select count(*) from refresh_tokens where token_hash is not null",Integer.class));
            assertThrows(AuthException.class,()->login.verify(owner,id,phone,"123456","fixture"));
            assertFalse(two.burnProviderProof(java.security.MessageDigest.getInstance("SHA-256")
                .digest("fixture.payload.signature".getBytes(java.nio.charset.StandardCharsets.US_ASCII))));
            var unknown=login.request(clientId,"9000000001",null);
            assertEquals(300,unknown.expiresInSeconds());
            int count=calls.size();
            tasks.remove().run();
            assertEquals(count,calls.size());
            assertThrows(AuthException.class,()->new Msg91Widget("",""));
        } finally { provider.stop(0); }
    }
}
