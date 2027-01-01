import { DailyQueueComponent, DailyStatus } from '../../../shared/components/daily-queue.component';
import {
  Component, signal, computed, ChangeDetectionStrategy, DOCUMENT,
  inject, OnInit, OnDestroy, afterNextRender, ElementRef, Injector, viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { AppointmentService, Appointment, PaymentStatus, PaymentMethod } from '../../../core/services/appointment.service';
import { clinicHasPlatformFeature } from '../../../core/config/clinic.config';
import { ClinicConfigService } from '../../../core/services/clinic-config.service';
import { ClinicApiService, ContactMessage } from '../../../core/services/clinic-api.service';
import { VideoConsultationComponent } from '../../../shared/components/video-consultation/video-consultation.component';
import { VideoAlertComponent } from '../../../shared/components/video-consultation/video-alert.component';
import { DoctorService, Doctor, DEFAULT_BOOKING_SLOTS, filterBookableSlots, formatSlotDisplay } from '../../../core/services/doctor.service';
import { ModalDirective } from '../../../shared/directives/modal.directive';
import { phoneDigits, phoneHref } from '../../../core/utils/phone';
import { formatIndiaDate } from '../../../core/utils/date';

const THEME_COLORS: Record<string, { hex: string; hexLight: string; textClass: string; bgClass: string }> = {
  blue:    { hex: '#1E56DC', hexLight: '#EBF2FF', textClass: 'text-blue-700',    bgClass: 'bg-blue-700'    },
  teal:    { hex: '#0B7285', hexLight: '#ECFEFF', textClass: 'text-cyan-700',    bgClass: 'bg-cyan-700'    },
  emerald: { hex: '#047857', hexLight: '#ECFDF5', textClass: 'text-emerald-700', bgClass: 'bg-emerald-700' },
  purple:  { hex: '#4338CA', hexLight: '#EEF2FF', textClass: 'text-indigo-700',  bgClass: 'bg-indigo-700'  },
  rose:    { hex: '#BE123C', hexLight: '#FFF1F2', textClass: 'text-rose-700',    bgClass: 'bg-rose-700'    },
  caramel: { hex: '#B45309', hexLight: '#FFFBEB', textClass: 'text-amber-700',   bgClass: 'bg-amber-700'   },
};

export type FilterTab = 'all' | 'pending' | 'confirmed' | 'today' | 'checked_in' | 'completed';

export const CANCEL_REASONS = [
  'Patient request',
  'Doctor unavailable',
  'Rescheduled',
  'No response from patient',
  'Emergency closure',
  'Other',
] as const;
export const DECLINE_REASONS = [
  'Requested time unavailable',
  'Doctor unavailable',
  'Service unavailable',
  'Clinic closed',
  'Unable to reach patient',
  'Other',
] as const;

@Component({
  selector: 'app-admin-dashboard',
  standalone: true,
  imports: [DailyQueueComponent, RouterLink, FormsModule, DecimalPipe, VideoConsultationComponent, VideoAlertComponent, ModalDirective],
  templateUrl: './admin-dashboard.component.html',
  styleUrl: './admin-dashboard.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminDashboardComponent implements OnInit, OnDestroy {
  private appointmentService = inject(AppointmentService);
  private readonly doctorService = inject(DoctorService);
  readonly formatSlotDisplay = formatSlotDisplay;
  rescheduleTarget = signal<Appointment | null>(null);
  rescheduleDoctors = signal<Doctor[]>([]);
  rescheduleSlots = signal<string[]>([]);
  rescheduleLoading = signal(false);
  rescheduleSaving = signal(false);
  rescheduleError = signal('');
  rescheduleDate = '';
  rescheduleDoctorId = '';
  rescheduleTime = '';
  private slotRequest = 0;

  async openReschedule(appt: Appointment) {
    if (this.updatingId()) return;
    const request = ++this.slotRequest;
    this.rescheduleTarget.set(appt);
    this.rescheduleError.set('');
    this.rescheduleDate = appt.date;
    this.rescheduleTime = '';
    this.rescheduleDoctorId = appt.doctorId ?? '';
    this.rescheduleDoctors.set([]);
    this.rescheduleSlots.set([]);
    this.rescheduleLoading.set(true);
    try {
      const doctors = await this.doctorService.getDoctors(appt.clinicId);
      if (request !== this.slotRequest) return;
      this.rescheduleDoctors.set(doctors.filter(d => d.available));
      if (!this.rescheduleDoctorId) this.rescheduleDoctorId = doctors.find(d => d.available)?.id ?? '';
      await this.loadRescheduleSlots();
    } catch {
      if (request !== this.slotRequest) return;
      this.rescheduleError.set('Could not load doctors. Close and try again.');
      this.rescheduleLoading.set(false);
    }
  }

  closeReschedule() {
    if (this.rescheduleSaving()) return;
    this.slotRequest++;
    this.rescheduleTarget.set(null);
  }

  async loadRescheduleSlots() {
    const request = ++this.slotRequest;
    const appt = this.rescheduleTarget();
    const doctor = this.rescheduleDoctors().find(d => d.id === this.rescheduleDoctorId);
    this.rescheduleTime = '';
    this.rescheduleSlots.set([]);
    this.rescheduleError.set('');
    this.rescheduleLoading.set(true);
    try {
      if (!appt || !this.rescheduleDate) return;
      if (!doctor) {
        if (appt.doctorId) {
          this.rescheduleError.set('No schedulable doctor is available. Set up an available doctor and working hours before rescheduling.');
        } else {
          this.rescheduleSlots.set(filterBookableSlots(this.rescheduleDate, DEFAULT_BOOKING_SLOTS));
        }
        return;
      }
      const slots = await this.doctorService.getAvailableSlots(appt.clinicId, doctor, this.rescheduleDate);
      if (request === this.slotRequest) this.rescheduleSlots.set(slots);
    } catch {
      if (request === this.slotRequest) this.rescheduleError.set('Could not load available times. Select the date again to retry.');
    } finally {
      if (request === this.slotRequest) this.rescheduleLoading.set(false);
    }
  }

  async saveReschedule() {
    const appt = this.rescheduleTarget();
    if (!appt?.id || this.rescheduleSaving() || !this.rescheduleSlots().includes(this.rescheduleTime)) return;
    if (this.android) {
      if (this.loading() || this.syncFailed() || this.updatingId()) return;
      this.unsubscribeAppointments?.();
      this.updatingId.set(appt.id);
      this.rescheduleSaving.set(true);
      this.actionSuccess.set(null);
      this.actionError.set(null);
      const doctorId = this.rescheduleDoctorId || null;
      this.pendingMove = { id: appt.id, date: this.rescheduleDate, time: this.rescheduleTime, doctorId, status: appt.status };
      try {
        await this.appointmentService.reschedule(appt.id, this.rescheduleDate, this.rescheduleTime, doctorId, appt.updatedAt);
      } catch {
        // A stale revision or a lost response both require a new read, never a replay.
      } finally {
        this.rescheduleSaving.set(false);
        this.closeReschedule();
        this.updatingId.set(null);
        this.startRealtimeSync();
      }
      return;
    }
    this.rescheduleSaving.set(true);
    this.rescheduleError.set('');
    try {
      await this.appointmentService.reschedule(appt.id, this.rescheduleDate, this.rescheduleTime, this.rescheduleDoctorId || null);
      const updated = { ...appt, date: this.rescheduleDate, time: this.rescheduleTime, doctorId: this.rescheduleDoctorId,
        doctorName: this.rescheduleDoctors().find(d => d.id === this.rescheduleDoctorId)?.name };
      this.appointments.update(list => list.map(a => a.id === appt.id ? updated : a));
      if (this.detailAppt()?.id === appt.id) this.detailAppt.set(updated);
      this.rescheduleTarget.set(null);
      this.setSuccess('Appointment rescheduled. Inform the patient of the new time.');
    } catch (error) {
      this.rescheduleError.set(error instanceof Error ? error.message : 'Could not reschedule appointment.');
    } finally { this.rescheduleSaving.set(false); }
  }
  private clinicApi          = inject(ClinicApiService);
  readonly clinic            = inject(ClinicConfigService);
  readonly clinicConfig      = this.clinic.config;

  // ── Section & Enquiries state ────────────────────────────────────────────
  activeSection   = signal<'appointments' | 'enquiries'>('appointments');
  private readonly injector = inject(Injector);
  private readonly queueHeading = viewChild<ElementRef<HTMLElement>>('queueHeading');

  returnToToday(): void {
    this.activeSection.set('appointments');
    this.selectView('today');
    this.showFilters.set(false);
    afterNextRender(() => {
      const heading = this.queueHeading()?.nativeElement;
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: 'center' });
    }, { injector: this.injector });
  }
  readonly unreadOnly = signal(false);
  readonly enquiryQuery = signal('');
  readonly contactsFailed = signal(false);
  readonly savingContact = signal('');
  readonly contactError = signal('');
  readonly shownContacts = computed(() => {
    const query = this.enquiryQuery().trim().toLowerCase();
    return this.contacts().filter(c => (!this.unreadOnly() || c.status === 'unread') &&
      (!query || c.name.toLowerCase().includes(query) || c.phone.includes(query)));
  });

  contacts        = signal<ContactMessage[]>([]);
  loadingContacts = signal(false);
  unreadContactsCount = computed(() => this.contacts().filter(c => c.status === 'unread').length);

  // ── Core state ───────────────────────────────────────────────────────────
  appointments    = signal<Appointment[]>([]);
  loading         = signal(true);
  readonly syncFailed = signal(false);
  readonly android = !!inject(DOCUMENT).documentElement.dataset['mdpAndroid'];
  readonly dailyStatus = signal<DailyStatus>('');
  activeTab       = signal<FilterTab>('today');
  readonly viewLabel = computed(() => ({ today: "Today's visits", pending: 'Needs confirmation', all: 'All visits', confirmed: 'Confirmed visits', checked_in: 'Arrived patients', completed: 'Completed visits' }[this.activeTab()]));

  selectView(view: FilterTab): void {
    this.clearFilters();
    this.activeTab.set(view);
  }
  actionError     = signal<string | null>(null);
  actionSuccess   = signal<string | null>(null);
  updatingId      = signal<string | null>(null);

  // ── Search & filter ──────────────────────────────────────────────────────
  searchQuery     = signal('');
  dateFrom        = signal('');
  dateTo          = signal('');
  showFilters     = signal(false);

  // ── Cancel reason modal ──────────────────────────────────────────────────
  cancelTarget    = signal<Appointment | null>(null);  // appointment to cancel
  cancelReason    = signal('');
  readonly cancelError = signal<string | null>(null);
  readonly cancelReasons = CANCEL_REASONS;
  readonly declineReasons = DECLINE_REASONS;

  // ── Appointment detail panel ─────────────────────────────────────────────
  detailAppt      = signal<Appointment | null>(null);  // selected for detail view

  // ── Clinical notes editing (inside detail panel) ──────────────────────────
  editingNotes  = signal(false);
  savingNotes   = signal(false);
  notesForm     = signal({
    clinicNotes:   '',
    treatmentDone: '',
    amountCharged: '',
    amountPaid: '',
    paymentStatus: '' as PaymentStatus | '',
    paymentMethod: '' as PaymentMethod | '',
  });

  private readonly clinicDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });
  private readonly currentDay = signal(this.clinicDate.format(new Date()));
  get today(): string { return this.currentDay(); }
  private errorTimer:   ReturnType<typeof setTimeout> | null = null;
  private successTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribeAppointments: (() => void) | null = null;


  get themeColor() {
    return THEME_COLORS[this.clinicConfig.theme ?? 'blue'] ?? THEME_COLORS['blue'];
  }

  get todayFormatted(): string {
    return new Date(this.today).toLocaleDateString('en-IN', {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
    });
  }

  get websiteUrl(): string {
    const domain = this.clinicConfig.domain?.trim() || this.clinicConfig.hostedDomain?.trim();
    return domain ? `https://${domain}` : '';
  }

  patientInitials(name: string): string {
    return name.split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase();
  }

  // ── Computed: base list filtered by tab, then by search + date ───────────
  private tabFiltered = computed(() => {
    const all = this.appointments();
    const tab = this.activeTab();
    if (tab === 'today') return all.filter(a => a.date === this.today && (!this.dailyStatus() || a.status === this.dailyStatus()));
    if (tab === 'pending')    return all.filter(a => a.status === 'pending');
    if (tab === 'confirmed')  return all.filter(a => a.status === 'confirmed');
    if (tab === 'checked_in') return all.filter(a => a.status === 'checked_in');
    if (tab === 'completed')  return all.filter(a => a.status === 'completed');
    return all;
  });

  filteredAppointments = computed(() => {
    if (this.android && this.syncFailed()) return [];
    let list = this.tabFiltered();
    const q  = this.searchQuery().trim().toLowerCase();
    const df = this.dateFrom();
    const dt = this.dateTo();

    if (q) {
      list = list.filter(a =>
        a.name.toLowerCase().includes(q) ||
        a.phone.includes(q) ||
        a.service.toLowerCase().includes(q) ||
        (a.bookingRef ?? '').toLowerCase().includes(q),
      );
    }
    if (df) list = list.filter(a => a.date >= df);
    if (dt) list = list.filter(a => a.date <= dt);
    const newestFirst = this.activeTab() === 'all' || this.activeTab() === 'completed';
    return [...list].sort((a, b) => {
      if (this.android && !newestFirst) {
        return a.date.localeCompare(b.date) || this.timeToMinutes(a.time) - this.timeToMinutes(b.time)
          || Number(b.status === 'pending') - Number(a.status === 'pending');
      }
      const order = `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`);
      return newestFirst ? -order : order;
    });
  });

  counts = computed(() => ({
    all:        this.appointments().length,
    today:      this.appointments().filter(a => a.date === this.today).length,
    pending:    this.appointments().filter(a => a.status === 'pending').length,
    confirmed:  this.appointments().filter(a => a.status === 'confirmed').length,
    checked_in: this.appointments().filter(a => a.status === 'checked_in').length,
    completed:  this.appointments().filter(a => a.status === 'completed').length,
  }));

  activeAppointments = computed(() =>
    this.appointments().filter(a => !this.isTerminal(a)),
  );

  todayAppointmentsList = computed(() =>
    this.activeAppointments()
      .filter(a => a.date === this.today)
      .sort((a, b) => this.timeToMinutes(a.time) - this.timeToMinutes(b.time)),
  );

  readonly todayQueue = computed(() => {
    const visits = this.todayAppointmentsList();
    const pending = visits.filter(visit => visit.status === 'pending');
    return {
      pending: pending.length,
      confirmed: visits.filter(visit => visit.status === 'confirmed').length,
      first: pending[0],
    };
  });

  paidRevenue = computed(() =>
    this.appointments().reduce((sum, appt) =>
      sum + (appt.amountPaid ?? (appt.paymentStatus === 'paid' ? appt.amountCharged ?? 0 : 0)), 0),
  );

  todayCollectedRevenue = computed(() =>
    this.todayAppointmentsList().reduce((sum, appt) =>
      appt.paymentStatus === 'paid' || appt.paymentStatus === 'partial'
        ? sum + (appt.amountPaid ?? (appt.paymentStatus === 'paid' ? appt.amountCharged ?? 0 : 0))
        : sum, 0),
  );

  outstandingRevenue = computed(() =>
    this.appointments().reduce((sum, appt) =>
      appt.paymentStatus === 'unpaid' || appt.paymentStatus === 'partial'
        ? sum + ((appt.amountCharged ?? 0) - (appt.amountPaid ?? 0))
        : sum, 0),
  );

  unpaidAppointments = computed(() =>
    this.appointments().filter(a => a.paymentStatus === 'unpaid').length,
  );

  partialPayments = computed(() =>
    this.appointments().filter(a => a.paymentStatus === 'partial').length,
  );

  completionRate = computed(() => {
    const trackable = this.activeAppointments().filter(a =>
      a.status === 'pending'
      || a.status === 'confirmed'
      || a.status === 'checked_in'
      || a.status === 'completed',
    );
    if (!trackable.length) return 0;
    return Math.round((trackable.filter(a => a.status === 'completed').length / trackable.length) * 100);
  });

  hasActiveFilters = computed(() =>
    !!this.dailyStatus() || this.searchQuery().trim().length > 0 || this.dateFrom() !== '' || this.dateTo() !== '',
  );

  // ── Onboarding checklist ─────────────────────────────────────────────────
  onboardingItems = computed(() => {
    const cfg = this.clinic.config;
    const hasPrice = (cfg.services?.length ?? 0) > 0 && cfg.services.some(s => Boolean(s.price?.trim()));
    return [
      {
        key:   'profile',
        label: 'Doctor Credentials & Profile',
        hint:  cfg.doctorName?.trim() && cfg.doctorQualification?.trim()
          ? `${cfg.doctorName} · ${cfg.doctorQualification}`
          : 'Add primary doctor name, qualifications, and dental bio',
        done:  !!(cfg.doctorName?.trim() && cfg.doctorQualification?.trim()),
        link:  '/business/clinic/settings',
      },
      {
        key:   'contact',
        label: 'Clinic Address & Contact',
        hint:  'Phone number, address, and city for local patient discovery',
        done:  !!(cfg.phone?.trim() && (cfg.addressLine1?.trim() || cfg.city?.trim())),
        link:  '/business/clinic/settings',
      },
      {
        key:   'hours',
        label: 'Consultation Hours & Days',
        hint:  'Set weekly open hours and days off for slot availability',
        done:  (cfg.hours?.length ?? 0) > 0,
        link:  '/business/clinic/settings',
      },
      {
        key:   'services',
        label: 'Treatments & Transparent Pricing',
        hint:  hasPrice
          ? 'Treatments with upfront pricing configured'
          : 'List key dental treatments and estimated prices',
        done:  hasPrice,
        link:  '/business/clinic/settings',
      },
      {
        key:   'marketplace',
        label: 'Marketplace Directory Verification',
        hint:  cfg.marketplaceStatus === 'verified'
          ? 'Verified clinic listing active on national directory'
          : 'Verification unlocks organic patient search & bookings',
        done:  cfg.marketplaceStatus === 'verified',
        link:  '/business/clinic/settings',
      },
      {
        key:   'notifications',
        label: 'Notification & Email Outbox',
        hint:  'Instant alerts for bookings, confirmations, and reviews',
        done:  !!cfg.billingEmail?.trim(),
        link:  '/business/clinic/settings',
      },
      {
        key:   'test-booking',
        label: 'Complete a Test Patient Booking',
        hint:  'Verify 10-min slot hold, appointment creation, and dashboard updates',
        done:  this.appointments().length > 0,
        link:  '/appointment',
      },
      {
        key:   'share',
        label: 'Share Your Clinic Booking Link',
        hint:  'Send your unique website link to patients or social channels',
        done:  !!(cfg.onboardingSharedWebsite),
        link:  null, // handled by button
      },
    ];
  });

  onboardingDoneCount  = computed(() => this.onboardingItems().filter(i => i.done).length);
  onboardingTotal      = computed(() => this.onboardingItems().length);
  onboardingPct        = computed(() => Math.round((this.onboardingDoneCount() / this.onboardingTotal()) * 100));
  onboardingAllDone    = computed(() => this.onboardingDoneCount() === this.onboardingTotal());

  showOnboarding = computed(() =>
    !this.clinic.config.onboardingDismissed && !this.onboardingAllDone(),
  );

  async dismissOnboarding() {
    await this.clinic.saveOnboardingFlag('onboardingDismissed');
  }

  async markSharedWebsite() {
    await this.clinic.saveOnboardingFlag('onboardingSharedWebsite');
  }

  // ── Subscription helpers ─────────────────────────────────────────────────
  get canManageOperations() { return clinicHasPlatformFeature(this.clinicConfig, 'patientRecords'); }
  get canViewRevenue()       { return clinicHasPlatformFeature(this.clinicConfig, 'revenueInsights'); }
  // ── Lifecycle ────────────────────────────────────────────────────────────
  ngOnInit() {
    this.startRealtimeSync();
    void this.loadContacts();
  }

  private destroyed = false;
  ngOnDestroy() {
    this.destroyed = true;
    this.unsubscribeAppointments?.();
    if (this.errorTimer)   clearTimeout(this.errorTimer);
    if (this.successTimer) clearTimeout(this.successTimer);
  }

  async loadContacts(): Promise<void> {
    if (this.android && (this.loadingContacts() || this.savingContact())) return;
    this.contactsFailed.set(false);
    this.loadingContacts.set(true);
    try {
      const list = await this.clinicApi.getClinicContacts();
      this.contacts.set(list);
      this.contactError.set('');
    } catch {
      if (this.android) this.contactsFailed.set(true);
      else this.setError('Could not load patient enquiries.');
    } finally {
      this.loadingContacts.set(false);
    }
  }

  async markContactStatus(contact: ContactMessage, status: 'unread' | 'read' | 'responded' | 'archived'): Promise<void> {
    if (this.android) {
      if (this.savingContact() || this.loadingContacts() || this.contactsFailed()) return;
      this.savingContact.set(contact.id);
      this.contactError.set('');
    }
    try {
      await this.clinicApi.updateContactStatus(contact.id, status);
      this.contacts.update(list => list.map(c => c.id === contact.id ? { ...c, status } : c));
      this.setSuccess(`Enquiry marked as ${status}.`);
    } catch {
      if (this.android) this.contactError.set(contact.id);
      else this.setError('Could not update enquiry status.');
    } finally {
      this.savingContact.set('');
    }
  }

  contactWhatsappUrl(contact: ContactMessage): string {
    const phone = contact.phone.replace(/[^0-9]/g, '');
    const cleanPhone = phone.startsWith('91') ? phone : `91${phone}`;
    if (this.android) return `https://wa.me/${cleanPhone}`;
    const msg = encodeURIComponent(`Hi ${contact.name}, this is from ${this.clinicConfig.name || 'our clinic'}. Regarding your enquiry: "${contact.message.slice(0, 60)}..."`);
    return `https://wa.me/${cleanPhone}?text=${msg}`;
  }

  /**
   * Alias for startRealtimeSync — used by the "Refresh" button in the template.
   * The API polling subscription is already live; calling this re-subscribes
   * and resets the loading spinner which gives a visible "refresh" feel.
   */
  loadAppointments() { this.startRealtimeSync(); }

  /**
   * Starts the API polling subscription so the dashboard updates when a
   * patient books or an admin changes a status. It is torn down on destroy.
   */
  startRealtimeSync() {
    if (this.destroyed || (this.android && this.updatingId())) return;
    this.unsubscribeAppointments?.();
    this.loading.set(true);
    this.unsubscribeAppointments = this.appointmentService.subscribeToAppointments(
      (appointments) => {
        this.currentDay.set(this.clinicDate.format(new Date()));
        this.syncFailed.set(false);
        if (this.android) this.reconcileVisitActions(appointments);
        this.appointments.set(appointments);
        const move = this.pendingMove;
        if (move) {
          this.pendingMove = undefined;
          const current = appointments.find(row => row.id === move.id);
          if (current && current.date === move.date && current.time === move.time &&
              (current.doctorId ?? null) === move.doctorId && current.status === move.status) {
            this.setSuccess('Current time verified.');
          } else {
            this.setError('Move not verified. Check the latest visit before trying again.');
          }
        }
        const change = this.pendingStatus;
        if (change) {
          this.pendingStatus = undefined;
          const current = appointments.find(row => row.id === change.id);
          if (current?.status === change.status && current.date === change.date && current.time === change.time) {
            this.setSuccess('Current status: ' + this.statusLabel(current.status) + '.');
          } else {
            this.setError('Change not verified. Review the latest appointment before trying again.');
          }
        }
        this.loading.set(false);
      },
      () => {
        if (this.android) {
          this.dismissCancel();
          this.closeReschedule();
        }
        this.syncFailed.set(true);
        this.loading.set(false);
      },
    );
  }

  // ── Error / success banners with auto-clear ──────────────────────────────
  private setError(msg: string) {
    if (this.errorTimer) clearTimeout(this.errorTimer);
    this.actionError.set(msg);
    this.errorTimer = setTimeout(() => this.actionError.set(null), 5000);
  }

  private setSuccess(msg: string) {
    if (this.successTimer) clearTimeout(this.successTimer);
    this.actionSuccess.set(msg);
    this.successTimer = setTimeout(() => this.actionSuccess.set(null), 3000);
  }

  // ── Status actions ────────────────────────────────────────────────────────
  async confirm(appt: Appointment) {
    await this.transition(appt, 'confirmed', `${appt.name}'s appointment confirmed.`);
  }

  async markArrived(appt: Appointment) {
    await this.transition(appt, 'checked_in', `${appt.name} marked as arrived.`);
  }

  async markCompleted(appt: Appointment) {
    await this.transition(appt, 'completed', `${appt.name}'s appointment completed.`);
  }

  async markNoShow(appt: Appointment) {
    await this.transition(appt, 'no_show', `${appt.name} marked as no-show.`);
  }

  private pendingMove?: { id: string; date: string; time: string; doctorId: string | null; status: Appointment['status'] };
  private pendingStatus?: Pick<Appointment, 'id' | 'date' | 'time' | 'status'>;

  private async saveMobileStatus(appt: Appointment, status: Parameters<AppointmentService['setStatus']>[1], reason?: string) {
    if (!appt.id || this.updatingId() || this.loading() || this.syncFailed() || !this.appointments().some(row => row.id === appt.id && row.updatedAt === appt.updatedAt && row.status === appt.status && row.date === appt.date && row.time === appt.time)) return;
    // Invalidate even a poll which started before the user tapped.
    this.unsubscribeAppointments?.();
    this.actionError.set(null);
    this.actionSuccess.set(null);
    this.updatingId.set(appt.id);
    this.pendingStatus = {id:appt.id, date:appt.date, time:appt.time, status};
    try {
      await this.appointmentService.setStatus(appt.id, status, reason, appt.updatedAt);
    } catch {
      // A lost reply is inconclusive. Only the next authenticated list can verify status.
    } finally {
      this.updatingId.set(null);
      this.dismissCancel();
      this.startRealtimeSync();
    }
  }

  private async transition(appt: Appointment, status: 'confirmed' | 'checked_in' | 'completed' | 'no_show' | 'cancelled', successMsg: string) {
    if (this.updatingId() || !appt.id) return;
    if (this.android) return this.saveMobileStatus(appt, status);
    this.updatingId.set(appt.id!);
    this.actionError.set(null);
    try {
      await this.appointmentService.setStatus(appt.id!, status);
      this.appointments.update(list =>
        list.map(a => a.id === appt.id ? { ...a, status } : a),
      );
      if (this.detailAppt()?.id === appt.id) {
        this.detailAppt.update(a => a ? { ...a, status } : null);
      }
      this.setSuccess(successMsg);
    } catch (error) {
      this.setError(error instanceof Error ? error.message : 'Could not update appointment.');
    } finally {
      this.updatingId.set(null);
    }
  }

  // ── Cancel with reason ───────────────────────────────────────────────────
  requestCancel(appt: Appointment) {
    if (this.updatingId()) return;
    this.actionError.set(null);
    this.cancelError.set(null);
    this.cancelTarget.set(appt);
    this.cancelReason.set('');
  }

  dismissCancel() {
    if (this.updatingId()) return;
    this.cancelError.set(null);
    this.cancelTarget.set(null);
    this.cancelReason.set('');
  }

  async confirmCancel() {
    const appt = this.cancelTarget();
    const reason = this.cancelReason();
    if (!appt?.id || !reason || this.updatingId()) return;
    if (this.android) return this.saveMobileStatus(appt, this.isDeclineTarget(appt) ? 'declined' : 'cancelled', reason);
    this.cancelError.set(null);
    this.updatingId.set(appt.id!);
    this.actionError.set(null);
    try {
      const status = this.isDeclineTarget(appt) ? 'declined' : 'cancelled';
      await this.appointmentService.setStatus(appt.id!, status, reason);
      this.appointments.update(list =>
        list.map(a => a.id === appt.id
          ? { ...a, status, cancellationReason: reason, cancellationActor: 'clinic' }
          : a),
      );
      if (this.detailAppt()?.id === appt.id) {
        this.detailAppt.update(a => a
          ? { ...a, status, cancellationReason: reason, cancellationActor: 'clinic' }
          : null);
      }
      this.setSuccess(status === 'declined'
        ? `${appt.name}'s marketplace request declined.`
        : `${appt.name}'s appointment cancelled.`);
      this.cancelTarget.set(null);
      this.cancelReason.set('');
    } catch (error) {
      this.cancelError.set(error instanceof Error ? error.message : 'Could not cancel appointment. Please try again.');
    } finally {
      this.updatingId.set(null);
    }
  }

  // ── Detail panel ─────────────────────────────────────────────────────────
  readonly visitChanged = signal(false);

  private reconcileVisitActions(rows: Appointment[]) {
    const changed = (previous: Appointment) => {
      const next = rows.find(row => row.id === previous.id);
      return !next || next.updatedAt !== previous.updatedAt || next.status !== previous.status || next.date !== previous.date ||
        next.time !== previous.time || next.doctorId !== previous.doctorId ||
        next.consultationMode !== previous.consultationMode || next.service !== previous.service;
    };
    const cancel = this.cancelTarget();
    const move = this.rescheduleTarget();
    if (cancel && changed(cancel)) this.dismissCancel();
    if (move && changed(move)) this.closeReschedule();
    const open = this.detailAppt();
    if (!open || !changed(open)) return;
    this.actionSuccess.set(null);
    this.actionError.set(null);
    const current = rows.find(row => row.id === open.id);
    if (!current) {
      this.closeDetail();
      this.setError('This visit is no longer in the current list. Refresh to check.');
      return;
    }
    // Preserve the separate notes form. Never swap in a new primary action mid-tap.
    this.detailAppt.set(current);
    this.visitChanged.set(true);
  }

  openDetail(appt: Appointment) {
    this.visitChanged.set(false);
    if (this.updatingId()) return;
    this.actionError.set(null);
    this.actionSuccess.set(null);
    this.detailAppt.set(appt);
    this.editingNotes.set(false);
    this.notesForm.set({
      clinicNotes:   appt.clinicNotes   ?? '',
      treatmentDone: appt.treatmentDone ?? '',
      amountCharged: appt.amountCharged != null ? String(appt.amountCharged) : '',
      amountPaid: appt.amountPaid != null ? String(appt.amountPaid) : '',
      paymentStatus: appt.paymentStatus ?? '',
      paymentMethod: appt.paymentMethod ?? '',
    });
  }
  closeDetail() { this.detailAppt.set(null); }

  // Field setters (arrow functions are not supported in Angular templates)
  setNotesTreatment(v: string)            { this.notesForm.update(f => ({ ...f, treatmentDone: v })); }
  setNotesText(v: string)                 { this.notesForm.update(f => ({ ...f, clinicNotes: v })); }
  setNotesAmount(v: string)               { this.notesForm.update(f => ({ ...f, amountCharged: v })); }
  setNotesPaid(v: string) { this.notesForm.update(f => ({ ...f, amountPaid: v })); }
  setNotesPayStatus(v: PaymentStatus | '') { this.notesForm.update(f => ({ ...f, paymentStatus: v })); }
  setNotesPayMethod(v: PaymentMethod | '') { this.notesForm.update(f => ({ ...f, paymentMethod: v })); }

  cancelNotesEdit() {
    const appt = this.detailAppt();
    if (appt) {
      this.notesForm.set({
        clinicNotes:   appt.clinicNotes   ?? '',
        treatmentDone: appt.treatmentDone ?? '',
        amountCharged: appt.amountCharged != null ? String(appt.amountCharged) : '',
      amountPaid: appt.amountPaid != null ? String(appt.amountPaid) : '',
        paymentStatus: appt.paymentStatus ?? '',
        paymentMethod: appt.paymentMethod ?? '',
      });
    }
    this.editingNotes.set(false);
  }

  async saveNotes() {
    const appt = this.detailAppt();
    if (!appt?.id) return;
    this.savingNotes.set(true);
    try {
      const f = this.notesForm();
      const charged = f.amountCharged ? parseFloat(f.amountCharged) : undefined;
      const paid = f.paymentStatus === 'paid' ? charged : f.paymentStatus === 'unpaid' ? 0 : f.amountPaid !== '' ? Number(f.amountPaid) : undefined;
      if ((charged !== undefined && (!Number.isFinite(charged) || charged < 0)) ||
          (f.paymentStatus === 'partial' && (charged === undefined || paid === undefined || !Number.isFinite(paid) || paid <= 0 || paid >= charged))) {
        this.setError('Enter the charge and a partial payment greater than zero and less than the charge.');
        return;
      }
      const data: Partial<Appointment> = {
        clinicNotes:   f.clinicNotes   || undefined,
        treatmentDone: f.treatmentDone || undefined,
        amountCharged: charged,
        amountPaid: paid,
        paymentStatus: f.paymentStatus || undefined,
        paymentMethod: f.paymentMethod || undefined,
      };
      await this.appointmentService.updateClinicalDetails(appt.id, data);
      const updated = { ...appt, ...data };
      this.appointments.update(list => list.map(a => a.id === appt.id ? updated : a));
      this.detailAppt.set(updated);
      this.editingNotes.set(false);
      this.setSuccess('Clinical record saved.');
    } catch {
      this.setError('Could not save notes.');
    } finally {
      this.savingNotes.set(false);
    }
  }

  // ── Search & filter helpers ──────────────────────────────────────────────
  clearFilters() {
    this.dailyStatus.set('');
    this.searchQuery.set('');
    this.dateFrom.set('');
    this.dateTo.set('');
  }

  setDateQuick(preset: 'today' | 'week' | 'month') {
    this.dailyStatus.set('');
    if (this.activeTab() === 'today') this.activeTab.set('all');
    const d   = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const fmt = (date: Date) =>
      `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

    if (preset === 'today') {
      this.dateFrom.set(this.today);
      this.dateTo.set(this.today);
    } else if (preset === 'week') {
      const start = new Date(d);
      start.setDate(d.getDate() - d.getDay());
      const end = new Date(start);
      end.setDate(start.getDate() + 6);
      this.dateFrom.set(fmt(start));
      this.dateTo.set(fmt(end));
    } else {
      this.dateFrom.set(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`);
      this.dateTo.set(fmt(new Date(d.getFullYear(), d.getMonth() + 1, 0)));
    }
  }

  // ── Utilities ────────────────────────────────────────────────────────────
  private timeToMinutes(time: string): number {
    const value = (time || '').trim().replace(/^(\d{2}:\d{2}):\d{2}$/, '$1');
    if (/^\d{2}:\d{2}$/.test(value)) {
      const [hours, minutes] = value.split(':').map(Number);
      return (hours * 60) + minutes;
    }

    const match = value.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (!match) return Number.MAX_SAFE_INTEGER;

    let hours = Number(match[1]);
    const minutes = Number(match[2]);
    const meridiem = match[3].toUpperCase();

    if (meridiem === 'PM' && hours !== 12) hours += 12;
    if (meridiem === 'AM' && hours === 12) hours = 0;

    return (hours * 60) + minutes;
  }

  formatCurrency(amount: number): string {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0,
    }).format(amount);
  }

  formatDate(dateStr: string): string {
    return formatIndiaDate(dateStr);
  }

  isToday(dateStr: string): boolean { return dateStr === this.today; }

  isMarketplaceRequest(appointment: Appointment): boolean {
    return appointment.source === 'marketplace';
  }

  isDeclineTarget(appointment: Appointment): boolean {
    return this.isMarketplaceRequest(appointment) && appointment.status === 'pending';
  }

  isTerminal(appointment: Appointment): boolean {
    return ['cancelled', 'declined', 'expired', 'no_show'].includes(appointment.status);
  }

  removalReasons(appointment: Appointment | null): readonly string[] {
    return appointment && this.isDeclineTarget(appointment)
      ? this.declineReasons
      : this.cancelReasons;
  }

  confirmationWindowLabel(appointment: Appointment): string | null {
    if (!this.isMarketplaceRequest(appointment) || appointment.status !== 'pending') return null;
    const deadline = appointment.confirmationDeadline
      ? new Date(appointment.confirmationDeadline)
      : null;
    if (!deadline || Number.isNaN(deadline.getTime())) return 'Respond within 2 working hours';
    if (deadline.getTime() < Date.now()) return 'Response overdue';
    return `Respond by ${deadline.toLocaleString('en-IN', {
      day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
    })}`;
  }

  whatsappUrl(appt: Appointment): string {
    const msg = `Hi ${appt.name}! Your appointment at ${this.clinicConfig.name} is confirmed for ${this.formatDate(appt.date)} at ${appt.time}. Booking Ref: ${appt.bookingRef}. Address: ${this.clinic.address}. See you soon! — ${this.clinicConfig.doctorName}`;
    return `https://wa.me/${phoneDigits(appt.phone)}?text=${encodeURIComponent(msg)}`;
  }

  patientPhoneHref(phone: string): string { return phoneHref(phone); }

  patientPhoneLabel(phone: string): string {
    const digits = phoneDigits(phone);
    return digits ? `+${digits}` : '';
  }

  statusColor(status: string): string {
    const map: Record<string, string> = {
      confirmed:  'bg-green-100 text-green-700',
      checked_in: 'bg-blue-100 text-blue-700',
      completed:  'bg-indigo-100 text-indigo-700',
      no_show:    'bg-gray-100 text-gray-500',
      cancelled:  'bg-red-100 text-red-600',
      declined:   'bg-rose-100 text-rose-700',
      expired:    'bg-gray-200 text-gray-600',
      pending:    'bg-amber-100 text-amber-700',
    };
    return map[status] ?? 'bg-gray-100 text-gray-600';
  }

  statusLabel(status: string): string {
    const map: Record<string, string> = {
      checked_in: 'Arrived',
      no_show:    'No Show',
      pending:    'Pending',
      confirmed:  'Confirmed',
      completed:  'Completed',
      cancelled:  'Cancelled',
      declined:   'Declined',
      expired:    'Expired',
    };
    return map[status] ?? status;
  }

  paymentStatusColor(s: PaymentStatus): string {
    return s === 'paid'    ? 'bg-emerald-100 text-emerald-700'
         : s === 'unpaid'  ? 'bg-red-100 text-red-600'
         :                   'bg-amber-100 text-amber-700';
  }

  paymentStatusLabel(s: PaymentStatus): string {
    return s === 'paid' ? '₹ Paid' : s === 'unpaid' ? '₹ Unpaid' : '₹ Partial';
  }

  statusDot(status: string): string {
    const map: Record<string, string> = {
      confirmed:  'bg-green-500',
      checked_in: 'bg-blue-500',
      completed:  'bg-indigo-500',
      no_show:    'bg-gray-400',
      cancelled:  'bg-red-500',
      declined:   'bg-rose-500',
      expired:    'bg-gray-500',
      pending:    'bg-amber-400',
    };
    return map[status] ?? 'bg-gray-400';
  }

  exportCsv() {
    const rows = this.filteredAppointments();
    if (!rows.length) return;
    const headers = ['Booking Ref', 'Name', 'Phone', 'Email', 'Service', 'Date', 'Time', 'Status', 'Message'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      headers.join(','),
      ...rows.map(a => [
        a.bookingRef, a.name, a.phone, a.email ?? '',
        a.service, a.date, a.time, a.status, a.message ?? '',
      ].map(esc).join(',')),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url  = URL.createObjectURL(blob);
    const el   = Object.assign(document.createElement('a'), {
      href: url, download: `appointments-${this.activeTab()}-${this.today}.csv`,
    });
    document.body.appendChild(el); el.click();
    document.body.removeChild(el); URL.revokeObjectURL(url);
  }
}
