package com.mydentalplatform.appointment;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.nio.file.*;
import java.util.UUID;
import java.util.EnumSet;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.dao.DataIntegrityViolationException;
import static org.junit.jupiter.api.Assertions.*;

/** Explicit drill only. No Spring application, external datasource, user-supplied dump or network integration. */
class IsolatedRestoreIT {
    @TempDir Path root;

    private EmbeddedPostgres start(Path dir) throws Exception {
        return EmbeddedPostgres.builder().setPort(0).setDataDirectory(dir).setCleanDataDirectory(false)
            .setServerConfig("log_min_messages","fatal").setServerConfig("log_min_error_statement","panic")
            .setServerConfig("listen_addresses","localhost").setServerConfig("fsync","on")
            .setServerConfig("search_path","dental,public,extensions").start();
    }

    private JdbcTemplate local(EmbeddedPostgres pg, Path dir) throws Exception {
        var db = new JdbcTemplate(pg.getPostgresDatabase());
        assertTrue(db.queryForObject("select inet_server_addr() in ('127.0.0.1'::inet,'::1'::inet)", Boolean.class));
        if (!Files.isDirectory(dir) || !dir.toRealPath().equals(Path.of(db.queryForObject("show data_directory",String.class)).toRealPath()))
            throw new IllegalStateException("Unexpected drill directory");
        return db;
    }

    private void copyClosed(Path from, Path to) throws Exception {
        assertFalse(Files.exists(from.resolve("postmaster.pid")));
        assertFalse(Files.exists(to));
        try (var files = Files.walk(from)) {
            for (Path file : files.toList()) {
                assertFalse(Files.isSymbolicLink(file));
                Files.copy(file,to.resolve(from.relativize(file)));
            }
        }
    }

    private int count(JdbcTemplate db, String query) {
        return db.queryForObject("select count(*) from " + query,Integer.class);
    }

    private enum Block { OPERATOR_REVIEW, HISTORY_MISSING, IDENTITY, SMS, BOOKINGS, BILLING, ACCESS }
    private record Evidence(int attempts, int confirmed, int cancelled, int payments, long paise, int disabled) {}

    // Synthetic discrepancy detectors only. Matching aggregates can never authorize cutover.
    private Evidence evidence(JdbcTemplate db) {
        return new Evidence(count(db,"patient_sms_attempt where spent_at > now()-interval '30 days'"),
            count(db,"appointments where status='confirmed'"),count(db,"appointments where status='cancelled'"),
            count(db,"billing_payments"),db.queryForObject("select coalesce(sum(amount_paise),0) from billing_payments",Long.class),
            count(db,"users where not enabled"));
    }

    private int exposed(JdbcTemplate db) {
        return count(db,"refresh_tokens where revoked_at is null")
            + count(db,"account_recovery_codes where consumed_at is null")
            + count(db,"auth_challenges where consumed_at is null")
            + count(db,"appointment_claim_challenges where consumed_at is null")
            + count(db,"booking_mobile_verifications where consumed_at is null")
            + count(db,"patient_mobile_challenge where not consumed");
    }

    private EnumSet<Block> inspect(JdbcTemplate db, Evidence history) {
        var blocks = EnumSet.of(Block.OPERATOR_REVIEW);
        if (exposed(db)>0) blocks.add(Block.ACCESS);
        if (history==null) {
            blocks.add(Block.HISTORY_MISSING);
            blocks.addAll(EnumSet.of(Block.IDENTITY,Block.SMS,Block.BOOKINGS,Block.BILLING));
            return blocks;
        }
        var now = evidence(db);
        if (history.attempts()!=now.attempts() || now.attempts()>=30) blocks.add(Block.SMS);
        if (history.disabled()!=now.disabled()) blocks.add(Block.IDENTITY);
        if (history.confirmed()!=now.confirmed() || history.cancelled()!=now.cancelled()) blocks.add(Block.BOOKINGS);
        if (history.payments()!=now.payments() || history.paise()!=now.paise()) blocks.add(Block.BILLING);
        return blocks;
    }

    private void quarantine(EmbeddedPostgres pg, boolean dryRun) throws Exception {
        var db = local(pg,root.resolve("target"));
        var tx = new TransactionTemplate(new DataSourceTransactionManager(db.getDataSource()));
        tx.executeWithoutResult(status -> {
            var before = evidence(db);
            db.execute("""
                update refresh_tokens set revoked_at=now() where revoked_at is null;
                update account_recovery_codes set consumed_at=now() where consumed_at is null;
                update patient_mobile_challenge set consumed=true where not consumed;
                update auth_challenges set consumed_at=now() where consumed_at is null;
                update appointment_claim_challenges set consumed_at=now() where consumed_at is null;
                update booking_mobile_verifications set consumed_at=now() where consumed_at is null
                """);
            assertEquals(0,exposed(db));
            assertEquals(before,evidence(db));
            if (dryRun) status.setRollbackOnly();
        });
    }

    @Test void restoreOlderSnapshotWithPostSnapshotRevocationsAndSpending() throws Exception {
        assertEquals("synthetic-only",System.getenv("MDP_RESTORE_DRILL"),"Explicit isolated drill required");
        Evidence history;
        var source = root.resolve("source");
        var snapshot = root.resolve("snapshot");
        var target = root.resolve("target");
        var clinic = UUID.randomUUID();
        var patient = UUID.randomUUID();
        try (var pg = start(source)) {
            var db = local(pg,source);
            assertEquals(17,db.queryForObject("select current_setting('server_version_num')::int / 10000",Integer.class));
            System.out.println("Isolated PostgreSQL " + db.queryForObject("show server_version",String.class));
            db.execute("create role anon nologin; create role authenticated nologin; create role service_role nologin");
            Flyway.configure().dataSource(db.getDataSource()).schemas("dental").target("33").load().migrate();
            db.update("insert into clinics(id,name) values (?,'Fixture')",clinic);
            db.update("insert into users(id,role,phone_e164) values (?,'patient','+919000000000')",patient);
            db.update("insert into users(role,email,clinic_id) values ('clinic_admin','staff@example.invalid',?)",clinic);
            db.update("""
                insert into appointments(clinic_id,patient_id,booking_ref,patient_name,phone_e164,service,
                    appointment_date,appointment_time,status,source)
                values (?,?,'BK-DR000001','Fixture','+919000000000','Exam',current_date+3,'10:00','confirmed','clinic_website')
                """,clinic,patient);
            db.update("insert into refresh_tokens(user_id,token_hash,expires_at) values (?,repeat('a',64),now()+interval '1 hour')",patient);
            db.update("insert into account_recovery_codes(user_id,code_hash) values (?,repeat('b',64))",patient);
            db.update("""
                insert into patient_mobile(phone_key,user_id,binding,registered,display_name,consent_version)
                values ('fixture',?,gen_random_uuid(),true,'Fixture','test')
                """,patient);
            db.execute("""
                insert into billing_payments(clinic_id,provider,payment_reference,amount_paise,paid_at)
                    select id,'fixture','before',100,now() from clinics;
                insert into auth_challenges(purpose,destination,secret_hash,expires_at)
                    values ('password_reset','fixture','fixture',now()+interval '5 minutes');
                insert into booking_mobile_verifications values ('fixture','fixture',now()+interval '5 minutes',null);
                insert into appointment_claim_challenges(id,appointment_id,user_id,secret_hash,expires_at)
                    select gen_random_uuid(),id,patient_id,'fixture',now()+interval '5 minutes' from appointments;
                insert into patient_mobile_challenge(phone_key,challenge,client_key,purpose)
                values ('fixture',gen_random_uuid(),'device','login');
                insert into patient_sms_attempt(challenge,phone_key,source_key)
                select gen_random_uuid(),'fixture','local' from generate_series(1,29)
                """);
        }
        long begin = System.nanoTime();
        copyClosed(source,snapshot);
        long copied = System.nanoTime();
        String window = "patient_sms_attempt where spent_at > now()-interval '30 days'";
        try (var pg = start(source)) {
            var db = local(pg,source);
            db.execute("""
                update appointments set status='cancelled';
                update users set enabled=false where role='clinic_admin';
                insert into billing_payments(clinic_id,provider,payment_reference,amount_paise,paid_at)
                    select id,'fixture','after',200,now() from clinics;
                update auth_challenges set consumed_at=now();
                update booking_mobile_verifications set consumed_at=now();
                update appointment_claim_challenges set consumed_at=now();
                update refresh_tokens set revoked_at=now();
                update account_recovery_codes set consumed_at=now();
                update patient_mobile_challenge set consumed=true;
                insert into patient_sms_attempt(challenge,phone_key,source_key) values(gen_random_uuid(),'fixture','local')
                """);
            history = evidence(db);
            assertEquals(new Evidence(30,0,1,2,300,1),history);
            assertEquals(0,exposed(db));
            assertThrows(IllegalStateException.class,()->quarantine(pg,false));
            assertEquals(30,count(db,window));
            assertEquals(0,count(db,"refresh_tokens where revoked_at is null"));
            assertEquals(0,count(db,"account_recovery_codes where consumed_at is null"));
        }
        long restore = System.nanoTime();
        copyClosed(snapshot,target);
        try (var pg = start(target)) {
            var db = local(pg,target);
            var flyway = Flyway.configure().dataSource(db.getDataSource()).schemas("dental").load();
            assertEquals("33",flyway.info().current().getVersion().toString());
            assertEquals(1,flyway.migrate().migrationsExecuted);
            flyway.validate();
            assertEquals("34",flyway.info().current().getVersion().toString());
            assertEquals(0,flyway.migrate().migrationsExecuted);
            assertEquals(1,count(db,"appointments a join clinics c on c.id=a.clinic_id join users u on u.id=a.patient_id join patient_mobile m on m.user_id=u.id where u.role='patient' and a.status='confirmed'"));
            assertEquals(1,count(db,"users where role='clinic_admin' and clinic_id is not null"));
            assertThrows(DataIntegrityViolationException.class,()->db.update("update users set clinic_id=? where role='patient'",clinic));
            assertThrows(DataIntegrityViolationException.class,()->db.update("update appointments set patient_id=?",UUID.randomUUID()));
            assertEquals(0,count(db,"""
                pg_class c cross join pg_roles r where c.relnamespace='dental'::regnamespace
                and c.relname in ('patient_mobile','patient_sms_attempt','booking_receipts','account_recovery_codes')
                and r.rolname in ('anon','authenticated','service_role')
                and (not c.relrowsecurity or has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE'))
                """));
            assertEquals(29,count(db,window));
            assertEquals(1,count(db,"refresh_tokens where revoked_at is null"));
            assertEquals(1,count(db,"account_recovery_codes where consumed_at is null"));
            assertEquals(1,count(db,"patient_mobile_challenge where not consumed"));
            assertEquals(new Evidence(29,1,0,1,100,0),evidence(db));
            assertEquals(EnumSet.allOf(Block.class),inspect(db,null));
            var expected = EnumSet.complementOf(EnumSet.of(Block.HISTORY_MISSING));
            assertEquals(expected,inspect(db,history));
            quarantine(pg,true);
            assertEquals(6,exposed(db));
            assertEquals(expected,inspect(db,history));
            quarantine(pg,false);
            quarantine(pg,false);
            expected.remove(Block.ACCESS);
            assertEquals(expected,inspect(db,history));
            assertEquals(new Evidence(29,1,0,1,100,0),evidence(db));
            assertEquals(EnumSet.of(Block.OPERATOR_REVIEW),inspect(db,evidence(db)));
            System.out.println("TRAFFIC BLOCKED " + inspect(db,history));
            System.out.printf("Synthetic cold copy %d ms, restore through checks %d ms%n",
                (copied-begin)/1000000,(System.nanoTime()-restore)/1000000);
        }
    }
}
