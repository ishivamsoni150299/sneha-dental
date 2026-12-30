import { Injectable, inject } from '@angular/core';
import { AuthFacade } from './auth-facade.service';

@Injectable({ providedIn: 'root' })
export class AuthenticatedApiService {
  private readonly auth = inject(AuthFacade);

  async fetch(input: RequestInfo | URL, init: RequestInit = {}, expectedPatientUid?: string, allowRefreshReplay = true): Promise<Response> {
    const generation = this.auth.sessionVersion;
    const owner = expectedPatientUid ?? (this.auth.role() === 'patient' ? this.auth.currentUser()?.uid : undefined);
    const checkPatient = () => {
      if (owner && (generation !== this.auth.sessionVersion || this.auth.role() !== 'patient' || this.auth.currentUser()?.uid !== owner)) {
        throw Object.assign(new Error('Sign in again.'), { code: 'auth/session-expired' });
      }
    };
    const idToken = await this.auth.getFreshIdToken();
    checkPatient();
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${idToken}`);

    const response = await fetch(input, { ...init, headers, credentials: 'include' });
    checkPatient();
    if (!allowRefreshReplay || response.status !== 401) return response;
    const refreshedToken = await this.auth.getFreshIdToken(true);
    checkPatient();
    headers.set('Authorization', `Bearer ${refreshedToken}`);
    const retry = await fetch(input, { ...init, headers, credentials: 'include' });
    checkPatient();
    if (owner && retry.status === 401) this.auth.protectUnverifiedView();
    return retry;
  }
}
