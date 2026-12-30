package com.mydentalplatform.video;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class VideoGrantTest {
    private Jwt actor(JdbcTemplate db, String role, UUID clinic) {
        UUID id = UUID.randomUUID(), sid = UUID.randomUUID();
        db.update("insert into users values (?,?,?,true,false)", id, role.replace('-','_'), clinic);
        db.update("insert into refresh_tokens values (?,?,null,now()+interval '1 hour',now()+interval '1 hour')", id, sid);
        var jwt = Jwt.withTokenValue("fixture").header("alg","test").subject(id.toString())
            .expiresAt(Instant.now().plusSeconds(600)).claim("sid",sid.toString()).claim("role",role)
            .claim("phone_verified",true).claim("phone","+919999999999");
        if (clinic != null) jwt.claim("clinic_id",clinic.toString());
        return jwt.build();
    }

    @Test void checksOwnerHostAndLiveStateOnBothSidesOfProviderCall() throws Exception {
        try (var pg = EmbeddedPostgres.builder().setPort(0).start()) {
            var db = new JdbcTemplate(pg.getPostgresDatabase());
            db.execute("""
                create table users(id uuid, role text, clinic_id uuid, enabled boolean, password_migration_required boolean);
                create table refresh_tokens(user_id uuid,family_id uuid,revoked_at timestamptz,expires_at timestamptz,family_expires_at timestamptz);
                create table appointments(id uuid, provider_id uuid, doctor_id uuid, clinic_id uuid, patient_id uuid,
                    appointment_date date, appointment_time time, consultation_mode text, status text, booking_ref text, phone_e164 text);
                create table providers(id uuid, legacy_doctor_id uuid, active boolean, user_id uuid);
                """);
            UUID id = UUID.randomUUID(), clinic = UUID.randomUUID(), provider = UUID.randomUUID();
            var patient = actor(db,"patient",null);
            var other = actor(db,"patient",null);
            var staff = actor(db,"clinic-admin",clinic);
            var dentist = actor(db,"dentist",null);
            db.update("insert into providers values (?,null,true,?)",provider,UUID.fromString(dentist.getSubject()));
            db.update("""
                insert into appointments select ?,?,null,?,?,t::date,t::time,'video','checked_in','BK-TEST','+919999999999'
                from (select now() at time zone 'Asia/Kolkata' - interval '20 minutes' t) s
                """,id,provider,clinic,UUID.fromString(patient.getSubject()));
            var calls = new ArrayList<String>();
            var during = new AtomicReference<Runnable>(() -> {});
            var rooms = mock(VideoRoomClient.class);
            when(rooms.createSession(anyString(),any(),any(),anyBoolean())).thenAnswer(c -> {
                calls.add(c.getArgument(0,String.class) + "/" + c.getArgument(3,Boolean.class));
                during.getAndSet(() -> {}).run();
                return new VideoRoomClient.Session("https://fixture.invalid","private-credential",c.getArgument(2).toString());
            });
            var controller = new VideoConsultationController(new VideoConsultationService(db,rooms),rooms);
            var access = new VideoConsultationController.PatientAccess("BK-TEST","9999999999");
            assertThrows(ResponseStatusException.class, () -> controller.patient(other,id,access));
            assertThrows(ResponseStatusException.class, () -> controller.providerJoin(id,actor(db,"dentist",null)));
            assertThrows(ResponseStatusException.class, () -> controller.clinic(id,actor(db,"clinic-admin",UUID.randomUUID())));
            assertThrows(ResponseStatusException.class, () -> controller.clinic(id,patient));
            db.update("update appointments set appointment_date=appointment_date-1");
            assertThrows(ResponseStatusException.class, () -> controller.patient(patient,id,access));
            assertTrue(calls.isEmpty());
            db.update("update appointments set appointment_date=appointment_date+1");
            assertFalse(controller.patient(patient,id,access).getBody().toString().contains("private-credential"));
            controller.providerJoin(id,dentist);
            controller.clinic(id,staff);
            assertEquals(calls.getFirst().replace("/false","/true"),calls.get(1));
            assertEquals(calls.get(1),calls.get(2));
            db.execute("alter table providers add column verification_status text");
            db.execute(java.nio.file.Files.readString(java.nio.file.Path.of(
                "src/main/resources/db/migration/V21__self_hosted_video_rooms.sql")));
            db.update("""
                insert into video_room_leases select ?,id,null,
                (appointment_date+appointment_time) at time zone 'Asia/Kolkata',now()+interval '1 hour' from appointments
                """,calls.getFirst().split("/")[0]);
            var http = mock(java.net.http.HttpClient.class);
            var cleanup = new LiveKitVideoClient("wss://fixture.invalid","fixture","x".repeat(32),
                new tools.jackson.databind.ObjectMapper(),db,http);
            cleanup.closeInvalidRooms();
            verifyNoInteractions(http);
            during.set(() -> db.update("update appointments set provider_id=?",UUID.randomUUID()));
            assertThrows(ResponseStatusException.class, () -> controller.patient(patient,id,access));
            controller.patient(patient,id,access);
            assertNotEquals(calls.getFirst(),calls.getLast());
            java.net.http.HttpResponse<Void> deleted = mock(java.net.http.HttpResponse.class);
            when(deleted.statusCode()).thenReturn(200);
            when(http.send(any(),any(java.net.http.HttpResponse.BodyHandler.class))).thenReturn(deleted);
            cleanup.closeInvalidRooms();
            assertEquals(0,db.queryForObject("select count(*) from video_room_leases",Integer.class));
            during.set(() -> db.update("update appointments set appointment_time=appointment_time+interval '1 minute'"));
            assertThrows(ResponseStatusException.class, () -> controller.patient(patient,id,access));
            during.set(() -> db.update("update appointments set status='cancelled'"));
            assertThrows(ResponseStatusException.class, () -> controller.patient(patient,id,access));
            int count = calls.size();
            assertThrows(ResponseStatusException.class, () -> controller.patient(patient,id,access));
            assertEquals(count,calls.size());
            db.update("update appointments set status='confirmed'");
            during.set(() -> db.update("update refresh_tokens set revoked_at=now()"));
            assertEquals(401,assertThrows(ResponseStatusException.class, () -> controller.patient(patient,id,access)).getStatusCode().value());
            assertThrows(ResponseStatusException.class, () -> controller.patient(patient,id,access));
            assertEquals(count+1,calls.size());
        }
    }
}
