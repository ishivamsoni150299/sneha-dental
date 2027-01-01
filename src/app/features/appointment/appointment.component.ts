import { DecimalPipe, NgClass } from '@angular/common';
import type { OnChanges, OnDestroy, OnInit, SimpleChanges } from '@angular/core';
import {
  ChangeDetectionStrategy,
  Component,
  EventEmitter,
  HostListener,
  NgZone,
  Input,
  Output,
  inject,
  signal,
  viewChild,
  DOCUMENT
} from '@angular/core';
import { ReactiveFormsModule, FormBuilder, Validators } from '@angular/forms';
import { RouterLink, Router, ActivatedRoute } from '@angular/router';
import { Subscription } from 'rxjs';
import {
  AppointmentService, BookingUncertain,
  type BookingClinicContext,
} from '../../core/services/appointment.service';
import { ClinicConfigService } from '../../core/services/clinic-config.service';
import type { Doctor } from '../../core/services/doctor.service';
import {
  DoctorService,
  DEFAULT_BOOKING_SLOTS,
  filterBookableSlots,
  formatSlotDisplay,
  isPastDate,
  normalizeTimeValue,
} from '../../core/services/doctor.service';
import { MarketplaceService } from '../../core/services/marketplace.service';
import { formatDateInTimeZone } from '../../core/utils/date-input';
import { PatientAuthService } from '../../core/services/patient-auth.service';
import { AnalyticsService } from '../../core/services/analytics.service';
import { BookingOtpComponent } from '../../shared/components/booking-otp.component';

export interface VideoContactDraft {
  uid: string;
  name: string;
  phone: string;
}

export interface BookingSubmission {
  consultationMode?: 'in_person' | 'video';
  ref: string;
  name: string;
  date: string;
  time: string;
  service: string;
}

@Component({
  selector: 'app-appointment',
  standalone: true,
  imports: [DecimalPipe, NgClass, ReactiveFormsModule, RouterLink, BookingOtpComponent],
  templateUrl: './appointment.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppointmentComponent implements OnInit, OnChanges, OnDestroy {
  readonly mobileVerification = viewChild(BookingOtpComponent);
  @Input() idPrefix = 'appointment';
  @Input() embedded = false;
  @Input() requestedService = '';
  @Input() bookingContext: BookingClinicContext | null = null;
  @Input() preselectedSlot: { doctorId: string; doctorName: string; date: string; time: string } | null = null;
  @Output() readonly bookingCompleted = new EventEmitter<BookingSubmission>();
  @Output() readonly sessionExpired = new EventEmitter<VideoContactDraft>();
  @Output() readonly changeTime = new EventEmitter<void>();

  get compactVideoBooking(): boolean {
    return this.isMarketplaceBooking && this.bookingContext?.consultationMode === 'video';
  }

  get simpleBooking(): boolean {
    return this.isMarketplaceBooking && this.preselectedSlot !== null;
  }

  private readonly fb                 = inject(FormBuilder);
  private readonly appointmentService = inject(AppointmentService);
  private readonly document           = inject(DOCUMENT);
  private readonly router             = inject(Router);
  private readonly route              = inject(ActivatedRoute);
  private readonly doctorSvc          = inject(DoctorService);
  private readonly marketplace        = inject(MarketplaceService);
  readonly patientAuth        = inject(PatientAuthService);
  private readonly analytics          = inject(AnalyticsService);
  readonly clinic            = inject(ClinicConfigService);
  readonly config            = this.clinic.config;

  // ── Multi-step form state ─────────────────────────────────────────────────
  currentStep = signal<number>(1);
  readonly totalSteps = 3;
  holdToken = signal<string | null>(null);
  holdExpiresAt = signal<string | null>(null);
  readonly holdExpired = signal(false);
  private readonly zone = inject(NgZone);
  private expiryTimer?: ReturnType<typeof setTimeout>;
  private holdClockOffsetMs = 0;

  private remainingHoldMs(): number {
    return Date.parse(this.holdExpiresAt() ?? '') - (Date.now() + this.holdClockOffsetMs);
  }

  @HostListener('document:visibilitychange')
  @HostListener('window:pageshow')
  resumeHold(): void {
    if (!this.document.hidden && this.holdToken()) this.checkHoldExpiry();
  }

  private checkHoldExpiry(): void {
    clearTimeout(this.expiryTimer);
    const expires = this.holdExpiresAt();
    if (!this.simpleBooking || !expires || this.submitting()) return;
    const remaining = this.remainingHoldMs();
    if (remaining > 0) {
      this.expiryTimer = this.zone.runOutsideAngular(() =>
        setTimeout(() => this.checkHoldExpiry(), Math.min(remaining, 2147483647)));
      return;
    }
    this.holdToken.set(null);
    this.holdExpiresAt.set(null);
    this.holdExpired.set(true);
    this.retryAction=undefined; this.canRetry.set(false);
    this.error.set('Your temporary reservation expired. Retry this time to check availability or choose another time.');
  }
  holdingSlot = signal(false);

  readonly stepLabels = [
    { num: 1, title: 'Service & Schedule', short: 'Service' },
    { num: 2, title: 'Your Details',       short: 'Details' },
    { num: 3, title: 'Confirm & Book',     short: 'Confirm' },
  ];

  /** Fields that must be valid before advancing from each step */
  private readonly stepFields: Record<number, string[]> = {
    1: ['service', 'date', 'time'],
    2: ['name', 'phone'],
    3: [],
  };

  private async acquireSlotHold(): Promise<boolean> {
    const request = ++this.holdRequest;
    const clinicId = this.bookingContext?.clinicId ?? this.clinic.config.clinicId;
    const date = this.form.get('date')?.value;
    const time = this.form.get('time')?.value;
    const doctorId = this.selectedDoctorId() || null;
    if (!clinicId || !date || !time) return true;

    this.holdingSlot.set(true);
    this.error.set(null);
    try {
      if (this.holdToken()) {
        const token = this.holdToken()!;
        this.holdToken.set(null);
        this.holdExpiresAt.set(null);
        await this.appointmentService.releaseHold(token);
      }
      if (request !== this.holdRequest) return false;
      const res = await this.appointmentService.holdSlot(clinicId, date, time, doctorId);
      if (request !== this.holdRequest) {
        await this.appointmentService.releaseHold(res.holdToken);
        return false;
      }
      this.holdToken.set(res.holdToken);
      this.holdClockOffsetMs = res.clockOffsetMs ?? 0;
      this.holdExpiresAt.set(res.expiresAt);
      this.checkHoldExpiry();
      return true;
    } catch (err: unknown) {
      if (request !== this.holdRequest) return false;
      const msg = err instanceof Error ? err.message : 'That slot is temporarily held by another patient. Please choose another slot.';
      this.error.set(msg);
      return false;
    } finally {
      if (request === this.holdRequest) this.holdingSlot.set(false);
    }
  }

  async nextStep() {
    if (this.holdingSlot()) return;
    const step = this.currentStep();
    const fields = this.stepFields[step] ?? [];
    fields.forEach(f => { this.form.get(f)!.markAsTouched(); });
    const hasErrors = fields.some(f => this.form.get(f)!.invalid);
    if (hasErrors) {
      this.focusFirstInvalidField(fields);
      return;
    }
    if (step === 1) {
      const ok = await this.acquireSlotHold();
      if (!ok) return;
      if (!this.bookingContext) this.analytics.trackBeginBooking({
        service: this.form.get('service')?.value || undefined,
        clinic_id: this.clinic.config.clinicId,
        consultation_mode: 'in_person',
        doctor_name: this.selectedDoctor?.name,
      });
    }
    if (step < this.totalSteps) {
      this.currentStep.set(step + 1);
      this.scrollToBookingForm();
    }
  }

  prevStep() {
    const step = this.currentStep();
    if (step === 2 && this.compactVideoBooking) {
      this.changeTime.emit();
      return;
    }
    if (step > 1) {
      this.currentStep.set(step - 1);
      this.scrollToBookingForm();
    }
  }

  goToStep(target: number) {
    // Only allow jumping back to a completed step
    if (target < this.currentStep() && target >= 1) {
      this.currentStep.set(target);
      this.scrollToBookingForm();
    }
  }

  isStepComplete(step: number): boolean {
    return (this.stepFields[step] ?? []).every(f => !this.form.get(f)!.invalid);
  }

  // ── Form state ────────────────────────────────────────────────────────────
  submitting = signal(false);
  error      = signal<string | null>(null);

  // ── Doctor state ──────────────────────────────────────────────────────────
  doctors          = signal<Doctor[]>([]);
  doctorsLoading   = signal(true);
  selectedDoctorId = signal<string>('');
  doctorSchedulesRequired = signal(false);
  doctorLoadFailed = signal(false);
  readonly slotLoadFailed = signal(false);
  private slotRequest = 0;
  private holdRequest = 0;
  availableSlots   = signal<string[]>([]);
  slotsLoading     = signal(false);

  readonly formatSlotDisplay = formatSlotDisplay;

  get services(): string[] {
    if (this.bookingContext?.consultationMode === 'video') return ['Video Consultation'];
    const services = this.bookingContext?.services ?? this.config.services;
    return [...services.map(service => service.name), 'Other / Not Sure'];
  }

  get clinicDisplayName(): string {
    return this.bookingContext?.displayName ?? this.clinic.displayName;
  }

  get isClinicOpenNow(): boolean {
    return this.bookingContext?.isOpenNow ?? this.clinic.isOpenNow;
  }

  get hasWhatsapp(): boolean {
    return Boolean(this.bookingContext?.whatsappNumber ?? (this.clinic.hasWhatsapp ? this.config.whatsappNumber : ''));
  }

  get whatsappNumber(): string {
    return this.bookingContext?.whatsappNumber ?? this.config.whatsappNumber;
  }

  get clinicHours() {
    return this.bookingContext?.hours ?? this.config.hours;
  }

  get isMarketplaceBooking(): boolean {
    return this.bookingContext?.source === 'marketplace';
  }

  get privacyRoute(): string {
    return this.isMarketplaceBooking ? '/business/privacy' : '/privacy';
  }

  get termsRoute(): string {
    return this.isMarketplaceBooking ? '/business/terms' : '/terms';
  }

  /** Fallback time slots when no doctor is selected or no doctors configured. */
  readonly fallbackSlots = DEFAULT_BOOKING_SLOTS;

  readonly nextSteps = [
    { text: 'Submit the form in under 60 seconds' },
    { text: 'Wait for the clinic to confirm availability' },
    { text: 'Visit at the confirmed time with your booking reference' },
  ];

  readonly quickDates = Array.from({ length: 3 }, (_, offset) => {
    const date = new Date(Date.now() + offset * 86400000);
    return {
      value: formatDateInTimeZone(date),
      label: offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : date.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short' }),
      meta: date.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }),
    };
  });

  form = this.fb.group({
    name:    ['', [Validators.required, Validators.minLength(2)]],
    phone:   ['', [Validators.required, Validators.pattern(/^[6-9]\d{9}$/)]],
    email:   ['', [Validators.email]],
    service: ['', Validators.required],
    date:    ['', Validators.required],
    time:    ['', Validators.required],
    message: [''],
    privacyAccepted: [false, Validators.requiredTrue],
  });

  private readonly subs = new Subscription();
  private initialized = false;

  ngOnInit() {
    // Pre-fill service from ?service= query param
    const preService = this.embedded ? this.requestedService : this.route.snapshot.queryParamMap.get('service');
    if (preService) {
      const match = this.services.find(s => s.toLowerCase() === preService.toLowerCase()) ?? preService;
      this.form.patchValue({ service: match });
    }
    if (this.bookingContext?.consultationMode === 'video') this.form.patchValue({ service: 'Video Consultation' });
    const patient = this.patientAuth.user();
    if (patient) {
      const phone = (patient.phoneNumber ?? '').replace(/^\+91/, '');
      this.form.patchValue({ email: patient.emailVerified ? patient.email ?? '' : '', phone: /^[6-9]\d{9}$/.test(phone) ? phone : '' });
    }

    if (this.bookingContext) {
      this.doctors.set(this.bookingContext.doctors.filter(doctor => doctor.available));
      this.doctorSchedulesRequired.set(this.bookingContext.doctors.length > 0);
      this.doctorsLoading.set(false);
    }

    // Clinic-domain routes load their doctors here. Marketplace doctors arrive
    // through the explicit booking context instead.
    const clinicId = this.bookingContext ? null : this.clinic.config.clinicId;
    if (clinicId) {
      this.doctorSvc.getDoctors(clinicId).then(docs => {
        this.doctors.set(docs.filter(d => d.available));
        this.doctorSchedulesRequired.set(docs.length > 0);
        void this.refreshSlots();
      }).catch(() => { this.doctorLoadFailed.set(true); }).finally(() => {
        this.doctorsLoading.set(false);
      });
    } else {
      this.doctorsLoading.set(false);
    }

    // When date or selected doctor changes, reload available slots
    this.subs.add(
      this.form.get('date')!.valueChanges.subscribe(() => {
        this.form.patchValue({ time: '' }, { emitEvent: false });
        this.validateScheduleFields();
        void this.refreshSlots();
      })
    );

    this.subs.add(
      this.form.get('time')!.valueChanges.subscribe(() => { this.validateScheduleFields(); })
    );
    this.initialized = true;
    if (this.bookingContext) {
      if (this.preselectedSlot) void this.applyPreselectedSlot();
      else void this.prefillRequestedSlot();
    }
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (this.initialized && changes['preselectedSlot'] && this.preselectedSlot) {
      void this.applyPreselectedSlot();
    }
  }

  private async applyPreselectedSlot(): Promise<void> {
    clearTimeout(this.expiryTimer);
    this.holdExpired.set(false);
    this.holdRequest++;
    this.holdingSlot.set(false);
    const slot = this.preselectedSlot;
    if (!slot) return;
    if (isPastDate(slot.date) || !this.doctors().some(doctor => doctor.id === slot.doctorId)) {
      this.error.set('This time is no longer available. Choose another time.');
      return;
    }
    this.selectedDoctorId.set(slot.doctorId);
    this.form.patchValue({ date: slot.date, time: '' }, { emitEvent: false });
    await this.refreshSlots();
    const time = normalizeTimeValue(slot.time);
    if (this.preselectedSlot === slot && this.timeSlots.includes(time)) {
      this.form.patchValue({ time });
      this.validateScheduleFields();
      if (!this.form.controls.service.value) this.form.patchValue({ service: 'Other / Not Sure' });
      this.currentStep.set(1);
      await this.nextStep();
    } else if (this.preselectedSlot === slot) {
      this.error.set(this.slotLoadFailed() ? 'We could not check this time. Retry below.' : 'This time is no longer available. Choose another time.');
    }
  }

  private async prefillRequestedSlot(): Promise<void> {
    const startsAt = this.route.snapshot.queryParamMap.get('startsAt');
    const doctorId = this.route.snapshot.queryParamMap.get('doctorId');
    if (!startsAt || !doctorId || !this.doctors().some(doctor => doctor.id === doctorId)) return;
    const instant = new Date(startsAt);
    if (!Number.isFinite(instant.getTime()) || instant.getTime() <= Date.now()) return;
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(instant);
    const part = (type: string) => parts.find(item => item.type === type)?.value ?? '';
    const date = `${part('year')}-${part('month')}-${part('day')}`;
    const time = `${part('hour')}:${part('minute')}`;
    this.selectedDoctorId.set(doctorId);
    this.form.patchValue({ date }, { emitEvent: false });
    await this.refreshSlots();
    if (this.selectedDoctorId() === doctorId && this.form.get('date')?.value === date && this.timeSlots.includes(time)) {
      this.form.patchValue({ time });
    }
  }

  ngOnDestroy() {
    this.gone=true; this.retryAction=undefined;
    clearTimeout(this.expiryTimer);
    this.holdRequest++;
    this.slotRequest++;
    this.subs.unsubscribe();
    const token = this.holdToken();
    if (token) {
      void this.appointmentService.releaseHold(token);
    }
  }

  onDoctorSelectionChange(event: Event): void {
    this.selectDoctor((event.target as HTMLSelectElement).value);
  }

  selectDoctor(doctorId: string) {
    this.selectedDoctorId.set(doctorId);
    this.form.patchValue({ time: '' }); // clear time when switching doctor
    this.validateScheduleFields();
    void this.refreshSlots();
  }

  selectQuickDate(date: string): void {
    this.form.get('date')?.setValue(date);
    this.form.get('date')?.markAsTouched();
  }

  private async refreshSlots() {
    const request = ++this.slotRequest;
    this.slotLoadFailed.set(false);
    const doctorId = this.selectedDoctorId();
    const date     = this.form.get('date')!.value;
    this.availableSlots.set([]);
    if (!date) {
      this.slotsLoading.set(false);
      this.availableSlots.set([]);
      this.validateScheduleFields();
      return;
    }

    const doctors = doctorId ? this.doctors().filter(d => d.id === doctorId) : this.doctors();

    this.slotsLoading.set(true);
    try {
      const slug = this.bookingContext?.attribution?.marketplaceSlug;
      const results = this.bookingContext?.source === 'marketplace' && typeof slug === 'string'
        ? [(await this.marketplace.getAvailability(slug, 1, date)).days
          .filter(day => day.date === date)
          .flatMap(day => day.slots)
          .filter(slot => doctors.some(doctor => doctor.id === slot.doctorId))
          .map(slot => normalizeTimeValue(slot.time))]
        : await Promise.all(doctors.map(doctor => this.doctorSvc.getAvailableSlots(
          this.bookingContext?.clinicId ?? this.clinic.config.clinicId!, doctor, date
        )));
      if (request === this.slotRequest) this.availableSlots.set([...new Set(results.flat())].sort());
    } catch {
      if (request === this.slotRequest) {
        this.availableSlots.set([]);
        this.slotLoadFailed.set(true);
      }
    } finally {
      if (request === this.slotRequest) {
        this.slotsLoading.set(false);
        this.validateScheduleFields();
      }
    }
  }

  async retrySelectedTime(): Promise<void> {
    // The retry button is removed as soon as the error clears.
    this.document.getElementById('quick-booking-title')?.focus();
    this.error.set(null);
    await this.applyPreselectedSlot();
  }

  get selectedDoctor(): Doctor | undefined {
    return this.doctors().find(d => d.id === this.selectedDoctorId());
  }

  get timeSlots(): string[] {
    // Show doctor's specific slots when available, else fallback
    const slots = this.availableSlots();
    if (this.doctorsLoading() || this.doctorLoadFailed()) return [];
    const scheduled = this.selectedDoctorId() || this.doctorSchedulesRequired() || this.doctors().length;
    const date = String(this.form.get('date')?.value ?? '');
    const options = scheduled ? slots : this.fallbackSlots;
    return date ? filterBookableSlots(date, options) : options;
  }

  get selectedServiceLabel(): string {
    return String(this.form.get('service')?.value || 'Choose a service');
  }

  get selectedServicePrice(): string {
    const name = this.form.get('service')?.value;
    if (!name) return '';
    const services = this.bookingContext?.services ?? this.config.services;
    return services.find(service => service.name === name)?.price ?? '';
  }

  get selectedDateLabel(): string {
    const value = this.form.get('date')?.value;
    if (!value) return 'Pick a preferred date';
    return new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });
  }

  get selectedTimeLabel(): string {
    const value = this.form.get('time')?.value;
    if (!value) return 'Select a time';
    return formatSlotDisplay(String(value));
  }

  get selectedDoctorLabel(): string {
    return this.selectedDoctor?.name || 'First available doctor';
  }

  get confirmationWindowLabel(): string {
    return this.isClinicOpenNow ? 'Within 2 working hours' : 'Next working window';
  }

  doctorInitials(name: string): string {
    return name.split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase();
  }

  get minDate() {
    return formatDateInTimeZone(new Date());
  }

  isInvalid(field: string) {
    const ctrl = this.form.get(field);
    return ctrl?.invalid && ctrl?.touched;
  }

  private focusFirstInvalidField(fields: readonly string[]): void {
    for (const fieldName of fields) {
      if (!this.form.get(fieldName)?.invalid) continue;

      const field = document.getElementById(`${this.idPrefix}-${fieldName}`);
      if (!field) continue;

      field.closest('details')?.setAttribute('open', '');
      field.focus({ preventScroll: true });
      field.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
  }

  private scrollToBookingForm(): void {
    document.getElementById(`${this.idPrefix}-booking-form`)?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  }

  private validateScheduleFields() {
    const dateCtrl = this.form.get('date');
    const timeCtrl = this.form.get('time');
    if (!dateCtrl || !timeCtrl) return;

    const date = String(dateCtrl.value ?? '');
    const time = String(timeCtrl.value ?? '');

    if (date && isPastDate(date)) {
      dateCtrl.setErrors({ ...(dateCtrl.errors ?? {}), pastDate: true });
    } else if (dateCtrl.errors?.['pastDate']) {
      const rest = { ...dateCtrl.errors };
      delete rest['pastDate'];
      dateCtrl.setErrors(Object.keys(rest).length ? rest : null);
    }

    const slotOptions = this.timeSlots;
    if (time && date && !slotOptions.includes(time)) {
      timeCtrl.setErrors({ ...(timeCtrl.errors ?? {}), pastTime: true });
    } else if (timeCtrl.errors?.['pastTime']) {
      const rest = { ...timeCtrl.errors };
      delete rest['pastTime'];
      timeCtrl.setErrors(Object.keys(rest).length ? rest : null);
    }
  }

  get whatsappUrl(): string {
    const { name, service, date } = this.form.value;
    let msg = `Hi ${this.clinicDisplayName}! `;
    if (name)    msg += `My name is ${name}. `;
    if (service) msg += `I would like to book for ${service}. `;
    if (date)    msg += `Preferred date: ${date}. `;
    msg += 'Please confirm an available slot.';
    return this.bookingContext
      ? `https://wa.me/${this.whatsappNumber}?text=${encodeURIComponent(msg)}`
      : this.clinic.whatsappUrl(msg);
  }

  readonly uncertain = signal(false);
  readonly canRetry = signal(false);
  readonly checking = signal(false);
  readonly recoveryMessage = signal('');
  private retryAction?: () => Promise<void>;
  private gone = false;

  private focusRecovery() {
    setTimeout(() => {
      if (!this.gone) this.document.getElementById(this.idPrefix+'-uncertain')?.focus();
    });
  }

  async retryOriginal() {
    if (this.submitting() || !this.retryAction || !this.canRetry()) return;
    if (navigator.onLine === false) {
      this.recoveryMessage.set('You’re offline. Reconnect before checking My visits or retrying.');
      this.focusRecovery();
      return;
    }
    const run = this.retryAction;
    this.retryAction = undefined;
    this.canRetry.set(false);
    this.submitting.set(true);
    this.checking.set(true);
    try { await run(); }
    catch { this.recoveryMessage.set('We still can’t confirm the request. Check My visits before choosing another time.'); }
    finally {
      this.submitting.set(false);
      this.checking.set(false);
      this.checkHoldExpiry();
      this.focusRecovery();
    }
  }

  async onSubmit() {
    if (this.uncertain()) return;
    if (this.bookingContext?.consultationMode === 'video' && !this.patientAuth.isSignedIn()) {
      this.error.set('Sign in to your patient account before booking a video consultation.');
      return;
    }
    if (this.submitting() || this.holdingSlot()) {
      return;
    }

    this.form.markAllAsTouched();
    if (this.simpleBooking && this.preselectedSlot) {
      if (this.slotsLoading() || !this.holdToken()) return;
      if (!(this.remainingHoldMs() > 0)) {
        this.checkHoldExpiry();
        return;
      }
      const { date, time } = this.preselectedSlot;
      if (!(Date.parse(`${date}T${time}+05:30`) > Date.now())) {
        this.error.set('This time has passed. Select Change time to choose another appointment.');
        return;
      }
    }
    this.validateScheduleFields();
    if (this.form.invalid) {
      this.focusFirstInvalidField([
        'service', 'date', 'time', 'name', 'phone', 'email', 'privacyAccepted',
      ]);
      return;
    }

    if (!this.mobileVerification()?.canSubmit()) return;
    const uid = this.bookingContext?.consultationMode === 'video' ? this.patientAuth.user()?.uid : null;
    this.submitting.set(true);
    this.error.set(null);

    const val = this.form.value;
    const guarded = this.simpleBooking && this.document.documentElement.hasAttribute('data-mdp-android');
    const hold = this.holdToken();
    const context = this.bookingContext;
    const price = this.selectedServicePrice;
    const owner = this.patientAuth.user()?.uid;
    const started = performance.now();
    const lifetime = Math.min(600000,this.remainingHoldMs());
    try {
      const doctor = this.selectedDoctor;
      const ref = await this.appointmentService.bookAppointment({
        name:       val.name!,
        phone:      val.phone!,
        email:      val.email || undefined,
        service:    val.service!,
        date:       val.date!,
        time:       val.time!,
        doctorId:   doctor?.id,
        doctorName: doctor?.name,
        message:    val.message || undefined,
        patientUid: this.patientAuth.matchingPatientUid(val.phone!),
      }, this.bookingContext ?? undefined, this.holdToken() ?? undefined, this.mobileVerification()?.proof() || undefined, guarded);
      if (this.gone || (guarded && (this.holdToken()!==hold || this.patientAuth.user()?.uid!==owner))) return;
      this.holdToken.set(null);
      this.holdExpiresAt.set(null);
      const submission: BookingSubmission = {
        consultationMode: this.bookingContext?.consultationMode ?? 'in_person',
        ref,
        name: val.name!,
        date: val.date!,
        time: val.time!,
        service: val.service!,
      };
      this.analytics.trackBookingSubmitted({
        booking_ref: ref,
        service: val.service!,
        clinic_id: this.bookingContext?.clinicId ?? this.clinic.config.clinicId,
        consultation_mode: submission.consultationMode,
        doctor_name: doctor?.name,
        is_independent: this.bookingContext?.isIndependent ?? false,
      });
      if (this.bookingContext) {
        this.bookingCompleted.emit(submission);
        return;
      }
      void this.router.navigate(['/appointment/confirmed'], {
        state: { submittedRequestRef: submission.ref },
        info: submission,
      });
    } catch (e) {
      if (this.gone) return;
      if (e instanceof BookingUncertain) {
        this.uncertain.set(true);
        this.focusRecovery();
        const slug=context?.attribution?.marketplaceSlug;
        const replay=e.replay;
        if (!owner || !context || !slug || !replay || !e.sameSession?.()) return;
        const valid=()=>!this.gone && e.sameSession?.() && this.patientAuth.user()?.uid===owner &&
          this.holdToken()===hold && this.remainingHoldMs()>0 && performance.now()-started<lifetime &&
          Date.parse(val.date+'T'+val.time+'+05:30')>Date.now();
        if (!valid()) return;
        this.canRetry.set(true);
        this.retryAction=async()=>{
          if (!valid()) throw new Error();
          const fresh=await Promise.race([
            this.marketplace.getVerifiedClinicBySlug(slug),
            new Promise<never>((_,reject)=>setTimeout(reject,10000))
          ]);
          if (!valid() || !fresh || fresh.id!==context.clinicId || !fresh.marketplaceProfile?.acceptingNewPatients) throw new Error();
          const video=context.consultationMode==='video';
          const fee=fresh.marketplaceProfile.videoConsultationFee;
          const service=fresh.services?.find(item=>item.name===val.service);
          const currentPrice=video ? (fee==null ? '' : '₹'+fee) : service?.price ?? '';
          if (currentPrice!==price || (!video && (!service || context.consultationFee!==fresh.marketplaceProfile.consultationFee)) || (video && !fresh.isIndependent && !fresh.marketplaceProfile.videoConsultationEnabled)) {
            this.recoveryMessage.set('The fee or service may have changed. Check My visits and review current details before booking again.');
            return;
          }
          // The original hold is the only permitted reservation. An occupied slot may be our own receipt.
          const ref=await replay();
          if(this.gone || !e.sameSession?.() || this.holdToken()!==hold) return;
          this.holdToken.set(null);
          this.holdExpiresAt.set(null);
          this.bookingCompleted.emit({ref,name:val.name!,date:val.date!,time:val.time!,service:val.service!,consultationMode:context.consultationMode});
        };
        return;
      }
      const code = e instanceof Error && 'code' in e ? e.code : null;
      if (uid && (code === 'auth/invalid-credential' || code === 'auth/session-expired')) {
        const { name, phone } = this.form.getRawValue();
        this.sessionExpired.emit({ uid, name: name ?? '', phone: phone ?? '' });
        return;
      }
      console.error('[Appointment] Booking failed:', e);
      const message = e instanceof Error && e.message
        ? e.message
        : 'Something went wrong. Please try again or WhatsApp us.';
      this.error.set(message);
    } finally {
      this.submitting.set(false);
      this.checkHoldExpiry();
    }
  }
}
