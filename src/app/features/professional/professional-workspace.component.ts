import { ChangeDetectionStrategy, Component, ElementRef, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { formatSlotDisplay } from '../../core/services/doctor.service';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthenticatedApiService } from '../../core/services/authenticated-api.service';
import { AuthFacade } from '../../core/services/auth-facade.service';
import { VideoConsultationComponent } from '../../shared/components/video-consultation/video-consultation.component';
import { ProfessionalProfileComponent } from './professional-profile.component';
import { AnalyticsService } from '../../core/services/analytics.service';

interface Visit {
  id: string; booking_ref: string; patient_name: string; phone_e164: string;
  service: string; date: string; time: string; status: string; source: string; location_name: string;
  consultation_mode?: 'in_person' | 'video';
}
interface Day { enabled: boolean; start: string; end: string; breaks: { start: string; end: string }[] }
interface Practice { id: string; name: string; city: string; status: string; schedule: string | Record<string, unknown> }

@Component({
  selector: 'app-professional-workspace', standalone: true, imports: [DatePipe, FormsModule, RouterLink, VideoConsultationComponent, ProfessionalProfileComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="professional-workspace min-h-screen bg-ui-muted pb-10">
      <header class="ui-topbar">
        <div class="mx-auto flex min-h-16 max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2">
          <span class="text-sm font-bold text-ui-ink">Dentist workspace</span>
          <details #accountMenu class="professional-account relative" (keydown.escape)="accountMenu.open = false; accountToggle.focus()"><summary #accountToggle class="ui-btn ui-btn-ghost cursor-pointer">Account<i class="ph ph-caret-down" aria-hidden="true"></i></summary><div class="ui-card absolute right-0 z-50 mt-2 grid min-w-52 gap-1 p-2"><a routerLink="/mili" (click)="accountMenu.open = false" class="ui-btn ui-btn-ghost">Mili home</a><a routerLink="/professional/video-test" (click)="accountMenu.open = false" class="ui-btn ui-btn-ghost">Test video call</a><a routerLink="/account/recovery" (click)="accountMenu.open = false" class="ui-btn ui-btn-ghost">Account recovery</a><button (click)="logout()" class="ui-btn ui-btn-ghost">Sign out</button></div></details>
        </div>
      </header>
      <main class="mx-auto max-w-6xl px-4 py-6 sm:py-10">
        <h1 class="ui-heading ui-heading-interface">{{ tab() === 'appointments' ? 'Your appointments' : tab() === 'availability' ? 'Your hours' : 'Your profile' }}</h1>
        <p class="ui-caption mt-2">{{ tab() === 'appointments' ? 'Open Pending to review new requests. Times in IST.' : tab() === 'availability' ? 'Choose when patients can book. Times in IST.' : 'Keep your practice and registration details up to date.' }}</p>
        @let needsHours = practices().length > 0 && !hasBookableHours();
        @if (verificationStatus() && verificationStatus() !== 'verified' && tab() !== (needsHours ? 'availability' : 'profile')) {
          <section class="mt-5 ui-card p-5" aria-labelledby="dentist-setup-title">
            <h2 id="dentist-setup-title" class="font-semibold">{{ verificationStatus() === 'pending' ? 'Your profile is under review' : 'Get ready for patient bookings' }}</h2>
            @if (verificationStatus() === 'pending') {
              <p class="ui-body mt-2">Your details have been submitted. You can review your profile and hours while the team checks your registration.</p>
            } @else {
              <details class="mt-2">
              <summary class="ui-link flex min-h-11 cursor-pointer items-center text-sm">View setup steps<i class="ph ph-caret-down ml-2" aria-hidden="true"></i></summary>
              <ol class="mt-2 grid gap-3 text-sm sm:grid-cols-3">
                <li>1. Profile and practice <span class="block text-ui-ink-muted">{{ practices().length ? 'Practice added · review your details' : 'Add your details and practice' }}</span></li>
                <li>2. Appointment hours <span class="block text-ui-ink-muted">{{ hasBookableHours() ? 'Hours saved' : 'Choose when patients can book' }}</span></li>
                <li>3. Verification <span class="block text-ui-ink-muted">{{ verificationStatus() === 'rejected' ? 'Update the details flagged in your profile' : 'Submit your council registration for review' }}</span></li>
              </ol>
              </details>
              <button (click)="selectTab(needsHours ? 'availability' : 'profile')" [disabled]="saving() || profileEditor()?.saving() || profileEditor()?.savingLocation()" class="ui-btn ui-btn-primary mt-4">{{ needsHours ? 'Set appointment hours' : hasBookableHours() ? 'Review and submit profile' : 'Complete your profile' }}</button>
            }
          </section>
        }
        <nav class="professional-workspace-tabs mt-6 flex flex-wrap gap-2" aria-label="Workspace">
          <button (click)="selectTab('appointments')" [disabled]="saving() || profileEditor()?.saving() || profileEditor()?.savingLocation()" [attr.aria-pressed]="tab() === 'appointments'" [class.ui-tab-active]="tab() === 'appointments'" class="ui-btn ui-btn-secondary flex-1"><i class="ph ph-calendar-blank" aria-hidden="true"></i>Appointments</button>
          <button (click)="selectTab('availability')" [disabled]="saving() || profileEditor()?.saving() || profileEditor()?.savingLocation()" [attr.aria-pressed]="tab() === 'availability'" [class.ui-tab-active]="tab() === 'availability'" class="ui-btn ui-btn-secondary flex-1"><i class="ph ph-clock" aria-hidden="true"></i>Hours</button>
          <button (click)="selectTab('profile')" [disabled]="saving() || profileEditor()?.saving() || profileEditor()?.savingLocation()" [attr.aria-pressed]="tab() === 'profile'" [class.ui-tab-active]="tab() === 'profile'" class="ui-btn ui-btn-secondary flex-1"><i class="ph ph-user" aria-hidden="true"></i>Profile</button>
        </nav>
        @if (error()) { <p role="alert" class="mt-4 ui-alert ui-alert-danger">{{ error() }}</p> }
        @if (message()) { <p role="status" class="mt-4 ui-alert">{{ message() }}</p> }
        @if (tab() === 'profile') {
          <app-professional-profile [embedded]="true" [hasHours]="hasBookableHours()" (locationAdded)="onLocationAdded()" (profileChanged)="loadPractices()" />
        } @else if (tab() === 'appointments') {
          <div class="professional-visit-toolbar my-5 flex flex-wrap items-center justify-between gap-3">
            <div class="professional-visit-filters flex flex-wrap gap-2" role="group" aria-label="Appointment views">
              @for (option of appointmentViews; track option.id) {
                <button type="button" (click)="changeView(option.id)" [disabled]="busy() || loading()" [attr.aria-pressed]="view() === option.id" [class.ui-tab-active]="view() === option.id" class="ui-btn ui-btn-secondary">{{ option.label }}</button>
              }
            </div>
          </div>
          <div class="mb-4 flex items-end gap-2">
            <label class="min-w-0 flex-1"><span class="ui-label">Find a patient</span><input type="search" [ngModel]="search()" (ngModelChange)="search.set($event)" class="ui-field" placeholder="Name, phone or reference"></label>
            <button type="button" (click)="loadVisits()" [disabled]="busy() || loading()" class="ui-btn ui-btn-secondary">
              <i class="ph ph-arrow-clockwise" aria-hidden="true"></i>
              <span class="sr-only sm:not-sr-only">{{ loading() ? 'Refreshing…' : 'Refresh' }}</span>
            </button>
          </div>
          @if (loading()) { <p role="status" class="py-8 text-ui-ink-muted">Loading appointments…</p> }
          @else {
            @for (visit of visibleVisits(); track visit.id) {
              <article class="professional-visit-card mb-4 ui-card p-5">
                <div class="flex flex-wrap items-center justify-between gap-3">
                  <div class="flex flex-wrap items-center gap-2">
                    <h2 class="text-lg font-bold text-ui-ink">{{ visit.patient_name }}</h2>
                    @if (visit.consultation_mode === 'video' || visit.service.toLowerCase().includes('video')) {
                      <span class="rounded-lg bg-indigo-100 px-2.5 py-0.5 text-xs font-semibold text-indigo-800">Video consultation</span>
                    } @else {
                      <span class="rounded-lg bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">In-clinic</span>
                    }
                  </div>
                  <span class="ui-badge capitalize" [class.ui-badge-warning]="visit.status === 'pending'" [class.ui-badge-success]="visit.status === 'confirmed' || visit.status === 'checked_in'">{{ visit.status.replace('_', ' ') }}</span>
                </div>
                <div class="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 font-semibold tabular-nums text-ui-ink">
                  <time [attr.datetime]="visit.date">{{ visit.date | date:'EEE, d MMM y' }}</time>
                  <span>{{ formatSlotDisplay(visit.time) }} <span class="ui-caption font-normal">IST</span></span>
                </div>
                <details class="mt-1">
                  <summary class="ui-disclosure-summary">Visit details</summary>
                  <p class="ui-body">{{ visit.location_name }} · {{ visit.service }}</p>
                  <p class="ui-caption">Booking reference <span class="font-mono text-ui-ink">{{ visit.booking_ref }}</span></p>
                  <a [href]="'tel:' + visit.phone_e164" class="ui-btn ui-btn-ghost">Call {{ visit.phone_e164 }}</a>
                </details>
                @if (visit.status === 'pending') {
                  <div class="mt-3 flex flex-wrap gap-2">
                    <button (click)="updateVisit(visit, 'confirmed')" [disabled]="busy()" class="ui-btn ui-btn-primary">Confirm</button>
                    <button (click)="openDecline(visit)" [disabled]="busy()" class="ui-btn ui-btn-secondary">{{ visit.source === 'marketplace' ? 'Decline' : 'Cancel' }}</button>
                  </div>
                }
                @if (visit.status === 'confirmed') {
                  <div class="mt-3 flex flex-wrap gap-2">
                    <button (click)="updateVisit(visit, 'checked_in')" [disabled]="busy()" class="ui-btn ui-btn-primary">Mark checked in</button>
                    @if (visit.consultation_mode === 'video' || visit.service.toLowerCase().includes('video')) {
                      <app-video-consultation [appointmentId]="visit.id" [staff]="true" [dentist]="true" />
                    }
                  </div>
                }
                @if (visit.status === 'checked_in') {
                  <div class="mt-3 flex flex-wrap gap-2">
                    <button (click)="updateVisit(visit, 'completed')" [disabled]="busy()" class="ui-btn ui-btn-primary">Complete visit</button>
                    @if (visit.consultation_mode === 'video' || visit.service.toLowerCase().includes('video')) {
                      <app-video-consultation [appointmentId]="visit.id" [staff]="true" [dentist]="true" />
                    }
                  </div>
                }
                @if (declining()?.id === visit.id) {
                  <label class="mt-4 block text-sm font-semibold" [for]="'reason-' + visit.id">Reason for patient</label>
                  <textarea [id]="'reason-' + visit.id" [(ngModel)]="reason" maxlength="500" class="ui-field mt-2 text-base" rows="2"></textarea>
                  <button (click)="updateVisit(visit, visit.source === 'marketplace' ? 'declined' : 'cancelled', reason)" [disabled]="busy() || !reason.trim()" class="ui-btn ui-btn-primary mt-2">{{ visit.source === 'marketplace' ? 'Decline request' : 'Cancel appointment' }}</button>
                  <button (click)="declining.set(null)" [disabled]="busy()" class="ui-btn ui-btn-ghost">Keep appointment</button>
                }
              </article>
            } @empty { @if (!error()) { <div class="ui-card p-8 text-center"><h2 class="font-bold text-ui-ink">{{ search() ? 'No matching patients' : 'No appointments in this view' }}</h2>@if (search()) {<button type="button" (click)="search.set('')" class="ui-btn ui-btn-secondary mt-3">Clear search</button>} @else {<p class="mt-2 text-sm text-ui-ink-muted">Clinic bookings assigned to your dentist profile appear here.</p>}</div> } }
            @if (visits().length === 200) { <p class="text-sm text-ui-ink-muted">Showing the first 200 appointments in this view.</p> }
          }
        } @else {
          <section class="mt-5 ui-card p-4 sm:p-6">
            <h2 class="text-xl font-bold text-ui-ink">Practice hours</h2>
            <p class="mt-2 text-sm text-ui-ink-muted">30-minute appointments. Schedule changes cannot remove a time with an upcoming booking.</p>
            @if (profileLoading()) { <p class="mt-6" role="status">Loading locations…</p> }
            @else if (practicesError()) {
              <p role="alert" class="ui-alert ui-alert-danger mt-6">{{ practicesError() }}</p>
              <button type="button" (click)="loadPractices()" class="ui-btn ui-btn-secondary mt-3">Retry practice locations</button>
            }
            @else if (!practices().length) { <p class="mt-6 text-ui-ink-muted">Add a practice in the <button (click)="selectTab('profile')" class="ui-btn ui-btn-ghost">Profile tab</button> first.</p> }
            @else {
              @if (practices().length === 1) {
                <p class="ui-body mt-5">{{ practices()[0].name }} · {{ practices()[0].city }}</p>
              } @else {
                <label class="mt-5 block text-sm font-semibold">Practice location
                  <select [ngModel]="selectedId" (ngModelChange)="selectLocation($event)" [disabled]="saving()" class="ui-field mt-2 text-base">
                    @for (practice of practices(); track practice.id) { <option [value]="practice.id">{{ practice.name }} · {{ practice.city }}</option> }
                  </select>
                </label>
              }
              <form (ngSubmit)="saveSchedule()">
                <fieldset [disabled]="saving()" class="mt-4 min-w-0">
                  <legend class="ui-label">Select your working days</legend>
                  @for (day of days; track day.key; let i = $index) {
                    <div class="professional-schedule-day border-b border-ui-line py-2" role="group" [attr.aria-label]="day.label">
                      <label class="flex min-h-11 items-center gap-3 font-semibold"><input type="checkbox" [(ngModel)]="hours[i].enabled" [name]="day.key + '-enabled'" class="h-5 w-5 accent-blue-600">{{ day.label }}</label>
                      @if (hours[i].enabled) {
                        <div class="professional-opening-hours mt-2 grid grid-cols-2 gap-3">
                          <label class="text-sm text-ui-ink-muted">Opens<input type="time" required [(ngModel)]="hours[i].start" [name]="day.key + '-start'" class="ui-field mt-1 min-w-0 text-base"></label>
                          <label class="text-sm text-ui-ink-muted">Closes<input type="time" required [(ngModel)]="hours[i].end" [name]="day.key + '-end'" class="ui-field mt-1 min-w-0 text-base"></label>
                        </div>
                        @for (pause of hours[i].breaks; track $index; let j = $index) {
                          <div class="professional-schedule-break mt-3 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2">
                            <label class="text-xs text-ui-ink-muted">Break starts<input type="time" required [(ngModel)]="pause.start" [name]="day.key + '-break-start-' + j" class="ui-field mt-1 min-w-0 text-base"></label>
                            <label class="text-xs text-ui-ink-muted">Break ends<input type="time" required [(ngModel)]="pause.end" [name]="day.key + '-break-end-' + j" class="ui-field mt-1 min-w-0 text-base"></label>
                            <button type="button" (click)="hours[i].breaks.splice(j, 1)" class="ui-btn ui-btn-ghost" [attr.aria-label]="'Remove ' + day.label + ' break ' + (j + 1)">Remove break</button>
                          </div>
                        }
                        <button type="button" (click)="hours[i].breaks.push({start:'13:00', end:'14:00'})" [disabled]="hours[i].breaks.length >= 10" class="ui-btn ui-btn-ghost mt-2">+ Add break</button>
                        @if (i === 0 && canCopyMonday()) {
                          <button type="button" class="ui-btn ui-btn-secondary mt-2 w-full" (click)="copyMonday()">Copy to Tue–Fri (with breaks)</button>
                        }
                      }
                    </div>
                  }
                  <details class="mt-3" [open]="daysOff.length > 0">
                    <summary class="ui-disclosure-summary">Days off ({{ daysOff.length }})</summary>
                    <label class="ui-label" for="day-off">Choose a date to block</label>
                    <div class="mt-2 flex flex-wrap gap-2">
                      <input id="day-off" #dateInput type="date" class="ui-field min-w-0 flex-auto text-base" (input)="dateError.set(null)">
                      <button type="button" class="ui-btn ui-btn-secondary" (click)="addDayOff(dateInput)">Add date</button>
                    </div>
                    @if (dateError()) { <p class="ui-error" role="alert">{{ dateError() }}</p> }
                    @for (date of daysOff; track date) {
                      <div class="flex items-center justify-between gap-2 border-b border-ui-line">
                        <span>{{ date | date:'d MMM y' }}</span>
                        <button type="button" class="ui-btn ui-btn-ghost" [attr.aria-label]="'Remove day off ' + date" (click)="daysOff.splice($index, 1); dateError.set(null)">Remove</button>
                      </div>
                    }
                  </details>
                  <button class="ui-btn ui-btn-primary mt-4 w-full" [disabled]="saving()">{{ saving() ? 'Saving…' : 'Save availability' }}</button>
                </fieldset>
              </form>
            }
          </section>
        }
      </main>
    </div>
  `,
})
export class ProfessionalWorkspaceComponent implements OnInit {
  readonly profileEditor = viewChild(ProfessionalProfileComponent);
  private readonly analytics = inject(AnalyticsService);
  private readonly api = inject(AuthenticatedApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthFacade);
  readonly tab = signal<'profile' | 'appointments' | 'availability'>('profile');
  readonly verificationStatus = signal('');
  readonly view = signal('upcoming');
  readonly search = signal('');
  readonly formatSlotDisplay = formatSlotDisplay;
  readonly appointmentViews = [{ id: 'upcoming', label: 'Upcoming' }, { id: 'pending', label: 'Pending' }, { id: 'history', label: 'Past visits' }];
  readonly visibleVisits = computed(() => {
    const query = this.search().trim().toLowerCase();
    return this.visits().filter(visit => !query || [visit.patient_name, visit.phone_e164, visit.booking_ref].some(value => value.toLowerCase().includes(query)))
      .slice().sort((first, second) => this.view() === 'upcoming' && first.status !== second.status
        ? Number(second.status === 'pending') - Number(first.status === 'pending') : 0);
  });
  readonly visits = signal<Visit[]>([]);
  readonly practices = signal<Practice[]>([]);
  readonly loading = signal(false);
  readonly profileLoading = signal(false);
  readonly saving = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly practicesError = signal<string | null>(null);
  readonly message = signal<string | null>(null);
  readonly declining = signal<Visit | null>(null);
  readonly days = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].map((label, i) => ({ label, key: ['mon','tue','wed','thu','fri','sat','sun'][i] }));
  selectedId = '';
  hours: Day[] = [];
  daysOff: string[] = [];
  readonly dateError = signal<string | null>(null);
  readonly dateInput = viewChild<ElementRef<HTMLInputElement>>('dateInput');
  canCopyMonday(): boolean {
    return this.hours[0]?.enabled && this.hours.slice(1, 5).every(day =>
      !day.enabled && !day.breaks.length && day.start === '09:00' && day.end === '17:00');
  }
  copyMonday(): void {
    if (!this.canCopyMonday()) return;
    for (let i = 1; i <= 4; i++) this.hours[i] = structuredClone(this.hours[0]);
    this.message.set('Monday copied to Tuesday–Friday. Review your hours before saving.');
  }
  addDayOff(input: HTMLInputElement): void {
    if (!input.value || !input.validity.valid || this.daysOff.includes(input.value)) {
      this.dateError.set(input.value && input.validity.valid ? 'That day is already on the list.' : 'Choose a valid date.');
      input.focus();
      return;
    }
    this.daysOff = [...this.daysOff, input.value].sort();
    this.dateError.set(null);
    input.value = '';
  }
  reason = '';
  hasBookableHours(): boolean {
    return this.practices().some(practice => {
      const schedule = typeof practice.schedule === 'string' ? JSON.parse(practice.schedule) as Record<string, unknown> : practice.schedule;
      return this.days.some(day => (schedule[day.key] as Partial<Day> | undefined)?.enabled);
    });
  }

  async ngOnInit(): Promise<void> {
    await Promise.all([this.loadVisits(), this.loadPractices()]);
    const requested = this.route.snapshot.queryParamMap.get('tab');
    if (requested === 'profile' || requested === 'appointments' || requested === 'availability') this.tab.set(requested);
    else this.tab.set(this.verificationStatus() === 'verified' ? 'appointments' : 'profile');
  }
  selectTab(tab: 'profile' | 'appointments' | 'availability'): void {
    if (this.saving() || this.profileEditor()?.saving() || this.profileEditor()?.savingLocation()) return;
    this.tab.set(tab);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { tab }, queryParamsHandling: 'merge', replaceUrl: true });
  }
  async onLocationAdded(): Promise<void> { await this.loadPractices(); this.selectTab('availability'); this.message.set('Practice added. Set your weekly hours next.'); }
  async logout(): Promise<void> { await this.auth.logout(); location.assign('/professional'); }
  private async request<T>(url: string, body?: object): Promise<T> {
    const response = await this.api.fetch(url, body ? { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const data = await response.json().catch(() => ({})) as { message?: string; detail?: string };
    if (!response.ok) throw new Error(data.detail || data.message || 'Could not complete this action. Please retry.');
    return data as T;
  }
  async loadVisits(): Promise<void> {
    this.loading.set(true); this.error.set(null);
    try { this.visits.set(await this.request<Visit[]>(`/api/providers/me/appointments?view=${this.view()}`)); }
    catch (e) { this.error.set((e as Error).message); }
    finally { this.loading.set(false); }
  }
  async loadPractices(): Promise<void> {
    this.profileLoading.set(true);
    this.practicesError.set(null);
    try {
      const profile = await this.request<{ locations: Practice[]; verificationStatus: string }>('/api/providers/me');
      this.verificationStatus.set(profile.verificationStatus);
      this.practices.set(profile.locations.filter(p => p.status === 'active'));
      if (this.practices().length) this.selectLocation(this.practices()[0].id);
    } catch (e) { this.practicesError.set((e as Error).message); }
    finally { this.profileLoading.set(false); }
  }
  changeView(view: string): void { if (view === this.view() || this.busy() || this.loading()) return; this.view.set(view); this.search.set(''); this.declining.set(null); void this.loadVisits(); }
  openDecline(visit: Visit): void { this.reason = ''; this.declining.set(visit); }
  async updateVisit(visit: Visit, status: string, reason?: string): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true); this.error.set(null); this.message.set(null);
    try {
      await this.request(`/api/providers/me/appointments/${visit.id}/status`, { status, cancellationReason: reason?.trim() });
      if (status === 'confirmed') this.analytics.trackEvent('booking_confirmed', { consultation_mode: visit.consultation_mode });
      this.declining.set(null); await this.loadVisits(); this.message.set('Appointment updated.');
    } catch (e) { this.error.set((e as Error).message); }
    finally { this.busy.set(false); }
  }
  selectLocation(id: string): void {
    this.selectedId = id;
    const raw = this.practices().find(p => p.id === id)?.schedule ?? {};
    const schedule = typeof raw === 'string' ? JSON.parse(raw) as Record<string, unknown> : raw;
    this.hours = this.days.map(day => {
      const saved = schedule[day.key] as Partial<Day> | undefined;
      return { enabled: saved?.enabled ?? false, start: saved?.start ?? '09:00', end: saved?.end ?? '17:00', breaks: structuredClone(saved?.breaks ?? []) };
    });
    this.daysOff = [...new Set((schedule['daysOff'] ?? []) as string[])].sort();
    const date = this.dateInput()?.nativeElement;
    if (date) date.value = '';
    this.dateError.set(null);
    this.message.set(null);
  }
  async saveSchedule(): Promise<void> {
    if (this.saving() || !this.selectedId) return;
    const date = this.dateInput()?.nativeElement;
    if (date && (date.value || !date.validity.valid)) {
      this.addDayOff(date);
      if (this.dateError()) {
        const section = date.closest('details');
        if (section) section.open = true;
        date.focus();
        return;
      }
    }
    const schedule: Record<string, unknown> = Object.fromEntries(this.days.map((day, i) => [day.key, { ...this.hours[i], breaks: [...this.hours[i].breaks].sort((a,b) => a.start.localeCompare(b.start)) }]));
    schedule['daysOff'] = [...this.daysOff];
    this.saving.set(true); this.error.set(null); this.message.set(null);
    try {
      await this.request(`/api/providers/me/locations/${this.selectedId}/schedule`, { schedule });
      this.practices.update(items => items.map(p => p.id === this.selectedId ? { ...p, schedule } : p));
      this.message.set('Availability saved. Existing appointments are unchanged.');
      if (this.verificationStatus() !== 'verified') {
        this.saving.set(false);
        this.selectTab('profile');
        this.message.set('Hours saved. Review your profile and submit for verification when ready.');
      }
    } catch (e) { this.error.set((e as Error).message); }
    finally { this.saving.set(false); }
  }
}
