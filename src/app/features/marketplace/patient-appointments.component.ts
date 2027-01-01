import { AuthFacade } from "../../core/services/auth-facade.service";
import { MobileEnrollmentComponent } from './mobile-enrollment.component';
import { ChangeDetectionStrategy, Component, DOCUMENT, Injector, OnInit, afterNextRender, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  PatientAppointmentApiService,
  type PatientAppointmentSummary,
} from '../../core/services/patient-appointment-api.service';
import { PatientAuthService } from '../../core/services/patient-auth.service';
import { formatSlotDisplay } from '../../core/services/doctor.service';
import { formatDateInTimeZone } from '../../core/utils/date-input';
import { VideoConsultationComponent } from '../../shared/components/video-consultation/video-consultation.component';

type AccountStep = 'sign-in' | 'appointments';

@Component({
  selector: 'app-patient-appointments',
  standalone: true,
  imports: [MobileEnrollmentComponent, ReactiveFormsModule, RouterLink, VideoConsultationComponent],
  templateUrl: './patient-appointments.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PatientAppointmentsComponent implements OnInit {
  readonly mobileSetup = signal(false);
  readonly androidApp = !!inject(DOCUMENT).documentElement.dataset['mdpAndroid'];
  private readonly injector = inject(Injector);

  readonly visitHeading = computed(() => {
    const first = this.orderedAppointments()[0];
    if (!first || first.date < this.minDate || !['pending', 'confirmed', 'checked_in'].includes(first.status)) return 'Visits';
    if (first.date === this.minDate) return 'Today';
    return first.status === 'pending' ? 'Requested visit' : 'Next visit';
  });

  focusVisit(card: HTMLElement, target: string): void {
    if (!this.androidApp) return;
    afterNextRender(() => {
      const control = card.querySelector<HTMLElement>(target);
      control?.focus({ preventScroll: true });
      control?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, { injector: this.injector });
  }

  private readonly router = inject(Router);
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  readonly patientAuth = inject(PatientAuthService);
  readonly access=inject(AuthFacade);
  readonly backup=signal("");
  readonly generating=signal(false);
  async createBackup() {
    if(this.generating()) return;
    this.generating.set(true);
    try { this.backup.set(await this.access.patientBackup()); }
    catch { this.backup.set("unavailable"); }
    finally { this.generating.set(false); }
    setTimeout(()=>this.backup.set(""),60000);
  }
  private readonly patientApi = inject(PatientAppointmentApiService);
  readonly step = signal<AccountStep>('sign-in');
  readonly accountLabel = signal('');
  readonly claimChallengeId = signal<string | null>(null);
  readonly appointments = signal<PatientAppointmentSummary[]>([]);
  readonly orderedAppointments = computed(() => {
    const today = formatDateInTimeZone();
    const upcoming = (visit: PatientAppointmentSummary) =>
      ['pending', 'confirmed', 'checked_in'].includes(visit.status) && visit.date >= today;
    return this.appointments().slice().sort((a, b) => {
      const aUpcoming = upcoming(a);
      const bUpcoming = upcoming(b);
      if (aUpcoming !== bUpcoming) return aUpcoming ? -1 : 1;
      const order = `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`);
      return aUpcoming ? order : -order;
    });
  });
  readonly loading = signal(false);
  readonly claiming = signal(false);
  readonly mutatingId = signal<string | null>(null);
  readonly confirmCancelId = signal<string | null>(null);
  readonly cancelError = signal<string | null>(null);
  readonly cancelledAppointmentId = signal<string | null>(null);
  readonly rescheduledAppointmentId = signal<string | null>(null);
  readonly rescheduleId = signal<string | null>(null);
  readonly reviewId = signal<string | null>(null);
  readonly rescheduleSlots = signal<string[]>([]);
  readonly loadingRescheduleSlots = signal(false);
  readonly rescheduleAvailabilityError = signal<string | null>(null);
  readonly rescheduleSaveError = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly claimMessage = signal<string | null>(null);
  readonly claimError = signal<string | null>(null);
  readonly formatSlotDisplay = formatSlotDisplay;
  readonly minDate = formatDateInTimeZone();
  private availabilityRequest = 0;

  readonly claimForm = this.fb.nonNullable.group({
    bookingRef: ['', [Validators.required, Validators.pattern(/^[A-Za-z0-9]{1,20}-[A-Za-z0-9]{8}$/)]],
  });
  readonly claimCodeForm = this.fb.nonNullable.group({
    code: ['', [Validators.required, Validators.pattern(/^\d{8}$/)]],
  });
  readonly rescheduleForm = this.fb.nonNullable.group({
    date: ['', Validators.required],
    time: ['', Validators.required],
  });
  readonly reviewForm = this.fb.nonNullable.group({
    rating: [5, [Validators.required, Validators.min(1), Validators.max(5)]],
    text: ['', [Validators.maxLength(1200)]],
    anonymous: [false],
  });

  async ngOnInit(): Promise<void> {
    const claim = this.route.snapshot.queryParamMap.get('claim');
    if (claim) this.claimForm.controls.bookingRef.setValue(claim.toUpperCase());
    await this.patientAuth.ready;
    if (this.patientAuth.isSignedIn()) await this.loadSession();
    else if (!this.patientAuth.role()) await this.openSignIn();
  }

  async openSignIn(): Promise<void> {
    await this.router.navigate(['/account'], { queryParams: { returnUrl: this.router.url }, replaceUrl: true });
  }

  private checking?: { owner: string; id: string; date?: string; time?: string };
  readonly visitNotice = signal('');

  private async reconcile(owner: string | undefined, id: string, date?: string, time?: string): Promise<void> {
    this.mutatingId.set(null);
    this.closeReschedule();
    this.closeCancel();
    this.appointments.set([]);
    this.accountLabel.set('');
    if (!owner || owner !== this.patientAuth.user()?.uid) {
      this.error.set('Sign in again to check your visits.');
      return;
    }
    this.checking = { owner, id, date, time };
    await this.loadSession();
  }

  async loadSession(): Promise<void> {
    if (this.loading() || this.mutatingId()) return;
    if (this.androidApp) {
      this.closeReschedule();
      this.closeCancel();
    }
    const check = this.checking;
    this.visitNotice.set(check ? 'Checking your visit…' : '');
    this.loading.set(true);
    this.error.set(null);
    try {
      const session = await this.patientApi.session();
      this.cancelledAppointmentId.set(null);
      this.rescheduledAppointmentId.set(null);
      if (check && check.owner === this.patientAuth.user()?.uid) {
        const current = session.appointments.find(item => item.id === check.id);
        if (!check.date && current?.status === 'cancelled') {
          this.cancelledAppointmentId.set(current.id);
          this.visitNotice.set('Cancellation verified.');
        } else if (check.date && current?.date === check.date && current.time.slice(0, 5) === check.time
            && ['pending','confirmed'].includes(current.status)) {
          this.rescheduledAppointmentId.set(current.id);
          this.visitNotice.set(current.status === 'pending' ? 'New time requested. Awaiting clinic confirmation.' : 'New time confirmed by the clinic.');
        } else {
          this.visitNotice.set('Change unconfirmed. Check the latest visit below or contact the clinic before trying again.');
        }
      } else this.visitNotice.set('');
      this.checking = undefined;
      this.accountLabel.set(session.profile.accountLabel);
      this.appointments.set(session.appointments);
      this.step.set('appointments');
    } catch (error) {
      if (this.androidApp) {
        this.appointments.set([]);
        this.accountLabel.set('');
        this.closeReschedule();
        this.closeCancel();
      }
      this.visitNotice.set('');
      this.error.set(check ? 'Could not verify the change. Refresh to check before trying again.' : this.androidApp ? 'Visits unavailable. Check your connection and try again.' : this.errorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  normaliseBookingRef(event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = input.value.toUpperCase().replace(/\s+/g, '').replace(/[^A-Z0-9-]/g, '');
    input.value = value;
    this.claimForm.controls.bookingRef.setValue(value, { emitEvent: false });
    this.claimChallengeId.set(null);
    this.claimCodeForm.reset();
    this.claimMessage.set(null);
    this.claimError.set(null);
  }

  async claimBooking(): Promise<void> {
    this.claimForm.markAllAsTouched();
    if (this.claimForm.invalid || this.claiming()) return;
    this.claiming.set(true);
    this.claimError.set(null);
    this.claimMessage.set(null);
    this.claimChallengeId.set(null);
    this.claimCodeForm.reset();
    try {
      this.claimChallengeId.set(await this.patientApi.requestClaim(this.claimForm.controls.bookingRef.value));
      this.claimMessage.set('Check the email used for the booking, including spam. Enter the latest 8-digit code below. If you booked without an email, contact the clinic.');
    } catch (error) {
      this.claimError.set(this.errorMessage(error));
    } finally {
      this.claiming.set(false);
    }
  }

  async completeClaim(): Promise<void> {
    this.claimCodeForm.markAllAsTouched();
    const challengeId = this.claimChallengeId();
    if (!challengeId || this.claimCodeForm.invalid || this.claiming()) return;
    this.claiming.set(true);
    this.claimError.set(null);
    try {
      const appointment = await this.patientApi.completeClaim(challengeId, this.claimCodeForm.controls.code.value);
      this.replaceAppointment(appointment);
      this.claimForm.reset();
      this.claimCodeForm.reset();
      this.claimChallengeId.set(null);
      this.claimMessage.set('Appointment linked to your account.');
    } catch (error) {
      this.claimError.set(this.errorMessage(error));
    } finally {
      this.claiming.set(false);
    }
  }

  async openReschedule(appointment: PatientAppointmentSummary): Promise<void> {
    if (this.mutatingId()) return;
    this.confirmCancelId.set(null);
    this.rescheduleId.set(appointment.id);
    this.rescheduledAppointmentId.set(null);
    this.rescheduleForm.reset({ date: appointment.date, time: '' });
    this.error.set(null);
    await this.loadRescheduleAvailability();
  }

  onRescheduleDateChange(): void {
    this.rescheduleForm.controls.time.setValue('');
    void this.loadRescheduleAvailability();
  }

  closeReschedule(): void {
    if (this.mutatingId()) return;
    this.availabilityRequest += 1;
    this.loadingRescheduleSlots.set(false);
    this.rescheduleSlots.set([]);
    this.rescheduleAvailabilityError.set(null);
    this.rescheduleSaveError.set(null);
    this.rescheduleId.set(null);
  }

  async loadRescheduleAvailability(): Promise<void> {
    const appointmentId = this.rescheduleId();
    const date = this.rescheduleForm.controls.date.value;
    const request = ++this.availabilityRequest;
    this.rescheduleSlots.set([]);
    this.rescheduleForm.controls.time.setValue('');
    this.rescheduleAvailabilityError.set(null);
    this.rescheduleSaveError.set(null);
    if (!appointmentId || !date) {
      this.loadingRescheduleSlots.set(false);
      return;
    }
    this.loadingRescheduleSlots.set(true);
    this.error.set(null);
    try {
      const slots = await this.patientApi.availability(appointmentId, date);
      if (request !== this.availabilityRequest) return;
      const visit = this.appointments().find(item => item.id === appointmentId);
      const alternatives = this.androidApp && visit
        ? slots.filter(slot => (visit.date !== date || visit.time.slice(0, 5) !== slot.slice(0, 5))
          && Date.parse(date + 'T' + slot + '+05:30') > Date.now())
        : slots;
      this.rescheduleSlots.set(alternatives);
      if (!alternatives.includes(this.rescheduleForm.controls.time.value)) {
        this.rescheduleForm.controls.time.setValue('');
      }
    } catch (error) {
      if (request === this.availabilityRequest) this.rescheduleAvailabilityError.set(this.errorMessage(error));
    } finally {
      if (request === this.availabilityRequest) this.loadingRescheduleSlots.set(false);
    }
  }

  async saveReschedule(): Promise<void> {
    this.rescheduleForm.markAllAsTouched();
    const appointmentId = this.rescheduleId();
    if (!appointmentId || this.rescheduleForm.invalid || this.loading() || this.mutatingId() || this.loadingRescheduleSlots()
      || this.rescheduleAvailabilityError() || !this.rescheduleSlots().includes(this.rescheduleForm.controls.time.value)) return;
    this.visitNotice.set('');
    this.mutatingId.set(appointmentId);
    this.rescheduleSaveError.set(null);
    const owner = this.patientAuth.user()?.uid;
    const { date, time } = this.rescheduleForm.getRawValue();
    try {
      const updated = await this.patientApi.reschedule(appointmentId, date, time);
      this.replaceAppointment(updated);
      this.rescheduledAppointmentId.set(updated.id);
      this.mutatingId.set(null);
      this.closeReschedule();
    } catch (error) {
      if (this.androidApp) await this.reconcile(owner, appointmentId, date, time);
      else this.rescheduleSaveError.set(this.errorMessage(error));
    } finally {
      this.mutatingId.set(null);
    }
  }

  openCancel(appointment: PatientAppointmentSummary): void {
    if (this.mutatingId() || !this.canCancel(appointment)) return;
    this.closeReschedule();
    this.cancelError.set(null);
    this.confirmCancelId.set(appointment.id);
  }

  closeCancel(): void {
    if (this.mutatingId()) return;
    this.confirmCancelId.set(null);
    this.cancelError.set(null);
  }

  async cancelAppointment(appointmentId: string): Promise<void> {
    if (this.loading() || this.mutatingId() || this.confirmCancelId() !== appointmentId) return;
    const owner = this.patientAuth.user()?.uid;
    this.visitNotice.set('');
    this.mutatingId.set(appointmentId);
    this.cancelError.set(null);
    try {
      this.replaceAppointment(await this.patientApi.cancel(appointmentId));
      this.confirmCancelId.set(null);
      this.cancelledAppointmentId.set(appointmentId);
    } catch (error) {
      if (this.androidApp) await this.reconcile(owner, appointmentId);
      else this.cancelError.set(this.errorMessage(error));
    } finally {
      this.mutatingId.set(null);
    }
  }

  openReview(appointmentId: string): void {
    this.reviewForm.reset({ rating: 5, text: '', anonymous: false });
    this.reviewId.set(appointmentId);
    this.error.set(null);
  }

  async submitReview(appointmentId: string): Promise<void> {
    this.reviewForm.markAllAsTouched();
    if (this.reviewForm.invalid || this.mutatingId()) return;
    this.visitNotice.set('');
    this.mutatingId.set(appointmentId);
    this.error.set(null);
    try {
      const { rating, text, anonymous } = this.reviewForm.getRawValue();
      const review = await this.patientApi.submitReview(appointmentId, rating, text, anonymous);
      this.appointments.update(appointments => appointments.map(appointment => (
        appointment.id === appointmentId ? { ...appointment, review } : appointment
      )));
      this.reviewId.set(null);
    } catch (error) {
      this.error.set(this.errorMessage(error));
    } finally {
      this.mutatingId.set(null);
    }
  }

  reviewStatusLabel(status: string): string {
    const labels: Record<string, string> = {
      pending: 'Awaiting moderation', published: 'Published', rejected: 'Not published',
    };
    return labels[status] ?? 'Status unavailable';
  }

  async logout(): Promise<void> {
    if (await this.patientAuth.logout() === 'staff-exit') return;
    await this.openSignIn();
    this.appointments.set([]);
    this.accountLabel.set('');
    this.step.set('sign-in');
  }

  canManage(appointment: PatientAppointmentSummary): boolean {
    return ['pending', 'confirmed'].includes(appointment.status);
  }

  canCancel(appointment: PatientAppointmentSummary): boolean {
    const time = appointment.time.length === 5 ? `${appointment.time}:00` : appointment.time;
    const scheduledAt = new Date(`${appointment.date}T${time}+05:30`);
    return this.canManage(appointment) && scheduledAt.getTime() - Date.now() > 24 * 60 * 60_000;
  }

  statusLabel(status: string): string {
    const labels: Record<string, string> = {
      pending: 'Awaiting clinic', confirmed: 'Confirmed', checked_in: 'Arrived',
      completed: 'Completed', no_show: 'No show', cancelled: 'Cancelled',
      declined: 'Declined', expired: 'Not confirmed',
    };
    return labels[status] ?? 'Status unavailable';
  }

  statusClass(status: string): string {
    const classes: Record<string, string> = {
      pending: 'bg-amber-100 text-amber-800', confirmed: 'bg-emerald-100 text-emerald-800',
      completed: 'bg-cyan-100 text-cyan-900', checked_in: 'bg-blue-100 text-blue-800',
      cancelled: 'bg-gray-200 text-gray-700', declined: 'bg-rose-100 text-rose-800',
      expired: 'bg-gray-200 text-gray-700', no_show: 'bg-gray-200 text-gray-700',
    };
    return classes[status] ?? 'bg-gray-100 text-gray-700';
  }

  formatDate(value: string): string {
    return new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
    });
  }

  private replaceAppointment(appointment: PatientAppointmentSummary): void {
    const next = this.appointments().filter(item => item.id !== appointment.id);
    this.appointments.set([appointment, ...next]);
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
  }
}
