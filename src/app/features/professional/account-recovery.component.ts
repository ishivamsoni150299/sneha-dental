import { ChangeDetectionStrategy, Component, DestroyRef, Injector, OnInit, afterNextRender, effect, ElementRef, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NgTemplateOutlet } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthFacade } from '../../core/services/auth-facade.service';

@Component({
  selector: 'app-account-recovery', standalone: true, imports: [ReactiveFormsModule, RouterLink, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (bookingEmail() !== null) {
      <div class="space-y-4">
        <p class="ui-body">Use your saved recovery code. We’ll check the time again after you sign in.</p>
        <ng-container *ngTemplateOutlet="resetFields" />
        <ng-container *ngTemplateOutlet="recoveryHelp" />
        <button type="button" class="ui-btn ui-btn-ghost ui-btn-block" [disabled]="busy()" (click)="returnToLogin.emit({email: form.controls.email.value, updated: false})">Back to sign in</button>
      </div>
    } @else {
    <div class="account-page ui-container ui-auth-layout">
      <section class="ui-card ui-auth-card">
        @if (auth.ready() && !auth.currentUser() && !message()) {
          <a routerLink="/account" class="ui-btn ui-btn-ghost justify-self-start">Back to sign in</a>
        }
        <div class="space-y-3"><h1 class="ui-heading ui-heading-interface">{{ workspaceUnavailable ? 'Workspace unavailable' : auth.currentUser() ? 'Recovery code' : 'Account recovery' }}</h1>
          @if (auth.ready() && !auth.currentUser() && !message()) { <ng-container *ngTemplateOutlet="recoveryHelp" /> }</div>
        @if (workspaceUnavailable) { <p role="alert" class="ui-alert ui-alert-danger">Your clinic workspace could not be loaded. Try again, or sign out and contact support.</p> }
        @if (!auth.ready()) {
          <p role="status" class="ui-body">Checking your session…</p>
        } @else if (auth.currentUser()) {
          @if (!workspaceUnavailable) {
            @if (!code()) {
            <form [formGroup]="generateForm" (ngSubmit)="generate()" class="space-y-4">
              <p class="ui-body">Generate a replacement recovery code. Your previous code will stop working.</p>
              <label class="ui-label">Current password<input type="password" autocomplete="current-password" formControlName="password" [readOnly]="busy()" [attr.aria-invalid]="generateForm.controls.password.touched && generateForm.controls.password.invalid" [attr.aria-describedby]="generateForm.controls.password.touched && generateForm.controls.password.invalid ? 'current-password-error' : null" class="ui-field mt-2 text-base"></label>
              @if (generateForm.controls.password.touched && generateForm.controls.password.invalid) { <p id="current-password-error" class="ui-error">Enter your current password.</p> }
              <button [disabled]="busy()" class="ui-btn ui-btn-primary ui-btn-block">{{ busy() ? 'Generating…' : 'Generate recovery code' }}</button>
            </form>
            } @else {
              <p role="status" tabindex="-1" class="ui-body" data-code-ready>Save this code privately. You can’t view it again after closing.</p>
              <textarea readonly aria-label="Recovery code" [value]="code()" class="ui-field font-mono text-sm" (focus)="$any($event.target).select()"></textarea>
              <button class="ui-btn ui-btn-primary" type="button" (click)="closeCode()">Close code</button>
            }
          }
          <div class="ui-auth-footer flex flex-wrap gap-3">
            <a routerLink="/workspace" class="ui-btn ui-btn-secondary">{{ workspaceUnavailable ? 'Try workspace again' : 'Return to workspace' }}</a>
            <button type="button" (click)="logout()" [disabled]="busy()" class="ui-btn ui-btn-ghost">Sign out</button>
          </div>
        } @else if (message()) {
          <div role="status" class="space-y-4"><h2 class="ui-heading">Password updated</h2><p class="ui-body">{{ message() }}</p><a routerLink="/account" class="ui-btn ui-btn-primary ui-btn-block">Sign in with your new password</a></div>
        } @else {
          <ng-container *ngTemplateOutlet="resetFields" />
        }
        @if (error() && (auth.currentUser() || !auth.ready())) { <p role="alert" tabindex="-1" class="ui-alert ui-alert-danger text-sm">{{ error() }}</p> }
      </section>
    </div>
    }
    <ng-template #recoveryHelp>
          <details data-recovery-help><summary class="ui-btn ui-btn-ghost cursor-pointer">Lost your recovery code?</summary>
            <p class="ui-body mt-2">Account support can guide you through identity verification. Do not send your password or recovery code.</p>
            <a class="ui-btn ui-btn-secondary mt-3" href="mailto:support@mydentalplatform.com">Contact account support</a>
          </details>
    </ng-template>
    <ng-template #resetFields>
          <form [formGroup]="form" (ngSubmit)="reset()" class="space-y-4">
            <label class="ui-label">Email address<input type="email" autocomplete="username" formControlName="email" [readOnly]="busy()" [attr.aria-invalid]="form.controls.email.touched && form.controls.email.invalid" [attr.aria-describedby]="form.controls.email.touched && form.controls.email.invalid ? 'recovery-email-error' : null" class="ui-field mt-2 text-base"></label>
            @if (form.controls.email.touched && form.controls.email.invalid) { <p id="recovery-email-error" class="ui-error">Enter a valid email address.</p> }
            <label class="ui-label">Saved recovery code<input type="password" autocomplete="off" spellcheck="false" autocapitalize="none" formControlName="code" [readOnly]="busy()" [attr.aria-invalid]="form.controls.code.touched && form.controls.code.invalid" [attr.aria-describedby]="form.controls.code.touched && form.controls.code.invalid ? 'recovery-code-error' : null" class="ui-field mt-2 text-base"></label>
            @if (form.controls.code.touched && form.controls.code.invalid) { <p id="recovery-code-error" class="ui-error">Enter the recovery code you saved.</p> }
            <label class="ui-label">New password<input type="password" autocomplete="new-password" aria-describedby="recovery-password-hint" formControlName="password" [readOnly]="busy()" [attr.aria-invalid]="form.controls.password.touched && form.controls.password.invalid" class="ui-field mt-2 text-base"></label>
            <p id="recovery-password-hint" class="text-sm text-ui-ink-muted">Use 8–72 characters. Confirm the same password below.</p>
            <label class="ui-label">Confirm new password<input type="password" autocomplete="new-password" formControlName="confirm" [readOnly]="busy()" [attr.aria-invalid]="form.controls.confirm.touched && (form.controls.confirm.invalid || form.controls.confirm.value !== form.controls.password.value)" [attr.aria-describedby]="form.controls.confirm.touched && (form.controls.confirm.invalid || form.controls.confirm.value !== form.controls.password.value) ? 'recovery-confirm-error' : null" class="ui-field mt-2 text-base"></label>
            @if (form.controls.confirm.touched && (form.controls.confirm.invalid || form.controls.confirm.value !== form.controls.password.value)) { <p id="recovery-confirm-error" class="ui-error">Enter the same password in both fields.</p> }
            <button [disabled]="busy()" class="ui-btn ui-btn-primary ui-btn-block">{{ busy() ? 'Resetting…' : 'Reset password' }}</button>
          </form>

        @if (error()) { <p role="alert" tabindex="-1" class="ui-alert ui-alert-danger text-sm">{{ error() }}</p> }
    </ng-template>
  `,
})
export class AccountRecoveryComponent implements OnInit {
  readonly bookingEmail = input<string | null>(null);
  readonly returnToLogin = output<{email: string; updated: boolean}>();
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef, { optional: true });
  private readonly destroyRef = inject(DestroyRef);

  ngOnInit(): void {
    this.form.controls.email.setValue(this.bookingEmail() ?? '');
    let previous = this.form.controls.email.value;
    this.form.controls.email.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(value => {
      if (value === previous) return;
      previous = value;
      this.form.controls.code.reset();
      this.form.controls.password.reset();
      this.form.controls.confirm.reset();
      this.error.set('');
    });
    if (this.bookingEmail() !== null) return;
    let owner = this.auth.currentUser()?.uid;
    effect(() => {
      const uid = this.auth.currentUser()?.uid;
      if (uid === owner) return;
      owner = uid;
      this.code.set('');
      this.generateForm.reset();
      this.form.reset();
      this.message.set('');
      this.error.set('');
    }, { injector: this.injector });
  }

  private focusAfterRender(selector: string) {
    if (this.destroyRef.destroyed) return;
    afterNextRender(() => this.host?.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.injector });
  }

  closeCode() {
    this.code.set('');
    this.focusAfterRender('input[autocomplete="current-password"]');
  }
  readonly auth = inject(AuthFacade);
  private readonly router = inject(Router);
  readonly workspaceUnavailable = inject(ActivatedRoute).snapshot.queryParamMap.get('workspace') === 'unavailable';
  private readonly fb = inject(FormBuilder);
  readonly busy = signal(false); readonly error = signal(''); readonly message = signal(''); readonly code = signal('');
  readonly generateForm = this.fb.nonNullable.group({ password: ['', Validators.required] });
  readonly form = this.fb.nonNullable.group({ email: ['', [Validators.required, Validators.email]], code: ['', Validators.required], password: ['', [Validators.required, Validators.minLength(8), Validators.maxLength(72)]], confirm: ['', Validators.required] });
  async logout(): Promise<void> {
    if (this.busy()) return;
    this.code.set('');
    this.generateForm.reset();
    this.busy.set(true);
    this.error.set('');
    try {
      if (await this.auth.logout() === 'staff-exit') return;
      await this.router.navigateByUrl('/account', { replaceUrl: true });
    } catch { this.error.set('Could not finish signing out. Try again.'); }
    finally { this.busy.set(false); }
  }
  async generate(): Promise<void> {
    if (this.busy() || this.code()) return;
    this.generateForm.markAllAsTouched();
    if (this.generateForm.invalid) { this.error.set('Enter your current password to generate a recovery code.'); return; }
    this.busy.set(true); this.error.set('');
    const owner = this.auth.currentUser()?.uid;
    try {
      const code = await this.auth.generateRecoveryCode(this.generateForm.controls.password.value);
      if (this.destroyRef.destroyed || !owner || this.auth.currentUser()?.uid !== owner) return;
      this.code.set(code);
      this.generateForm.reset();
      this.focusAfterRender('[data-code-ready]');
    } catch (e) {
      if (this.auth.currentUser()?.uid !== owner) return;
      const reason = (e as { code?: string }).code;
      this.error.set(reason === 'auth/too-many-requests' ? 'Too many attempts. Wait before trying again.' :
        reason === 'auth/invalid-credential' ? 'Check your current password or sign in again.' : 'Could not confirm a new code. Try again later.');
    }
    finally { this.busy.set(false); }
  }
  async reset(): Promise<void> {
    if (this.busy()) return;
    this.message.set('');
    this.form.markAllAsTouched();
    const v = this.form.getRawValue();
    if (this.form.invalid || v.password !== v.confirm) {
      this.error.set('');
      this.focusAfterRender('input[aria-invalid="true"]');
      return;
    }
    this.busy.set(true); this.error.set('');
    try {
      await this.auth.confirmPasswordReset(v.email.trim(), v.code.trim(), v.password);
      if (this.destroyRef.destroyed || (this.bookingEmail() === null && this.auth.currentUser?.())) return;
      this.form.reset();
      if (this.bookingEmail() !== null) this.returnToLogin.emit({email: v.email.trim(), updated: true});
      else {
        this.message.set('Sign in with your new password, then save a new recovery code.');
        this.focusAfterRender('[role="status"] a');
      }
    }
    catch (e) {
      if (this.destroyRef.destroyed || (this.bookingEmail() === null && this.auth.currentUser?.())) return;
      this.error.set((e as Error).message);
      this.focusAfterRender('[role="alert"]');
    }
    finally { this.busy.set(false); }
  }
}
