package com.mydentalplatform.appointment;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.nio.file.*;
import java.util.UUID;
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
            .setServerConfig("listen_addresses","localhost").setServerConfig("fsync","on")
            .setServerConfig("search_path","dental,public,extensions").start();
    }

    private JdbcTemplate local(EmbeddedPostgres pg, Path dir) throws Exception {
        var db = new JdbcTemplate(pg.getPostgresDatabase());
        assertTrue(db.queryForObject("select inet_server_addr() in ('127.0.0.1'::inet,'::1'::inet)", Boolean.class));
        assertEquals(dir.toRealPath(), Path.of(db.queryForObject("show data_directory",String.class)).toRealPath());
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

    @Test void restoreOlderSnapshotWithPostSnapshotRevocationsAndSpending() throws Exception {
        var source = root.resolve("source");
        var snapshot = root.resolve("snapshot");
        var target = root.resolve("target");
        var clinic = UUID.randomUUID();
        var patient = UUID.randomUUID();
        try (var pg = start(source)) {
            var db = local(pg,source);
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
                update refresh_tokens set revoked_at=now();
                update account_recovery_codes set consumed_at=now();
                update patient_mobile_challenge set consumed=true;
                insert into patient_sms_attempt(challenge,phone_key,source_key) values(gen_random_uuid(),'fixture','local')
                """);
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
            // Rehearse quarantine in this disposable target only. SMS remains disconnected.
            db.execute("""
                update refresh_tokens set revoked_at=now() where revoked_at is null;
                update account_recovery_codes set consumed_at=now() where consumed_at is null;
                update patient_mobile_challenge set consumed=true where not consumed
                """);
            assertEquals(0,count(db,"refresh_tokens where revoked_at is null"));
            assertEquals(0,count(db,"account_recovery_codes where consumed_at is null"));
            assertEquals(0,count(db,"patient_mobile_challenge where not consumed"));
            assertEquals(29,count(db,window));
            System.out.printf("Synthetic cold copy %d ms, restore through checks %d ms%n",
                (copied-begin)/1000000,(System.nanoTime()-restore)/1000000);
        }
    }
}
