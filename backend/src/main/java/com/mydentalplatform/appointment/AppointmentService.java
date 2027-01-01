package com.mydentalplatform.appointment;

import java.math.BigDecimal;

import java.security.SecureRandom;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import com.mydentalplatform.notification.NotificationService;
import tools.jackson.databind.ObjectMapper;

@Service
public class AppointmentService {
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm");
    private static final String BOOKING_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    private final JdbcTemplate jdbcTemplate;
    private final ObjectMapper objectMapper;
    private final NotificationService notificationService;
    private final com.mydentalplatform.video.VideoRoomClient video;
    private final SecureRandom random = new SecureRandom();
    private static byte[] digest(String input) {
        try {
            return java.security.MessageDigest.getInstance("SHA-256")
                .digest(input.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        } catch (java.security.NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }

    // Existing checkout holds are single-use, random operation identifiers. Never deduplicate by contact.
    @Transactional
    public String submit(AppointmentController.BookingRequest request, UUID patient, String proof,
                         com.mydentalplatform.auth.BookingMobileVerification verification) {
        String token=request.holdToken();
        if (patient==null || token==null || token.isBlank()) {
            verification.consume(request.phone(),proof);
            return book(request,patient);
        }
        if (token.length()>64) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"Invalid hold.");
        byte[] key=digest("appointment:create:"+patient+":"+token);
        byte[] fingerprint=digest(json(request)+"\n"+json(proof));
        jdbcTemplate.query("select pg_advisory_xact_lock(?)",(rs,n)->true,java.nio.ByteBuffer.wrap(key).getLong());
        var existing=jdbcTemplate.query("""
            select case when r.fingerprint=? and r.expires_at>clock_timestamp()
              and a.updated_at=r.booked_version and a.status='pending' then a.booking_ref end
            from booking_receipts r join appointments a on a.id=r.appointment_id
            where r.request_key=? and a.patient_id=? for update of a
            """,(rs,n)->rs.getString(1),fingerprint,key,patient);
        if (!existing.isEmpty()) {
            if (existing.getFirst()!=null) return existing.getFirst();
            throw new ResponseStatusException(HttpStatus.CONFLICT,"Check My visits before submitting again.");
        }
        verification.consume(request.phone(),proof);
        var ref=book(request,patient);
        jdbcTemplate.update("delete from booking_receipts where expires_at<=clock_timestamp()");
        if (jdbcTemplate.update("""
            insert into booking_receipts(request_key,fingerprint,appointment_id,booked_version)
            select ?,?,id,updated_at from appointments where clinic_id=? and patient_id=? and booking_ref=?
            """,key,fingerprint,request.clinicId(),patient,ref)!=1) throw new IllegalStateException("Missing booking receipt");
        return ref;
    }

    @org.springframework.beans.factory.annotation.Autowired
    public AppointmentService(
        JdbcTemplate jdbcTemplate,
        ObjectMapper objectMapper,
        NotificationService notificationService,
        com.mydentalplatform.video.VideoRoomClient video
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.objectMapper = objectMapper;
        this.notificationService = notificationService;
        this.video = video;
    }

    public AppointmentService(JdbcTemplate jdbcTemplate, ObjectMapper objectMapper) {
        this(jdbcTemplate, objectMapper, null, null);
    }

    @Transactional
    public String book(AppointmentController.BookingRequest request) {
        return book(request, null);
    }

    @Transactional
    public String book(AppointmentController.BookingRequest request, UUID accountId) {
        String mode = request.consultationMode() == null ? "in_person" : request.consultationMode();
        if (!List.of("in_person", "video").contains(mode)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid consultation mode.");
        if ("video".equals(mode)) validateVideoBooking(request);
        UUID selectedDoctorId = request.doctorId() == null
            ? resolveDoctor(request.clinicId(), request.date(), request.time()) : request.doctorId();
        boolean isIndependent = isIndependentProvider(selectedDoctorId, request.clinicId());
        if (isIndependent && "in_person".equals(mode)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                "Dentists from an independent profile are eligible for video consultations only. In-clinic visits are not available.");
        }
        if (isIndependent) {
            if (!java.util.Objects.equals(request.clinicId(), selectedDoctorId))
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose this dentist's video practice.");
            ensureClinicForProvider(selectedDoctorId);
        }
        validateSlot(request.clinicId(), selectedDoctorId, request.date(), request.time());
        if (request.date().atTime(request.time()).isBefore(java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Kolkata")))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                "Please choose a current or future appointment slot.");
        }
        validateHold(request.clinicId(), selectedDoctorId, request.date(), request.time(), request.holdToken(),null);
        UUID appointmentId = UUID.randomUUID();
        String bookingRef = bookingRef(request.bookingRefPrefix());
        String phone = normalizePhone(request.phone());
        try {
            jdbcTemplate.update("""
                insert into appointments (
                    id, clinic_id, doctor_id, provider_id, booking_ref, patient_name, phone_e164, email,
                    service, appointment_date, appointment_time, status, source, message,
                    confirmation_deadline, consent_version, consent_at, attribution, consultation_mode, patient_id
                ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, now(), cast(? as jsonb), ?, ?)
                """, appointmentId, request.clinicId(), selectedDoctorId, selectedDoctorId, bookingRef,
                request.name().trim(), "+91" + phone, blankToNull(request.email()), request.service().trim(),
                request.date(), request.time(), request.source(), blankToNull(request.message()),
                request.confirmationDeadline(), com.mydentalplatform.config.LegalPolicyVersions.BOOKING, json(request.attribution()), mode, accountId);
            jdbcTemplate.update("""
                insert into appointment_slots (
                    clinic_id, doctor_id, appointment_id, appointment_date, appointment_time
                ) values (?, ?, ?, ?, ?)
                """, request.clinicId(), selectedDoctorId, appointmentId, request.date(), request.time());
            if (request.holdToken() != null && !request.holdToken().isBlank()) {
                jdbcTemplate.update("delete from appointment_slot_holds where hold_token = ?", request.holdToken().trim());
            }
            if (notificationService != null) {
                notificationService.notifyClinicNewAppointment(
                    request.clinicId(), bookingRef, request.name().trim(), "+91" + phone,
                    request.service().trim(), request.date(), request.time(), request.source());
            }
            return bookingRef;
        } catch (DuplicateKeyException error) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                "This time slot has just been taken. Please choose another time.", error);
        }
    }

    @Transactional
    public AppointmentController.HoldSlotResponse holdSlot(AppointmentController.HoldSlotRequest request) {
        jdbcTemplate.update("delete from appointment_slot_holds where expires_at < now()");

        UUID selectedDoctorId = request.doctorId() == null
            ? resolveDoctor(request.clinicId(), request.date(), request.time()) : request.doctorId();
        if (isIndependentProvider(selectedDoctorId, request.clinicId())) {
            if (!java.util.Objects.equals(request.clinicId(), selectedDoctorId))
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose this dentist's video practice.");
            ensureClinicForProvider(selectedDoctorId);
        }
        validateSlot(request.clinicId(), selectedDoctorId, request.date(), request.time());

        if (request.date().atTime(request.time()).isBefore(java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Kolkata")))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Please choose a current or future appointment slot.");
        }

        Boolean booked = jdbcTemplate.queryForObject("""
            select exists(select 1 from appointment_slots
                where clinic_id = ? and doctor_id is not distinct from ?
                  and appointment_date = ? and abs(extract(epoch from (appointment_time - ?::time))) < 1800)
            """, Boolean.class, request.clinicId(), selectedDoctorId, request.date(), request.time());
        if (Boolean.TRUE.equals(booked)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "That time is already booked. Please choose another slot.");
        }
        List<Map<String, Object>> existingHolds = jdbcTemplate.queryForList("""
            select id from appointment_slot_holds
            where clinic_id = ?
              and (cast(? as uuid) is null or doctor_id is null or doctor_id = ?)
              and appointment_date = ?
              and abs(extract(epoch from (appointment_time - ?::time))) < 1800
              and expires_at > clock_timestamp()
            """, request.clinicId(), selectedDoctorId, selectedDoctorId, request.date(), request.time());
        if (!existingHolds.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "That time is temporarily reserved by another patient. Please choose another slot.");
        }

        String holdToken = UUID.randomUUID().toString().replace("-", "") + Long.toHexString(System.currentTimeMillis());
        OffsetDateTime expiresAt = OffsetDateTime.now().plusMinutes(10);

        try {
            jdbcTemplate.update("""
                insert into appointment_slot_holds (clinic_id, doctor_id, appointment_date, appointment_time, hold_token, expires_at)
                values (?, ?, ?, ?, ?, ?)
                """, request.clinicId(), selectedDoctorId, request.date(), request.time(), holdToken, expiresAt);
        } catch (DuplicateKeyException error) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "That time was just reserved. Please choose another slot.", error);
        }

        return new AppointmentController.HoldSlotResponse(holdToken, expiresAt.toInstant().toString());
    }

    @Transactional
    public void releaseHold(String holdToken) {
        if (holdToken != null && !holdToken.isBlank()) {
            jdbcTemplate.update("delete from appointment_slot_holds where hold_token = ?", holdToken.trim());
        }
    }

    /** Called after validateSlot takes the doctor lock, shared with hold creation and rescheduling. */
    private void validateHold(UUID clinicId, UUID doctorId, LocalDate date, LocalTime time, String token, UUID moving) {
        Boolean occupied=jdbcTemplate.queryForObject("""
            select exists(select 1 from appointment_slots where clinic_id=? and doctor_id is not distinct from ?
            and appointment_date=? and abs(extract(epoch from (appointment_time - ?::time))) < 1800
            and appointment_id is distinct from ?::uuid)
            """,Boolean.class,clinicId,doctorId,date,time,moving);
        if (Boolean.TRUE.equals(occupied)) throw new ResponseStatusException(HttpStatus.CONFLICT,"That time overlaps another visit. Choose another slot.");
        List<Map<String, Object>> holds = jdbcTemplate.queryForList("""
            select hold_token, doctor_id, appointment_time from appointment_slot_holds
            where clinic_id = ? and (doctor_id is null or doctor_id = ?)
              and appointment_date = ? and abs(extract(epoch from (appointment_time - ?::time))) < 1800 and expires_at > clock_timestamp()
            for update
            """, clinicId, doctorId, date, time);
        String supplied = blankToNull(token);
        if (supplied != null) {
            if (holds.size() == 1 && supplied.equals(holds.getFirst().get("hold_token"))
                && java.sql.Time.valueOf(time).equals(holds.getFirst().get("appointment_time"))
                && java.util.Objects.equals(doctorId, holds.getFirst().get("doctor_id"))) return;
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Your reservation expired or does not match this appointment. Choose the time again.");
        }
        if (!holds.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "That time is temporarily reserved by another patient. Please choose another slot.");
        }
    }

    private void validateVideoBooking(AppointmentController.BookingRequest request) {
        if (video == null || !video.configured()) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
            "Video consultations are not available right now. Please book an in-clinic visit.");
        if (!"Video Consultation".equals(request.service()) || request.doctorId() == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a dentist and the video consultation service.");
        }
        boolean isIndependent = isIndependentProvider(request.doctorId(), request.clinicId());
        if (isIndependent) {
            Boolean verified = jdbcTemplate.queryForObject("""
                select exists(select 1 from providers p
                    join provider_marketplace_listings ml on ml.provider_id = p.id
                    join provider_location_memberships m on m.provider_id = p.id
                    join practice_locations l on l.id = m.location_id
                    where p.id = ? and p.active = true and p.verification_status = 'verified'
                      and ml.publication_status = 'published' and m.status = 'active'
                      and m.accepting_new_patients and l.active)
                """, Boolean.class, request.doctorId());
            if (!Boolean.TRUE.equals(verified)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "This dentist is not available for the requested video consultation.");
            }
            return;
        }
        String day = request.date().getDayOfWeek().name().substring(0, 3).toLowerCase(java.util.Locale.ROOT);
        Boolean enabled = jdbcTemplate.queryForObject("""
            select exists(select 1 from clinics c join doctors d on d.clinic_id = c.id
            where c.id = ? and c.active = true and c.marketplace_status = 'verified'
              and c.public_config->'marketplaceProfile'->>'videoConsultationEnabled' = 'true'
              and c.public_config->'marketplaceProfile'->>'acceptingNewPatients' = 'true'
              and d.id = ? and d.available = true
              and jsonb_exists(c.public_config->'marketplaceVerifiedDoctorIds', d.id::text)
              and d.schedule->?->>'enabled' = 'true'
              and ?::time >= (d.schedule->?->>'start')::time
              and ?::time < (d.schedule->?->>'end')::time
              and mod(extract(epoch from (?::time - (d.schedule->?->>'start')::time))::integer, 1800) = 0)
            """, Boolean.class, request.clinicId(), request.doctorId(), day,
            request.time(), day, request.time(), day, request.time(), day);
        if (!Boolean.TRUE.equals(enabled)) throw new ResponseStatusException(HttpStatus.CONFLICT,
            "This clinic or dentist is not available for the requested video consultation.");
    }

    private boolean isIndependentProvider(UUID doctorId, UUID clinicId) {
        if (doctorId != null) {
            Boolean independent = jdbcTemplate.queryForObject("""
                SELECT exists(
                    SELECT 1 FROM providers p
                    WHERE p.id = ? AND p.legacy_doctor_id IS NULL
                )
                """, Boolean.class, doctorId);
            if (Boolean.TRUE.equals(independent)) return true;
        }
        if (clinicId != null) {
            Boolean independentLoc = jdbcTemplate.queryForObject("""
                SELECT exists(
                    SELECT 1 FROM practice_locations l
                    WHERE l.id = ? AND l.clinic_id IS NULL AND l.owner_provider_id IS NOT NULL
                )
                """, Boolean.class, clinicId);
            if (Boolean.TRUE.equals(independentLoc)) return true;
            Boolean independentProvider = jdbcTemplate.queryForObject("""
                SELECT exists(
                    SELECT 1 FROM providers p
                    WHERE p.id = ? AND p.legacy_doctor_id IS NULL
                )
                """, Boolean.class, clinicId);
            if (Boolean.TRUE.equals(independentProvider)) return true;
        }
        return false;
    }

    private void ensureClinicForProvider(UUID providerId) {
        if (providerId == null) return;
        List<Map<String, Object>> providers = jdbcTemplate.queryForList(
            """
            SELECT p.id, p.slug, p.full_name, p.qualification, p.speciality, p.phone_e164,
                m.schedule::text AS schedule, m.consultation_fee, l.id AS location_id
            FROM providers p JOIN provider_marketplace_listings ml ON ml.provider_id = p.id
            JOIN provider_location_memberships m ON m.provider_id = p.id
            JOIN practice_locations l ON l.id = m.location_id
            WHERE p.id = ? AND p.legacy_doctor_id IS NULL AND p.active AND p.verification_status = 'verified'
                AND ml.publication_status = 'published' AND m.status = 'active' AND m.accepting_new_patients AND l.active
            ORDER BY l.city, l.name, l.id LIMIT 1 FOR UPDATE OF p, m
            """, providerId);
        if (providers.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT, "This dentist is not accepting video bookings.");
        {
            Map<String, Object> p = providers.getFirst();
            Map<String, Object> schedule = objectMapper.readValue((String) p.get("schedule"), new tools.jackson.core.type.TypeReference<>() {});
            if (schedule.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT, "The dentist has not published working hours yet.");
            ScheduleRules.validate(schedule);
            jdbcTemplate.update("""
                INSERT INTO clinics (id, name, marketplace_status, marketplace_slug, public_config)
                VALUES (?, ?, 'unlisted', NULL, cast(? AS jsonb))
                ON CONFLICT (id) DO NOTHING
                """, providerId, p.get("full_name"), json(Map.of("name", p.get("full_name"),
                    "doctorName", p.get("full_name"), "marketplaceProfile", Map.of("isIndependent", true))));
            jdbcTemplate.update("""
                INSERT INTO doctors (id, clinic_id, name, qualification, speciality, schedule)
                VALUES (?, ?, ?, ?, ?, cast(? AS jsonb))
                ON CONFLICT (id) DO UPDATE SET schedule = excluded.schedule, updated_at = now()
                WHERE doctors.clinic_id = excluded.clinic_id
                """, providerId, providerId, p.get("full_name"), p.get("qualification"), p.get("speciality"), p.get("schedule"));
        }
    }

    private UUID resolveDoctor(UUID clinicId, LocalDate date, LocalTime time) {
        List<Map<String, Object>> doctors = jdbcTemplate.queryForList("""
            select id, available, schedule::text as schedule from doctors where clinic_id = ? order by id for update
            """, clinicId);
        if (doctors.isEmpty()) return null;
        for (Map<String, Object> doctor : doctors) {
            if (!Boolean.TRUE.equals(doctor.get("available"))) continue;
            Map<String, Object> schedule = objectMapper.readValue((String) doctor.get("schedule"), new tools.jackson.core.type.TypeReference<>() {});
            if (!ScheduleRules.slots(schedule, date).contains(time)) continue;
            UUID id = (UUID) doctor.get("id");
            Boolean reserved = jdbcTemplate.queryForObject("""
                select exists(select 1 from appointment_slots where clinic_id = ? and doctor_id = ? and appointment_date = ? and abs(extract(epoch from (appointment_time - ?::time))) < 1800)
                """, Boolean.class, clinicId, id, date, time);
            if (Boolean.FALSE.equals(reserved)) return id;
        }
        throw new ResponseStatusException(HttpStatus.CONFLICT, "No doctor is available at that time. Choose another slot.");
    }

    private void validateSlot(UUID clinicId, UUID doctorId, LocalDate date, LocalTime time) {
        if (!date.atTime(time).isAfter(java.time.LocalDateTime.now(ScheduleRules.INDIA)))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a future appointment time.");
        if (doctorId == null) {
            // Hold the active clinic through commit so a concurrent pause serializes with this write.
            if (jdbcTemplate.queryForList("select id from clinics where id = ? and active for share", UUID.class, clinicId).isEmpty())
                throw new ResponseStatusException(HttpStatus.CONFLICT, "This clinic is unavailable.");
            // No doctor row exists to lock. Serialize hold, booking and reschedule on this exact slot.
            jdbcTemplate.query("select pg_advisory_xact_lock(hashtextextended(?, 0))",
                (rs,n) -> true, "unassigned:" + clinicId + ":" + date + ":" + time);
            if (time.getSecond() != 0 || time.getNano() != 0 || time.getMinute() % 30 != 0)
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a 30-minute appointment slot.");
            return;
        }
        // Serialize booking with schedule changes. The unique slot constraint handles competing reservations.
        List<String> schedules = jdbcTemplate.queryForList("""
            select d.schedule::text from doctors d join clinics c on c.id = d.clinic_id
            where d.id = ? and d.clinic_id = ? and d.available = true and c.active = true for update of d for share of c
            """, String.class, doctorId, clinicId);
        if (schedules.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT, "This doctor is unavailable at this clinic.");
        Map<String, Object> schedule = objectMapper.readValue(schedules.getFirst(), new tools.jackson.core.type.TypeReference<>() {});
        if (!ScheduleRules.slots(schedule, date).contains(time))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Choose a time within the doctor's available hours, outside breaks and days off.");
    }

    private static void requireReviewedVersion(Map<String, Object> row, String expected) {
        // Compare the exact queue version under the tenant-scoped lock, before releasing slots or notifying.
        if (expected != null && !expected.equals(
                ((java.sql.Timestamp) row.get("updated_at")).toInstant().toString())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Appointment changed. Review the latest visit.");
        }
    }

    @Transactional
    public void reschedule(UUID clinicId, UUID appointmentId, AppointmentController.RescheduleRequest request) {
        List<Map<String, Object>> rows = jdbcTemplate.queryForList("""
            select doctor_id, status::text as status, updated_at, consultation_mode from appointments
            where id = ? and clinic_id = ? for update
            """, appointmentId, clinicId);
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Appointment not found.");
        requireReviewedVersion(rows.getFirst(), request.expectedUpdatedAt());
        if (!List.of("pending", "confirmed").contains(rows.getFirst().get("status")))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Only pending or confirmed appointments can be rescheduled.");
        if (request.doctorId() == null && rows.getFirst().get("doctor_id") != null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Select an available doctor for this assigned appointment.");
        }
        UUID targetDoctor = request.doctorId() == null
            ? resolveDoctor(clinicId, request.date(), request.time()) : request.doctorId();
        validateSlot(clinicId, targetDoctor, request.date(), request.time());
        validateHold(clinicId, targetDoctor, request.date(), request.time(), null,appointmentId);
        if ("video".equals(rows.getFirst().get("consultation_mode"))) {
            validateVideoBooking(new AppointmentController.BookingRequest(clinicId, null, "", "", null,
                "Video Consultation", request.date(), request.time(), targetDoctor, null,
                "clinic_website", null, null, null, "video"));
        }
        try {
            jdbcTemplate.update("delete from appointment_slots where appointment_id = ?", appointmentId);
            jdbcTemplate.update("""
                insert into appointment_slots(clinic_id, doctor_id, appointment_id, appointment_date, appointment_time)
                values (?, ?, ?, ?, ?)
                """, clinicId, targetDoctor, appointmentId, request.date(), request.time());
            jdbcTemplate.update("""
                update appointments set doctor_id = ?, provider_id = ?, appointment_date = ?, appointment_time = ?,
                    updated_at = now() where id = ? and clinic_id = ?
                """, targetDoctor, targetDoctor, request.date(), request.time(), appointmentId, clinicId);
        } catch (DuplicateKeyException error) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "That time was just booked. The original appointment is unchanged.", error);
        }
    }

    public Map<String, Object> lookup(UUID clinicId, String bookingRef, String phone) {
        Map<String, Object> appointment = jdbcTemplate.query("""
            select a.*, d.name as doctor_name, c.name as clinic_name,
                   c.marketplace_slug, c.public_config ->> 'phone' as clinic_phone,
                   concat_ws(', ', nullif(c.public_config ->> 'addressLine1', ''),
                       nullif(c.public_config ->> 'addressLine2', ''),
                       nullif(c.public_config ->> 'city', '')) as clinic_address,
                   r.id as review_id, r.rating as review_rating, r.review_text,
                   r.patient_alias, r.moderation_status::text as review_status,
                   r.clinic_response, r.clinic_responded_at, r.created_at as review_created_at,
                   r.published_at as review_published_at
            from appointments a
            join clinics c on c.id = a.clinic_id
            left join doctors d on d.id = a.doctor_id
            left join appointment_reviews r on r.appointment_id = a.id
            where a.clinic_id = ? and upper(a.booking_ref) = upper(?)
              and right(regexp_replace(a.phone_e164, '[^0-9]', '', 'g'), 10) = ?
            limit 1
            """, resultSet -> resultSet.next() ? patientSummary(resultSet) : null,
            clinicId, bookingRef.trim(), normalizePhone(phone));
        return appointment;
    }

    public List<Map<String, Object>> patientAppointments(String phone) {
        return jdbcTemplate.queryForList("""
            select booking_ref from appointments where phone_e164 = ? order by appointment_date desc limit 100
            """, String.class, phone).stream().map(reference -> lookupAny(reference, phone)).toList();
    }

    private static final String PATIENT_SUMMARY = """
            select a.*, d.name as doctor_name, c.name as clinic_name,
                   c.marketplace_slug, c.public_config ->> 'phone' as clinic_phone,
                   concat_ws(', ', nullif(c.public_config ->> 'addressLine1', ''),
                       nullif(c.public_config ->> 'addressLine2', ''),
                       nullif(c.public_config ->> 'city', '')) as clinic_address,
                   r.id as review_id, r.rating as review_rating, r.review_text,
                   r.patient_alias, r.moderation_status::text as review_status,
                   r.clinic_response, r.clinic_responded_at, r.created_at as review_created_at,
                   r.published_at as review_published_at
            from appointments a
            join clinics c on c.id = a.clinic_id
            left join doctors d on d.id = a.doctor_id
            left join appointment_reviews r on r.appointment_id = a.id
            """;

    static final String ACCOUNT_VISITS = PATIENT_SUMMARY + """
            where a.patient_id = ?
            order by a.appointment_date desc, a.appointment_time desc, a.id desc
            limit 100
            """;

    List<Map<String, Object>> accountVisits(UUID patientId) {
        return jdbcTemplate.query(ACCOUNT_VISITS, (rs, n) -> patientSummary(rs), patientId);
    }

    static final String REFERENCE_LOOKUP = PATIENT_SUMMARY + """
            where upper(a.booking_ref) = upper(?)
              and right(regexp_replace(a.phone_e164, '[^0-9]', '', 'g'), 10) = ?
            limit 2
            """;

    public Map<String, Object> lookupAny(String bookingRef, String phone) {
        List<Map<String, Object>> appointments = jdbcTemplate.query(REFERENCE_LOOKUP,
            (resultSet, rowNumber) -> patientSummary(resultSet),
            bookingRef.trim(), normalizePhone(phone));
        if (appointments.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,
            "No appointment matched that booking reference and phone number.");
        if (appointments.size() > 1) throw new ResponseStatusException(HttpStatus.CONFLICT,
            "More than one appointment matched. Please contact support.");
        return appointments.getFirst();
    }

    public List<Map<String, Object>> list(UUID clinicId) {
        return list(clinicId, null, null, null, null, null, null, null, null);
    }

    public List<Map<String, Object>> list(
        UUID clinicId,
        String status,
        LocalDate date,
        LocalDate from,
        LocalDate to,
        UUID doctorId,
        String search,
        Integer limit,
        Integer offset
    ) {
        StringBuilder sql = new StringBuilder("""
            select a.*, d.name as doctor_name from appointments a
            left join doctors d on d.id = a.doctor_id
            where a.clinic_id = ?
            """);
        List<Object> params = new java.util.ArrayList<>();
        params.add(clinicId);

        if (status != null && !status.isBlank()) {
            sql.append(" and a.status = cast(? as appointment_status)");
            params.add(status.trim().toLowerCase());
        }
        if (date != null) {
            sql.append(" and a.appointment_date = ?");
            params.add(date);
        } else {
            if (from != null) {
                sql.append(" and a.appointment_date >= ?");
                params.add(from);
            }
            if (to != null) {
                sql.append(" and a.appointment_date <= ?");
                params.add(to);
            }
        }
        if (doctorId != null) {
            sql.append(" and a.doctor_id = ?");
            params.add(doctorId);
        }
        if (search != null && !search.isBlank()) {
            String pattern = "%" + search.trim().toLowerCase() + "%";
            sql.append(" and (lower(a.patient_name) like ? or a.phone_e164 like ? or upper(a.booking_ref) like ?)");
            params.add(pattern);
            params.add(pattern);
            params.add("%" + search.trim().toUpperCase() + "%");
        }

        sql.append(" order by a.appointment_date desc, a.appointment_time desc, a.created_at desc");

        if (limit != null && limit > 0) {
            sql.append(" limit ?");
            params.add(Math.min(limit, 500));
            if (offset != null && offset > 0) {
                sql.append(" offset ?");
                params.add(offset);
            }
        }

        return jdbcTemplate.query(sql.toString(), (resultSet, rowNumber) -> clinicValue(map(resultSet)), params.toArray());
    }

    @Transactional
    public void patientUpdate(UUID appointmentId, AppointmentController.PatientUpdateRequest request) {
        Map<String, Object> current = requirePublic(appointmentId, request.phone());
        String status = String.valueOf(current.get("status"));
        if (!List.of("pending", "confirmed").contains(status)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                "This appointment can no longer be changed online.");
        }
        LocalDate date = request.date() == null ? (LocalDate) current.get("rawDate") : request.date();
        LocalTime time = request.time() == null ? (LocalTime) current.get("rawTime") : request.time();
        UUID doctorId = (UUID) current.get("rawDoctorId");
        if ("video".equals(current.get("consultationMode"))) {
            if (request.service() != null && !"Video Consultation".equals(request.service())) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "A video appointment cannot be changed to an in-clinic treatment.");
            }
            if (date.atTime(time).isBefore(java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Kolkata")))) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Please choose a future video consultation time.");
            }
            validateVideoBooking(new AppointmentController.BookingRequest((UUID) current.get("rawClinicId"), null,
                "", "", null, "Video Consultation", date, time, doctorId, null, "marketplace", null, null, null, "video"));
        }
        boolean changed = !date.equals(current.get("rawDate")) || !time.equals(current.get("rawTime"));
        if (changed) {
            if (doctorId == null) doctorId = resolveDoctor((UUID) current.get("rawClinicId"), date, time);
            validateSlot((UUID) current.get("rawClinicId"), doctorId, date, time);
            validateHold((UUID) current.get("rawClinicId"), doctorId, date, time, null,appointmentId);
        }
        try {
            if (changed) {
                jdbcTemplate.update("delete from appointment_slots where appointment_id = ?", appointmentId);
                jdbcTemplate.update("""
                    insert into appointment_slots (clinic_id, doctor_id, appointment_id, appointment_date, appointment_time)
                    values (?, ?, ?, ?, ?)
                    """, current.get("rawClinicId"), doctorId, appointmentId, date, time);
            }
            jdbcTemplate.update("""
                update appointments set provider_id = case when doctor_id is distinct from ?::uuid then ?::uuid else provider_id end, doctor_id = ?, service = coalesce(?, service), appointment_date = ?,
                    appointment_time = ?, message = coalesce(?, message), status = 'pending', updated_at = now()
                where id = ?
                """, doctorId, doctorId, doctorId, blankToNull(request.service()), date, time, blankToNull(request.message()), appointmentId);
        } catch (DuplicateKeyException error) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                "That new time slot is no longer available.", error);
        }
    }

    @Transactional
    public void patientCancel(UUID appointmentId, String phone) {
        Map<String, Object> current = requirePublic(appointmentId, phone);
        LocalDate date = (LocalDate) current.get("rawDate");
        LocalTime time = (LocalTime) current.get("rawTime");
        if (!List.of("pending", "confirmed").contains(current.get("status")))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This appointment can no longer be cancelled online.");
        if (!date.atTime(time).isAfter(java.time.LocalDateTime.now(ScheduleRules.INDIA).plusHours(24))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                "Appointments cannot be cancelled online within 24 hours.");
        }
        jdbcTemplate.update("delete from appointment_slots where appointment_id = ?", appointmentId);
        jdbcTemplate.update("""
            update appointments set status = 'cancelled', cancellation_actor = 'patient', updated_at = now()
            where id = ?
            """, appointmentId);
    }

    @Transactional
    public void setStatus(UUID clinicId, UUID appointmentId, AppointmentController.StatusRequest request) {
        List<Map<String, Object>> rows = jdbcTemplate.queryForList("""
            select a.updated_at, a.status::text as status, a.source, a.booking_ref, a.patient_name, a.email,
                   a.appointment_date, a.appointment_time, c.name as clinic_name
            from appointments a
            join clinics c on c.id = a.clinic_id
            where a.id = ? and a.clinic_id = ? for update of a
            """, appointmentId, clinicId);
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Appointment not found.");
        requireReviewedVersion(rows.getFirst(), request.expectedUpdatedAt());
        String currentStatus = String.valueOf(rows.getFirst().get("status"));
        String source = String.valueOf(rows.getFirst().get("source"));
        if (!AppointmentTransitions.allows(currentStatus, request.status()))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This status change is not allowed. Refresh the appointment.");
        if (List.of("confirmed", "declined").contains(request.status()) && !"pending".equals(currentStatus)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This request has already been handled.");
        }
        if ("declined".equals(request.status()) && !"marketplace".equals(source)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                "Only marketplace requests can be declined.");
        }
        if (List.of("cancelled", "declined").contains(request.status())) {
            jdbcTemplate.update("delete from appointment_slots where appointment_id = ?", appointmentId);
        }
        jdbcTemplate.update("""
            update appointments set status = cast(? as appointment_status),
                cancellation_reason = case when ? in ('cancelled', 'declined') then ? else cancellation_reason end,
                cancellation_actor = case when ? in ('cancelled', 'declined') then 'clinic' else cancellation_actor end,
                confirmation_responded_at = case when source = 'marketplace' and ? in ('confirmed', 'declined') then now() else confirmation_responded_at end,
                confirmed_at = case when ? = 'confirmed' then now() else confirmed_at end,
                declined_at = case when ? = 'declined' then now() else declined_at end,
                updated_at = now()
            where id = ? and clinic_id = ?
            """, request.status(), request.status(), blankToNull(request.cancellationReason()), request.status(),
            request.status(), request.status(), request.status(), appointmentId, clinicId);

        if (notificationService != null) {
            Map<String, Object> apt = rows.getFirst();
            String patientEmail = (String) apt.get("email");
            String patientName = (String) apt.get("patient_name");
            String bookingRef = (String) apt.get("booking_ref");
            String clinicName = apt.get("clinic_name") != null ? String.valueOf(apt.get("clinic_name")) : "our clinic";
            Object dateObj = apt.get("appointment_date");
            LocalDate date = dateObj instanceof LocalDate ld ? ld : dateObj instanceof java.sql.Date sd ? sd.toLocalDate() : LocalDate.parse(String.valueOf(dateObj));
            Object timeObj = apt.get("appointment_time");
            LocalTime time = timeObj instanceof LocalTime lt ? lt : timeObj instanceof java.sql.Time st ? st.toLocalTime() : LocalTime.parse(String.valueOf(timeObj));

            if (List.of("confirmed", "cancelled", "declined").contains(request.status())) {
                notificationService.notifyPatientStatusUpdate(
                    clinicId, appointmentId, bookingRef, patientName, patientEmail,
                    request.status(), date, time, request.cancellationReason());
            } else if ("completed".equals(request.status()) && patientEmail != null && !patientEmail.isBlank()) {
                notificationService.sendReviewInvitation(
                    clinicId, appointmentId, bookingRef, patientName, patientEmail, clinicName, date);
            }
        }
    }

    @Transactional
    public void updateClinical(UUID clinicId, UUID appointmentId, AppointmentController.ClinicalRequest request) {
        var records = jdbcTemplate.queryForList("select amount_charged, amount_paid, payment_status from appointments where id = ? and clinic_id = ? for update", appointmentId, clinicId);
        if (records.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Appointment not found.");
        var record = records.getFirst();
        BigDecimal charged = request.amountCharged() != null ? request.amountCharged() : (BigDecimal) record.get("amount_charged");
        BigDecimal paid = request.amountPaid() != null ? request.amountPaid() : (BigDecimal) record.get("amount_paid");
        String status = request.paymentStatus() != null ? request.paymentStatus() : (String) record.get("payment_status");
        boolean paymentChanged = request.amountCharged() != null || request.amountPaid() != null || request.paymentStatus() != null;
        if (paymentChanged) {
            if ("paid".equals(status)) paid = charged;
            else if ("unpaid".equals(status)) paid = BigDecimal.ZERO;
            if (charged == null || charged.signum() < 0 || (paid != null && (paid.signum() < 0 || paid.compareTo(charged) > 0)) ||
                ("partial".equals(status) && (paid == null || paid.signum() <= 0 || paid.compareTo(charged) >= 0)))
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter a valid charge and the amount received. Partial payment must be greater than zero and less than the charge.");
            if (status == null && paid != null) status = paid.compareTo(charged) == 0 ? "paid" : paid.signum() == 0 ? "unpaid" : "partial";
        }
        int updated = jdbcTemplate.update("""
            update appointments set clinic_notes = coalesce(?, clinic_notes),
                treatment_done = coalesce(?, treatment_done), amount_charged = coalesce(?, amount_charged),
                payment_status = ?, payment_method = coalesce(?, payment_method), amount_paid = ?,
                updated_at = now() where id = ? and clinic_id = ?
            """, blankToNull(request.clinicNotes()), blankToNull(request.treatmentDone()), request.amountCharged(),
            status, blankToNull(request.paymentMethod()), paid, appointmentId, clinicId);
        if (updated != 1) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Appointment not found.");
    }

    private Map<String, Object> requirePublic(UUID appointmentId, String phone) {
        List<Map<String, Object>> rows = jdbcTemplate.query("""
            select a.*, d.name as doctor_name from appointments a
            left join doctors d on d.id = a.doctor_id
            where a.id = ? and right(regexp_replace(a.phone_e164, '[^0-9]', '', 'g'), 10) = ?
            for update of a
            """, (resultSet, rowNumber) -> map(resultSet), appointmentId, normalizePhone(phone));
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Appointment not found.");
        return rows.getFirst();
    }

    private Map<String, Object> clinicValue(Map<String, Object> value) {
        Map<String, Object> result = new LinkedHashMap<>(value);
        result.keySet().removeIf(key -> key.startsWith("raw"));
        return result;
    }

    private Map<String, Object> publicValue(Map<String, Object> value) {
        Map<String, Object> result = clinicValue(value);
        result.remove("clinicNotes");
        result.remove("treatmentDone");
        result.remove("amountCharged");
        result.remove("amountPaid");
        result.remove("paymentStatus");
        result.remove("paymentMethod");
        return result;
    }

    private Map<String, Object> patientSummary(ResultSet resultSet) throws SQLException {
        Map<String, Object> result = publicValue(map(resultSet));
        result.put("patientName", result.get("name"));
        result.put("clinicName", resultSet.getString("clinic_name"));
        result.put("clinicPhone", resultSet.getString("clinic_phone"));
        result.put("clinicAddress", resultSet.getString("clinic_address"));
        result.put("marketplaceSlug", resultSet.getString("marketplace_slug"));
        UUID reviewId = resultSet.getObject("review_id", UUID.class);
        if (reviewId == null) {
            result.put("review", null);
        } else {
            Map<String, Object> review = new LinkedHashMap<>();
            review.put("id", reviewId.toString());
            review.put("rating", resultSet.getInt("review_rating"));
            review.put("text", resultSet.getString("review_text"));
            review.put("patientAlias", resultSet.getString("patient_alias"));
            review.put("moderationStatus", resultSet.getString("review_status"));
            review.put("clinicResponse", resultSet.getString("clinic_response"));
            review.put("clinicRespondedAt", instant(resultSet, "clinic_responded_at"));
            review.put("createdAt", instant(resultSet, "review_created_at"));
            review.put("publishedAt", instant(resultSet, "review_published_at"));
            result.put("review", review);
        }
        return result;
    }

    private Map<String, Object> map(ResultSet resultSet) throws SQLException {
        Map<String, Object> value = new LinkedHashMap<>();
        UUID id = resultSet.getObject("id", UUID.class);
        UUID clinicId = resultSet.getObject("clinic_id", UUID.class);
        UUID doctorId = resultSet.getObject("doctor_id", UUID.class);
        LocalDate date = resultSet.getObject("appointment_date", LocalDate.class);
        LocalTime time = resultSet.getObject("appointment_time", LocalTime.class);
        value.put("id", id.toString());
        value.put("clinicId", clinicId.toString());
        value.put("bookingRef", resultSet.getString("booking_ref"));
        value.put("name", resultSet.getString("patient_name"));
        value.put("phone", resultSet.getString("phone_e164"));
        value.put("phoneE164", resultSet.getString("phone_e164"));
        value.put("email", resultSet.getString("email"));
        value.put("service", resultSet.getString("service"));
        value.put("consultationMode", resultSet.getString("consultation_mode"));
        value.put("date", date.toString());
        value.put("time", time.format(TIME));
        value.put("doctorId", doctorId == null ? null : doctorId.toString());
        value.put("doctorName", resultSet.getString("doctor_name"));
        value.put("message", resultSet.getString("message"));
        value.put("status", resultSet.getString("status"));
        value.put("source", resultSet.getString("source"));
        value.put("cancellationReason", resultSet.getString("cancellation_reason"));
        value.put("cancellationActor", resultSet.getString("cancellation_actor"));
        value.put("clinicNotes", resultSet.getString("clinic_notes"));
        value.put("treatmentDone", resultSet.getString("treatment_done"));
        value.put("amountCharged", resultSet.getBigDecimal("amount_charged"));
        value.put("amountPaid", resultSet.getBigDecimal("amount_paid"));
        value.put("paymentStatus", resultSet.getString("payment_status"));
        value.put("paymentMethod", resultSet.getString("payment_method"));
        value.put("confirmationDeadline", instant(resultSet, "confirmation_deadline"));
        value.put("confirmationRespondedAt", instant(resultSet, "confirmation_responded_at"));
        value.put("confirmedAt", instant(resultSet, "confirmed_at"));
        value.put("declinedAt", instant(resultSet, "declined_at"));
        value.put("expiredAt", instant(resultSet, "expired_at"));
        value.put("createdAt", instant(resultSet, "created_at"));
        value.put("updatedAt", instant(resultSet, "updated_at"));
        value.put("rawClinicId", clinicId);
        value.put("rawDoctorId", doctorId);
        value.put("rawDate", date);
        value.put("rawTime", time);
        return value;
    }

    private String bookingRef(String prefix) {
        String safePrefix = prefix == null ? "BK" : prefix.replaceAll("[^A-Za-z0-9]", "").toUpperCase();
        if (safePrefix.isBlank()) safePrefix = "BK";
        StringBuilder value = new StringBuilder(safePrefix).append('-');
        for (int index = 0; index < 8; index++) value.append(BOOKING_CHARS.charAt(random.nextInt(BOOKING_CHARS.length())));
        return value.toString();
    }

    private String normalizePhone(String phone) {
        return com.mydentalplatform.auth.IndianPhoneNumber.parse(phone).national();
    }

    private String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    private String json(Object value) {
        try {
            return objectMapper.writeValueAsString(value == null ? Map.of() : value);
        } catch (JacksonException error) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid attribution data.", error);
        }
    }

    private String instant(ResultSet resultSet, String column) throws SQLException {
        OffsetDateTime value = resultSet.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant().toString();
    }
}
