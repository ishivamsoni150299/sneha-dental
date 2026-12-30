import { DOCUMENT, Injectable, inject, signal } from '@angular/core';

/** Only a boolean survives process death. Never persist account identifiers or credentials. */
@Injectable({providedIn:'root'})
export class AndroidStaffExit {
  private readonly key = 'mdp.staff-logout-pending';
  private readonly android = inject(DOCUMENT).documentElement.hasAttribute('data-mdp-android');
  readonly paused = signal(false);
  pause(refresh: Promise<unknown> | null): void {
    this.draining = refresh;
    this.paused.set(true);
  }

  async checkSession(): Promise<void> {
    await this.draining?.catch(() => undefined);
    if (!this.locked()) window.location.replace('/account');
  }

  readonly locked = signal(false);
  readonly storageFailed = signal(false);
  readonly busy = signal(false);
  private draining: Promise<unknown> | null = null;

  constructor() {
    if (!this.android) return;
    try {
      localStorage.removeItem('patient-booking-references');
      localStorage.removeItem('patient-booking-phone');
      const marker = localStorage.getItem(this.key);
      this.locked.set(marker !== null && marker !== '0');
      // Reserve one byte before allowing restoration. Quota exhaustion must not
      // prevent a same-size update at sign-out.
      if (marker === null) localStorage.setItem(this.key, '0');
    } catch {
      this.locked.set(true);
      this.storageFailed.set(true);
    }
  }

  start(refresh: Promise<unknown> | null): void {
    if (this.locked()) return;
    this.locked.set(true);
    this.draining = refresh ?? this.draining;
    try {
      localStorage.setItem(this.key, '1');
    } catch {
      // Storage permission can change after startup. Keep the local lock even
      // when durable state cannot be confirmed and still request revocation.
      this.storageFailed.set(true);
    }
    void this.retry();
  }

  async retry(): Promise<void> {
    if (!this.locked() || this.busy()) return;
    this.busy.set(true);
    try {
      // Wait for any ongoing cookie rotation before submitting revocation.
      await this.draining?.catch(() => undefined);
      this.draining = null;
      const response = await fetch('/api/auth/logout', {
        method:'POST', credentials:'include', redirect:'error', cache:'no-store',
        signal:AbortSignal.timeout(15000)
      });
      if (response.status !== 204 || response.redirected) throw new Error('Unconfirmed logout');
      localStorage.removeItem(this.key);
      // Drop the entire in-memory workspace before mounting another account.
      window.location.replace('/account');
    } catch {
      this.busy.set(false);
    }
  }
}
