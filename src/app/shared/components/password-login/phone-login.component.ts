import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, inject, input, output, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { AuthFacade } from '../../../core/services/auth-facade.service';

@Component({
  selector: 'app-phone-login',
  standalone: true,
  imports: [ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (acknowledged()) {
      <p class="ui-body" tabindex="-1" data-proof role="status">Number verified. Choose Sign in to continue. If you already use email, sign in with that account to keep your visits.</p>
    } @else {
    <form class="phone-login" (submit)="$event.preventDefault(); submit()" [attr.aria-busy]="busy()" (keydown.escape)="change()">
      @if (!challenge()) {
        <label class="ui-label" for="mobile-login">{{ auth.publicMobile?.() ? (register() ? 'Your mobile number' : 'Linked mobile number') : 'Mobile number' }}</label>
        <div class="phone-number">
          <span aria-hidden="true">+91</span>
          <input id="mobile-login" type="tel" inputmode="tel" autocomplete="tel-national" enterkeyhint="send"
            aria-describedby="mobile-help" class="ui-field" [formControl]="number" [readOnly]="busy()" maxlength="18" [attr.aria-invalid]="!!error()">
        </div>
        <p id="mobile-help" class="ui-helper">{{ auth.publicMobile?.() ? (register() ? 'Use a number you own.' : 'Use the number linked to your patient account.') : register() ? 'New patients only. If you already have an account, choose Sign in.' : 'Use your linked number. Security check first.' }}</p>
        @if (register()) {
          @if (auth.publicMobile?.()) {
            <p class="ui-helper">Mobile only. Save a backup code in My visits → Account in case texts stop. For password recovery, choose email.</p>
          }
          <label class="flex min-h-12 items-center gap-3">
            <input type="checkbox" class="shrink-0" [formControl]="consent" [attr.disabled]="busy() ? true : null" data-registration-consent>
            <span>I agree to receive a verification text and create a new patient account with this number.</span>
          </label>
        }
      } @else {
        <div class="phone-summary">
          <span>+91 •••••• {{ digits().slice(-4) }}</span>
          <button class="ui-link" type="button" data-phone-change (click)="change()" [disabled]="busy()">Change number</button>
        </div>
        @if (remaining()) {
          @if (register() && auth.publicMobile?.()) {
            <label for="patient-name" class="ui-label">Your name</label>
            <input id="patient-name" autocomplete="name" class="ui-field" required maxlength="80" [formControl]="patientName" [readOnly]="busy()">
          }
          <label for="mobile-code" class="ui-label">6-digit code</label>
          <input id="mobile-code" class="ui-field" type="text" autocomplete="one-time-code" inputmode="numeric"
            enterkeyhint="done" maxlength="6" [formControl]="code" [readOnly]="busy()" aria-describedby="code-help" [attr.aria-invalid]="!!error()">
          <p id="code-help" class="ui-helper">If eligible, you’ll receive a text. Code expires in {{ remaining() }}s.</p>
        } @else {
          <p role="status" class="ui-body">Code expired. Request another to continue.</p>
        }
      }
      @if (loadingConfig()) {
        <p role="status" class="ui-helper">Connecting securely… This can take a minute.</p>
        <button type="button" class="ui-link min-h-12" (click)="cancelConfig()">Cancel connection</button>
      }
      @if (error()) { <p role="alert" class="ui-error">{{ error() }}</p> }
      @if (!challenge() || remaining()) {
        <button class="ui-btn ui-btn-primary ui-btn-block" type="submit"
          [disabled]="busy() || blocked() || (!challenge() && wait() > 0)">
          {{ busy() ? 'Please wait…' : challenge() ? (register() ? 'Verify and register' : 'Verify and sign in') : wait() ? 'Send code in ' + wait() + 's' : 'Send code' }}
        </button>
      }
      @if (challenge()) {
        <button data-resend type="button" class="ui-btn ui-btn-block" [class.ui-btn-primary]="!remaining()"
          (click)="request(false)" [disabled]="busy() || wait() > 0 || blocked()">
          {{ wait() ? 'Resend in ' + wait() + 's' : 'Resend code' }}
        </button>
      }
      <button type="button" class="ui-link min-h-12 text-sm justify-self-center" [disabled]="busy()" (click)="fallback.emit()">Continue with email</button>
    </form>
    }
  `,
})
export class PhoneLoginComponent {
  readonly auth = inject(AuthFacade);
  readonly patientName = new FormControl('', {nonNullable:true});
  private readonly ref = inject(ElementRef) as ElementRef<HTMLElement>;
  private readonly injector = inject(Injector);
  private readonly destroy = inject(DestroyRef);
  private readonly abort = new AbortController();
  readonly register = input(false);
  readonly acknowledged = signal(false);
  readonly consent = new FormControl(false, {nonNullable:true});
  readonly pending = output<boolean>();
  readonly success = output<void>();
  readonly fallback = output<void>();
  readonly number = new FormControl('', {nonNullable:true});
  readonly code = new FormControl('', {nonNullable:true});
  readonly challenge = signal('');
  readonly loadingConfig = signal(false);
  cancelConfig = () => {};
  readonly busy = signal(false);
  readonly error = signal('');
  private readonly launchedAt = Date.now();
  private readonly started = performance.now();
  private readonly now = signal(0);
  // Android may pause the monotonic clock in deep sleep. Never extend a code's life.
  private elapsed() { return Math.max(this.now(), performance.now()-this.started, Date.now()-this.launchedAt); }
  private readonly expiry = signal(0);
  private readonly resend = signal(0);
  private readonly limit = signal(0);
  readonly remaining = computed(() => Math.max(0, Math.ceil((this.expiry()-this.now())/1000)));
  readonly wait = computed(() => Math.max(0, Math.ceil((Math.max(this.resend(),this.limit())-this.now())/1000)));
  readonly blocked = computed(() => this.limit()>this.now());

  constructor() {
    const tick = () => {
      const wasValid = this.remaining();
      this.now.set(this.elapsed());
      if (wasValid && !this.remaining()) {
        this.code.reset();
        this.error.set('');
        if (!this.wait()) this.focus('[data-resend]');
      }
      if (this.limit() && !this.blocked()) { this.limit.set(0); this.error.set(''); }
    };
    const interval = setInterval(tick, 500);
    document.addEventListener('visibilitychange',tick,{signal:this.abort.signal});
    this.destroy.onDestroy(() => { clearInterval(interval); this.abort.abort(); this.code.reset(); this.number.reset(); });
  }

  digits() { return this.number.value.trim().replace(/[ ()-]/g,'').replace(/^\+91/,''); }
  private focus(selector: string) {
    if (!this.destroy.destroyed) afterNextRender(() => this.ref.nativeElement.querySelector<HTMLElement>(selector)?.focus(), {injector:this.injector});
  }
  change() {
    if (!this.challenge() || this.busy()) return;
    this.patientName.reset(); this.consent.reset();
    this.challenge.set(''); this.expiry.set(0); this.code.reset(); this.error.set('');
    this.focus('#mobile-login');
  }
  submit() {
    const verifying = !!this.challenge();
    if (verifying && !this.remaining()) return;
    void this.request(verifying);
  }
  async request(verify: boolean) {
    this.now.set(this.elapsed());
    if (verify && !this.remaining()) { this.code.reset(); return; }
    if (this.busy() || this.blocked() || (!verify && this.wait())) return;
    if (!/^[6-9]\d{9}$/.test(this.digits())) {
      this.error.set('Enter a valid 10-digit Indian mobile number.'); this.focus('#mobile-login'); return;
    }
    if (this.register() && !this.consent.value) {
      this.error.set('Confirm your consent to register or use email instead.');
      this.focus('[data-registration-consent]'); return;
    }
    if (verify && this.register() && this.auth.publicMobile?.() && !this.patientName.value.trim()) {
      this.error.set('Enter your name.'); this.focus('#patient-name'); return;
    }
    if (verify && !/^\d{6}$/.test(this.code.value)) {
      this.error.set('Enter all six digits.'); this.focus('#mobile-code'); return;
    }
    this.busy.set(true); this.pending.emit(true); this.error.set('');
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const loading = !verify && !!this.auth.publicMobile?.();
    let cancelled = false;
    this.loadingConfig.set(loading);
    this.cancelConfig = () => {
      if (this.loadingConfig()) { cancelled = true; cancel(); }
    };
    let timeout = setTimeout(cancel, loading ? 110000 : 85000);
    this.abort.signal.addEventListener('abort',cancel);
    try {
      const retrying = !verify && !this.auth.publicMobile?.() && !this.register() && !!this.challenge() && this.remaining() > 0;
      let requestedAt = this.elapsed();
      const result = await this.auth.patientPhoneRequest(verify ? 'verify' : retrying ? 'retry' : 'start', `+91${this.digits()}`,
        controller.signal, this.challenge(), this.code.value, this.register() ? 'patient-v1' : undefined, this.patientName.value.trim(), loading ? () => {
          this.loadingConfig.set(false);
          clearTimeout(timeout);
          requestedAt = this.elapsed();
          timeout = setTimeout(cancel,85000);
        } : undefined);
      if (this.destroy.destroyed) return;
      this.code.reset();
      if (!result && this.register() && !this.auth.publicMobile?.()) {
        this.number.reset(); this.patientName.reset(); this.consent.reset(); this.challenge.set(''); this.expiry.set(0);
        this.acknowledged.set(true); this.focus('[data-proof]'); return;
      }
      if (!result) { this.success.emit(); return; }
      const now = this.elapsed();
      if (!retrying) this.expiry.set(requestedAt+result.ttl*1000);
      this.resend.set(now+result.retry*1000);
      this.now.set(now); this.challenge.set(result.id); this.focus(this.register() && this.auth.publicMobile?.() ? '#patient-name' : '#mobile-code');
    } catch (err) {
      if (this.destroy.destroyed) return;
      const retry = (err as {retry?:number} | null)?.retry;
      const messages: Record<string,string> = {
        M0: 'Security check unavailable. Update the app or use email.',
        M1: 'Couldn’t connect to mobile sign-in. No code requested. Try again later.',
        M2: 'Security check cancelled. No code requested.',
        M3: 'Security check timed out. No code requested.',
        M4: 'The server declined the request. Use email if linked.',
        M5: 'Connection interrupted. Wait for a text before trying again.',
        M6: 'Security check unavailable. No code requested.',
        M7: 'Mobile service unavailable. Wait before trying again.',
      };
      const stage = (err as {message?:string} | null)?.message ?? '';
      const message = Object.hasOwn(messages, stage) ? messages[stage] + ' (' + stage + ')' : 'Couldn’t confirm the request. Wait before trying again.';
      if (retry) this.limit.set(this.elapsed()+retry*1000);
      this.code.reset();
      this.error.set(cancelled ? 'Cancelled. No code requested.' : retry ? 'Too many attempts. Wait before trying again.' :
        verify ? 'Could not verify the code. Check it or request another.' : message);
      this.focus(this.challenge() ? '#mobile-code' : '#mobile-login');
    } finally {
      this.loadingConfig.set(false); this.cancelConfig = () => {};
      clearTimeout(timeout); this.abort.signal.removeEventListener('abort',cancel);
      if (!this.destroy.destroyed) { this.busy.set(false); this.pending.emit(false); }
    }
  }
}
