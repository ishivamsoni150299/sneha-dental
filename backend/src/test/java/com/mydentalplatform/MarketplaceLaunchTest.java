package com.mydentalplatform;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.nio.file.Files;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.boot.SpringApplication;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;

/** Runs the real HTTP/security/SQL stack against a disposable database; never uses deployment credentials. */
class MarketplaceLaunchTest {
    private final ObjectMapper json = new ObjectMapper();
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    private String base;

    private void checkPausedClinic(String password, JdbcTemplate jdbc) throws Exception {
        String date = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Kolkata")).plusDays(3).toString();
        String queue = "/api/clinics/current/appointments";
        String owner = token(request("POST", "/api/auth/clinic/signup", Map.of("email", "second-owner@example.test", "password", password), null, 200));
        String clinic = request("POST", "/api/clinics/onboarding", Map.of("name", "QA Unassigned Clinic", "phone", "9999999999", "slug", "qa-unassigned", "plan", "trial", "city", "Noida"), owner, 200).path("clinicId").asText();
        owner = token(request("POST", "/api/auth/login", Map.of("email", "second-owner@example.test", "password", password), null, 200));
        request("POST", "/api/public/appointments", Map.of("clinicId", clinic, "name", "QA Unassigned Patient", "phone", "9999999997",
            "service", "General Dentistry", "source", "clinic_website", "date", date, "time", "11:00"), null, 200);
        UUID unassigned = jdbc.queryForObject("select id from appointments where clinic_id = ?", UUID.class, UUID.fromString(clinic));
        request("PATCH", "/api/clinics/current/appointments/" + unassigned + "/reschedule", Map.of("date", date, "time", "12:00"), owner, 204);
        assertEquals("12:00", jdbc.queryForObject("select to_char(appointment_time, 'HH24:MI') from appointments where id = ?", String.class, unassigned));
        assertNull(jdbc.queryForObject("select doctor_id from appointments where id = ?", UUID.class, unassigned));
        String unassignedPath = queue + "/" + unassigned;
        request("PATCH", unassignedPath + "/status", Map.of("status","confirmed"), owner, 204);
        var target = Map.of("clinicId",clinic,"date",date,"time","13:00");
        String reserved = request("POST","/api/public/appointments/hold-slot",target,null,200).path("holdToken").asText();
        jdbc.update("update clinics set active=false where id=?::uuid",clinic);
        var pausedBooking = new java.util.HashMap<String,Object>(target);
        pausedBooking.putAll(Map.of("name","Fixture Patient","phone","9999999997","service","Checkup",
            "source","clinic_website","holdToken",reserved));
        request("POST","/api/public/appointments",pausedBooking,null,409);
        pausedBooking.remove("holdToken");
        pausedBooking.put("time","14:00");
        request("POST","/api/public/appointments",pausedBooking,null,409);
        var alternative = Map.of("date",date,"time","14:30");
        request("PATCH",unassignedPath+"/reschedule",alternative,owner,409);
        request("POST","/api/public/appointments/hold-slot",Map.of("clinicId",clinic,"date",date,"time","15:00"),null,409);
        assertEquals(1,jdbc.queryForObject("select count(*) from appointments where clinic_id=?::uuid",Integer.class,clinic));
        assertEquals("confirmed",jdbc.queryForObject("select status::text from appointments where id=?",String.class,unassigned));
        assertEquals("12:00",jdbc.queryForObject("select to_char(appointment_time,'HH24:MI') from appointment_slots where appointment_id=?",String.class,unassigned));
        jdbc.update("update clinics set active=true where id=?::uuid",clinic);
        var hours = new java.util.HashMap<String,Object>();
        for (String day : java.util.List.of("mon","tue","wed","thu","fri","sat","sun"))
            hours.put(day, Map.of("enabled", true, "start", "09:00", "end", "17:00"));
        var roster = Map.of("name", "Fixture Dentist", "qualification", "BDS", "speciality", "General Dentistry",
            "available", true, "schedule", hours);
        String doctor = request("POST", "/api/clinics/current/doctors", roster, owner, 200).path("id").asText();
        pausedBooking.put("doctorId",doctor);
        var selected = Map.of("clinicId",clinic,"doctorId",doctor,"date",date,"time","14:00");
        String held = request("POST","/api/public/appointments/hold-slot",selected,null,200).path("holdToken").asText();
        hours.replaceAll((key,value)->Map.of("enabled",true,"start","09:00","end","13:00"));
        request("PATCH","/api/clinics/current/doctors/"+doctor,roster,owner,204);
        pausedBooking.put("holdToken",held);
        request("POST","/api/public/appointments",pausedBooking,null,409);
        request("PATCH",unassignedPath+"/reschedule",Map.of("date",date,"time","15:00","doctorId",doctor),owner,409);
        assertEquals(1,jdbc.queryForObject("select count(*) from appointments where clinic_id=?::uuid",Integer.class,clinic));
        assertEquals("12:00",jdbc.queryForObject("select to_char(appointment_time,'HH24:MI') from appointment_slots where appointment_id=?",String.class,unassigned));
    }

    @Test
    void freshDatabaseSupportsMarketplaceAndClinicAccounts() throws Exception {
        runLaunchCheck(false);
    }

    @Test
    void pauseProtectsUnassignedVisits() throws Exception {
        runLaunchCheck(true);
    }

    private void runLaunchCheck(boolean pauseOnly) throws Exception {
        try (var postgres = EmbeddedPostgres.builder().setPort(0).start()) {
            var database = new JdbcTemplate(postgres.getPostgresDatabase());
            database.execute("CREATE EXTENSION IF NOT EXISTS pgcrypto");
            // Historical V16 revokes privileges from the hosting provider's public API roles.
            // Keep applied migrations immutable; provision the same NOLOGIN roles on plain PostgreSQL.
            database.execute("CREATE ROLE anon NOLOGIN");
            database.execute("CREATE ROLE authenticated NOLOGIN");
            String password = "Launch-" + UUID.randomUUID();
            var shellDirectory = Files.createTempDirectory("marketplace-shell-");
            var shell = shellDirectory.resolve("index.html");
            Files.writeString(shell, "<!doctype html><html><head><title>Account</title></head><body><app-root>Account shell</app-root></body></html>");
            Files.writeString(shellDirectory.resolve("sitemap.xml"), "<urlset><url><loc>https://marketplace.example.test/dentists</loc></url></urlset>");
            try (var app = SpringApplication.run(PlatformApplication.class,
                "--server.port=0", "--spring.profiles.active=production",
                "--spring.web.resources.static-locations=" + shellDirectory.toUri(),
                "--spring.datasource.url=" + postgres.getJdbcUrl("postgres", "postgres"),
                "--spring.datasource.username=postgres", "--spring.datasource.password=",
                "--platform.public-base-url=https://marketplace.example.test",
                "--platform.auth.issuer=https://marketplace.example.test",
                "--platform.auth.secret=" + UUID.randomUUID() + UUID.randomUUID(),
                "--platform.auth.test-phone-otp-enabled=false",
                "--platform.bootstrap-admin.email=launch-admin@example.test",
                "--platform.bootstrap-admin.password=" + password,
                "--platform.email.resend-api-key=test-only-key", "--platform.billing.razorpay-key-id=",
                "--platform.billing.razorpay-key-secret=", "--platform.billing.razorpay-webhook-secret=",
                "--VIDEO_PROVIDER=daily", "--DAILY_API_KEY=")) {
                base = "http://127.0.0.1:" + app.getEnvironment().getRequiredProperty("local.server.port");
                assertEquals(0, app.getBean(Flyway.class).info().pending().length);
                if (pauseOnly) {
                    checkPausedClinic(password, app.getBean(JdbcTemplate.class));
                    return;
                }
                var business = http.send(HttpRequest.newBuilder(URI.create(base + "/business"))
                    .header("Accept", "text/html").GET().build(), HttpResponse.BodyHandlers.ofString());
                assertEquals(200, business.statusCode());
                assertTrue(business.headers().firstValue("Location").isEmpty());
                for (String route : new String[] {"/mili", "/book", "/workspace", "/account", "/account?mode=signup&type=clinic", "/account/recovery"}) {
                    var response = http.send(HttpRequest.newBuilder(URI.create(base + route)).GET().build(),
                        HttpResponse.BodyHandlers.ofString());
                    assertEquals(200, response.statusCode(), "Anonymous account navigation: " + route);
                    assertTrue(response.body().contains("<app-root>Account shell</app-root>"), route);
                }
                var missingPage = http.send(HttpRequest.newBuilder(URI.create(base + "/missing-page"))
                    .header("Accept", "text/html").GET().build(), HttpResponse.BodyHandlers.ofString());
                assertEquals(200, missingPage.statusCode());
                assertTrue(missingPage.body().contains("<app-root>Account shell</app-root>"));
                for (String path : new String[] {"/api/private-missing", "/actuator/env"}) {
                    var protectedResponse = http.send(HttpRequest.newBuilder(URI.create(base + path))
                        .header("Accept", "text/html").GET().build(), HttpResponse.BodyHandlers.ofString());
                    assertEquals(401, protectedResponse.statusCode(), "Browser fallback must not expose " + path);
                    assertFalse(protectedResponse.body().contains("Account shell"));
                }
                for (String path : new String[] {"/api/v1/missing", "/webhooks/private", "/missing.js"}) {
                    var response = http.send(HttpRequest.newBuilder(URI.create(base + path))
                        .header("Accept", "text/html").GET().build(), HttpResponse.BodyHandlers.ofString());
                    assertEquals(404, response.statusCode(), "Missing resources must not use the shell: " + path);
                    assertFalse(response.body().contains("Account shell"));
                }
                assertEquals("ok", request("GET", "/api/health", null, null, 200).path("status").asText());
                request("GET", "/api/auth/me", null, null, 401);
                request("GET", "/api/marketplace/clinics?region=Delhi", null, null, 200);

                String admin = token(request("POST", "/api/auth/login", Map.of("email", "launch-admin@example.test", "password", password), null, 200));
                String patient = token(request("POST", "/api/auth/patient/signup", Map.of("email", "patient@example.test", "password", password), null, 200));
                request("GET", "/api/admin/clinics", null, patient, 403);
                request("GET", "/api/patient/account/session", null, patient, 200);
                request("GET", "/api/patient/account/missing", null, patient, 404);
                request("GET", "/api/admin/clinics", null, admin, 200);
                var dentistRequest = Map.of("location", "Noida", "problem", "Toothache", "preferredDate",
                    java.time.LocalDate.now(java.time.ZoneId.of("Asia/Kolkata")).plusDays(2).toString(), "preferredTime", "10:00", "name", "Test Patient", "mobile", "+919999999999");
                String requestId = request("POST", "/api/public/dentist-requests", dentistRequest, null, 201).path("id").asText();
                assertFalse(requestId.isBlank());
                request("GET", "/api/admin/dentist-requests", null, null, 401);
                request("GET", "/api/admin/dentist-requests", null, patient, 403);
                var inbox = request("GET", "/api/admin/dentist-requests", null, admin, 200);
                assertEquals(requestId, inbox.get(0).path("id").asText());
                assertEquals("new", inbox.get(0).path("status").asText());
                var flexibleRequest = new java.util.HashMap<>(dentistRequest);
                flexibleRequest.remove("preferredTime");
                request("POST", "/api/public/dentist-requests", flexibleRequest, null, 400);
                flexibleRequest.remove("preferredDate");
                String flexibleId = request("POST", "/api/public/dentist-requests", flexibleRequest, null, 201).path("id").asText();
                var flexible = request("GET", "/api/admin/dentist-requests", null, admin, 200).get(0);
                assertEquals(flexibleId, flexible.path("id").asText());
                assertTrue(flexible.path("preferred_date").isNull());
                assertTrue(flexible.path("preferred_time").isNull());
                request("PATCH", "/api/admin/dentist-requests/" + requestId, Map.of("status", "contacted"), patient, 403);
                request("PATCH", "/api/admin/dentist-requests/" + requestId, Map.of("status", "contacted"), admin, 200);
                request("PATCH", "/api/admin/dentist-requests/" + requestId, Map.of("status", "invented"), admin, 400);
                var invalidRequest = new java.util.HashMap<>(dentistRequest); invalidRequest.put("mobile", "123");
                request("POST", "/api/public/dentist-requests", invalidRequest, null, 400);
                request("POST", "/api/public/booking-verification/request", Map.of("phone", "9999999999"), null, 503);

                String owner = token(request("POST", "/api/auth/clinic/signup", Map.of("email", "owner@example.test", "password", password), null, 200));
                JsonNode clinic = request("POST", "/api/clinics/onboarding", Map.of("name", "Launch Dental", "phone", "9999999999", "slug", "launch-dental", "plan", "trial", "city", "Delhi"), owner, 200);
                assertFalse(clinic.path("clinicId").asText().isBlank());
                // Onboarding changes the role; stale tokens must stop working before a fresh login.
                request("GET", "/api/clinics/current", null, owner, 401);
                owner = token(request("POST", "/api/auth/login", Map.of("email", "owner@example.test", "password", password), null, 200));
                assertEquals(clinic.path("clinicId").asText(), request("GET", "/api/clinics/current", null, owner, 200).path("id").asText());
                request("GET", "/api/admin/clinics", null, owner, 403);
                request("GET", "/api/clinics/current/appointments", null, owner, 200);
                request("GET", "/api/clinics/current/patients", null, owner, 200);
                request("GET", "/api/clinics/current/patients?search=missing", null, owner, 200);

                var schedule = new java.util.LinkedHashMap<String, Object>();
                for (String day : java.util.List.of("mon", "tue", "wed", "thu", "fri", "sat", "sun"))
                    schedule.put(day, Map.of("enabled", true, "start", "09:00", "end", "17:00"));
                String doctor = request("POST", "/api/clinics/current/doctors", Map.of("name", "Launch Dentist", "qualification", "BDS", "speciality", "General Dentistry", "available", true, "schedule", schedule), owner, 200).path("id").asText();
                String date = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Kolkata")).plusDays(3).toString();
                String clinicId = clinic.path("clinicId").asText();
                assertTrue(request("GET", "/api/public/clinics/" + clinicId + "/doctors/" + doctor + "/slots?date=" + date, null, null, 200).size() > 0);
                var booking = new java.util.LinkedHashMap<String, Object>();
                booking.put("clinicId", clinicId); booking.put("doctorId", doctor);
                booking.put("name", "Launch Patient"); booking.put("phone", "9999999998");
                booking.put("service", "General Dentistry"); booking.put("source", "marketplace");
                booking.put("date", date); booking.put("time", "09:00");
                var heldSlot = Map.of("clinicId", clinicId, "doctorId", doctor, "date", date, "time", "09:00");
                String hold = request("POST", "/api/public/appointments/hold-slot", heldSlot, null, 200).path("holdToken").asText();
                request("POST", "/api/public/appointments/hold-slot", heldSlot, null, 409);
                // A competing checkout cannot bypass a reservation by omitting or inventing a token.
                request("POST", "/api/public/appointments", booking, patient, 409);
                booking.put("holdToken", "not-the-reservation-token");
                request("POST", "/api/public/appointments", booking, patient, 409);
                // A valid token is only valid for its original doctor/date/time.
                booking.put("holdToken", hold);
                booking.put("time", "09:30");
                request("POST", "/api/public/appointments", booking, patient, 409);
                booking.put("time", "09:00");
                var firstRef = request("POST", "/api/public/appointments", booking, patient, 200).path("bookingRef").asText();
                assertFalse(firstRef.isBlank());
                assertEquals(firstRef, request("POST", "/api/public/appointments", booking, patient, 200).path("bookingRef").asText());
                booking.put("time", "09:30");
                request("POST", "/api/public/appointments", booking, patient, 409);
                booking.put("time", "09:00");
                request("POST", "/api/public/appointments/hold-slot", heldSlot, null, 409);
                JsonNode visits = request("GET", "/api/patient/account/session", null, patient, 200).path("appointments");
                assertEquals(1, visits.size(), "A duplicate request must not leave a partial booking");
                var jdbc = app.getBean(JdbcTemplate.class);
                UUID appointmentId = jdbc.queryForObject("select id from appointments where clinic_id = ?", UUID.class, UUID.fromString(clinicId));
                var reservedNext = Map.of("clinicId", clinicId, "doctorId", doctor, "date", date, "time", "09:30");
                String nextHold = request("POST", "/api/public/appointments/hold-slot", reservedNext, null, 200).path("holdToken").asText();
                request("PATCH", "/api/clinics/current/appointments/" + appointmentId + "/reschedule",
                    Map.of("doctorId", doctor, "date", date, "time", "09:30"), owner, 409);
                request("PATCH", "/api/patient/account/appointments/" + appointmentId,
                    Map.of("phone", "9999999998", "date", date, "time", "09:30"), patient, 409);
                assertEquals("09:00", jdbc.queryForObject("select to_char(appointment_time, 'HH24:MI') from appointments where id = ?", String.class, appointmentId));
                jdbc.update("update appointment_slot_holds set expires_at = now() - interval '1 minute' where hold_token = ?", nextHold);
                booking.put("time", "09:30");
                booking.put("holdToken", nextHold);
                request("POST", "/api/public/appointments", booking, patient, 409);
                String renewedHold = request("POST", "/api/public/appointments/hold-slot", reservedNext, null, 200).path("holdToken").asText();
                assertNotEquals(nextHold, renewedHold);
                request("DELETE", "/api/public/appointments/hold-slot/" + renewedHold, null, null, 204);
                assertEquals(0, jdbc.queryForObject("select count(*) from appointment_slot_holds where hold_token = ?", Integer.class, renewedHold));
                String queue = "/api/clinics/current/appointments";
                String change = queue + "/" + appointmentId + "/status";
                var reviewed = request("GET", queue, null, owner, 200).get(0);
                assertEquals("09:00", reviewed.path("time").asText());
                String revision = reviewed.path("updatedAt").asText();
                assertFalse(revision.isBlank());
                request("PATCH", "/api/patient/account/appointments/" + appointmentId,
                    Map.of("phone", "9999999998", "date", date, "time", "09:30"), patient, 200);
                var confirm = Map.of("status", "confirmed", "expectedUpdatedAt", revision);
                String movePath = queue + "/" + appointmentId + "/reschedule";
                var staleMove = Map.of("doctorId", doctor, "date", date, "time", "11:30", "expectedUpdatedAt", revision);
                request("PATCH", movePath, staleMove, owner, 409);
                request("PATCH", change, confirm, owner, 409);
                for (String status : java.util.List.of("declined", "cancelled")) {
                    request("PATCH", change, Map.of("status", status, "cancellationReason", "Unavailable",
                        "expectedUpdatedAt", revision), owner, 409);
                }
                assertEquals(1, jdbc.queryForObject("select count(*) from appointment_slots where appointment_id = ?", Integer.class, appointmentId));
                var moved = request("GET", queue, null, owner, 200).get(0);
                assertEquals("09:30", moved.path("time").asText());
                assertEquals("pending", moved.path("status").asText());
                var notifications = app.getBean(com.mydentalplatform.notification.NotificationService.class);
                var transaction = new org.springframework.transaction.support.TransactionTemplate(app.getBean(org.springframework.transaction.PlatformTransactionManager.class));
                transaction.executeWithoutResult(status -> {
                    notifications.notifyPatientStatusUpdate(UUID.fromString(clinicId), appointmentId, "LAUNCH", "Patient", "patient@example.test", "reminder", java.time.LocalDate.parse(date), java.time.LocalTime.of(9, 0), null);
                    status.setRollbackOnly();
                });
                assertEquals(0, jdbc.queryForObject("select count(*) from notification_outbox where appointment_id = ?", Integer.class, appointmentId));
                for (int attempt = 0; attempt < 2; attempt++)
                    notifications.notifyPatientStatusUpdate(UUID.fromString(clinicId), appointmentId, "LAUNCH", "Patient", "patient@example.test", "reminder", java.time.LocalDate.parse(date), java.time.LocalTime.of(9, 0), null);
                assertEquals(1, jdbc.queryForObject("select count(*) from notification_outbox where appointment_id = ? and status = 'pending' and attempts = 0", Integer.class, appointmentId));
                // Exercise the real queue claim SQL while mocking only the external email transport.
                HttpClient emailHttp = org.mockito.Mockito.mock(HttpClient.class);
                @SuppressWarnings("unchecked") HttpResponse<String> delivered = org.mockito.Mockito.mock(HttpResponse.class);
                org.mockito.Mockito.when(delivered.statusCode()).thenReturn(200);
                org.mockito.Mockito.when(emailHttp.send(org.mockito.ArgumentMatchers.any(HttpRequest.class), org.mockito.ArgumentMatchers.<HttpResponse.BodyHandler<String>>any())).thenReturn(delivered);
                var worker = new com.mydentalplatform.notification.NotificationService(jdbc, json, "test-key", "sender@example.test", base, false, emailHttp);
                worker.retryFailedNotifications();
                worker.retryFailedNotifications();
                assertEquals(1, jdbc.queryForObject("select count(*) from notification_outbox where appointment_id = ? and status = 'sent' and attempts = 1", Integer.class, appointmentId));
                var emailRequest = org.mockito.ArgumentCaptor.forClass(HttpRequest.class);
                org.mockito.Mockito.verify(emailHttp, org.mockito.Mockito.atLeastOnce()).send(emailRequest.capture(), org.mockito.ArgumentMatchers.<HttpResponse.BodyHandler<String>>any());
                assertTrue(emailRequest.getValue().headers().firstValue("Idempotency-Key").isPresent());
                HttpClient captureOnlyHttp = org.mockito.Mockito.mock(HttpClient.class);
                var captureOnly = new com.mydentalplatform.notification.NotificationService(
                    jdbc, json, "", "sender@example.test", base, true, captureOnlyHttp);
                assertTrue(captureOnly.canSendEmail());
                captureOnly.retryFailedNotifications();
                org.mockito.Mockito.verifyNoInteractions(captureOnlyHttp);
                var fresh = Map.of("status", "confirmed", "expectedUpdatedAt", moved.path("updatedAt").asText());
                request("PATCH", change, fresh, owner, 204);
                request("PATCH", change, fresh, owner, 409);
                request("PATCH", movePath, Map.of("doctorId", doctor, "date", date, "time", "11:30",
                    "expectedUpdatedAt", moved.path("updatedAt").asText()), owner, 409);
                String alternate = request("POST", "/api/clinics/current/doctors", Map.of("name", "Other Dentist",
                    "qualification", "BDS", "speciality", "General Dentistry", "available", true,
                    "schedule", schedule), owner, 200).path("id").asText();
                String confirmedVersion = request("GET", queue, null, owner, 200).get(0).path("updatedAt").asText();
                String clinicAuth = "Bearer " + owner;
                var competing = java.util.stream.Stream.of("11:00", "11:30").map(time -> {
                    var body = Map.of("doctorId", alternate, "date", date, "time", time, "expectedUpdatedAt", confirmedVersion);
                    var patch = HttpRequest.newBuilder(URI.create(base + movePath)).timeout(Duration.ofSeconds(20))
                        .header("Authorization", clinicAuth).header("Content-Type", "application/json")
                        .method("PATCH", HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body))).build();
                    return http.sendAsync(patch, HttpResponse.BodyHandlers.discarding());
                }).toList();
                assertEquals(java.util.List.of(204, 409), competing.stream().map(f -> f.join().statusCode()).sorted().toList());
                request("PATCH", movePath, Map.of("doctorId", doctor, "date", date, "time", "12:00",
                    "expectedUpdatedAt", confirmedVersion), owner, 409);
                assertEquals(alternate, request("GET", queue, null, owner, 200).get(0).path("doctorId").asText());
                assertEquals(1, jdbc.queryForObject("select count(*) from appointment_slots where appointment_id = ?", Integer.class, appointmentId));
                request("PATCH", change, Map.of("status", "checked_in"), owner, 204);
                String stranger = token(request("POST", "/api/auth/patient/signup", Map.of("email", "stranger@example.test", "password", password), null, 200));
                assertEquals(0, request("GET", "/api/patient/account/session", null, stranger, 200).path("appointments").size());

                // A guest booking stays unowned even if the phone matches another account.
                var guestSlot = Map.of("clinicId", clinicId, "doctorId", doctor, "date", date, "time", "10:00");
                var guestBooking = new java.util.LinkedHashMap<>(booking);
                guestBooking.put("time", "10:00");
                guestBooking.put("email", "guest@example.test");
                guestBooking.put("holdToken", request("POST", "/api/public/appointments/hold-slot", guestSlot, null, 200).path("holdToken").asText());
                String guestRef = request("POST", "/api/public/appointments", guestBooking, null, 200).path("bookingRef").asText();
                assertEquals(0, request("GET", "/api/patient/account/session", null, stranger, 200).path("appointments").size());
                assertNull(jdbc.queryForObject("select patient_id from appointments where booking_ref = ?", UUID.class, guestRef));
                String challenge = request("POST", "/api/patient/account/claim/request", Map.of("bookingRef", guestRef), stranger, 200)
                    .path("challengeId").asText();
                String html = jdbc.queryForObject("select payload ->> 'html' from notification_outbox where idempotency_key = ?",
                    String.class, "appointment_claim_" + challenge);
                assertNotNull(html);
                jdbc.update("update notification_outbox set status = 'sent' where idempotency_key = ?", "appointment_claim_" + challenge);
                var codeMatch = java.util.regex.Pattern.compile("<strong>([0-9]{8})</strong>").matcher(html);
                assertTrue(codeMatch.find());
                String wrongCode = "00000000".equals(codeMatch.group(1)) ? "11111111" : "00000000";
                request("POST", "/api/patient/account/claim/complete", Map.of("challengeId", challenge, "code", wrongCode), stranger, 404);
                request("POST", "/api/patient/account/claim/complete", Map.of("challengeId", challenge, "code", codeMatch.group(1)), stranger, 200);
                assertEquals(1, request("GET", "/api/patient/account/session", null, stranger, 200).path("appointments").size());
                request("POST", "/api/patient/account/claim/complete", Map.of("challengeId", challenge, "code", codeMatch.group(1)), stranger, 404);

                String dentist = token(request("POST", "/api/auth/professional/signup", Map.of("email", "dentist@example.test", "password", password, "fullName", "Independent Dentist"), null, 200));
                request("GET", "/api/providers/me", null, dentist, 200);
                var imageBytes = new java.io.ByteArrayOutputStream();
                javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(32, 32, java.awt.image.BufferedImage.TYPE_INT_RGB), "png", imageBytes);
                assertEquals(403, photoRequest("PUT", "/api/providers/me/photo", imageBytes.toByteArray(), patient).statusCode());
                assertEquals(400, photoRequest("PUT", "/api/providers/me/photo", "invalid image".getBytes(), dentist).statusCode());
                assertEquals(413, photoRequest("PUT", "/api/providers/me/photo", new byte[5 * 1024 * 1024 + 1], dentist).statusCode());
                var uploadedPhoto = photoRequest("PUT", "/api/providers/me/photo", imageBytes.toByteArray(), dentist);
                assertEquals(200, uploadedPhoto.statusCode());
                String photoUrl = json.readTree(uploadedPhoto.body()).path("photoUrl").asText();
                request("PATCH", "/api/providers/me", Map.of("fullName", "Independent Dentist", "languages", java.util.List.of("English"), "photoUrl", ""), dentist, 204);
                assertEquals(photoUrl, request("GET", "/api/providers/me", null, dentist, 200).path("photoUrl").asText());
                assertEquals(200, photoRequest("GET", "/api/providers/me/photo", null, dentist).statusCode());
                assertEquals(404, photoRequest("GET", photoUrl, null, null).statusCode());
                String otherDentist = token(request("POST", "/api/auth/professional/signup", Map.of("email", "other-dentist@example.test", "password", password, "fullName", "Other Dentist"), null, 200));
                assertEquals(404, photoRequest("GET", "/api/providers/me/photo", null, otherDentist).statusCode());
                request("DELETE", "/api/providers/me/photo", null, otherDentist, 204);
                assertEquals(200, photoRequest("GET", "/api/providers/me/photo", null, dentist).statusCode());
                jdbc.update("update providers set verification_status = 'verified' where photo_url = ?", photoUrl);
                var publicPhoto = photoRequest("GET", photoUrl, null, null);
                assertEquals(200, publicPhoto.statusCode());
                assertEquals("image/jpeg", publicPhoto.headers().firstValue("Content-Type").orElse(""));
                jdbc.update("update providers set verification_status = 'draft' where photo_url = ?", photoUrl);
                request("DELETE", "/api/providers/me/photo", null, dentist, 204);
                assertEquals(404, photoRequest("GET", "/api/providers/me/photo", null, dentist).statusCode());
                request("GET", "/api/providers/me/appointments", null, dentist, 200);
                request("GET", "/api/admin/clinics", null, dentist, 403);
                request("GET", "/api/providers/me", null, patient, 403);
                request("GET", "/api/v1/providers", null, null, 200);
                verifyPublicProfileDiscovery(jdbc);

                request("POST", "/api/admin/leads", Map.of("clinicName", "QA Lead", "phone", "12345",
                    "city", "Noida", "status", "new", "source", "other"), admin, 400);
                String leadId = request("POST", "/api/admin/leads", Map.of("clinicName", "QA Lead", "phone", "919876543210",
                    "city", "Noida", "status", "new", "source", "other"), admin, 200).path("id").asText();
                request("POST", "/api/admin/leads/" + leadId + "/do-not-call", Map.of("reason", "Explicit QA opt-out evidence"), owner, 403);
                request("POST", "/api/admin/leads/" + leadId + "/do-not-call", Map.of("reason", ""), admin, 400);
                request("POST", "/api/admin/leads/" + leadId + "/do-not-call", Map.of("reason", "Explicit QA opt-out evidence"), admin, 200);
                request("PATCH", "/api/admin/leads/" + leadId, Map.of("notes", "QA edit", "doNotCall", false, "callConsent", "granted"), admin, 204);
                JsonNode optedOut = request("GET", "/api/admin/leads/" + leadId, null, admin, 200);
                assertTrue(optedOut.path("doNotCall").asBoolean());
                assertEquals("revoked", optedOut.path("callConsent").asText());
                assertEquals("lost", optedOut.path("status").asText());
                assertEquals(1, request("GET", "/api/admin/leads/" + leadId + "/activities", null, admin, 200).size());

                String secondOwner = token(request("POST", "/api/auth/clinic/signup", Map.of("email", "second-owner@example.test", "password", password), null, 200));
                String secondClinic = request("POST", "/api/clinics/onboarding", Map.of("name", "QA Unassigned Clinic", "phone", "9999999999", "slug", "qa-unassigned", "plan", "trial", "city", "Noida"), secondOwner, 200).path("clinicId").asText();
                secondOwner = token(request("POST", "/api/auth/login", Map.of("email", "second-owner@example.test", "password", password), null, 200));
                request("PATCH", change, confirm, secondOwner, 404);
                request("PATCH", movePath, staleMove, secondOwner, 404);
                jdbc.update("update clinics set active = false where id = ?", UUID.fromString(secondClinic));
                assertFalse(request("GET", "/api/clinics/current", null, secondOwner, 200).path("active").asBoolean());
                request("GET", "/api/public/clinics/resolve?host=qa-unassigned.mydentalplatform.com", null, null, 404);
                jdbc.update("update clinics set active = true where id = ?", UUID.fromString(secondClinic));
                request("POST", "/api/public/appointments", Map.of("clinicId", secondClinic, "name", "QA Unassigned Patient", "phone", "9999999997",
                    "service", "General Dentistry", "source", "clinic_website", "date", date, "time", "11:00"), null, 200);
                UUID unassigned = jdbc.queryForObject("select id from appointments where clinic_id = ?", UUID.class, UUID.fromString(secondClinic));
                request("PATCH", "/api/clinics/current/appointments/" + unassigned + "/reschedule", Map.of("date", date, "time", "12:00"), owner, 404);
                request("PATCH", "/api/clinics/current/appointments/" + unassigned + "/reschedule", Map.of("date", date, "time", "12:00"), secondOwner, 204);
                assertEquals("12:00", jdbc.queryForObject("select to_char(appointment_time, 'HH24:MI') from appointments where id = ?", String.class, unassigned));
                assertNull(jdbc.queryForObject("select doctor_id from appointments where id = ?", UUID.class, unassigned));
            } finally {
                Files.deleteIfExists(shell);
                Files.deleteIfExists(shellDirectory.resolve("sitemap.xml"));
                Files.deleteIfExists(shellDirectory);
            }
        }
    }

    private void verifyPublicProfileDiscovery(JdbcTemplate jdbc) throws Exception {
        UUID firstClinic = UUID.randomUUID(), secondClinic = UUID.randomUUID();
        UUID firstLocation = UUID.randomUUID(), secondLocation = UUID.randomUUID();
        jdbc.update("insert into clinics(id, name, marketplace_status, marketplace_slug, public_config) values (?, 'SEO Pune Clinic', 'verified', 'seo-person-0', '{\"city\":\"Pune\"}'::jsonb)", firstClinic);
        jdbc.update("insert into clinics(id, name, marketplace_status, marketplace_slug, public_config) values (?, 'SEO Mumbai Clinic', 'verified', 'seo-mumbai', '{\"city\":\"Mumbai\"}'::jsonb)", secondClinic);
        jdbc.update("update clinics set public_config = public_config || '{\"marketplaceProfile\":{\"region\":\"india\",\"locality\":\"Bandra\"}}'::jsonb where id = ?", secondClinic);
        jdbc.update("update clinics set public_config = public_config || '{\"marketplaceProfile\":{\"region\":\"pune\",\"locality\":\"Kothrud\"}}'::jsonb where id = ?", firstClinic);
        var nationwide = request("GET", "/api/marketplace/clinics?region=india", null, null, 200);
        assertTrue(nationwide.toString().contains("seo-mumbai"));
        assertTrue(nationwide.toString().contains("seo-person-0"));
        assertFalse(request("GET", "/api/marketplace/clinics?region=pune", null, null, 200).toString().contains("seo-mumbai"));
        assertEquals(1, request("GET", "/api/marketplace/clinics?region=india&limit=1&offset=1", null, null, 200).size());
        jdbc.update("insert into practice_locations(id, clinic_id, name, address_line1, city) values (?, ?, 'Pune Practice', 'Real Road', 'Pune')", firstLocation, firstClinic);
        jdbc.update("insert into practice_locations(id, clinic_id, name, address_line1, city) values (?, ?, 'Mumbai Practice', 'Second Road', 'Mumbai')", secondLocation, secondClinic);
        UUID selected = null;
        for (int i = 0; i < 60; i++) {
            UUID provider = UUID.randomUUID(); if (i == 0) selected = provider;
            jdbc.update("insert into providers(id, slug, full_name, qualification, phone_e164, verification_status) values (?, ?, ?, 'BDS', '+919876543219', 'verified')", provider, "seo-person-" + i, "SEO Dentist " + i);
            jdbc.update("insert into provider_marketplace_listings(provider_id, publication_status) values (?, 'published')", provider);
            jdbc.update("insert into provider_location_memberships(provider_id, location_id, status, consultation_fee) values (?, ?, 'active', 500), (?, ?, 'active', 700)", provider, firstLocation, provider, secondLocation);
        }
        var profile = request("GET", "/api/v1/providers/seo-person-0", null, null, 200);
        assertEquals("SEO Dentist 0", profile.path("fullName").asText());
        assertEquals(2, profile.path("practiceLocations").size());
        assertFalse(profile.has("phoneE164")); assertFalse(profile.has("userId"));
        var page = publicPage("/dentist/seo-person-0", 200);
        assertTrue(page.contains("<h1>SEO Dentist 0</h1>")); assertTrue(page.contains("Pune Practice")); assertTrue(page.contains("Mumbai Practice"));
        assertTrue(page.contains("https://marketplace.example.test/dentist/seo-person-0"));
        assertFalse(page.contains("+919876543219"));
        assertTrue(publicPage("/clinic/seo-person-0", 200).contains("<h1>SEO Pune Clinic</h1>"));
        assertEquals(60, request("GET", "/api/marketplace/clinics/seo-person-0/dentists", null, null, 200).size());
        var alias = http.send(HttpRequest.newBuilder(URI.create(base + "/dentists/seo-person-0")).GET().build(), HttpResponse.BodyHandlers.ofString());
        assertEquals(308, alias.statusCode());
        assertEquals("https://marketplace.example.test/clinic/seo-person-0", alias.headers().firstValue("Location").orElse(""));
        assertTrue(publicPage("/sitemap.xml", 200).contains("/sitemap-profiles/1.xml"));
        assertTrue(publicPage("/sitemap-pages.xml", 200).contains("/dentists</loc>"));
        String sitemap = publicPage("/sitemap-profiles/1.xml", 200);
        for (int i = 0; i < 60; i++) assertTrue(sitemap.contains("/dentist/seo-person-" + i + "</loc>"));
        assertEquals(1, sitemap.split("/dentist/seo-person-0</loc>").length - 1);
        for (String state : java.util.List.of("unlisted", "pending", "suspended")) {
            jdbc.update("update provider_marketplace_listings set publication_status = ? where provider_id = ?", state, selected);
            publicPage("/dentist/seo-person-0", 404);
            assertFalse(publicPage("/sitemap-profiles/1.xml", 200).contains("/dentist/seo-person-0</loc>"));
        }
        jdbc.update("update provider_marketplace_listings set publication_status = 'published' where provider_id = ?", selected);
        for (String state : java.util.List.of("draft", "pending", "rejected", "suspended")) {
            jdbc.update("update providers set verification_status = ? where id = ?", state, selected);
            publicPage("/dentist/seo-person-0", 404);
        }
        jdbc.update("update providers set verification_status = 'verified', active = false where id = ?", selected);
        publicPage("/dentist/seo-person-0", 404);
        jdbc.update("update providers set active = true where id = ?", selected);
        jdbc.update("update provider_location_memberships set status = 'inactive' where provider_id = ?", selected);
        publicPage("/dentist/seo-person-0", 404);
        jdbc.update("update provider_location_memberships set status = 'active' where provider_id = ?", selected);
        jdbc.update("update practice_locations set active = false where id in (?, ?)", firstLocation, secondLocation);
        publicPage("/dentist/seo-person-0", 404);
        assertFalse(publicPage("/sitemap-profiles/1.xml", 200).contains("/dentist/seo-person-"));
        jdbc.update("update practice_locations set active = true where id in (?, ?)", firstLocation, secondLocation);
        jdbc.update("update clinics set marketplace_status = 'suspended' where id = ?", firstClinic);
        publicPage("/clinic/seo-person-0", 404);
        assertFalse(publicPage("/sitemap-profiles/1.xml", 200).contains("/clinic/seo-person-0</loc>"));
        assertFalse(publicPage("/dentist/seo-person-0", 200).contains("href=\"/clinic/seo-person-0\""));
    }

    private String publicPage(String path, int status) throws Exception {
        var response = http.send(HttpRequest.newBuilder(URI.create(base + path)).GET().build(), HttpResponse.BodyHandlers.ofString());
        assertEquals(status, response.statusCode(), path);
        if (status == 404) assertEquals("noindex", response.headers().firstValue("X-Robots-Tag").orElse(""));
        return response.body();
    }

    private HttpResponse<byte[]> photoRequest(String method, String path, byte[] body, String token) throws Exception {
        var builder = HttpRequest.newBuilder(URI.create(base + path)).header("Content-Type", "image/png");
        if (token != null) builder.header("Authorization", "Bearer " + token);
        return http.send(builder.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofByteArray(body)).build(), HttpResponse.BodyHandlers.ofByteArray());
    }

    private String token(JsonNode response) {
        String value = response.path("accessToken").asText();
        assertFalse(value.isBlank(), "Authentication must return an access token");
        return value;
    }

    private JsonNode request(String method, String path, Object body, String token, int expected) throws Exception {
        var builder = HttpRequest.newBuilder(URI.create(base + path)).timeout(Duration.ofSeconds(30));
        if (token != null) builder.header("Authorization", "Bearer " + token);
        builder.header("Content-Type", "application/json");
        builder.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body)));
        var response = http.send(builder.build(), HttpResponse.BodyHandlers.ofString());
        // Do not put tokens, cookies, passwords, or patient payloads into assertion messages.
        assertEquals(expected, response.statusCode(), method + " " + path);
        return response.body().isBlank() || !response.headers().firstValue("Content-Type").orElse("").contains("json")
            ? json.createObjectNode() : json.readTree(response.body());
    }
}
