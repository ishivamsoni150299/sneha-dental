import { ChangeDetectionStrategy, DOCUMENT, Component, inject, signal, type OnInit } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { AuthenticatedApiService } from '../../../core/services/authenticated-api.service';
import { ModalDirective } from '../../../shared/directives/modal.directive';

interface IndependentProfile {
  id: string; full_name: string; slug: string; verification_status: string; revision: string;
}

interface Submission {
  id: string; full_name: string; email: string | null; phone_e164: string | null;
  qualification: string | null; speciality: string | null; experience_years: number | null;
  registration_number: string | null; registration_council: string | null;
  biography: string | null; locations: string | null; updated_at: string;
}

@Component({
  selector: 'app-dentist-verification', standalone: true, imports: [DatePipe, ModalDirective, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex flex-wrap items-center justify-between gap-4">
      <div><h1 class="ui-heading ui-heading-interface">{{ android ? 'Dentist reviews' : 'Dentists' }}</h1>
      @if (!android) { <p class="ui-body mt-1">Review applications or manage independent profiles.</p> }</div>
      <button class="ui-btn ui-btn-secondary" (click)="load()" [disabled]="loading() || busy() !== null">Refresh</button>
    </div>
    <div class="mt-5 flex flex-wrap gap-2 border-b border-ui-line pb-3" role="group" aria-label="Dentist management">
      @for (tab of (android ? ['Pending', 'Profiles'] : ['Awaiting verification', 'Independent profiles']); track tab; let i = $index) {
        <button class="ui-tab min-h-11" [class.ui-tab-active]="independent() === (i === 1)"
                [attr.aria-pressed]="independent() === (i === 1)" [disabled]="loading() || !!busy()"
                (click)="switchView(i === 1)">{{ tab }}</button>
      }
    </div>
    @if (independent()) {
      <form class="mt-5 flex flex-wrap items-end gap-2" (submit)="$event.preventDefault(); load()">
        <label class="min-w-0 flex-1 basis-60"><span class="ui-label">Dentist name or profile slug</span>
          <input type="search" class="ui-field mt-1" maxlength="180" [value]="search()" [disabled]="loading() || !!busy()"
                 #query (input)="search.set(query.value)" (search)="!query.value && load()">
        </label>
        <button class="ui-btn ui-btn-secondary" [disabled]="loading() || !!busy()">Search</button>
      </form>
    }
    @if (error()) { <p role="alert" class="mt-4 rounded-xl bg-red-50 p-4 text-red-800">{{ error() }}</p> }
    @if (message()) { <p role="status" class="mt-4 rounded-xl bg-blue-100 p-4 text-blue-900">{{ message() }}</p> }
    @if (loading()) { <p class="ui-body mt-6" role="status">Loading dentists…</p> }
    @else if (independent()) {
      @if (profiles().length > 50) { <p class="ui-helper mt-3">Showing the latest 50 matches. Narrow your search to find more.</p> }
      <div class="mt-5 divide-y divide-ui-line">
        @for (profile of profiles().slice(0, 50); track profile.id) {
          <article class="flex flex-wrap items-center justify-between gap-3 py-4">
            <div class="min-w-0 flex-1 basis-64 [overflow-wrap:anywhere]">
              <h2 class="ui-title">{{ profile.full_name }}</h2>
              <p class="ui-caption mt-1">{{ profile.slug }}</p>
            </div>
            <span class="ui-badge capitalize" [class.ui-badge-success]="profile.verification_status === 'verified'">{{ profile.verification_status }}</span>
            <button class="ui-btn ui-btn-secondary" [attr.aria-label]="'Delete profile for ' + profile.full_name"
                    (click)="selected.set(profile); deleteError.set(null); message.set(null)">Delete profile</button>
          </article>
        } @empty { @if (!error()) { <p role="status" class="ui-body">No matching independent profiles.</p> } }
      </div>
      @if (selected(); as profile) {
        <dialog appModal class="ui-modal max-w-md rounded-2xl [overflow-wrap:anywhere]" aria-labelledby="delete-title"
                aria-describedby="delete-description" (dismissed)="cancelDelete()">
          <div class="p-5 sm:p-6">
            <h2 class="ui-title" id="delete-title">Delete {{ profile.full_name }}?</h2>
            <p class="ui-caption mt-1">{{ profile.slug }}</p>
            <p class="ui-body mt-4" id="delete-description">This permanently removes the independent profile, photo, private practices and booking availability, including video consultations. The login account and verification history remain.</p>
            @if (deleteError()) { <p class="ui-alert ui-alert-danger mt-4" role="alert">{{ deleteError() }}</p> }
            <div class="mt-5 flex flex-wrap justify-end gap-2">
              <button class="ui-btn ui-btn-secondary" [disabled]="!!busy()" (click)="cancelDelete()">{{ deleteError() ? 'Close' : 'Cancel' }}</button>
              @if (!deleteError()) {
                <button class="ui-btn ui-btn-danger" [disabled]="!!busy()" (click)="remove()">{{ busy() ? 'Deleting…' : 'Delete permanently' }}</button>
              }
            </div>
          </div>
        </dialog>
      }
    }
    @else {
      @if (android && submissions().length) {
        <p class="ui-body mt-3">{{ submissions().length }} awaiting verification</p>
      }
      @for (dentist of submissions(); track dentist.id) {
        <article class="ui-card mt-4 p-4 [overflow-wrap:anywhere] sm:p-6" [attr.aria-busy]="busy() === dentist.id">
          @if (android) {
            <details class="review-entry" #panel (keydown.escape)="closeReview(panel)">
              <summary>
                <span><strong>{{ dentist.full_name }}</strong>
                  <span class="ui-caption block">{{ dentist.qualification || 'Qualification not provided' }}</span>
                  <span class="ui-caption block">Updated {{ dentist.updated_at | date:'mediumDate' }}</span>
                </span>
                <i class="ph ph-caret-down" aria-hidden="true"></i>
              </summary>
              <p class="ui-caption">Last updated {{ dentist.updated_at | date:'medium' }}</p>
              <ng-container [ngTemplateOutlet]="evidence" />
            </details>
          } @else {
          <h2 class="ui-heading ui-heading-interface capitalize">{{ dentist.full_name }}</h2>
          <p class="ui-caption mt-1">Last updated {{ dentist.updated_at | date:'medium' }}</p>
            <ng-container [ngTemplateOutlet]="evidence" />
          }
          <ng-template #evidence>
          <dl class="mt-4 grid gap-4 text-sm sm:grid-cols-2">
            <div><dt class="text-gray-500">Contact</dt><dd>{{ dentist.email || 'No email' }} · {{ dentist.phone_e164 || 'No phone' }}</dd></div>
            <div><dt class="ui-caption">Qualifications and speciality</dt><dd>{{ dentist.qualification || 'Qualification not provided' }} · {{ dentist.speciality || 'Speciality not provided' }} · {{ dentist.experience_years == null ? 'Experience not provided' : dentist.experience_years + ' years' }}</dd></div>
            <div><dt class="ui-caption">Registration</dt><dd>{{ dentist.registration_number || 'Number not provided' }} · {{ dentist.registration_council || 'Council not provided' }}</dd></div>
            <div><dt class="text-gray-500">Active practice locations</dt><dd>{{ dentist.locations || 'No active location' }}</dd></div>
          </dl>
          @if (dentist.biography) { <p class="mt-4 whitespace-pre-line text-sm text-ui-ink-soft">{{ dentist.biography }}</p> }
          <label class="ui-label mt-5 block" [for]="'reason-' + dentist.id">Reason (required to reject)</label>
          <textarea #reason [id]="'reason-' + dentist.id" maxlength="1000" rows="2" class="ui-field mt-2" [disabled]="busy() !== null" placeholder="Explain what the dentist needs to correct."></textarea>
          @if (busy() === dentist.id) { <p role="status" class="ui-caption mt-2">Saving decision…</p> }
          <div class="mt-4 flex flex-wrap gap-3">
            <button class="ui-btn ui-btn-primary" [disabled]="busy() !== null" (click)="review(dentist, 'verify', '')">Approve and publish</button>
            <button class="ui-btn ui-btn-secondary" [disabled]="busy() !== null" (click)="review(dentist, 'reject', reason.value); ifEmptyFocus(reason)">Reject</button>
          </div>
          </ng-template>
        </article>
      } @empty { @if (!error()) { <p role="status" class="ui-body mt-6">No dentists awaiting verification.</p> } }
    }
  `,
})
export class DentistVerificationComponent implements OnInit {
  readonly android = inject(DOCUMENT).documentElement.hasAttribute('data-mdp-android');

  closeReview(panel: HTMLDetailsElement): void {
    panel.open = false;
    panel.querySelector('summary')?.focus();
  }

  private readonly api = inject(AuthenticatedApiService);
  readonly independent = signal(false);
  readonly profiles = signal<IndependentProfile[]>([]);
  readonly search = signal('');
  readonly selected = signal<IndependentProfile | null>(null);
  readonly deleteError = signal<string | null>(null);
  readonly submissions = signal<Submission[]>([]);
  readonly loading = signal(false);
  readonly busy = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly message = signal<string | null>(null);

  ngOnInit(): void { void this.load(); }

  switchView(independent: boolean): void {
    if (this.loading() || this.busy() || this.independent() === independent) return;
    this.independent.set(independent);
    void this.load();
  }

  cancelDelete(): void {
    if (!this.busy()) this.selected.set(null);
  }

  async remove(): Promise<void> {
    const profile = this.selected();
    if (!profile || this.busy() || this.deleteError()) return;
    this.busy.set(profile.id);
    const unknown = 'Deletion could not be confirmed. Close and refresh the list before trying again.';
    try {
      const response = await this.api.fetch(`/api/admin/providers/independent/${encodeURIComponent(profile.id)}?revision=${encodeURIComponent(profile.revision)}`, { method: 'DELETE' });
      if (response.status !== 204) {
        this.deleteError.set(response.status === 409 ? 'Appointments, shared practices or other linked records prevent deletion.'
          : response.status === 404 || response.status === 412 ? 'This profile changed or no longer exists. Close and refresh the list.'
          : response.status === 401 || response.status === 403 ? 'Sign in as a platform administrator to delete profiles.' : unknown);
        return;
      }
      this.profiles.update(items => items.filter(item => item.id !== profile.id));
      this.selected.set(null);
      this.message.set(`Deleted the independent profile for ${profile.full_name}.`);
    } catch {
      this.deleteError.set(unknown);
    } finally { this.busy.set(null); }
  }

  async load(): Promise<void> {
    if (this.loading() || this.busy()) return;
    this.loading.set(true); this.error.set(null); this.message.set(null);
    this.profiles.set([]); this.submissions.set([]);
    try {
      if (this.independent()) {
        const response = await this.api.fetch(`/api/admin/providers/independent?search=${encodeURIComponent(this.search().trim())}`);
        if (!response.ok) throw new Error('Could not load independent profiles. Please refresh.');
        this.profiles.set(await response.json() as IndependentProfile[]);
        return;
      }
      const response = await this.api.fetch('/api/admin/providers/pending');
      if (!response.ok) throw new Error('Could not load submissions. Please retry.');
      this.submissions.set(await response.json() as Submission[]);
    } catch (error) { this.error.set((error as Error).message); }
    finally { this.loading.set(false); }
  }

  ifEmptyFocus(field: HTMLTextAreaElement): void {
    if (!field.value.trim()) field.focus();
  }

  async review(dentist: Submission, action: 'verify' | 'reject', reason: string): Promise<void> {
    if (this.busy()) return;
    this.error.set(null); this.message.set(null);
    if (action === 'reject' && !reason.trim()) { this.error.set('Enter a rejection reason first.'); return; }
    this.busy.set(dentist.id);
    try {
      const response = await this.api.fetch(`/api/admin/providers/${encodeURIComponent(dentist.id)}/${action}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: reason.trim() }),
      });
      if (!response.ok) throw new Error(response.status === 409
        ? 'Submission changed or required details are missing. Refresh and review again.' : 'Could not save the decision. Please retry.');
      this.submissions.update(items => items.filter(item => item.id !== dentist.id));
      this.message.set(`${dentist.full_name}: ${action === 'verify' ? 'approved and published' : 'rejected'}.`);
    } catch (error) { this.error.set((error as Error).message); }
    finally { this.busy.set(null); }
  }
}
