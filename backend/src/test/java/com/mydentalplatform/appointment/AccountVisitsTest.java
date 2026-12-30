package com.mydentalplatform.appointment;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.util.*;
import java.util.function.Supplier;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.Jwt;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;

class AccountVisitsTest {
    private static final String OLD_LIST = """
        select booking_ref, phone_e164 from appointments where patient_id = ? order by appointment_date desc limit 100
        """;

    @Test void sessionIsOwnerScopedBoundedAndMatchesPatientProjection() throws Exception {
        try (var pg = EmbeddedPostgres.builder().setPort(0).setServerConfig("search_path","dental,public").start()) {
            var cfg = new HikariConfig();
            cfg.setDataSource(pg.getPostgresDatabase());
            cfg.setMaximumPoolSize(4);
            cfg.setMinimumIdle(1);
            try (var pool = new HikariDataSource(cfg)) {
                var db = new JdbcTemplate(pool);
                db.execute("create role anon nologin; create role authenticated nologin");
                Flyway.configure().dataSource(pool).schemas("dental").load().migrate();
                UUID patient = UUID.randomUUID(), other = UUID.randomUUID(), clinic = UUID.randomUUID();
                var jwt = Jwt.withTokenValue("fixture").header("alg","test").subject(patient.toString()).claim("role","patient").build();
                var service = new AppointmentService(db,new ObjectMapper());
                var controller = new PatientAccountController(db,service,null,null);
                db.update("insert into users(id,role,phone_e164) values (?,'patient','+919000000001'),(?,'patient','+919000000002')",patient,other);
                db.update("insert into clinics(id,name) values (?,'Fixture')",clinic);
                assertEquals(List.of(),service.accountVisits(patient));
                db.update("""
                    insert into appointments(clinic_id,patient_id,booking_ref,patient_name,phone_e164,service,
                        appointment_date,appointment_time,status,source,clinic_notes,amount_charged)
                    select ?,?,'OWN-'||i,'Fixture','+919000000001','Exam',current_date-i,'10:00','confirmed',
                        'clinic_website','private',500 from generate_series(1,8) i
                    """,clinic,patient);
                db.execute("""
                    insert into appointment_reviews(appointment_id,clinic_id,patient_id,rating,patient_alias)
                    select id,clinic_id,patient_id,5,'Fixture' from appointments where booking_ref='OWN-1'
                    """);
                Supplier<List<Map<String,Object>>> old = () -> db.queryForList(OLD_LIST,patient).stream()
                    .map(r -> service.lookupAny((String)r.get("booking_ref"),(String)r.get("phone_e164"))).toList();
                Supplier<Object> current = () -> controller.session(jwt).get("appointments");
                assertEquals(old.get(),current.get());
                var first = service.accountVisits(patient).getFirst();
                assertNotNull(first.get("review"));
                assertFalse(first.containsKey("clinicNotes") || first.containsKey("amountCharged"));
                if (Boolean.getBoolean("visits.measure")) {
                    System.out.println("PostgreSQL "+db.queryForObject("show server_version",String.class));
                    for (int size : new int[]{2000,30000}) {
                        int before = db.queryForObject("select count(*) from appointments",Integer.class);
                        db.update("""
                            insert into appointments(clinic_id,booking_ref,patient_name,phone_e164,service,
                                appointment_date,appointment_time,status,source)
                            select ?,'OTHER-'||i,'Fixture','+919000000002','Exam',current_date-i%365,
                                '11:00','completed','clinic_website' from generate_series(?,?) i
                            """,clinic,before+1,size);
                        db.execute("analyze appointments; analyze clinics; analyze appointment_reviews");
                        assertEquals(old.get(),current.get());
                        measure(size,old,current);
                        explain(db,OLD_LIST,patient);
                        explain(db,AppointmentService.REFERENCE_LOOKUP,"OWN-1","9000000001");
                        explain(db,AppointmentService.ACCOUNT_VISITS,patient);
                    }
                }
                // Booking references are unique within a clinic only. Never expand by phone.
                db.execute("""
                    insert into clinics(name) values ('Other');
                    """);
                db.update("""
                    insert into appointments(clinic_id,patient_id,booking_ref,patient_name,phone_e164,service,
                        appointment_date,appointment_time,status,source)
                    select id,?,'OWN-1','Other','+919000000001','Exam',current_date,'11:00','confirmed','clinic_website'
                    from clinics where name='Other'
                    """,other);
                assertEquals(8,service.accountVisits(patient).size());
                assertEquals("Other",service.accountVisits(other).getFirst().get("patientName"));
                db.update("""
                    insert into appointments(clinic_id,patient_id,booking_ref,patient_name,phone_e164,service,
                        appointment_date,appointment_time,status,source)
                    select ?,?,'HISTORY-'||i,'Fixture','+919000000001','Exam',current_date-i,'12:00','completed',
                        'clinic_website' from generate_series(1,110) i
                    """,clinic,patient);
                var results = service.accountVisits(patient);
                assertEquals(100,results.size());
                assertEquals("HISTORY-1",results.getFirst().get("bookingRef"));
                assertEquals("OWN-1",results.get(1).get("bookingRef"));
                assertEquals("HISTORY-92",results.getLast().get("bookingRef"));
            }
        }
    }

    private void measure(int size, Supplier<?> old, Supplier<?> current) {
        long[][] samples = new long[2][30];
        for (int i=-5;i<30;i++) {
            for (int j=0;j<2;j++) {
                int path = (i+j)&1;
                long start = System.nanoTime();
                (path==0 ? old : current).get();
                if (i>=0) samples[path][i] = System.nanoTime()-start;
            }
        }
        for (int path=0;path<2;path++) {
            Arrays.sort(samples[path]);
            System.out.printf("VISITS %d %s p50 %.3f p95 %.3f ms%n",size,path==0?"before":"after",
                samples[path][14]/1e6,samples[path][28]/1e6);
        }
    }

    private void explain(JdbcTemplate db, String sql, Object... args) {
        db.queryForList("explain (analyze,buffers,timing off) "+sql,String.class,args).stream()
            .filter(line -> line.contains(" on appointments ") || line.contains("Rows Removed by Filter") ||
                line.startsWith("  Buffers:") || line.startsWith("Execution Time"))
            .forEach(line -> System.out.println("PLAN "+line));
    }
}
