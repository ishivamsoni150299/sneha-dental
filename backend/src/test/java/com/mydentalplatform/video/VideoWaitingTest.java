package com.mydentalplatform.video;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.junit.jupiter.api.Assertions.*;

class VideoWaitingTest {
    @Test void onlyCurrentAssignedCallsRingAndOldConnectionsCannotClearRejoins() throws Exception {
        try (var pg = EmbeddedPostgres.builder().setPort(0).start()) {
            var db = new JdbcTemplate(pg.getPostgresDatabase());
            db.execute("""
                create table appointments(id uuid primary key, provider_id uuid, doctor_id uuid, clinic_id uuid,
                    appointment_date date, appointment_time time, consultation_mode text, status text, booking_ref text, phone_e164 text, patient_id uuid);
                create table providers(id uuid, legacy_doctor_id uuid, active boolean, user_id uuid);
                """);
            db.execute(Files.readString(Path.of("src/main/resources/db/migration/V31__video_waiting.sql")));
            UUID id = UUID.randomUUID(), dentist = UUID.randomUUID(), clinic = UUID.randomUUID();
            UUID first = UUID.randomUUID(), next = UUID.randomUUID();
            db.update("insert into providers values (?, null, true, ?)", dentist, dentist);
            db.update("""
                insert into appointments select ?, ?, null, ?, t::date, t::time, 'video', 'confirmed', 'TEST', '9999999999', ?
                from (select now() at time zone 'Asia/Kolkata' t) s
                """, id, dentist, clinic, first);
            var patient = org.springframework.security.oauth2.jwt.Jwt.withTokenValue("fixture").header("alg","test")
                .subject(first.toString()).claim("role","patient").build();
            var service = new VideoConsultationService(db, null);
            service.setWaiting(id, "TEST", "9999999999", first, true, patient);
            assertEquals(id, service.waitingFor(null, dentist).getFirst().appointmentId());
            assertEquals(id, service.waitingFor(clinic, null).getFirst().appointmentId());
            assertTrue(service.waitingFor(UUID.randomUUID(), null).isEmpty());
            assertTrue(service.waitingFor(null, UUID.randomUUID()).isEmpty());
            service.setWaiting(id, "TEST", "9999999999", next, true, patient);
            service.setWaiting(id, "TEST", "9999999999", first, false, patient);
            assertEquals(next, service.waitingFor(null, dentist).getFirst().connectionId());
            db.update("update video_waiting set expires_at = now()");
            assertTrue(service.waitingFor(null, dentist).isEmpty());
            service.setWaiting(id, "TEST", "9999999999", next, true, patient);
            db.update("update appointments set status = 'cancelled'");
            assertTrue(service.waitingFor(clinic, null).isEmpty());
        }
    }
}
