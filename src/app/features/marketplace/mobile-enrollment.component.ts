import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, effect, inject, output, signal } from '@angular/core';
import { AuthFacade } from '../../core/services/auth-facade.service';
import { normalizePatientPhone } from '../../core/services/patient-auth.service';
import { ModalDirective } from '../../shared/directives/modal.directive';

@Component({
  selector: 'app-mobile-enrollment',
  standalone: true,
  imports: [ModalDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    dialog { margin:auto; width:min(26rem,94vw); max-height:calc(94dvh - env(safe-area-inset-top) - env(safe-area-inset-bottom));
      padding:1rem; border-radius:1.25rem; background:var(--ui-surface); color:var(--ui-ink); overflow:auto; overflow-wrap:anywhere; }
    dialog::backdrop { background:rgb(17 34 57 / 48%); }
    form, article { display:grid; gap:12px; min-width:0; }
    input:not([type=checkbox]),button,summary { min-height:48px; min-width:0; }
    input:not([type=checkbox]) { font-size:max(16px,1rem); width:100%; }
    summary { cursor:pointer; padding-block:12px; }
    .consent { display:flex; align-items:center; gap:12px; min-height:48px; }
    .consent input { width:22px; height:22px; flex:none; }
  `],
  template: `
    <dialog appModal (dismissed)="dismiss.emit()" aria-labelledby="mobile-title">
      <article>
        <div class="flex items-center justify-between gap-2">
          <h2 id="mobile-title" class="ui-heading ui-heading-interface">Mobile sign-in</h2>
          <button type="button" class="ui-btn ui-btn-ghost" (click)="dismiss.emit()">Close</button>
        </div>
        @if (stage() === 'checking') {
          <p role="status">Checking availability…</p>
        } @else if (stage() === 'off') {
          <p role="status">Mobile setup is unavailable. You can keep signing in with email.</p>
        } @else if (stage() === 'done') {
          <p role="status" tabindex="-1" data-result>Number linked. Wait a minute before signing out to try mobile sign-in. Email still works.</p>
        } @else if (stage() === 'expired') {
          <p role="status" tabindex="-1" data-result>Code expired. Use email and check with the pilot organizer before trying again.</p>
        } @else if (stage() === 'start') {
          <p class="ui-body">For invited patients only. Link your own number to this account.</p>
          <form (submit)="$event.preventDefault(); start(mobile, password, permission)" autocomplete="off">
            <label class="ui-label" for="link-phone">Indian mobile number</label>
            <input #mobile class="ui-field" id="link-phone" type="tel" maxlength="18" autocomplete="tel-national"
              placeholder="10 digits" required [readOnly]="busy()">
            <label class="ui-label" for="link-password">Current password</label>
            <input #password id="link-password" type="password" autocomplete="current-password" class="ui-field"
              required maxlength="128" [readOnly]="busy()">
            <label class="consent"><input #permission type="checkbox" required [disabled]="busy()">
              I agree to receive a verification SMS and use this number to sign in.</label>
            <button type="submit" class="ui-btn ui-btn-primary" [disabled]="busy()">{{ busy() ? 'Checking…' : 'Send verification code' }}</button>
          </form>
        } @else {
          <p>Enter the six-digit code for •••• {{ lastFour() }}. It expires in five minutes. Do not share it.</p>
          <form (submit)="$event.preventDefault(); verify(code)" autocomplete="off">
            <label class="ui-label" for="link-code">Verification code</label>
            <input #code class="ui-field" id="link-code" inputmode="numeric" autocomplete="one-time-code"
              pattern="[0-9]{6}" maxlength="6" required [readOnly]="busy()">
            <button class="ui-btn ui-btn-primary" type="submit" [disabled]="busy()">{{ busy() ? 'Verifying…' : 'Verify and link' }}</button>
          </form>
        }
        @if (error()) { <p role="alert" class="ui-alert ui-alert-danger">{{ error() }}</p> }
        @if (stage() === 'off' || stage() === 'start') {
          <details><summary>My account ID</summary><p class="ui-helper">Private pilot settings only. Do not share this ID in chat.</p><code class="select-text">{{ owner }}</code></details>
        }
      </article>
    </dialog>
  `,
})
export class MobileEnrollmentComponent {
  private readonly auth = inject(AuthFacade);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  readonly owner = this.auth.currentUser()?.uid ?? '';
  readonly dismiss = output<void>();
  readonly stage = signal<'checking'|'off'|'start'|'verify'|'done'|'expired'>('checking');
  readonly busy = signal(false);
  readonly error = signal('');
  readonly lastFour = signal('');
  private phone = '';
  private id = '';
  private deadline = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private readonly abort = new AbortController();

  constructor() {
    effect(() => {
      if (this.auth.currentUser()?.uid !== this.owner || this.auth.role() !== 'patient') this.dismiss.emit();
    });
    inject(DestroyRef).onDestroy(() => { this.abort.abort(); this.clear(); });
    void this.auth.mobileEnrollment(this.owner,'check',this.signalFor(7000))
      .then(() => this.stage.set('start'), () => this.stage.set('off'));
  }

  private signalFor(ms: number) {
    const request = new AbortController();
    const timeout = setTimeout(() => request.abort(),ms);
    this.abort.signal.addEventListener('abort', () => { clearTimeout(timeout); request.abort(); }, {once:true});
    return request.signal;
  }

  private clear() {
    clearTimeout(this.timer);
    this.phone = this.id = '';
    this.lastFour.set('');
  }

  private focus(selector: string) {
    setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus());
  }

  @HostListener('document:visibilitychange')
  expire() {
    if (this.stage() !== 'verify' || this.busy() || Date.now() < this.deadline) return;
    this.clear();
    this.error.set('');
    this.stage.set('expired');
    this.focus('[data-result]');
  }

  async start(number: HTMLInputElement, password: HTMLInputElement, consent: HTMLInputElement) {
    if (this.busy() || this.stage() !== 'start' || !consent.checked) return;
    const phone = normalizePatientPhone(number.value.replace(/[\s-]/g,''));
    if (!phone) {
      this.error.set('Enter a ten-digit Indian mobile number.');
      number.focus();
      return;
    }
    this.error.set('');
    this.busy.set(true);
    const started = Date.now();
    try {
      const pending = this.auth.mobileEnrollment(this.owner,'start',this.signalFor(20000),
        {phone, password:password.value, consent:true});
      password.value = '';
      const id = await pending;
      if (!id || this.abort.signal.aborted) return;
      this.id = id;
      this.phone = phone;
      this.lastFour.set(phone.slice(-4));
      this.deadline = started + 300000;
      this.stage.set('verify');
      this.timer = setTimeout(() => this.expire(),this.deadline - Date.now() + 10);
      this.focus('#link-code');
    } catch {
      this.error.set('Could not confirm a code was sent. Keep using email. Check your invitation before retrying.');
      this.focus('#link-password');
    } finally { this.busy.set(false); }
  }

  async verify(code: HTMLInputElement) {
    this.expire();
    if (this.busy() || this.stage() !== 'verify' || !/^[0-9]{6}$/.test(code.value)) return;
    this.error.set('');
    this.busy.set(true);
    try {
      const pending = this.auth.mobileEnrollment(this.owner,'verify',this.signalFor(20000),
        {phone:this.phone,challengeId:this.id,code:code.value,consent:true});
      code.value = '';
      await pending;
      this.clear();
      this.stage.set('done');
      this.focus('[data-result]');
    } catch {
      this.error.set('Could not confirm linking. Check the code or use email.');
      this.focus('#link-code');
    } finally { this.busy.set(false); this.expire(); }
  }
}
