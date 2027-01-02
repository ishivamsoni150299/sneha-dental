import { AndroidStaffExit } from './android-staff-exit.service';
import { Injectable, PLATFORM_ID, inject, signal } from '@angular/core';
import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { ClinicConfigService } from './clinic-config.service';

export type AuthRole = 'patient' | 'dentist' | 'clinic-admin' | 'platform-admin' | 'incomplete-signup' | 'unverified';

export interface PlatformUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  phoneNumber: string | null;
  clinicId: string | null;
}

interface AuthResponse {
  accessToken: string;
  expiresIn: number;
  user: {
    id: string;
    clinicId: string | null;
    role: AuthRole;
    email: string | null;
    phoneNumber?: string | null;
    emailVerified?: boolean;
    phoneVerified?: boolean;
  };
}

@Injectable({ providedIn: 'root' })
export class AuthFacade {
  private readonly clinicConfig = inject(ClinicConfigService);
  private readonly platformId = inject(PLATFORM_ID);
  private accessToken: string | null = null;
  private accessTokenExpiresAt = 0;
  private readyResolved = false;
  private resolveReady!: () => void;
  private refreshRequest: Promise<string> | null = null;
  private sessionGeneration = 0;
  get sessionVersion(): number { return this.sessionGeneration; }
  private readonly android = inject(DOCUMENT).documentElement.hasAttribute('data-mdp-android');
  private readonly exit = inject(AndroidStaffExit);
  private readonly phoneEnabled = signal(false);
  private readonly registrationEnabled = signal(false);
  readonly phoneRegistrationEnabled = this.registrationEnabled.asReadonly();
  readonly phoneLoginEnabled = this.phoneEnabled.asReadonly();

  readonly currentUser = signal<PlatformUser | null>(null);
  readonly role = signal<AuthRole | null>(null);
  readonly ready = signal(false);
  readonly mobileCheckFailed = signal(false);
  readonly authReady = new Promise<void>(resolve => { this.resolveReady = resolve; });

  constructor() {
    if (this.android && isPlatformBrowser(this.platformId)) {
      window.addEventListener('offline', () => {
        if (this.privateView()) this.pausePrivateView();
      });
      let covered = false;
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          covered = this.privateView() && !document.querySelector('app-native-video-room');
          if (covered) document.documentElement.classList.add('patient-covered');
        } else if (covered) {
          covered = false;
          void this.getFreshIdToken(true).catch(() => this.pausePrivateView()).finally(() => {
            if (!document.hidden) document.documentElement.classList.remove('patient-covered');
          });
        } else document.documentElement.classList.remove('patient-covered');
      });
    }
    if (isPlatformBrowser(this.platformId) && !this.exit.locked()) void this.restoreSession();
    else this.finishReady();
  }

  get isAuthenticated(): boolean {
    return this.currentUser() !== null;
  }

  readonly publicMobile = signal(false);
  readonly backupEnabled = signal(false);
  async patientBackup(code?: string): Promise<string> {
    const current = this.sessionGeneration;
    const create = code === undefined;
    const valid = () => this.android && this.backupEnabled() && !this.exit.locked() &&
      current === this.sessionGeneration && (create ? this.role()==='patient' && !this.currentUser()?.email : !this.currentUser());
    if (!valid()) throw new Error('Unavailable');
    const token = create ? await this.getFreshIdToken() : null;
    if (!valid() || (create && !token)) throw new Error('Unavailable');
    const response = await fetch('/api/auth/mobile/backup/'+(create?'create':'redeem'),{
      method:'POST', credentials:'include', cache:'no-store', redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
      body:JSON.stringify({code,consent:true})
    });
    if (!response.ok) throw new Error('Unavailable');
    const data=await response.json();
    if (!valid()) throw new Error('Unavailable');
    if (create && typeof data.code==='string' && /^[A-Za-z0-9_-]{64}$/.test(data.code)) return data.code;
    if (create || !data.user?.id || data.user.role!=='patient' || data.user.email || data.user.clinicId ||
      !data.accessToken || !(data.expiresIn>0)) throw new Error('Unavailable');
    this.applySession(data);
    return '';
  }

  private discoverMobile(response?: Response | null): void {
    this.backupEnabled.set(this.android && !response?.redirected && response?.headers?.get("X-MDP-Mobile-Backup")==="patient-v1");
    const version = response?.headers?.get('X-MDP-Phone-Login');
    this.publicMobile.set(!response?.redirected && version === 'patient-in-v2');
    this.phoneEnabled.set(response?.status === 401 && !response.redirected &&
      (this.publicMobile() || version === 'patient-in-v1'));
    this.registrationEnabled.set(this.phoneEnabled() &&
      (this.publicMobile() || response?.headers?.get('X-MDP-Phone-Registration') === 'patient-v1'));
  }

  private async humanProof(signal: AbortSignal, ready?: () => void) {
    // Only fixed categories cross the UI boundary. Never forward bridge or provider details.
    let site: string;
    try {
      const load = () => fetch('/api/auth/mobile/config', {signal, cache:'no-store', redirect:'error', credentials:'omit'});
      let response = await load().catch(() => null);
      // Only retry the public read, before a proof exists. Respect server backoff.
      if (ready && !signal.aborted && (!response || ([502,503,504].includes(response.status) && !response.headers.has('Retry-After')))) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        if (signal.aborted) throw new Error();
        response = await load();
      }
      if (!response) throw new Error();
      if (!response.ok) throw new Error();
      const config = await response.json();
      if (signal.aborted || config.version !== 2 || !/^[a-zA-Z0-9_-]{10,100}$/.test(config.site)) throw new Error();
      site = config.site;
    } catch { throw new Error('M1'); }
    ready?.();
    const native = (window as Window & {Capacitor?: {Plugins?: {MobileCheck?: {
      verify(options: {site:string}): Promise<{token:string}>
    }}}}).Capacitor?.Plugins?.MobileCheck;
    if (!native?.verify) throw new Error('M0');
    try {
      const result = await native.verify({site});
      if (signal.aborted || !result?.token || result.token.length > 2048) throw new Error();
      return result.token;
    } catch (error) {
      const reason = (error as {message?:string} | null)?.message;
      throw new Error(reason === 'Check cancelled' ? 'M2' : reason === 'Check timed out' ? 'M3' : 'M6');
    }
  }

  // A route check never authorizes enrollment. Spring checks the pilot, account and session family.
  async mobileEnrollment(owner: string, action: 'check' | 'start' | 'verify', signal: AbortSignal,
    payload?: {phone: string; consent: true; password?: string; challengeId?: string; code?: string}) {
    const generation = this.sessionGeneration;
    const check = () => {
      if (!this.android || !owner || this.role() !== 'patient' || this.currentUser()?.clinicId != null ||
          this.currentUser()?.uid !== owner || generation !== this.sessionGeneration || this.exit.locked() || signal.aborted) {
        throw new Error('Unavailable');
      }
    };
    check();
    const token = await this.getFreshIdToken();
    check();
    const probe = action === 'check';
    const all = this.publicMobile();
    const proof = all && action === 'start' ? await this.humanProof(signal) : undefined;
    check();
    const base = all ? 'mobile/link' : 'phone-enrollment';
    const response = await fetch(`/api/auth/${base}/${probe ? 'start' : action}`, {
      method: probe ? 'OPTIONS' : 'POST', cache: 'no-store', credentials: 'include', redirect: 'error', signal,
      headers: { Authorization: `Bearer ${  token}`, ...(!probe ? {'Content-Type':'application/json'} : {}) },
      body: probe ? undefined : JSON.stringify({...payload,proof}),
    });
    check();
    if (probe) {
      const methods = response.headers.get('Allow')?.split(',').map(value => value.trim()) ?? [];
      if (!response.ok || !methods.includes('POST') || methods.some(value => !['POST','OPTIONS'].includes(value))) {
        throw new Error('Unavailable');
      }
      return;
    }
    if (action === 'verify' && response.status === 204) return;
    if (action !== 'start' || response.status !== 202) throw new Error('Unavailable');
    const data = await response.json();
    check();
    if (typeof data?.challengeId !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(data.challengeId)
        || data.expiresInSeconds !== 300 || data.resendAfterSeconds !== 60) throw new Error('Unavailable');
    return data.challengeId as string;
  }



  async patientPhoneRequest(action: 'start' | 'retry' | 'verify', phone: string, signal: AbortSignal,
    challengeId?: string, code?: string, registrationConsent?: 'patient-v1', name?: string, configReady?: () => void) {
    const generation = this.sessionGeneration;
    const registration = registrationConsent !== undefined;
    const valid = () => this.phoneEnabled() && (!registration || (registrationConsent === 'patient-v1' && this.registrationEnabled()))
      && !this.currentUser() && !signal.aborted && generation === this.sessionGeneration;
    if (!valid()) throw new Error('Unavailable');
    if (action === 'retry' && (!challengeId || registration)) throw new Error('Unavailable');
    const all = this.publicMobile();
    const path = all ? (registration ? 'mobile/signup' : 'mobile/login') : registration ? 'phone-registration' : 'phone-login';
    const proof = all && action === 'start' ? await this.humanProof(signal, configReady) : undefined;
    if (!valid() || all !== this.publicMobile() || (all && action === 'retry')) throw new Error('Unavailable');
    const response = await fetch(`/api/auth/${path}/${action}`, {
      method: 'POST', credentials: 'include', cache: 'no-store', redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(all ? {phone,consent:true,proof,...(action === 'verify' ?
        {challengeId,code,...(registration ? {name} : {})} : {})} : {phone, consentVersion: registrationConsent, ...(action === 'start' ? {} : {challengeId}), ...(action === 'verify' ? {code} : {})}), signal,
    }).catch(() => { throw new Error('M5'); });
    if (!valid()) throw new Error('Unavailable');
    if (response.status === 429) {
      const retry = Number(response.headers.get('Retry-After'));
      throw Object.assign(new Error('Wait before trying again.'), {
        retry: Number.isSafeInteger(retry) && retry > 0 ? retry : 60,
      });
    }
    if (action === 'retry') {
      if (response.status !== 202 || !challengeId) throw new Error('Unavailable');
      return {id:challengeId, ttl:0, retry:60};
    }
    if (!all && registration && action === 'verify') {
      if (response.status !== 204) throw new Error('Unavailable');
      return null; // Acknowledges phone proof only. Never apply a registration session.
    }
    if (response.status !== (action === 'start' ? 202 : 200)) throw new Error(response.status >= 500 ? 'M7' : 'M4');
    const data = await response.json();
    if (!valid()) throw new Error('Unavailable');
    if (action === 'start') {
      const {challengeId: id, expiresInSeconds: ttl, resendAfterSeconds: retry} = data;
      if (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ||
          !Number.isInteger(ttl) || ttl < 1 || ttl > 300 || !Number.isInteger(retry) || retry < 60 || retry > 3600) {
        throw new Error('Unavailable');
      }
      return {id: id as string, ttl: ttl as number, retry: retry as number};
    }
    if (!data?.user?.id || data.user.role !== 'patient' || data.user.clinicId != null ||
        typeof data.accessToken !== 'string' || !data.accessToken || !Number.isFinite(data.expiresIn) ||
        data.expiresIn <= 0) throw new Error('Unavailable');
    this.applySession(data);
    return null;
  }

  async signInWithEmail(email: string, password: string): Promise<AuthRole> {
    await this.authReady;
    return this.applySession(await this.authRequest('/api/auth/login', { email, password }));
  }


  async createAccountWithEmail(email: string, password: string): Promise<PlatformUser> {
    await this.authReady;
    this.applySession(await this.authRequest('/api/auth/clinic/signup', { email, password }));
    return this.currentUser()!;
  }

  async createProfessionalAccount(fullName: string, email: string, password: string): Promise<PlatformUser> {
    await this.authReady;
    this.applySession(await this.authRequest('/api/auth/professional/signup', { fullName, email, password }));
    return this.currentUser()!;
  }

  async createPatientAccount(email: string, password: string): Promise<PlatformUser> {
    await this.authReady;
    this.applySession(await this.authRequest('/api/auth/patient/signup', { email, password }));
    return this.currentUser()!;
  }

  async generateRecoveryCode(password: string): Promise<string> {
    const generation = this.sessionGeneration;
    const owner = this.currentUser()?.uid;
    const checkSession = () => {
      if (generation !== this.sessionGeneration || owner !== this.currentUser()?.uid) {
        throw this.authError('auth/session-expired', 'Sign in again.');
      }
    };
    const token = await this.getFreshIdToken();
    checkSession();
    const response = await fetch('/api/auth/recovery-code', { method: 'POST', credentials: 'include',
      cache: 'no-store',
      signal: AbortSignal.timeout(30_000),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ password }) });
    if (response.status === 401) {
      throw this.authError('auth/invalid-credential', 'Check your password or sign in again.');
    }
    if (response.status === 429) throw this.authError('auth/too-many-requests', 'Too many attempts. Wait before trying again.');
    if (!response.ok) throw new Error('Could not generate a recovery code. Try again later.');
    const data = await response.json();
    checkSession();
    if (typeof data?.recoveryCode !== 'string' || !data.recoveryCode) throw new Error('Could not confirm the new code.');
    return data.recoveryCode;
  }

  async sendPasswordReset(email: string): Promise<void> {
    await this.passwordResetRequest('/api/auth/password-reset/request', { email });
  }

  async confirmPasswordReset(email: string, token: string, password: string): Promise<void> {
    await this.passwordResetRequest('/api/auth/password-reset/complete', { email, token, password });
  }

  async getFreshIdToken(forceRefresh = false): Promise<string> {
    if (this.exit.locked() || this.exit.paused()) throw this.authError('auth/session-expired', 'Sign out first.');
    await this.authReady;
    if (!forceRefresh && this.accessToken && Date.now() < this.accessTokenExpiresAt - 30_000) return this.accessToken;
    return this.refreshSession();
  }

  async resolveCurrentUser(): Promise<AuthRole | null> {
    try {
      await this.getFreshIdToken(true);
      return this.role();
    } catch {
      this.clearSession();
      return null;
    }
  }

  private privateView(): boolean {
    return this.android && this.role() === 'patient' &&
      (/^\/(account|appointments|mili)(\/|$)/.test(location.pathname) ||
       !!document.querySelector('.patient-visits-heading, app-platform-agent dialog[open]'));
  }

  protectUnverifiedView(): void {
    if (this.privateView() || (this.android && this.currentUser() &&
      /^\/(business|professional)(\/|$)/.test(location.pathname))) this.pausePrivateView();
  }

  private pausePrivateView(): void {
    if (this.exit.locked() || this.exit.paused()) return;
    this.sessionGeneration++;
    this.exit.pause(this.refreshRequest);
    this.clearSession();
  }

  async logout(_staffWorkspace = false): Promise<void | 'staff-exit'> {
    this.sessionGeneration++;
    if (this.android) {
      this.exit.start(this.refreshRequest);
      this.clearSession();
      this.clinicConfig.resetToPlatformTheme();
      return 'staff-exit';
    }
    await this.refreshRequest?.catch(() => undefined);
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
    } finally {
      this.clearSession();
      this.clinicConfig.resetToPlatformTheme();
    }
  }

  private async restoreSession(): Promise<void> {
    try {
      await this.refreshSession();
    } catch {
      this.clearSession();
    } finally {
      this.finishReady();
    }
  }

  private finishReady(): void {
    if (this.readyResolved) return;
    this.readyResolved = true;
    this.ready.set(true);
    this.resolveReady();
  }

  private refreshSession(): Promise<string> {
    if (!this.refreshRequest) {
      this.refreshRequest = this.performRefresh().finally(() => { this.refreshRequest = null; });
    }
    return this.refreshRequest;
  }

  private async performRefresh(): Promise<string> {
    const generation = this.sessionGeneration;
    const refresh = async () => {
      const previous = this.currentUser();
      const response = await this.authRequest('/api/auth/refresh').catch(error => {
        if (generation === this.sessionGeneration) this.protectUnverifiedView();
        throw error;
      });
      if (this.android && previous && generation === this.sessionGeneration) {
        const next = response.user;
        const setupCompleted = this.role() === 'incomplete-signup' && next?.role === 'clinic-admin' && !!next.clinicId;
        if (next?.id !== previous.uid || (this.role() === 'patient' && !!next.clinicId) || (!setupCompleted &&
            (next.role !== this.role() || (next.clinicId ?? null) !== (previous.clinicId ?? null)))) {
          this.pausePrivateView();
        }
      }
      if (generation !== this.sessionGeneration) throw this.authError('auth/session-expired', 'Sign in again.');
      this.applySession(response);
      return response.accessToken;
    };
    return typeof navigator !== 'undefined' && navigator.locks
      ? navigator.locks.request('mydentalplatform-auth-refresh', refresh) : refresh();
  }

  private async authRequest(path: string, body?: object): Promise<AuthResponse> {
    if (this.exit.locked() || this.exit.paused()) throw this.authError('auth/session-expired', 'Sign out first.');
    const signup = path.endsWith('/signup');
    const unconfirmed = () => this.authError('auth/signup-unconfirmed',
      'We couldn’t confirm whether your account was created. Try signing in with the same email and password before creating another account.');
    const response = await fetch(path, {
      method: 'POST',
      credentials: 'include',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    }).catch(error => {
      if (this.android && path === '/api/auth/refresh') this.mobileCheckFailed.set(true);
      if (signup) throw unconfirmed();
      throw error;
    });
    if (path === '/api/auth/refresh' && this.android) {
      this.mobileCheckFailed.set(response.redirected || (!response.ok && response.status !== 401));
      this.discoverMobile(response);
    }
    const data = await response.json().catch(() => ({})) as AuthResponse & { code?: string; message?: string };
    if (signup && (response.status >= 500 || response.status === 408 ||
      (response.ok && (!data?.accessToken || !data.user?.id || !data.user.role)))) {
      throw unconfirmed();
    }
    if (!response.ok) {
      const code = response.status === 409 ? 'auth/email-already-in-use' :
        data.code === 'password_migration_required' ? 'auth/password-migration-required' :
        'auth/invalid-credential';
      throw this.authError(response.status === 429 ? 'auth/too-many-requests' : code,
        response.status === 429
          ? `Too many attempts. Try again in ${response.headers.get('Retry-After') ?? '60'} seconds.`
          : (data as { detail?: string }).detail ?? data.message ?? 'Authentication failed.');
    }
    return data;
  }

  private async passwordResetRequest(path: string, body: object): Promise<void> {
    let response: Response;
    try {
      response = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      throw this.authError('auth/network-request-failed', 'Check your internet connection and try again.');
    }
    if (response.ok) return;
    // Recovery failures must never display arbitrary server details or identify an account.
    if (response.status === 429) throw this.authError('auth/too-many-requests', 'Too many attempts. Wait before trying again.');
    if (response.status >= 500) throw this.authError(response.status === 503 ? 'auth/provider-disabled' : 'auth/network-request-failed',
      'Recovery is temporarily unavailable. Try again later.');
    throw this.authError('auth/invalid-action-code', 'Check the email and recovery code. The code may be invalid or already used.');
  }

  private applySession(response: AuthResponse): AuthRole {
    if (this.exit.locked() || this.exit.paused()) throw this.authError('auth/session-expired', 'Sign out first.');
    this.accessToken = response.accessToken;
    this.accessTokenExpiresAt = Date.now() + response.expiresIn * 1000;
    this.currentUser.set({
      uid: response.user.id,
      email: response.user.email,
      emailVerified: response.user.emailVerified === true,
      phoneNumber: response.user.phoneVerified ? response.user.phoneNumber ?? null : null,
      clinicId: response.user.clinicId,
    });
    this.role.set(response.user.role);
    return response.user.role;
  }

  private clearSession(): void {

    this.accessToken = null;
    this.accessTokenExpiresAt = 0;
    this.currentUser.set(null);
    this.role.set(null);
  }

  private authError(code: string, message: string): Error & { code: string } {
    return Object.assign(new Error(message), { code });
  }
}
