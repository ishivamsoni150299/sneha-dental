import { ChangeDetectionStrategy, Component, ElementRef, Injector, OnChanges, afterNextRender, inject, input, output, signal, viewChild } from '@angular/core';
import { PhoneLoginComponent } from './phone-login.component';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { AuthFacade, AuthRole } from '../../../core/services/auth-facade.service';
import { RouterLink } from '@angular/router';
import { AccountRecoveryComponent } from '../../../features/professional/account-recovery.component';

@Component({
  selector: 'app-password-login',
  standalone: true,
  host: { class: 'block' },
  imports: [ReactiveFormsModule, RouterLink, AccountRecoveryComponent, PhoneLoginComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (useRegistration()) {
      <app-phone-login [register]="true" (success)="authenticated.emit('patient')"  (pending)="busy.set($event)" (fallback)="usePassword()" />
    } @else if (usePhone()) {
      <app-phone-login (pending)="busy.set($event)" (success)="authenticated.emit('patient')"
        (fallback)="usePassword()" />
    } @else if (resetting()) {
      <h3 #resetTitle tabindex="-1" class="ui-heading scroll-mt-20 mb-2">Reset your password</h3>
      <app-account-recovery [bookingEmail]="form.controls.email.value" (returnToLogin)="finishReset($event)" />
    } @else if (accountCreated()) {
      <section class="space-y-4">
        <p class="ui-eyebrow">Account created</p>
        <h2 #recoveryTitle tabindex="-1" class="ui-heading ui-heading-interface scroll-mt-20">
          {{ busy() ? 'Generating recovery code…' : recoveryCode() ? 'Save your recovery code' : 'Recovery code unavailable' }}
        </h2>
        @if (recoveryCode()) {
          <p class="ui-body">Keep this in your password manager. You’ll need it if you forget your password. It is shown only once.</p>
          <textarea readonly aria-label="Recovery code" rows="3" spellcheck="false" class="ui-field mt-2 font-mono text-sm" [value]="recoveryCode()" (focus)="$any($event.target).select()"></textarea>
          <button type="button" (click)="copyRecoveryCode()" class="ui-btn ui-btn-ghost gap-2"><i class="ph ph-copy" aria-hidden="true"></i>{{ copyMessage() || 'Copy recovery code' }}</button>
          <span class="sr-only" role="status">{{ copyMessage() }}</span>
          <button type="button" (click)="continueAfterSignup()" class="ui-btn ui-btn-primary ui-btn-block">I saved my code — continue<i class="ph ph-arrow-right" aria-hidden="true"></i></button>
        } @else if (busy()) {
          <p role="status" class="ui-body">Your account is ready. Please wait for your code.</p>
        } @else {
          @if (recoveryAuthFailed()) {
            <p role="alert" class="ui-body">Your account was created. Check your password or reopen sign-in if your session ended. You can generate a code later in Account recovery.</p>
            @if (inlineRecovery()) {
              <button type="button" class="ui-link min-h-11" (click)="reopenSignIn()">Reopen sign-in</button>
            } @else {
              <!-- Reload to check the session cookie before routing to a workspace. -->
              <a href="/account" class="ui-link inline-flex min-h-11 items-center">Reopen sign-in</a>
            }
          } @else {
            <p role="alert" class="ui-body">Your account is ready, but we couldn’t display a recovery code. You can try again here or use Account recovery later.</p>
          }
          <form class="space-y-3" (submit)="$event.preventDefault(); retryRecovery(currentPassword.value)">
            <label class="ui-label">Current password
              <input #currentPassword type="password" required autocomplete="current-password" maxlength="72" class="ui-field mt-2 text-base">
            </label>
            <p class="ui-helper">Generating a new code replaces any previous code.</p>
            <button type="submit" class="ui-btn ui-btn-primary ui-btn-block">Try again</button>
          </form>
          <button type="button" (click)="continueAfterSignup()" class="ui-btn ui-btn-secondary ui-btn-block">Continue without a code</button>
        }
      </section>
    } @else {
    <form [formGroup]="form" (ngSubmit)="submit()">
      @if (passwordUpdated()) {
        <p role="status" class="ui-body mb-3">Password updated. Sign in with your new password, then save a new recovery code.</p>
      }
      <fieldset [disabled]="busy()" class="min-w-0 space-y-5">
      @if (signup() && portal() === 'dentist') {
        <label class="ui-label">Full name
          <input formControlName="name" autocomplete="name" maxlength="160" class="ui-field mt-2 text-base">
        </label>
      }
      <label class="ui-label">Email address
        <input #loginEmail formControlName="email" type="email" autocomplete="username" autocapitalize="none" spellcheck="false" enterkeyhint="next" maxlength="254" required class="ui-field mt-2 text-base">
      </label>
      <div>
        <label for="auth-password" class="ui-label">Password</label>
        <div class="relative">
          <input #loginPassword id="auth-password" [attr.enterkeyhint]="signup() ? 'next' : 'go'" formControlName="password" [type]="showPassword() ? 'text' : 'password'" [autocomplete]="signup() ? 'new-password' : 'current-password'" maxlength="72" required class="ui-field ui-field-with-action mt-2 text-base">
          <button type="button" (click)="showPassword.set(!showPassword())" [attr.aria-pressed]="showPassword()" [attr.aria-label]="showPassword() ? 'Hide password' : 'Show password'" class="ui-btn ui-btn-ghost absolute bottom-0 right-0">{{ showPassword() ? 'Hide' : 'Show' }}</button>
        </div>
      </div>
      @if (signup()) {
        <p class="ui-helper">Use 8–72 characters. A longer, unique password helps protect your account.</p>
        <label class="ui-label">Confirm password
          <input formControlName="confirm" type="password" autocomplete="new-password" maxlength="72" required class="ui-field mt-2 text-base">
        </label>
      }
      @if (error()) { <p #formError role="alert" tabindex="-1" class="ui-alert ui-alert-danger text-sm">{{ error() }}</p> }
      <button type="submit" [disabled]="busy()" [attr.aria-busy]="busy()" class="ui-btn ui-btn-primary ui-btn-block">@if (busy()) { <i class="ph ph-spinner animate-spin motion-reduce:animate-none" aria-hidden="true"></i> }{{ busy() ? 'Please wait…' : signup() ? 'Create account' : 'Sign in' }}@if (!busy()) { <i class="ph ph-arrow-right" aria-hidden="true"></i> }</button>
      @if (!signup()) {
        <div class="text-center">
          @if (inlineRecovery() && portal() === 'patient') {
            <button type="button" (click)="startReset()" class="ui-btn ui-btn-ghost">Forgot your password?</button>
          } @else {
            <a routerLink="/account/recovery" class="ui-btn ui-btn-ghost">Forgot your password?</a>
          }
        </div>
      }
      </fieldset>
    </form>
    @if (emailMode() && !signup() && phoneAvailable()) {
      @if (auth.publicMobile?.()) {
        <p class="ui-helper">To link your number after sign-in, open My visits → Account.</p>
      }
      <button type="button" class="ui-link min-h-12" [disabled]="busy()" (click)="returnToPhone()">Use mobile number</button>
    }
    }
    @if (portal()==='patient' && !signup() && !resetting() && auth.backupEnabled?.()) {
      @if (!phoneAvailable()) {
        <p class="ui-helper">Texts are paused. Email works for email accounts. Mobile-only patients can use a saved backup code.</p>
      }
      <details class="py-2" (toggle)="backupError.set(false)">
        <summary class="ui-link min-h-12 cursor-pointer">Use a mobile backup code</summary>
        <form (submit)="$event.preventDefault(); redeem(backup)">
          <label class="ui-label">One-use backup code
            <input #backup type="password" class="ui-field" required autocomplete="off" maxlength="64">
          </label>
          <p class="ui-helper">Signing in uses this code and signs out other sessions. It won’t change your mobile number.</p>
          @if (backupError()) { <p role="alert">Couldn’t confirm sign-in. Check your connection and code. A used code won’t work again.</p> }
          <button class="ui-btn ui-btn-primary ui-btn-block" [disabled]="busy()">Use code and sign in</button>
        </form>
      </details>
    }
  `,
})
export class PasswordLoginComponent implements OnChanges {
  readonly emailMode = signal(false);
  useRegistration() {
    return this.portal() === 'patient' && this.signup() && !this.accountCreated() &&
      !this.emailMode() && !!this.auth.phoneRegistrationEnabled?.();
  }
  usePhone() {
    return this.portal() === 'patient' && !this.signup() && !this.accountCreated() &&
      !this.emailMode() && !!this.auth.phoneLoginEnabled?.();
  }
  phoneAvailable() { return this.portal() === 'patient' && !!this.auth.phoneLoginEnabled?.(); }
  returnToPhone() {
    if (this.busy()) return;
    this.form.reset(); this.error.set(''); this.emailMode.set(false);
  }
  usePassword() {
    this.emailMode.set(true);
    afterNextRender(() => this.loginEmail()?.nativeElement.focus(), {injector:this.injector});
  }

  readonly portal = input<'clinic' | 'dentist' | 'platform' | 'patient'>('clinic');
  readonly signup = input(false);
  readonly inlineRecovery = input(false);
  readonly resetting = signal(false);
  readonly passwordUpdated = signal(false);
  private readonly resetTitle = viewChild<ElementRef<HTMLElement>>('resetTitle');
  private readonly loginEmail = viewChild<ElementRef<HTMLInputElement>>('loginEmail');
  private readonly loginPassword = viewChild<ElementRef<HTMLInputElement>>('loginPassword');

  startReset(): void {
    if (this.busy()) return;
    this.form.reset({email: this.form.controls.email.value});
    this.error.set('');
    this.showPassword.set(false);
    this.passwordUpdated.set(false);
    this.resetting.set(true);
    afterNextRender(() => this.resetTitle()?.nativeElement.focus(), { injector: this.injector });
  }

  finishReset(result: {email: string; updated: boolean}): void {
    this.form.reset({email: result.email});
    this.passwordUpdated.set(result.updated);
    this.resetting.set(false);
    afterNextRender(() => {
      const field = this.form.controls.email.valid ? this.loginPassword() : this.loginEmail();
      field?.nativeElement.focus();
    }, { injector: this.injector });
  }
  readonly signInRequested = output<void>();
  readonly authenticated = output<AuthRole>();
  readonly busy = signal(false);
  readonly error = signal('');
  readonly recoveryCode = signal('');
  readonly recoveryAuthFailed = signal(false);
  readonly accountCreated = signal(false);
  readonly showPassword = signal(false);
  readonly copyMessage = signal('');
  ngOnChanges(): void {
    this.passwordUpdated.set(false);
    this.error.set('');
    this.showPassword.set(false);
  }
  async copyRecoveryCode(): Promise<void> {
    try { await navigator.clipboard.writeText(this.recoveryCode()); this.copyMessage.set('Code copied'); }
    catch { this.copyMessage.set('Select the code above to copy it'); }
  }
  private readonly injector = inject(Injector);
  private readonly recoveryTitle = viewChild<ElementRef<HTMLElement>>('recoveryTitle');
  private readonly formError = viewChild<ElementRef<HTMLElement>>('formError');
  private async generateCode(password: string): Promise<void> {
    this.recoveryAuthFailed.set(false);
    try {
      this.recoveryCode.set(await this.auth.generateRecoveryCode(password));
    } catch (error) {
      // Account creation already succeeded. Only retry the code request.
      const code = (error as { code?: string } | null)?.code;
      this.recoveryAuthFailed.set(code === 'auth/invalid-credential' || code === 'auth/session-expired');
      this.recoveryCode.set('');
    } finally {
      afterNextRender(() => this.recoveryTitle()?.nativeElement.focus(), { injector: this.injector });
    }
  }
  async retryRecovery(password: string): Promise<void> {
    if (!this.accountCreated() || this.busy() || this.recoveryCode() || !password) return;
    this.busy.set(true);
    try { await this.generateCode(password); }
    finally { this.busy.set(false); }
  }
  reopenSignIn(): void {
    if (!this.inlineRecovery() || !this.recoveryAuthFailed() || this.busy()) return;
    this.form.reset({ email: this.auth.currentUser()?.email ?? '' });
    this.accountCreated.set(false);
    this.recoveryAuthFailed.set(false);
    this.signInRequested.emit();
  }
  continueAfterSignup(): void {
    if (!this.busy() && this.accountCreated()) this.authenticated.emit(this.auth.role()!);
  }
  readonly auth = inject(AuthFacade);
  readonly backupError = signal(false);
  async redeem(input: HTMLInputElement) {
    if(this.busy()) return;
    this.busy.set(true); this.backupError.set(false);
    const code=input.value.trim(); input.value="";
    try { await this.auth.patientBackup(code); this.authenticated.emit("patient"); }
    catch { this.backupError.set(true); input.focus(); }
    finally { this.busy.set(false); }
  }
  readonly form = inject(FormBuilder).nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', Validators.required], confirm: [''], name: [''],
  });
  async submit(): Promise<void> {
    if (this.busy() || this.accountCreated()) return;
    const v = this.form.getRawValue();
    if (this.form.invalid) {
      this.error.set('Enter your email and password.');
      const field = this.form.controls.email.invalid ? this.loginEmail() : this.loginPassword();
      field?.nativeElement.focus();
      return;
    }
    if (this.signup() && (v.password.length < 8 || v.password.length > 72)) { this.error.set('Use a password between 8 and 72 characters.'); return; }
    if (this.signup() && v.password !== v.confirm) { this.error.set('Passwords do not match.'); return; }
    if (this.signup() && this.portal() === 'dentist' && v.name.trim().length < 2) { this.error.set('Enter your full name.'); return; }
    this.busy.set(true); this.error.set('');
    try {
      await this.auth.authReady;
      if (this.signup()) {
        if (this.portal() === 'platform') throw new Error('Platform accounts are created by the operator.');
        if (this.portal() === 'patient') await this.auth.createPatientAccount(v.email.trim(), v.password);
        else if (this.portal() === 'dentist') await this.auth.createProfessionalAccount(v.name.trim(), v.email.trim(), v.password);
        else await this.auth.createAccountWithEmail(v.email.trim(), v.password);
        this.accountCreated.set(true);
        this.form.reset();
        await this.generateCode(v.password);
      } else {
        const role = await this.auth.signInWithEmail(v.email.trim(), v.password);
        this.authenticated.emit(role);
      }
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'Sign-in failed. Please try again.');
      if (this.signup()) {
        afterNextRender(() => {
          const alert = this.formError()?.nativeElement;
          alert?.focus({ preventScroll: true });
          alert?.scrollIntoView({ block: 'center' });
        }, { injector: this.injector });
      }
    }
    finally { this.busy.set(false); }
  }
}
