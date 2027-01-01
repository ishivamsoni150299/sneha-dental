import { DOCUMENT, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, OnInit, afterNextRender, inject, input, output, signal, viewChild } from '@angular/core';
import { focusFirstInvalidControl } from '../../shared/utils/form-focus';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthenticatedApiService } from '../../core/services/authenticated-api.service';

interface SavedPractice {
  id: string; name: string; city: string; address_line1: string; locality?: string;
  address_line2?: string; state?: string; postal_code?: string; phone_e164?: string;
  consultation_fee: number; accepting_new_patients: boolean; membership_role: string;
  status: string; schedule: string;
}

interface ProviderProfile {
  id?: string;
  fullName: string;
  qualification: string | null;
  speciality: string | null;
  biography: string | null;
  experienceYears: number | null;
  registrationNumber: string | null;
  registrationCouncil: string | null;
  phoneE164: string | null;
  photoUrl: string | null;
  languages: string[];
  verificationStatus: string;
  verificationReason?: string | null;
  locations: Array<{ id: string; name: string; city: string; address_line1?: string; consultation_fee?: number | null; schedule?: string | Record<string, unknown>; status: string }>;
}

@Component({
  selector: 'app-professional-profile',
  standalone: true,
  imports: [ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (embedded()) {
      <section class="mt-2" aria-label="Dentist profile setup">
        @if (profile(); as dentist) {
          <div class="flex flex-wrap items-center justify-between gap-2">
            @if (firstPractice()) {
              <p class="ui-caption font-semibold">1 of 3 · Profile and practice</p>
            } @else { <p class="ui-title">{{ dentist.fullName }}</p> }
            @if (!statusUnknown()) {
              <span class="ui-badge" [class.ui-badge-success]="dentist.verificationStatus === 'verified'"
                    [class.ui-badge-warning]="dentist.verificationStatus === 'pending'">
                {{ dentist.verificationStatus === 'verified' ? 'Verified' : dentist.verificationStatus === 'pending' ? 'In review' : dentist.verificationStatus === 'rejected' ? 'Changes needed' : 'Draft profile' }}
              </span>
            }
          </div>
          <div #feedback id="verification-feedback" tabindex="-1" class="scroll-mt-24">
            @if (statusUnknown()) {
              <p role="alert" class="ui-alert ui-alert-danger mt-4">We couldn’t confirm your review status. Check it before submitting again.</p>
              <button type="button" class="ui-btn ui-btn-secondary mt-3 min-h-11" [disabled]="saving() || savingLocation() || loading()" (click)="checkVerification()">
                {{ checking() ? 'Checking status…' : 'Check verification status' }}
              </button>
            } @else if (dentist.verificationStatus === 'pending') {
              <p role="status" class="ui-alert mt-4">Your profile is under review. No further submission is needed. Online bookings require verification and publication.</p>
            } @else if (dentist.verificationStatus === 'rejected') {
              <div class="mt-4 ui-alert ui-alert-danger break-words" role="status">
                @if (dentist.verificationReason) { <p class="font-semibold">{{ dentist.verificationReason }}</p> }
                @if (checkedStatus()) { <p>No new review is pending. Your profile still needs changes.</p> }
                <p>Review your registration details, save corrections, then resubmit using the checklist below.</p>
              </div>
            } @else if (dentist.verificationStatus === 'verified') {
              <p class="ui-body mt-2" role="status">Your profile is verified. Publication is a separate step.</p>
            } @else if (checkedStatus()) {
              <p role="status" class="ui-alert mt-4">Your profile is still a draft. Check the required steps below and try submitting again.</p>
            }
          </div>
        }
        @if (message()) { <p class="mt-4 ui-alert ui-alert-success" role="status">{{ message() }}</p> }
        @if (error() && error() !== saveNotice) { <p class="mt-4 ui-alert ui-alert-danger" role="alert">{{ error() }}</p> }
        @if (loading()) { <p role="status" class="mt-8 ui-body">Loading your profile…</p> }
        @else if (!profile()) {
          <div class="ui-empty-state mt-5">
            <h2 class="ui-title">Your profile is unavailable</h2>
            <p class="ui-body mt-2">Try loading it again to continue setting up your practice.</p>
            <button type="button" (click)="load()" class="ui-btn ui-btn-primary mt-4">Retry profile</button>
          </div>
        }
        @else if (reviewReady() && !editingReview()) {
          @let saved = profile()!;
          <section class="ui-card mt-4 max-w-2xl space-y-4 p-4 sm:p-6 [overflow-wrap:anywhere]">
            <h2 class="ui-title">Review your profile</h2>
            <div>
              <p class="font-semibold">{{ saved.qualification }} · {{ saved.speciality }}</p>
              <p class="ui-body">{{ saved.registrationCouncil }} · {{ saved.registrationNumber }}</p>
            </div>
            @for (place of saved.locations; track place.id) {
              <div class="border-t border-ui-line pt-3">
                <p class="font-semibold">{{ place.name }}</p>
                <p class="ui-body">{{ place.address_line1 }} {{ place.city }}@if (place.consultation_fee != null) { · ₹{{ place.consultation_fee }} }</p>
                @for (line of hoursSummary(place.schedule); track line) { <p class="ui-body">{{ line }}</p> }
              </div>
            }
            <button type="button" class="ui-btn ui-btn-ghost" [disabled]="saving()" (click)="editReview()">Edit profile or add a practice</button>
            <p class="ui-body">Your listing stays private until approved and published.</p>
            <button type="button" class="ui-btn ui-btn-primary w-full" [disabled]="!canSubmitVerification()" (click)="submitVerification()">
              {{ checking() ? 'Checking status…' : saving() ? 'Submitting…' : 'Submit for verification' }}
            </button>
          </section>
        }
        @else {
          <fieldset [disabled]="saving() || savingLocation()" class="mt-3 grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,0.9fr)]">
            <form #credentials [formGroup]="profileForm" (ngSubmit)="saveProfile()" class="ui-card min-w-0 p-4 sm:p-6">
              <h2 class="text-lg font-bold text-ui-ink">Dental registration</h2>
              @if (firstPractice() && profile()?.fullName) {
                <details class="mt-1">
                  <summary class="ui-disclosure-summary min-h-11 break-words">{{ profileForm.controls.fullName.value || 'Full name' }} · Edit name</summary>
                  <label class="ui-label">Full name<input formControlName="fullName" autocomplete="name" required class="ui-field mt-1 text-base"></label>
                </details>
              }
              <div class="mt-3 grid gap-3 sm:grid-cols-2">
                @if (!firstPractice() || !profile()?.fullName) {
                  <label class="text-sm font-semibold">Full name<input formControlName="fullName" autocomplete="name" required class="ui-field mt-1.5 text-base"></label>
                }
                <div>
                  <div class="credential-heading">
                    <label for="profile-qualification" class="text-sm font-semibold">Qualification</label>
                    @if (android && firstPractice() && !profileForm.controls.qualification.value) {
                      <button type="button" (click)="chooseCredential('qualification', 'BDS')">BDS</button>
                      <button type="button" (click)="chooseCredential('qualification', 'MDS')">MDS</button>
                    }
                  </div>
                  <input id="profile-qualification" formControlName="qualification" list="dentist-degrees" required class="ui-field mt-1.5 text-base" placeholder="BDS, MDS or another degree"></div>
                <datalist id="dentist-degrees"><option value="BDS"></option><option value="MDS"></option></datalist>
                <div>
                  <div class="credential-heading">
                    <label for="profile-speciality" class="text-sm font-semibold">Speciality</label>
                    @if (android && firstPractice() && !profileForm.controls.speciality.value) {
                      <button type="button" (click)="chooseCredential('speciality', 'General dentistry')">General dentistry</button>
                    }
                  </div>
                  <input id="profile-speciality" formControlName="speciality" list="dentist-specialities" required class="ui-field mt-1.5 text-base" placeholder="General dentistry"></div>
                <label class="text-sm font-semibold">Registration number<input formControlName="registrationNumber" required class="ui-field mt-1.5 text-base" placeholder="As shown on your certificate"></label>
                <label class="text-sm font-semibold sm:col-span-2">Registration council<input formControlName="registrationCouncil" required class="ui-field mt-1.5 text-base" placeholder="Your state dental council"></label>
              </div>
              <datalist id="dentist-specialities"><option value="General dentistry"></option><option value="Orthodontics"></option><option value="Endodontics"></option><option value="Periodontics"></option><option value="Prosthodontics"></option><option value="Pediatric dentistry"></option><option value="Oral and maxillofacial surgery"></option></datalist>
              <details class="mt-3 border-t border-ui-line">
                <summary class="ui-disclosure-summary min-h-12">Photo and extra details (optional)</summary>
                <div class="pb-4">
                <p id="dentist-photo-help" class="mt-1 text-sm text-ui-ink-muted">Add a clear photo of yourself. JPG or PNG, up to 5 MB and 20 megapixels. It appears on your public dentist profile after verification.</p>
                @if (photoPreview()) { <img [src]="photoPreview()" alt="Your dentist profile photo" class="mt-3 h-28 w-28 rounded-xl object-cover" width="112" height="112"> }
                @else { <p class="mt-3 text-sm text-ui-ink-muted">No photo added yet.</p> }
                <label for="dentist-photo" class="mt-3 block text-sm font-semibold">{{ profile()?.photoUrl ? 'Replace photo' : 'Add photo' }}</label>
                <input id="dentist-photo" type="file" accept="image/jpeg,image/png" aria-describedby="dentist-photo-help" [disabled]="saving() || savingLocation()" (change)="uploadPhoto($event)" class="mt-2 block min-h-11 w-full min-w-0 text-base file:mr-2 file:min-h-11 file:rounded-lg file:border-0 file:bg-ui-muted file:px-3 file:font-semibold file:text-ui-ink">
                @if (profile()?.photoUrl) { <button type="button" (click)="removePhoto()" [disabled]="saving() || savingLocation()" class="ui-btn ui-btn-ghost mt-3">Remove photo</button> }
                <p class="mt-2 text-xs text-ui-ink-muted">Photo changes save immediately. Save other details below.</p>
                </div>

                <div class="mt-4 grid gap-4 sm:grid-cols-2">
                  <label class="text-sm font-semibold">Experience in years<input formControlName="experienceYears" type="number" min="0" max="80" class="ui-field mt-1.5 text-base"
                    [attr.aria-invalid]="profileForm.controls.experienceYears.touched && profileForm.controls.experienceYears.invalid">
                    @if (profileForm.controls.experienceYears.touched && profileForm.controls.experienceYears.invalid) {
                      <span class="ui-error">Enter a number from 0 to 80.</span>
                    }
                  </label>
                  <label class="text-sm font-semibold">Phone with country code<input formControlName="phoneE164" type="tel" autocomplete="tel" class="ui-field mt-1.5 text-base" placeholder="+919876543210"></label>
                  <label class="text-sm font-semibold sm:col-span-2">Languages<input formControlName="languages" class="ui-field mt-1.5 text-base" placeholder="Hindi, English"></label>
                  <label class="text-sm font-semibold sm:col-span-2">Biography<textarea formControlName="biography" rows="3" class="ui-field mt-1.5 text-base"></textarea></label>
                </div>
              </details>
              @if (profileForm.dirty && !firstPractice()) {
                <p class="ui-helper mt-4" role="status">Save your changes before adding a practice or submitting for verification.</p>
              }
              @if (error() === saveNotice) {
                <p data-save-error role="alert" tabindex="-1" class="mt-3 ui-alert ui-alert-danger">{{ saveNotice }}</p>
              }
              <button class="ui-btn mt-2" [class.ui-btn-ghost]="firstPractice()" [class.ui-btn-secondary]="!firstPractice() && !profileForm.dirty" [class.ui-btn-primary]="!firstPractice() && profileForm.dirty" [disabled]="saving() || savingLocation()">{{ saving() ? 'Saving…' : firstPractice() ? 'Save details only' : 'Save professional details' }}</button>
            </form>
            <div class="space-y-5">
              <section class="ui-card p-5 sm:p-6">
                <h2 class="text-lg font-bold text-ui-ink">Practice location</h2>
                @if (profile()?.locations?.length) { <ul class="mt-4 space-y-2">@for (location of profile()!.locations; track location.id) { <li class="rounded-xl border border-ui-line p-3"><p class="font-bold text-ui-ink">{{ location.name }}</p><p class="text-sm text-ui-ink-muted">{{ location.city }} · {{ location.status }}</p></li> }</ul> }
                <details [open]="!profile()?.locations?.length" class="mt-3"><summary class="min-h-11 cursor-pointer py-3 text-sm font-semibold" [hidden]="!profile()?.locations?.length">Add another practice (optional)</summary>
                <form #practiceForm [formGroup]="locationForm" (ngSubmit)="addLocation()" class="space-y-3">
                  <label class="block text-sm font-semibold">Practice or clinic name<input formControlName="name" required class="ui-field mt-1 text-base"></label>
                  <label class="block text-sm font-semibold">Street address<input formControlName="addressLine1" autocomplete="address-line1" required class="ui-field mt-1 text-base"></label>
                  <label class="block text-sm font-semibold">City<input formControlName="city" autocomplete="address-level2" required class="ui-field mt-1 text-base"></label>
                  <details><summary class="ui-disclosure-summary min-h-11">Add locality (optional)</summary><label class="ui-label">Locality<input formControlName="locality" class="ui-field mt-1 text-base"></label></details>
                  <label class="block text-sm font-semibold">Consultation fee (₹)<input formControlName="consultationFee" type="number" inputmode="numeric" min="0" required class="ui-field mt-1 text-base"></label>
                  <p class="ui-helper">Enter 0 only for a free consultation.</p>
                  @if (locationError()) { <p role="alert" tabindex="-1" class="ui-alert ui-alert-danger scroll-mt-24">{{ locationError() }}</p> }
                  @if (profileForm.dirty && !firstPractice()) { <p class="ui-helper">Save your professional details first. Your practice entries will stay here.</p> }
                  <button class="ui-btn w-full" [class.ui-btn-primary]="firstPractice()" [class.ui-btn-secondary]="!firstPractice()" [disabled]="savingLocation() || saving() || (profileForm.dirty && !firstPractice())">{{ savingLocation() ? 'Saving practice…' : saving() ? 'Saving…' : firstPractice() ? 'Save and set hours' : 'Add practice and set hours' }}</button>
                </form>
                </details>
              </section>
              @if (!firstPractice() && !statusUnknown() && (profile()?.verificationStatus === 'draft' || profile()?.verificationStatus === 'rejected')) {
                <section class="ui-card p-5 sm:p-6">
                  <h2 class="text-lg font-bold">Verification checklist</h2>
                  <p class="ui-body mt-2">Complete these steps, then submit your profile for review.</p>
                  <ol class="mt-3 grid gap-2 text-sm">
                    @for (step of verificationSteps(); track step.label) {
                      <li class="flex items-start gap-2">
                        <i class="ph mt-0.5" [class.ph-check-circle]="step.done" [class.ph-circle]="!step.done" aria-hidden="true"></i>
                        <span [class.font-semibold]="!step.done"><span class="sr-only">{{ step.done ? 'Complete: ' : 'Required: ' }}</span>{{ step.label }}</span>
                      </li>
                    }
                  </ol>
                  <button (click)="submitVerification()" class="ui-btn mt-4 w-full" [class.ui-btn-primary]="!profileForm.dirty" [class.ui-btn-secondary]="profileForm.dirty" [disabled]="!canSubmitVerification()">{{ checking() ? 'Checking status…' : saving() ? 'Saving…' : profile()?.verificationStatus === 'rejected' ? 'Resubmit for verification' : 'Submit for verification' }}</button>
                </section>
              }
            </div>
          </fieldset>
        }
      </section>
    }
  `,
})
export class ProfessionalProfileComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly injector = inject(Injector);
  private readonly api = inject(AuthenticatedApiService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private destroyed = false;
  readonly android = !!inject(DOCUMENT).documentElement.dataset['mdpAndroid'];

  chooseCredential(field: 'qualification' | 'speciality', value: string): void {
    const control = this.profileForm.controls[field];
    if (control.value || this.saving() || this.savingLocation()) return;
    control.setValue(value);
    control.markAsDirty();
    this.credentials()?.nativeElement.querySelector<HTMLInputElement>(`[formControlName="${field}"]`)?.focus();
  }

  readonly embedded = input(false);
  readonly hasHours = input(false);
  readonly locationAdded = output<string>();
  readonly profileChanged = output<void>();
  readonly profile = signal<ProviderProfile | null>(null);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly savingLocation = signal(false);
  readonly statusUnknown = signal(false);
  readonly checking = signal(false);
  readonly checkedStatus = signal(false);
  private readonly feedback = viewChild<ElementRef<HTMLElement>>('feedback');
  readonly message = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly locationError = signal<string | null>(null);
  readonly photoPreview = signal('');
  private photoObjectUrl = '';
  readonly profileForm = this.fb.nonNullable.group({ fullName: ['', Validators.required], qualification: ['', Validators.required], speciality: ['', Validators.required], biography: [''], experienceYears: this.fb.control<number | null>(null, [Validators.min(0), Validators.max(80)]), registrationNumber: ['', Validators.required], registrationCouncil: ['', Validators.required], phoneE164: [''], languages: [''] });
  readonly locationForm = this.fb.nonNullable.group({ name: ['', Validators.required], addressLine1: ['', Validators.required], locality: [''], city: ['', Validators.required], consultationFee: this.fb.control<number | null>(null, [Validators.required, Validators.min(0)]) });

  constructor() {
    this.destroyRef.onDestroy(() => { this.destroyed = true; if (this.photoObjectUrl) URL.revokeObjectURL(this.photoObjectUrl); });
  }

  async ngOnInit(): Promise<void> {
    if (!this.embedded()) { await this.router.navigateByUrl('/professional/workspace?tab=profile', { replaceUrl: true }); return; }
    await this.load();
  }
  verificationSteps() {
    const p = this.profile();
    return [
      { label: 'Save your professional credentials', done: !this.profileForm.dirty && !!p?.qualification?.trim() && !!p.speciality?.trim() && !!p.registrationNumber?.trim() && !!p.registrationCouncil?.trim() },
      { label: 'Add a practice location', done: !!p?.locations.some(location => location.status === 'active') },
      { label: 'Set at least one bookable day in Hours', done: this.hasHours() },
    ];
  }
  canSubmitVerification(): boolean {
    const p = this.profile();
    return !!p && !this.loading() && !this.saving() && !this.savingLocation()
      && !this.statusUnknown() && ['draft', 'rejected'].includes(p.verificationStatus) && this.verificationSteps().every(step => step.done);
  }
  async load(): Promise<void> {
    this.loading.set(true); this.error.set(null);
    try {
      const r = await this.api.fetch('/api/providers/me');
      if (!r.ok) throw new Error('Could not load profile.');
      const p = await r.json() as ProviderProfile;
      this.profile.set(p);
      this.statusUnknown.set(false);
      this.checkedStatus.set(false);
      this.profileForm.patchValue({ fullName: p.fullName, qualification: p.qualification ?? '', speciality: p.speciality ?? '', biography: p.biography ?? '', experienceYears: p.experienceYears ?? null, registrationNumber: p.registrationNumber ?? '', registrationCouncil: p.registrationCouncil ?? '', phoneE164: p.phoneE164 ?? '', languages: (p.languages ?? []).join(', ') });
      this.profileForm.markAsPristine();
      await this.loadPhoto(p.photoUrl);
      if (!this.destroyed) this.profileChanged.emit();
    } catch (error) { this.error.set((error as Error).message); }
    finally { this.loading.set(false); }
  }
  private async loadPhoto(url: string | null): Promise<void> {
    let preview = url ?? '';
    if (url?.startsWith('/api/public/provider-photos/')) {
      const response = await this.api.fetch('/api/providers/me/photo');
      if (!response.ok) throw new Error('Your photo could not be loaded. Refresh to try again.');
      const blob = await response.blob();
      if (this.destroyed) return;
      preview = URL.createObjectURL(blob);
    }
    if (this.destroyed) return;
    if (this.photoObjectUrl) URL.revokeObjectURL(this.photoObjectUrl);
    this.photoObjectUrl = preview.startsWith('blob:') ? preview : '';
    this.photoPreview.set(preview);
  }
  async uploadPhoto(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0]; input.value = '';
    if (!file || this.saving() || this.savingLocation()) return;
    this.error.set(null); this.message.set(null);
    if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      this.error.set('Choose a JPG or PNG photo smaller than 5 MB.'); return;
    }
    this.saving.set(true);
    try {
      const response = await this.api.fetch('/api/providers/me/photo', { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.detail || result.message || 'Photo could not be saved. Please try again.');
      if (this.destroyed) return;
      this.profile.update(p => p ? { ...p, photoUrl: result.photoUrl } : p);
      await this.loadPhoto(result.photoUrl);
      this.message.set('Profile photo saved.');
    } catch (e) { this.error.set((e as Error).message); }
    finally { this.saving.set(false); }
  }
  async removePhoto(): Promise<void> {
    if (this.saving() || this.savingLocation()) return;
    this.saving.set(true); this.error.set(null); this.message.set(null);
    try {
      const response = await this.api.fetch('/api/providers/me/photo', { method: 'DELETE' });
      if (!response.ok) throw new Error('Photo could not be removed. Please try again.');
      if (this.destroyed) return;
      this.profile.update(p => p ? { ...p, photoUrl: null } : p);
      await this.loadPhoto(null); this.message.set('Profile photo removed.');
    } catch (e) { this.error.set((e as Error).message); }
    finally { this.saving.set(false); }
  }
  readonly saveNotice = 'Could not save profile. Your entries are still here. Try again.';
  async saveProfile(): Promise<void> {
    if (this.saving() || this.savingLocation()) return;
    this.locationError.set(null);
    this.message.set(null);
    if (!this.validateCredentials()) return;
    this.saving.set(true); this.error.set(null);
    try {
      const v = this.profileForm.getRawValue();
      const r = await this.api.fetch('/api/providers/me', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...v, languages: v.languages.split(',').map(x => x.trim()).filter(Boolean), photoUrl: this.profile()?.photoUrl ?? '' }) });
      if (this.destroyed) return;
      if (!r.ok) throw new Error('Could not save profile.');
      await this.load();
      if (!this.error()) {
        this.editingReview.set(false);
        this.message.set('Professional details saved.');
      }
    } catch (error) {
      this.error.set(this.android ? this.saveNotice : (error as Error).message);
      if (this.android && !this.destroyed) {
        afterNextRender(() => {
          const alert = this.credentials()?.nativeElement.querySelector<HTMLElement>('[data-save-error]');
          alert?.focus({ preventScroll: true });
          alert?.scrollIntoView({ block: 'center', behavior: 'instant' });
        }, { injector: this.injector });
      }
    }
    finally { this.saving.set(false); }
  }
  readonly credentials = viewChild<ElementRef<HTMLFormElement>>('credentials');
  readonly editingReview = signal(false);
  readonly practiceForm = viewChild<ElementRef<HTMLFormElement>>('practiceForm');

  private validateCredentials(): boolean {
    this.profileForm.markAllAsTouched();
    if (this.profileForm.valid) return true;
    this.error.set(this.profileForm.controls.experienceYears.invalid
      ? 'Enter 0 to 80 years of experience under Photo and extra details.'
      : 'Complete all required professional details before continuing.');
    const form = this.credentials()?.nativeElement;
    if (form) focusFirstInvalidControl(form);
    return false;
  }

  hoursSummary(schedule: string | Record<string, unknown> | undefined): string[] {
    let hours;
    try {
      hours = typeof schedule === 'string' ? JSON.parse(schedule) : schedule;
    } catch {
      return ['Hours unavailable. Check your hours before submitting.'];
    }
    const groups = new Map<string, string[]>();
    for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) {
      const slot = hours?.[day.toLowerCase()];
      if (!slot?.enabled || !slot.start || !slot.end) continue;
      const pauses = Array.isArray(slot.breaks)
        ? slot.breaks.map((pause: { start: string; end: string }) => `${pause.start}–${pause.end}`).join(', ')
        : '';
      const range = `${slot.start}–${slot.end}${pauses ? ` (breaks ${pauses})` : ''}`;
      groups.set(range, [...(groups.get(range) ?? []), day]);
    }
    return Array.from(groups, ([range, days]) => `${days.join(', ')} · ${range} IST`);
  }

  reviewReady(): boolean {
    return this.profile()?.verificationStatus === 'draft' && !this.statusUnknown()
      && this.verificationSteps().every(step => step.done);
  }

  editReview(): void {
    this.editingReview.set(true);
    afterNextRender(() => this.credentials()?.nativeElement.querySelector('input')?.focus(), { injector: this.injector });
  }

  firstPractice(): boolean {
    const p = this.profile();
    return p?.verificationStatus === 'draft' && !p.locations.length;
  }
  async addLocation(): Promise<void> {
    if (this.savingLocation() || this.saving()) return;
    if (this.profileForm.dirty && !this.firstPractice()) {
      this.locationError.set('Save your professional details before adding a practice.');
      return;
    }
    this.message.set(null);
    this.locationError.set(null);
    if (this.firstPractice() && !this.validateCredentials()) return;
    this.locationForm.markAllAsTouched();
    if (this.locationForm.invalid) {
      this.locationError.set('Enter a practice name, street address and city, with a consultation fee of zero or more.');
      const form = this.practiceForm()?.nativeElement;
      if (form) focusFirstInvalidControl(form);
      return;
    }
    const owner = this.profile()?.id;
    if (this.firstPractice()) {
      if (this.profileForm.dirty) {
        await this.saveProfile();
        if (this.destroyed) return;
        if (this.error() || this.profileForm.dirty || !this.firstPractice() || owner !== this.profile()?.id) {
          this.locationError.set('Practice not added. Check your professional details and try again.');
          return;
        }
      }
    }
    this.savingLocation.set(true);
    this.error.set(null);
    let savedId: string | undefined;
    const v = this.locationForm.getRawValue();
    try {
      const r = await this.api.fetch('/api/providers/me/locations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...v, addressLine2: '', state: '', postalCode: '', phoneE164: '', acceptingNewPatients: true, schedule: {} }), ...(this.android ? {signal: AbortSignal.timeout(20000)} : {}) }, undefined, !this.android);
      if (this.destroyed) return;
      if (r.status === 409) {
        this.locationError.set('This practice already exists. Review its details before adding another. No settings were changed.');
        return;
      }
      if (!r.ok && r.status < 500 && r.status !== 408) {
        this.locationError.set('Practice not added. Check your details and sign-in before trying again.');
        return;
      }
      const result = r.ok ? await r.json() as { id?: string } : null;
      if (this.destroyed) return;
      if (!result?.id || typeof result.id !== 'string') throw new Error('Missing practice confirmation');
      savedId = result.id;
    } catch {
      if (this.android && !this.destroyed && owner) {
        try {
          const read = await this.api.fetch('/api/providers/me', { cache: 'no-store', signal: AbortSignal.timeout(12000) });
          if (!read.ok || this.destroyed) throw new Error();
          const current: {id: string; locations: SavedPractice[]} = await read.json();
          if (this.destroyed) return;
          if (current.id !== owner || this.profile()?.id !== owner) {
            this.locationError.set('Account changed. Reopen your profile before continuing.');
            return;
          }
          const matches = current.locations.filter(p => p.membership_role === 'owner' && p.status === 'active'
            && p.name === v.name.trim() && p.address_line1 === v.addressLine1.trim() && p.city === v.city.trim()
            && (p.locality ?? '') === v.locality.trim() && !p.address_line2 && !p.state && !p.postal_code);
          const match = matches.length === 1 ? matches[0] : null;
          if (match && match.consultation_fee === v.consultationFee && match.accepting_new_patients === true
              && !match.phone_e164 && match.schedule === '{}' && typeof match.id === 'string') {
            savedId = match.id;
          } else if (matches.length) {
            this.locationError.set('A practice at this address has different settings or more than one match. Check your practices before continuing.');
            return;
          }
        } catch {
          // An inconclusive read must never issue another write.
        }
      }
      if (!savedId) this.locationError.set('We couldn’t confirm the save. Your entries are still here. Retry with the same details to continue without adding a duplicate.');
    } finally {
      this.savingLocation.set(false);
      if (!this.destroyed && this.locationError()) {
        afterNextRender(() => this.practiceForm()?.nativeElement.querySelector<HTMLElement>('[role="alert"]')?.focus(),
          { injector: this.injector });
      }
    }
    if (savedId && !this.destroyed) {
      this.locationForm.reset();
      this.locationAdded.emit(savedId);
    }
  }
  async submitVerification(): Promise<void> {
    if (!this.canSubmitVerification()) return;
    this.saving.set(true);
    this.message.set(null);
    this.error.set(null);
    // A lost response or conflict can mean that a previous submission already succeeded.
    await this.api.fetch('/api/providers/me/submit-verification', { method: 'POST' }).catch(() => undefined);
    this.saving.set(false);
    if (!this.destroyed) await this.checkVerification();
  }

  async checkVerification(): Promise<void> {
    const current = this.profile();
    if (!current || this.saving() || this.savingLocation() || this.loading()) return;
    this.saving.set(true);
    this.checking.set(true);
    try {
      const response = await this.api.fetch('/api/providers/me');
      const latest = response.ok ? await response.json() as ProviderProfile : null;
      if (this.destroyed) return;
      if (!latest?.id || latest.id !== current.id || !['draft', 'rejected', 'pending', 'verified'].includes(latest.verificationStatus)) {
        this.statusUnknown.set(true);
        return;
      }
      // A status retry must not overwrite edits made since the failed read.
      const { verificationStatus, verificationReason } = latest;
      this.profile.set({ ...current, verificationStatus, verificationReason });
      this.statusUnknown.set(false);
      this.checkedStatus.set(true);
      this.profileChanged.emit();
    } catch {
      this.statusUnknown.set(true);
    } finally {
      this.checking.set(false);
      this.saving.set(false);
      if (!this.destroyed) afterNextRender(() => this.feedback()?.nativeElement.focus(), { injector: this.injector });
    }
  }
}
