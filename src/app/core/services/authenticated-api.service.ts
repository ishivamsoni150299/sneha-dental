import { Injectable, inject } from '@angular/core';
import { AuthFacade } from './auth-facade.service';

@Injectable({ providedIn: 'root' })
export class AuthenticatedApiService {
  private readonly auth = inject(AuthFacade);

  async fetch(input: RequestInfo | URL, init: RequestInit = {}, expectedPatientUid?: string, allowRefreshReplay = true): Promise<Response> {
    const generation = this.auth.sessionVersion;
    const owner = expectedPatientUid ?? (this.auth.role() === 'patient' ? this.auth.currentUser()?.uid : undefined);
    const visitQueue = typeof input === 'string' && /^\/api\/clinics\/current\/appointments(?:\/[^/]+\/(?:status|reschedule))?$/.test(input);
    const setup = typeof document !== 'undefined' && document.documentElement.hasAttribute('data-mdp-android')
      && typeof input === 'string' && (visitQueue || input === '/api/clinics/onboarding' || input === '/api/providers/me' || input === '/api/providers/me/locations');
    const staff = setup ? this.auth.currentUser() : null;
    const role = setup ? this.auth.role() : null;
    const checkSession = () => {
      if (setup && (!staff || generation !== this.auth.sessionVersion ||
          staff.uid !== this.auth.currentUser()?.uid || this.auth.role() !== role ||
          staff.clinicId !== this.auth.currentUser()?.clinicId)) {
        throw Object.assign(new Error('Sign in again.'), { code: 'auth/session-expired' });
      }
      if (owner && (generation !== this.auth.sessionVersion || this.auth.role() !== 'patient' || this.auth.currentUser()?.uid !== owner)) {
        throw Object.assign(new Error('Sign in again.'), { code: 'auth/session-expired' });
      }
    };
    const idToken = await this.auth.getFreshIdToken();
    checkSession();
    if (setup && visitQueue) {
      init = { ...init, cache: 'no-store', signal: init.signal ?? AbortSignal.timeout(20000) };
    }
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${idToken}`);

    const response = await fetch(input, { ...init, headers, credentials: 'include' });
    checkSession();
    if (response.status !== 401) return response;
    if (setup && init.method && init.method !== 'GET') {
      // A refresh can verify the editor, never replay a draft write.
      await this.auth.getFreshIdToken(true);
      checkSession();
      return response;
    }
    if (!allowRefreshReplay) return response;
    const refreshedToken = await this.auth.getFreshIdToken(true);
    checkSession();
    headers.set('Authorization', `Bearer ${refreshedToken}`);
    const retry = await fetch(input, { ...init, headers, credentials: 'include' });
    checkSession();
    if ((owner || setup) && retry.status === 401) this.auth.protectUnverifiedView();
    return retry;
  }
}
