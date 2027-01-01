package com.mydentalplatform.appointment;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
public class AppointmentController {
    private final AppointmentService appointmentService;
    private final com.mydentalplatform.auth.BookingMobileVerification verification;

    public AppointmentController(AppointmentService appointmentService, com.mydentalplatform.auth.BookingMobileVerification verification) {
        this.appointmentService = appointmentService;
        this.verification = verification;
    }

    @PostMapping("/public/appointments")
    @org.springframework.transaction.annotation.Transactional
    Map<String, String> book(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody BookingRequest request,
        @org.springframework.web.bind.annotation.RequestHeader(value = "X-Booking-Verification", required = false) String proof) {
        UUID account = jwt != null && "patient".equals(jwt.getClaimAsString("role")) ? UUID.fromString(jwt.getSubject()) : null;
        if ("video".equals(request.consultationMode()) && account == null)
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.UNAUTHORIZED, "Sign in to your patient account before booking a video consultation.");
        return Map.of("bookingRef", appointmentService.submit(request, account, proof, verification));
    }

    @PostMapping("/public/appointments/hold-slot")
    HoldSlotResponse holdSlot(@Valid @RequestBody HoldSlotRequest request) {
        return appointmentService.holdSlot(request);
    }

    @DeleteMapping("/public/appointments/hold-slot/{holdToken}")
    ResponseEntity<Void> releaseHold(@PathVariable String holdToken) {
        appointmentService.releaseHold(holdToken);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/patient/session")
    Map<String, Object> patientSession(@AuthenticationPrincipal Jwt jwt) {
        String phone = com.mydentalplatform.auth.PatientIdentity.requirePhone(jwt, jwt == null ? null : jwt.getClaimAsString("phone"));
        return Map.of("profile", Map.of("phoneMasked", "+91 ••••••" + phone.substring(phone.length() - 4)),
            "appointments", appointmentService.patientAppointments(phone));
    }

    @GetMapping("/public/appointments/lookup")
    ResponseEntity<Map<String, Object>> lookup(
        @AuthenticationPrincipal Jwt jwt,
        @RequestParam UUID clinicId,
        @RequestParam String bookingRef,
        @RequestParam String phone
    ) {
        return ResponseEntity.ofNullable(appointmentService.lookup(clinicId, bookingRef, com.mydentalplatform.auth.PatientIdentity.requirePhone(jwt, phone)));
    }

    @PostMapping("/public/appointments/lookup-any")
    Map<String, Object> lookupAny(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody LookupRequest request) {
        com.mydentalplatform.auth.PatientIdentity.requirePhone(jwt, request.phone());
        return appointmentService.lookupAny(request.bookingRef(), request.phone());
    }

    @PatchMapping("/public/appointments/{appointmentId}")
    ResponseEntity<Void> update(
        @AuthenticationPrincipal Jwt jwt,
        @PathVariable UUID appointmentId,
        @Valid @RequestBody PatientUpdateRequest request
    ) {
        com.mydentalplatform.auth.PatientIdentity.requirePhone(jwt, request.phone());
        appointmentService.patientUpdate(appointmentId, request);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/public/appointments/{appointmentId}/cancel")
    ResponseEntity<Void> cancel(
        @AuthenticationPrincipal Jwt jwt,
        @PathVariable UUID appointmentId,
        @Valid @RequestBody PhoneRequest request
    ) {
        appointmentService.patientCancel(appointmentId, com.mydentalplatform.auth.PatientIdentity.requirePhone(jwt, request.phone()));
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/clinics/current/appointments")
    List<Map<String, Object>> list(
        @AuthenticationPrincipal Jwt jwt,
        @RequestParam(required = false) String status,
        @RequestParam(required = false) LocalDate date,
        @RequestParam(required = false) LocalDate from,
        @RequestParam(required = false) LocalDate to,
        @RequestParam(required = false) UUID doctorId,
        @RequestParam(required = false) String search,
        @RequestParam(required = false) Integer limit,
        @RequestParam(required = false) Integer offset
    ) {
        return appointmentService.list(clinicId(jwt), status, date, from, to, doctorId, search, limit, offset);
    }

    @PatchMapping("/clinics/current/appointments/{appointmentId}/status")
    ResponseEntity<Void> status(
        @AuthenticationPrincipal Jwt jwt,
        @PathVariable UUID appointmentId,
        @Valid @RequestBody StatusRequest request
    ) {
        appointmentService.setStatus(clinicId(jwt), appointmentId, request);
        return ResponseEntity.noContent().build();
    }

    @PatchMapping("/clinics/current/appointments/{appointmentId}/clinical")
    ResponseEntity<Void> clinical(
        @AuthenticationPrincipal Jwt jwt,
        @PathVariable UUID appointmentId,
        @Valid @RequestBody ClinicalRequest request
    ) {
        appointmentService.updateClinical(clinicId(jwt), appointmentId, request);
        return ResponseEntity.noContent().build();
    }

    private UUID clinicId(Jwt jwt) {
        String value = jwt.getClaimAsString("clinic_id");
        if (value == null) throw new IllegalArgumentException("Clinic access is required.");
        return UUID.fromString(value);
    }

    @PatchMapping("/clinics/current/appointments/{appointmentId}/reschedule")
    ResponseEntity<Void> reschedule(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID appointmentId,
        @Valid @RequestBody RescheduleRequest request) {
        appointmentService.reschedule(clinicId(jwt), appointmentId, request);
        return ResponseEntity.noContent().build();
    }

    public record RescheduleRequest(@NotNull LocalDate date, @NotNull LocalTime time, UUID doctorId,
                                    @Size(max = 40) String expectedUpdatedAt) {
        public RescheduleRequest(LocalDate date, LocalTime time, UUID doctorId) {
            this(date, time, doctorId, null);
        }
    }

    public record HoldSlotRequest(
        @NotNull UUID clinicId,
        UUID doctorId,
        @NotNull LocalDate date,
        @NotNull LocalTime time
    ) {}

    public record HoldSlotResponse(String holdToken, String expiresAt) {}

    public record BookingRequest(
        @NotNull UUID clinicId,
        @Size(max = 12) String bookingRefPrefix,
        @NotBlank @Size(max = 120) String name,
        @NotBlank @Pattern(regexp = "(?:\\+91)?[6-9][0-9]{9}") String phone,
        @Email @Size(max = 254) String email,
        @NotBlank @Size(max = 160) String service,
        @NotNull LocalDate date,
        @NotNull LocalTime time,
        UUID doctorId,
        @Size(max = 2000) String message,
        @NotBlank @Pattern(regexp = "clinic_website|marketplace") String source,
        OffsetDateTime confirmationDeadline,
        @Size(max = 20) String consentVersion,
        Map<String, Object> attribution,
        @Pattern(regexp = "in_person|video") String consultationMode,
        String holdToken
    ) {
        public BookingRequest(
            UUID clinicId,
            String bookingRefPrefix,
            String name,
            String phone,
            String email,
            String service,
            LocalDate date,
            LocalTime time,
            UUID doctorId,
            String message,
            String source,
            OffsetDateTime confirmationDeadline,
            String consentVersion,
            Map<String, Object> attribution,
            String consultationMode
        ) {
            this(clinicId, bookingRefPrefix, name, phone, email, service, date, time, doctorId, message, source, confirmationDeadline, consentVersion, attribution, consultationMode, null);
        }
    }

    public record PatientUpdateRequest(
        @NotBlank String phone,
        @Size(max = 160) String service,
        LocalDate date,
        LocalTime time,
        @Size(max = 2000) String message
    ) {}

    public record PhoneRequest(@NotBlank String phone) {}

    public record LookupRequest(
        @NotBlank @Size(max = 32) String bookingRef,
        @NotBlank @Pattern(regexp = "(?:\\+91)?[6-9][0-9]{9}") String phone
    ) {}

    public record StatusRequest(
        @NotBlank @Pattern(regexp = "confirmed|checked_in|completed|no_show|cancelled|declined") String status,
        @Size(max = 500) String cancellationReason,
        @Size(max = 40) String expectedUpdatedAt
    ) {
        public StatusRequest(String status, String cancellationReason) {
            this(status, cancellationReason, null);
        }
    }

    public record ClinicalRequest(
        String clinicNotes,
        String treatmentDone,
        @jakarta.validation.constraints.DecimalMin("0.00") @jakarta.validation.constraints.Digits(integer = 10, fraction = 2) BigDecimal amountCharged,
        @Pattern(regexp = "paid|unpaid|partial") String paymentStatus,
        @Pattern(regexp = "cash|upi|card|insurance|other") String paymentMethod,
        @jakarta.validation.constraints.DecimalMin("0.00") @jakarta.validation.constraints.Digits(integer = 10, fraction = 2) BigDecimal amountPaid
    ) {}
}
