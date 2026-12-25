import { DailyQueueComponent, DailyStatus } from '../../shared/components/daily-queue.component';
import { formatDateInTimeZone } from '../../core/utils/date-input';
import { ChangeDetectionStrategy, Component, DOCUMENT, ElementRef, Injector, afterNextRender, OnInit, computed, inject, signal, viewChild, viewChildren } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { formatSlotDisplay } from '../../core/services/doctor.service';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthenticatedApiService } from '../../core/services/authenticated-api.service';
import { AuthFacade } from '../../core/services/auth-facade.service';
import { VideoConsultationComponent } from '../../shared/components/video-consultation/video-consultation.component';
import { VideoAlertComponent } from '../../shared/components/video-consultation/video-alert.component';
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
  selector: 'app-professional-workspace', standalone: true, imports: [DailyQueueComponent, DatePipe, FormsModule, RouterLink, VideoConsultationComponent, VideoAlertComponent, ProfessionalProfileComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="professional-workspace min-h-screen bg-ui-muted pb-10">
      <header class="ui-topbar">
        <div class="mx-auto flex min-h-16 max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2">
          <span class="flex items-center gap-2 text-sm font-bold text-ui-ink"><i class="ph ph-tooth text-2xl text-ui-primary" aria-hidden="true"></i>Dentist workspace</span>
          <nav class="professional-workspace-tabs flex gap-1" aria-label="Workspace">
            @for (item of sections; track item.id) {
              <button (click)="accountMenu.open = false; selectTab(item.id)" [disabled]="!tab() || busy() || saving() || profileEditor()?.saving() || profileEditor()?.savingLocation()"
                      [attr.aria-pressed]="tab() === item.id" [class.ui-tab-active]="tab() === item.id" class="ui-btn ui-btn-ghost">
                <i class="ph {{ item.icon }}" aria-hidden="true"></i>{{ android && item.id === 'appointments' ? 'Visits' : item.label }}
              </button>
            }
          </nav>
          @if (android) {
            <a routerLink="/mili" class="ui-btn ui-btn-ghost dentist-mili">Mili home</a>
          }
          <details #accountMenu class="professional-account relative" (keydown.escape)="accountMenu.open = false; accountToggle.focus()"><summary #accountToggle class="ui-btn ui-btn-ghost cursor-pointer">Account<i class="ph ph-caret-down" aria-hidden="true"></i></summary><div class="ui-card absolute right-0 z-50 mt-2 grid min-w-52 gap-1 p-2"><a routerLink="/mili" (click)="accountMenu.open = false" class="ui-btn ui-btn-ghost">Mili home</a><a routerLink="/professional/video-test" (click)="accountMenu.open = false" class="ui-btn ui-btn-ghost">Test video call</a><a routerLink="/account/recovery" (click)="accountMenu.open = false" class="ui-btn ui-btn-ghost">Account recovery</a><button (click)="logout()" class="ui-btn ui-btn-ghost">Sign out</button></div></details>
        </div>
      </header>
      <main class="mx-auto max-w-6xl px-4 py-6 sm:py-8">
        @if (!tab()) { <p role="status" class="ui-body">Loading workspace…</p> }
        @else {
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h1 #heading tabindex="-1" class="ui-heading ui-heading-interface scroll-mt-24">{{ tab() === 'appointments' ? (android ? 'Visits' : 'Appointments') : tab() === 'availability' ? 'Practice hours' : 'Your profile' }}</h1>
          <app-video-alert [dentist]="true" />
        </div>
        @let needsHours = practices().length > 0 && !hasBookableHours();
        @if (tab() === 'appointments' && verificationStatus() && verificationStatus() !== 'verified') {
          <div class="ui-alert mt-4 flex flex-wrap items-center justify-between gap-2">
            @if (verificationStatus() === 'pending') {
              <span role="status">Your profile is under review. Online bookings require verification and publication.</span>
              <button type="button" (click)="selectTab('profile')" [disabled]="busy()" class="ui-btn ui-btn-secondary">View profile</button>
            }
            @else {
              <span>{{ verificationStatus() === 'rejected' ? 'Your profile needs changes. Check your details before resubmitting.' : 'Finish setup to receive online bookings.' }}</span>
              <button (click)="selectTab(needsHours ? 'availability' : 'profile')" [disabled]="busy()" class="ui-btn ui-btn-secondary">{{ needsHours ? 'Set appointment hours' : hasBookableHours() ? 'Review and submit profile' : 'Complete your profile' }}</button>
            }
          </div>
        }
        @if (error()) { <p role="alert" class="mt-4 ui-alert ui-alert-danger">{{ error() }}</p> }
        @if (message()) { <p role="status" class="mt-4 ui-alert">{{ message() }}</p> }
        @if (tab() === 'profile') {
          <app-professional-profile [embedded]="true" [hasHours]="hasBookableHours()" (locationAdded)="onLocationAdded($event)" (profileChanged)="loadPractices()" />
        } @else if (tab() === 'appointments') {
          <div class="professional-visit-toolbar my-5 flex flex-wrap items-center justify-between gap-3">
            <div class="professional-visit-filters flex gap-1 border-b border-ui-line" role="group" aria-label="Appointment views">
              @for (option of appointmentViews; track option.id) {
                <button type="button" (click)="changeView(option.id)" [disabled]="busy() || loading()" [attr.aria-pressed]="view() === option.id" [class.ui-tab-active]="view() === option.id" class="ui-btn ui-btn-ghost">{{ option.label }}</button>
              }
            </div>
            <div class="flex w-full items-center gap-2 md:w-auto">
            <label class="min-w-0 flex-1 md:w-64"><span class="sr-only">Find a patient by name, phone or reference</span><input type="search" [ngModel]="search()" (ngModelChange)="search.set($event)" class="ui-field" placeholder="Patient, phone or reference"></label>
            <button type="button" (click)="loadVisits()" [disabled]="busy() || loading()" class="ui-btn ui-btn-secondary">
              <i class="ph ph-arrow-clockwise" aria-hidden="true"></i>
              <span class="sr-only sm:not-sr-only">{{ loading() ? 'Refreshing…' : 'Refresh' }}</span>
            </button>
            </div>
          </div>
          @if (android && visits().length >= 200 && !visitError() && !loading()) {
            <p class="ui-caption" role="status">Only the {{ view() === 'history' ? 'latest' : 'earliest' }} 200 visits in this view are loaded. Counts and search may miss other visits.</p>
          }
          @if (android && view() === 'upcoming' && !visitError() && !loading() && (visits().length >= 8 || dailyStatus())) {
            <app-daily-queue [counts]="dailyCounts()" [status]="dailyStatus()" [disabled]="busy() || !!declining()"
              resetLabel="Show all upcoming visits" (changeStatus)="dailyStatus.set($event)" />
          }
          @if (visitError()) { <p role="alert" class="ui-alert ui-alert-danger">{{ visitError() }}</p> }
          @if (loading()) { <p role="status" class="py-8 text-ui-ink-muted">Loading appointments…</p> }
          @else {
            @for (visit of visibleVisits(); track visit.id) {
              @let video = visit.consultation_mode === 'video' || visit.service.toLowerCase().includes('video');
              <article #visitCard class="professional-visit-card mb-3 ui-card p-5 md:grid md:grid-cols-[10rem_minmax(0,1fr)_auto] md:items-center md:gap-x-5">
                <div class="flex flex-wrap items-baseline gap-x-3 font-bold tabular-nums text-ui-ink md:flex-col md:border-r md:border-ui-line">
                  <span class="text-lg">{{ formatSlotDisplay(visit.time) }} <span class="ui-caption font-normal">IST</span></span>
                  <time class="ui-caption" [attr.datetime]="visit.date">{{ visit.date | date:'EEE, d MMM y' }}</time>
                </div>
                <div class="mt-2 min-w-0 [overflow-wrap:anywhere] md:mt-0">
                  <div class="flex flex-wrap items-center gap-2">
                    <h2 class="text-lg font-bold text-ui-ink">{{ visit.patient_name }}</h2>
                    <span class="ui-badge capitalize" [class.ui-badge-warning]="visit.status === 'pending'" [class.ui-badge-success]="visit.status === 'confirmed' || visit.status === 'checked_in'">{{ visit.status.replace('_', ' ') }}</span>
                  </div>
                  <p class="ui-caption">{{ video ? 'Video consultation' : 'In-clinic' }} · {{ visit.location_name }}</p>
                <details [attr.name]="android ? 'dentist-visit' : null">
                  <summary class="ui-disclosure-summary">Visit details</summary>
                  <p class="ui-body">{{ visit.service }}</p>
                  <p class="ui-caption">Booking reference <span class="font-mono text-ui-ink">{{ visit.booking_ref }}</span></p>
                  <a [href]="'tel:' + visit.phone_e164" class="ui-btn ui-btn-ghost">Call {{ visit.phone_e164 }}</a>
                </details>
                </div>
                @if (declining()?.id === visit.id) {
                  <div class="md:col-span-full">
                  <label class="mt-4 block text-sm font-semibold" [for]="'reason-' + visit.id">Reason for patient</label>
                  <textarea [id]="'reason-' + visit.id" [(ngModel)]="reason" maxlength="500" class="ui-field mt-2 text-base" rows="2"></textarea>
                  <button (click)="updateVisit(visit, visit.source === 'marketplace' ? 'declined' : 'cancelled', reason)" [disabled]="busy() || !reason.trim()" class="ui-btn ui-btn-primary mt-2">{{ visit.source === 'marketplace' ? 'Decline request' : 'Cancel appointment' }}</button>
                  <button data-keep-visit (click)="declining.set(null); focusVisit(visitCard, '[data-open-decline]')" [disabled]="busy()" class="ui-btn ui-btn-ghost">Keep appointment</button>
                  </div>
                } @else if (visit.status === 'pending') {
                  <div class="mt-3 flex flex-wrap gap-2 md:mt-0">
                    <button (click)="updateVisit(visit, 'confirmed')" [disabled]="busy()" class="ui-btn ui-btn-primary">Confirm</button>
                    <button data-open-decline (click)="openDecline(visit); focusVisit(visitCard, 'textarea')" [disabled]="busy()" class="ui-btn ui-btn-secondary">{{ visit.source === 'marketplace' ? 'Decline' : 'Cancel' }}</button>
                  </div>
                }
                @if (visit.status === 'confirmed' || visit.status === 'checked_in') {
                  <div class="mt-3 flex flex-wrap gap-2 md:mt-0 md:max-w-64 md:justify-end">
                    <button (click)="updateVisit(visit, visit.status === 'confirmed' ? 'checked_in' : 'completed')" [disabled]="busy()" class="ui-btn ui-btn-primary">{{ visit.status === 'confirmed' ? 'Mark checked in' : 'Complete visit' }}</button>
                    @if (video) {
                      <app-video-consultation [appointmentId]="visit.id" [staff]="true" [dentist]="true" />
                    }
                  </div>
                }
              </article>
            } @empty {
              @if (!visitError()) {
                <div class="ui-empty-state" role="status">
                  <h2 class="ui-title">{{ search().trim() ? 'No matching patients' : dailyStatus() ? 'No ' + dailyStatus() + ' visits today' : view() === 'pending' ? 'No pending requests' : view() === 'history' ? 'No past visits' : 'No upcoming appointments' }}</h2>
                  @if (search().trim()) { <button type="button" (click)="search.set('')" class="ui-btn ui-btn-secondary mt-3">Clear search</button> }
                </div>
              }
            }
            @if (!android && visits().length === 200) { <p class="text-sm text-ui-ink-muted">Showing the first 200 appointments in this view.</p> }
          }
        } @else {
          <section class="mt-5 ui-card p-4 sm:p-6">
            <p class="ui-body">30-minute appointments · All times in IST. Keep slots with existing bookings open.</p>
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
                    @for (practice of practices(); track practice.id) { <option [value]="practice.id">{{ practice.name }} · {{ practice.city }}{{ drafts.has(practice.id) ? ' · Unsaved' : '' }}</option> }
                  </select>
                </label>
              }
              @if (drafts.size) {
                <p class="ui-helper mt-2" role="status">Other unsaved hours: {{ draftNames() }}. Switch back to save before leaving this workspace.</p>
              }
              <!-- Recreate native controls when switching practices, even before a pending form render. -->
              @for (locationId of [selectedId]; track locationId) {
              <form (ngSubmit)="saveSchedule()" [attr.data-practice]="locationId">
                <fieldset [disabled]="saving()" class="mt-4 min-w-0">
                  <legend class="ui-label">Select your working days</legend>
                  @for (day of days; track day.key; let i = $index) {
                    <div class="professional-schedule-day border-b border-ui-line py-2" role="group" [attr.aria-label]="day.label">
                      <label class="flex min-h-11 items-center gap-3 font-semibold"><input type="checkbox" #dayToggle [checked]="hours[i].enabled" (change)="hours[i].enabled = dayToggle.checked; editedDays.add(i)" [name]="day.key + '-enabled'" class="h-5 w-5 accent-blue-600">{{ day.label }}</label>
                      @if (hours[i].enabled) {
                        @let shiftError = hoursError(hours[i]);
                        <div class="professional-opening-hours mt-2 grid grid-cols-2 gap-3">
                          <label class="text-sm text-ui-ink-muted">Opens<input type="time" required #timeField [attr.aria-invalid]="!!shiftError" [attr.aria-describedby]="shiftError ? day.key + '-hours-error' : null" [(ngModel)]="hours[i].start" [name]="day.key + '-start'" class="ui-field mt-1 min-w-0 text-base"></label>
                          <label class="text-sm text-ui-ink-muted">Closes<input type="time" required #timeField [attr.aria-invalid]="!!shiftError" [attr.aria-describedby]="shiftError ? day.key + '-hours-error' : null" [(ngModel)]="hours[i].end" [name]="day.key + '-end'" class="ui-field mt-1 min-w-0 text-base"></label>
                        </div>
                        @if (shiftError) { <p class="ui-error" [id]="day.key + '-hours-error'" role="alert">{{ shiftError }}</p> }
                        @for (pause of hours[i].breaks; track $index; let j = $index) {
                          @let problem = breakError(hours[i], j);
                          <div class="professional-schedule-break mt-3 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2">
                            <label class="text-xs text-ui-ink-muted">Break starts<input type="time" required #timeField [attr.aria-invalid]="!!problem" [attr.aria-describedby]="problem ? day.key + '-break-error-' + j : null" [(ngModel)]="pause.start" [name]="day.key + '-break-start-' + j" class="ui-field mt-1 min-w-0 text-base"></label>
                            <label class="text-xs text-ui-ink-muted">Break ends<input type="time" required #timeField [attr.aria-invalid]="!!problem" [attr.aria-describedby]="problem ? day.key + '-break-error-' + j : null" [(ngModel)]="pause.end" [name]="day.key + '-break-end-' + j" class="ui-field mt-1 min-w-0 text-base"></label>
                            <button type="button" (click)="hours[i].breaks.splice(j, 1)" class="ui-btn ui-btn-ghost" [attr.aria-label]="'Remove ' + day.label + ' break ' + (j + 1)">Remove break</button>
                          </div>
                          @if (problem) { <p class="ui-error" [id]="day.key + '-break-error-' + j" role="alert">{{ problem }}</p> }
                        }
                        <button type="button" (click)="addBreak(i)" [disabled]="hours[i].breaks.length >= 10" class="ui-btn ui-btn-ghost mt-2">+ Add break</button>
                        @if (i === 0 && copyTargets().length) {
                          <button type="button" class="ui-btn ui-btn-secondary mt-2 w-full whitespace-normal"
                            (click)="copyMonday()">Copy to {{ copyTargetNames() }}{{ hours[0].breaks.length ? ' (with breaks)' : '' }}</button>
                        }
                      }
                    </div>
                  }
                  <details class="mt-3" [open]="daysOff.length > 0 || !!pendingDate">
                    <summary class="ui-disclosure-summary">Days off ({{ daysOff.length }})</summary>
                    <label class="ui-label" for="day-off">Choose a date to block</label>
                    <div class="mt-2 flex flex-wrap gap-2">
                      <input id="day-off" #dateInput type="date" class="ui-field min-w-0 flex-auto text-base" [value]="pendingDate" (input)="pendingDate = dateInput.value; dateError.set(null)">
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
                  @if (hasChanges()) {
                    <p class="ui-helper mt-3">Unsaved hours for {{ selectedName() }}. Changes stay here until you leave this workspace.</p>
                  }
                  <button class="ui-btn ui-btn-primary mt-4 w-full" [disabled]="saving()">{{ saving() ? 'Saving…' : 'Save hours' }}</button>
                  @if (hasChanges() && !saving()) {
                    <button type="button" class="ui-btn ui-btn-ghost w-full" (click)="discardHours()">Discard changes for {{ selectedName() }}</button>
                  }
                </fieldset>
              </form>
              }
            }
          </section>
        }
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
  readonly sections = [
    { id: 'appointments', label: 'Appointments', icon: 'ph-calendar-blank' },
    { id: 'availability', label: 'Hours', icon: 'ph-clock' },
    { id: 'profile', label: 'Profile', icon: 'ph-user' },
  ] as const;
  readonly tab = signal<'profile' | 'appointments' | 'availability' | null>(null);
  readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  readonly visitError = signal<string | null>(null);
  readonly verificationStatus = signal('');
  readonly view = signal('upcoming');
  readonly search = signal('');
  readonly formatSlotDisplay = formatSlotDisplay;
  readonly android = !!inject(DOCUMENT).documentElement.dataset['mdpAndroid'];
  private readonly visitInjector = inject(Injector);
  focusVisit(card: HTMLElement, target: string): void {
    if (!this.android) return;
    afterNextRender(() => card.querySelector<HTMLElement>(target)?.focus(), { injector: this.visitInjector });
  }
  readonly appointmentViews = [{ id: 'upcoming', label: 'Upcoming' }, { id: 'pending', label: 'Pending' }, { id: 'history', label: 'Past visits' }];
  readonly dailyStatus = signal<DailyStatus>('');
  readonly today = signal(formatDateInTimeZone());
  readonly dailyCounts = computed(() => {
    const visits = this.visits().filter(visit => visit.date === this.today());
    return {
      pending: visits.filter(visit => visit.status === 'pending').length,
      confirmed: visits.filter(visit => visit.status === 'confirmed').length,
    };
  });
  readonly visibleVisits = computed(() => {
    const query = this.search().trim().toLowerCase();
    const status = this.dailyStatus();
    return this.visits().filter(visit => !status || (visit.date === this.today() && visit.status === status))
      .filter(visit => !query || [visit.patient_name, visit.phone_e164, visit.booking_ref].some(value => value.toLowerCase().includes(query)))
      .slice().sort((first, second) => {
        if (this.view() !== 'upcoming' && !(this.android && this.view() === 'pending')) return 0;
        const priority = Number(second.status === 'pending') - Number(first.status === 'pending');
        if (!this.android) return priority;
        // ISO dates keep later requests behind the current day's active visits.
        return first.date.localeCompare(second.date) || first.time.slice(0, 5).localeCompare(second.time.slice(0, 5)) || priority;
      });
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
  private readonly dayToggles = viewChildren<ElementRef<HTMLInputElement>>('dayToggle');
  private readonly timeFields = viewChildren<ElementRef<HTMLInputElement>>('timeField');
  readonly drafts = new Map<string, { hours: Day[]; daysOff: string[]; pendingDate: string; edited: number[] }>();
  private baseline = '';
  pendingDate = '';

  selectedName(): string {
    return this.practices().find(p => p.id === this.selectedId)?.name ?? 'this practice';
  }

  draftNames(): string {
    return this.practices().filter(p => this.drafts.has(p.id)).map(p => p.name).join(', ');
  }

  private snapshot(): string {
    return JSON.stringify([this.hours, this.daysOff, this.pendingDate]);
  }

  hasChanges(): boolean {
    return !!this.baseline && this.snapshot() !== this.baseline;
  }

  hoursError(day: Day): string {
    if (!day.start || !day.end) return 'Enter opening and closing times.';
    const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    return minutes(day.end) - minutes(day.start) < 30 ? 'Allow at least 30 minutes between opening and closing.' : '';
  }

  addBreak(index: number): void {
    const day = this.hours[index];
    if (!day.enabled || this.saving() || day.breaks.length >= 10) return;
    if (!this.android) {
      day.breaks.push({ start: '13:00', end: '14:00' });
      return;
    }
    const name = `${this.days[index].key}-break-start-${day.breaks.length}`;
    const practice = this.selectedId;
    day.breaks.push(this.suggestBreak(day));
    afterNextRender(() => {
      if (practice !== this.selectedId) return;
      const field = this.timeFields().find(item => item.nativeElement.name === name)?.nativeElement;
      field?.focus({ preventScroll: true });
      field?.closest('.professional-schedule-break')?.scrollIntoView({ block: 'center' });
    }, { injector: this.visitInjector });
  }

  private suggestBreak(day: Day): Day['breaks'][number] {
    const blank = { start: '', end: '' };
    if (this.invalidDay(day)) return blank;
    const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
    const time = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
    const open = minutes(day.start);
    const close = minutes(day.end);
    const free = (start: number, end: number) =>
      day.breaks.every(pause => start >= minutes(pause.end) || end <= minutes(pause.start));
    // Preserve lunch where possible. Otherwise prefer the middle of the shift.
    // Keep an uninterrupted appointment available, even on short shifts.
    const starts: number[] = [];
    for (let t = open; t + 30 <= close; t += 30) {
      if (free(t, t + 30)) starts.push(t);
    }
    for (const length of [60, 30]) {
      const candidates = starts.filter(t => t + length <= close && free(t, t + length)
        && starts.some(slot => slot + 30 <= t || slot >= t + length));
      const distance = (t: number) => Math.abs(t * 2 + length - open - close);
      const start = candidates.includes(780) ? 780 : candidates.sort((a, b) => distance(a) - distance(b))[0];
      if (start !== undefined) return { start: time(start), end: time(start + length) };
    }
    return blank;
  }

  breakError(day: Day, index: number): string {
    const pause = day.breaks[index];
    if (!pause.start || !pause.end) return 'Enter both break times.';
    if (pause.end <= pause.start) return 'End the break after it starts.';
    if (pause.start < day.start || pause.end > day.end) return 'Keep this break within working hours.';
    const match = day.breaks.findIndex((other, i) => i < index && other.start < pause.end && other.end > pause.start);
    return match < 0 ? '' : `Break ${index + 1} overlaps break ${match + 1} (${day.breaks[match].start}–${day.breaks[match].end}). Change a time or remove this break.`;
  }

  private invalidDay(day: Day): boolean {
    return day.enabled && (!!this.hoursError(day) || day.breaks.some((_, j) => !!this.breakError(day, j)));
  }

  readonly editedDays = new Set<number>();

  copyTargets(): number[] {
    if (!this.hours[0]?.enabled || this.invalidDay(this.hours[0])) return [];
    return [1, 2, 3, 4].filter(i => {
      const day = this.hours[i];
      return day && !this.editedDays.has(i) && !day.enabled && !day.breaks.length
        && day.start === '09:00' && day.end === '17:00';
    });
  }

  copyTargetNames(): string {
    return this.copyTargets().map(i => this.days[i].label.slice(0, 3)).join(', ');
  }

  copyMonday(): void {
    const targets = this.copyTargets();
    if (!targets.length || this.saving()) return;
    const names = this.copyTargetNames();
    for (const i of targets) this.hours[i] = structuredClone(this.hours[0]);
    this.message.set(`Monday copied to ${names}. Review your hours before saving.`);
    this.dayToggles()[targets[0]]?.nativeElement.focus();
  }

  addDayOff(input: HTMLInputElement): void {
    if (!input.value || !input.validity.valid || this.daysOff.includes(input.value)) {
      this.dateError.set(input.value && input.validity.valid ? 'That day is already on the list.' : 'Choose a valid date.');
      input.focus();
      return;
    }
    this.daysOff = [...this.daysOff, input.value].sort();
    this.dateError.set(null);
    this.pendingDate = '';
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
    if (this.busy() || this.saving() || this.profileEditor()?.saving() || this.profileEditor()?.savingLocation()) return;
    if (tab !== this.tab()) {
      this.error.set(null);
      this.message.set(null);
      this.tab.set(tab);
      this.heading()?.nativeElement.focus({ preventScroll: true });
      this.heading()?.nativeElement.scrollIntoView({ block: 'start' });
    }
    void this.router.navigate([], { relativeTo: this.route, queryParams: { tab }, queryParamsHandling: 'merge', replaceUrl: true });
  }
  private pendingPracticeId: string | null = null;
  private practiceRequest = 0;

  async onLocationAdded(id: string): Promise<void> {
    this.pendingPracticeId = id;
    this.selectTab('availability');
    this.message.set('Practice saved. Set your weekly hours next.');
    await this.loadPractices();
  }
  async logout(): Promise<void> { if (await this.auth.logout(true) === 'staff-exit') return; location.assign('/professional'); }
  private async request<T>(url: string, body?: object): Promise<T> {
    const response = await this.api.fetch(url, body ? { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const data = await response.json().catch(() => ({})) as { message?: string; detail?: string };
    if (!response.ok) throw new Error(data.detail || data.message || 'Could not complete this action. Please retry.');
    return data as T;
  }
  async loadVisits(): Promise<void> {
    this.today.set(formatDateInTimeZone());
    this.loading.set(true); this.visitError.set(null);
    try { this.visits.set(await this.request<Visit[]>(`/api/providers/me/appointments?view=${this.view()}`)); }
    catch (e) { this.visits.set([]); this.visitError.set((e as Error).message); }
    finally { this.loading.set(false); }
  }
  async loadPractices(): Promise<void> {
    const request = ++this.practiceRequest;
    this.profileLoading.set(true);
    this.practicesError.set(null);
    try {
      const profile = await this.request<{ locations: Practice[]; verificationStatus: string }>('/api/providers/me');
      if (request !== this.practiceRequest) return;
      this.verificationStatus.set(profile.verificationStatus);
      this.practices.set(profile.locations.filter(p => p.status === 'active'));
      for (const id of this.drafts.keys()) {
        if (!this.practices().some(p => p.id === id)) this.drafts.delete(id);
      }
      if (this.pendingPracticeId && !this.practices().some(p => p.id === this.pendingPracticeId)) {
        this.practicesError.set('The saved practice is not available yet. Retry loading locations before setting hours.');
        return;
      }
      if (this.practices().length) this.selectLocation(this.pendingPracticeId ?? this.practices()[0].id);
      this.pendingPracticeId = null;
    } catch (e) {
      if (request === this.practiceRequest) this.practicesError.set((e as Error).message);
    } finally {
      if (request === this.practiceRequest) this.profileLoading.set(false);
    }
  }
  changeView(view: string): void {
    if (view === this.view() || this.busy() || this.loading()) return;
    this.dailyStatus.set('');
    this.view.set(view);
    this.search.set('');
    this.error.set(null);
    this.message.set(null);
    this.declining.set(null);
    void this.loadVisits();
  }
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
    if (this.saving()) return;
    if (this.selectedId && this.hasChanges() && this.practices().some(p => p.id === this.selectedId)) {
      this.drafts.set(this.selectedId, { hours: this.hours, daysOff: this.daysOff, pendingDate: this.pendingDate, edited: [...this.editedDays] });
    }
    this.restoreHours(id);
  }

  discardHours(): void {
    if (this.saving()) return;
    this.restoreHours(this.selectedId);
    this.message.set(`Discarded changes for ${this.selectedName()}.`);
    this.dayToggles()[0]?.nativeElement.focus();
  }

  private restoreHours(id: string): void {
    this.editedDays.clear();
    this.selectedId = id;
    const raw = this.practices().find(p => p.id === id)?.schedule ?? {};
    const schedule = typeof raw === 'string' ? JSON.parse(raw) as Record<string, unknown> : raw;
    this.hours = this.days.map(day => {
      const saved = schedule[day.key] as Partial<Day> | undefined;
      return { enabled: saved?.enabled ?? false, start: saved?.start ?? '09:00', end: saved?.end ?? '17:00', breaks: structuredClone(saved?.breaks ?? []) };
    });
    this.daysOff = [...new Set((schedule['daysOff'] ?? []) as string[])].sort();
    this.pendingDate = '';
    this.baseline = this.snapshot();
    const draft = this.drafts.get(id);
    if (draft) {
      this.hours = draft.hours;
      this.daysOff = draft.daysOff;
      this.pendingDate = draft.pendingDate;
      draft.edited.forEach(i => this.editedDays.add(i));
      this.drafts.delete(id);
    }
    this.error.set(null);
    this.dateError.set(null);
    this.message.set(null);
  }
  async saveSchedule(): Promise<void> {
    const id = this.selectedId;
    if (this.saving() || !this.practices().some(p => p.id === id && p.status === 'active')) return;
    if (this.hours.some(day => this.invalidDay(day))) {
      const field = this.timeFields().find(item => item.nativeElement.getAttribute('aria-invalid') === 'true');
      field?.nativeElement.focus();
      field?.nativeElement.scrollIntoView({ block: 'center' });
      return;
    }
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
      await this.request(`/api/providers/me/locations/${id}/schedule`, { schedule });
      this.practices.update(items => items.map(p => p.id === id ? { ...p, schedule } : p));
      this.baseline = this.snapshot();
      this.message.set(`Hours saved for ${this.selectedName()}. Existing appointments are unchanged.`);
      if (!this.drafts.size && this.verificationStatus() !== 'verified') {
        this.saving.set(false);
        this.selectTab('profile');
        this.message.set('Hours saved. Review your profile and submit for verification when ready.');
      }
    } catch (e) { this.error.set((e as Error).message); }
    finally { this.saving.set(false); }
  }
}
