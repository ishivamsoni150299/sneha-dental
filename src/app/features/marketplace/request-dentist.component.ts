import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from '@angular/core';
import { AbstractControl, FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AnalyticsService } from '../../core/services/analytics.service';
import { formatDateInTimeZone } from '../../core/utils/date-input';

@Component({
  selector: 'app-request-dentist', standalone: true, imports: [ReactiveFormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="ui-card mx-auto max-w-xl p-4 text-left sm:p-6" aria-labelledby="request-dentist-title">
      <h2 id="request-dentist-title" class="text-xl font-semibold">Request a dentist</h2>
      @if (sent()) {
        <div role="status" class="ui-alert ui-alert-success mt-4">
          <strong class="block">Your request has been saved.</strong>
          Our team may contact you to suggest a dentist. No appointment has been booked.
        </div>
      } @else {
        <p class="ui-body mt-2">Tell us where you need care and what’s bothering you. This won’t book an appointment.</p>
        <form [formGroup]="form" (ngSubmit)="submit()" class="mt-5 space-y-4" [attr.aria-busy]="busy()">
          <div>
            <label class="ui-label">Location<input class="ui-field mt-2" formControlName="location" maxlength="160" autocomplete="address-level2" required placeholder="City or neighbourhood" [attr.aria-invalid]="invalid('location')" aria-describedby="request-location"></label>
            @if (invalid('location')) { <p id="request-location" class="ui-error">Enter the area where you need a dentist.</p> }
          </div>
          <div>
            <label class="ui-label">Treatment or problem<textarea class="ui-field mt-2" formControlName="problem" maxlength="500" required rows="3" placeholder="For example, tooth pain when chewing" [attr.aria-invalid]="invalid('problem')" aria-describedby="request-problem"></textarea></label>
            @if (invalid('problem')) { <p id="request-problem" class="ui-error">Describe the problem or treatment you need.</p> }
          </div>
          <fieldset class="space-y-3">
            <legend class="ui-label">Scheduling preference</legend>
            <label class="flex min-h-11 cursor-pointer items-center gap-3"><input type="radio" formControlName="schedule" value="flexible"> I’m flexible</label>
            <label class="flex min-h-11 cursor-pointer items-center gap-3"><input type="radio" formControlName="schedule" value="preferred"> Choose a preferred date and time</label>
            @if (form.controls.schedule.value === 'preferred') {
              <div class="grid gap-4 sm:grid-cols-2">
                <div class="min-w-0">
                  <label class="ui-label">Preferred date<input class="ui-field mt-2" type="date" formControlName="preferredDate" [min]="today" [max]="latest" required [attr.aria-invalid]="invalid('preferredDate')" aria-describedby="request-date"></label>
                  @if (invalid('preferredDate')) { <p id="request-date" class="ui-error">Choose today or a date within the next year.</p> }
                </div>
                <div class="min-w-0">
                  <label class="ui-label">Preferred time (India)<input class="ui-field mt-2" type="time" formControlName="preferredTime" required [attr.aria-invalid]="invalid('preferredTime')" aria-describedby="request-time"></label>
                  @if (invalid('preferredTime')) { <p id="request-time" class="ui-error">Choose a time in India Standard Time.</p> }
                </div>
              </div>
            }
          </fieldset>
          <fieldset class="space-y-4">
            <legend class="ui-label">How can we reach you?</legend>
            <div>
              <label class="ui-label">Your name<input class="ui-field mt-2" formControlName="name" autocomplete="name" maxlength="160" required [attr.aria-invalid]="invalid('name')" aria-describedby="request-name"></label>
              @if (invalid('name')) { <p id="request-name" class="ui-error">Enter your name.</p> }
            </div>
            <div>
              <label class="ui-label">Mobile number<input class="ui-field mt-2" type="tel" formControlName="mobile" autocomplete="tel-national" inputmode="tel" placeholder="10-digit Indian mobile" required [attr.aria-invalid]="invalid('mobile')" aria-describedby="request-mobile"></label>
              @if (invalid('mobile')) { <p id="request-mobile" class="ui-error">Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9.</p> }
            </div>
            <div>
              <label class="ui-label">Email (optional)<input class="ui-field mt-2" type="email" formControlName="email" autocomplete="email" maxlength="254" [attr.aria-invalid]="invalid('email')" aria-describedby="request-email"></label>
              @if (invalid('email')) { <p id="request-email" class="ui-error">Enter a valid email address or leave this blank.</p> }
            </div>
          </fieldset>
          <div>
            <label class="flex items-start gap-3 text-sm"><input type="checkbox" formControlName="consent" class="mt-1" required [attr.aria-invalid]="invalid('consent')" aria-describedby="request-consent"><span>I agree to be contacted about this request and have read the <a class="ui-link" routerLink="/business/privacy">privacy notice</a>.</span></label>
            @if (invalid('consent')) { <p id="request-consent" class="ui-error">Agree to be contacted to send this request.</p> }
          </div>
          @if (error()) { <p role="alert" class="ui-alert ui-alert-danger">{{ error() }}</p> }
          <button class="ui-btn ui-btn-primary ui-btn-block" [disabled]="busy()">{{ busy() ? 'Sending request…' : 'Send dentist request' }}</button>
        </form>
      }
    </section>
  `,
})
export class RequestDentistComponent {
  readonly location = input(''); readonly problem = input('');
  readonly busy = signal(false); readonly sent = signal(false); readonly error = signal('');
  readonly today = formatDateInTimeZone();
  readonly latest = `${Number(this.today.slice(0, 4)) + 1}-${this.today.endsWith('02-29') ? '02-28' : this.today.slice(5)}`;
  private readonly analytics = inject(AnalyticsService);
  readonly form = inject(FormBuilder).nonNullable.group({
    location: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(160)]],
    problem: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(500)]],
    schedule: ['flexible'],
    preferredDate: ['', (control: AbstractControl<string>) =>
      control.value && (control.value < this.today || control.value > this.latest) ? { dateRange: true } : null],
    preferredTime: [''], name: ['', [Validators.required, Validators.pattern(/\S/)]],
    mobile: ['', [Validators.required, Validators.pattern(/^(?:\+91)?[6-9]\d{9}$/)]], email: ['', Validators.email], consent: [false, Validators.requiredTrue],
  });
  constructor() {
    effect(() => {
      const { location, problem } = this.form.controls;
      if (location.pristine) location.setValue(this.location());
      if (problem.pristine) problem.setValue(this.problem());
    });
  }

  invalid(field: keyof typeof this.form.controls): boolean {
    const control = this.form.controls[field];
    return control.touched && control.invalid;
  }
  async submit(): Promise<void> {
    if (this.busy()) return;
    this.error.set(''); this.form.markAllAsTouched();
    const { schedule, preferredDate, preferredTime, ...value } = this.form.getRawValue();
    const flexible = schedule === 'flexible';
    if (flexible) this.form.patchValue({ preferredDate: '', preferredTime: '' });
    if (this.form.invalid || (!flexible && (!preferredDate || !preferredTime))) return;
    this.busy.set(true);
    try {
      const response = await fetch('/api/public/dentist-requests', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...value, preferredDate: flexible ? null : preferredDate, preferredTime: flexible ? null : preferredTime,
          mobile: value.mobile.startsWith('+91') ? value.mobile : `+91${value.mobile}` }), signal: AbortSignal.timeout(20000) });
      if (!response.ok) {
        this.error.set(response.status === 429 ? 'Too many requests. Please try again later.' : 'Your request could not be saved. Check your details and try again.');
        return;
      }
      this.sent.set(true); this.form.reset(); this.analytics.trackEvent('request_dentist_submitted');
    } catch (e) {
      if (!(e instanceof TypeError || e instanceof DOMException)) throw e;
      this.error.set('We couldn’t confirm your request. Check your connection before trying again.');
    }
    finally { this.busy.set(false); }
  }
}
