import { TestBed } from '@angular/core/testing';
import { AuthFacade, type PlatformUser } from './auth-facade.service';

describe('AuthFacade', () => {
  let service: AuthFacade;
  let fetchSpy: jasmine.Spy;

  beforeEach(async () => {
    fetchSpy = spyOn(globalThis, 'fetch').and.resolveTo(new Response(
      JSON.stringify({ code: 'invalid_credentials' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } },
    ));
    TestBed.configureTestingModule({});
    service = TestBed.inject(AuthFacade);
    await service.authReady;
  });

  it('represents an unauthenticated session', () => {
    service.currentUser.set(null);
    service.role.set(null);
    expect(service.currentUser()).toBeNull();
    expect(service.role()).toBeNull();
    expect(service.isAuthenticated).toBeFalse();
  });

  it('leaves signup unconfirmed after a lost or incomplete response without replaying it', async () => {
    fetchSpy.calls.reset();
    fetchSpy.and.rejectWith(new TypeError('Failed to fetch'));
    await expectAsync(service.createPatientAccount('a@example.test', 'example-password'))
      .toBeRejectedWithError(/Try signing in/);
    fetchSpy.and.resolveTo(new Response('', { status: 201 }));
    await expectAsync(service.createProfessionalAccount('Example', 'b@example.test', 'example-password'))
      .toBeRejectedWithError(/Try signing in/);
    fetchSpy.and.resolveTo(new Response('', { status: 503 }));
    await expectAsync(service.createAccountWithEmail('c@example.test', 'example-password'))
      .toBeRejectedWithError(/Try signing in/);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(service.isAuthenticated).toBeFalse();
    expect(service.role()).toBeNull();
  });

  it('preserves a signup rate limit and does not replay unauthorized recovery', async () => {
    fetchSpy.and.resolveTo(new Response('', { status: 429, headers: { 'Retry-After': '120' } }));
    await expectAsync(service.createPatientAccount('a@example.test', 'example-password'))
      .toBeRejectedWithError(/120 seconds/);
    spyOn(service, 'getFreshIdToken').and.resolveTo('fixture');
    fetchSpy.calls.reset();
    fetchSpy.and.resolveTo(new Response('', { status: 401 }));
    await expectAsync(service.generateRecoveryCode('example-password'))
      .toBeRejectedWith(jasmine.objectContaining({ code: 'auth/invalid-credential' }));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('keeps recovery failures neutral and does not retry any rejected request', async () => {
    fetchSpy.calls.reset();
    for (const status of [400, 404, 429]) {
      fetchSpy.and.resolveTo(new Response(JSON.stringify({ detail: 'Private fixture detail' }), { status }));
      await expectAsync(service.confirmPasswordReset('example@example.test', 'fixture', 'fixture-password'))
        .toBeRejectedWith(jasmine.objectContaining({
          code: status === 429 ? 'auth/too-many-requests' : 'auth/invalid-action-code',
          message: status === 429 ? 'Too many attempts. Wait before trying again.' :
            'Check the email and recovery code. The code may be invalid or already used.',
        }));
    }
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('discards a generated code if the account changes before the response arrives', async () => {
    service.currentUser.set({ uid: 'first' } as PlatformUser);
    spyOn(service, 'getFreshIdToken').and.resolveTo('fixture');
    fetchSpy.and.callFake(async () => {
      service.currentUser.set({ uid: 'second' } as PlatformUser);
      return new Response(JSON.stringify({ recoveryCode: 'private-fixture' }));
    });
    await expectAsync(service.generateRecoveryCode('fixture-password'))
      .toBeRejectedWith(jasmine.objectContaining({ code: 'auth/session-expired' }));
  });

  it('derives authentication from the current user signal', () => {
    service.currentUser.set({ uid: 'clinic-owner' } as PlatformUser);
    expect(service.isAuthenticated).toBeTrue();

    service.currentUser.set(null);
    expect(service.isAuthenticated).toBeFalse();
  });

  it('represents clinic and platform roles independently from identity', () => {
    service.currentUser.set({ uid: 'authorised-user' } as PlatformUser);

    service.role.set('clinic-admin');
    expect(service.role()).toBe('clinic-admin');

    service.role.set('platform-admin');
    expect(service.role()).toBe('platform-admin');
  });

  it('creates a Spring session from the clinic login response', async () => {
    fetchSpy.and.resolveTo(new Response(JSON.stringify({
      accessToken: 'access-token',
      expiresIn: 900,
      user: {
        id: 'clinic-owner',
        clinicId: 'clinic-1',
        role: 'clinic-admin',
        email: 'owner@example.com',
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));

    expect(await service.signInWithEmail('owner@example.com', 'password')).toBe('clinic-admin');
    expect(service.currentUser()?.uid).toBe('clinic-owner');
    expect(service.currentUser()?.clinicId).toBe('clinic-1');
    expect(service.isAuthenticated).toBeTrue();
  });

  it('shares one refresh between concurrent callers and role resolution', async () => {
    fetchSpy.calls.reset();
    fetchSpy.and.callFake(async () => new Response(JSON.stringify({
      accessToken: 'rotated-token', expiresIn: 900,
      user: { id: 'dentist', role: 'dentist', clinicId: null, email: 'dentist@example.com' },
    })));
    const result = await Promise.all([service.getFreshIdToken(), service.getFreshIdToken(), service.resolveCurrentUser()]);
    expect(result).toEqual(['rotated-token', 'rotated-token', 'dentist']);
    expect(fetchSpy.calls.count()).toBe(1);
  });

  it('does not restore a session after logout starts during a refresh', async () => {
    let respond!: (response: Response) => void;
    let started!: () => void;
    const pending = new Promise<void>(resolve => { started = resolve; });
    fetchSpy.and.callFake((path: string) => {
      if (path.endsWith('/logout')) return Promise.resolve(new Response(null, { status: 204 }));
      started();
      return new Promise<Response>(resolve => { respond = resolve; });
    });
    const refresh = service.getFreshIdToken().catch(() => 'expired');
    await pending;
    const logout = service.logout();
    respond(new Response(JSON.stringify({ accessToken: 'stale', expiresIn: 900,
      user: { id: 'dentist', role: 'dentist', clinicId: null, email: 'dentist@example.com' } })));
    await Promise.all([refresh, logout]);
    expect(service.currentUser()).toBeNull();
  });
});

describe('Android patient phone capability', () => {
  const header = 'X-MDP-Phone-Login';
  const phone = '+919000000000';
  const request = new AbortController().signal;
  beforeEach(() => { TestBed.configureTestingModule({}); });
  afterEach(() => { document.documentElement.removeAttribute('data-mdp-android'); });

  for (const [android, version] of [[false,'patient-in-v1'],[false,'patient-in-v2'],[true,'patient-in-v3'],[true,'']] as const) {
    it(`keeps phone requests disabled for android=${  android  } and version=${  version}`, async () => {
      document.documentElement.toggleAttribute('data-mdp-android', android);
      const fetchSpy = spyOn(globalThis,'fetch').and.resolveTo(new Response('{}',{status:401,headers:{[header]:version}}));
      const auth = TestBed.inject(AuthFacade);
      await auth.authReady;
      expect(auth.phoneLoginEnabled()).toBeFalse();
      await expectAsync(auth.patientPhoneRequest('start',phone,request)).toBeRejected();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
  }

  for (const [android, login, registration] of [[false,true,true],[true,false,true],[true,true,false]] as const) {
    it(`requires both patient capabilities on Android (${android},${login},${registration})`, async () => {
      document.documentElement.toggleAttribute('data-mdp-android',android);
      const fetchSpy = spyOn(globalThis,'fetch').and.resolveTo(new Response('{}',{status:401,headers:{
        [header]:login ? 'patient-in-v1' : '', 'X-MDP-Phone-Registration':registration ? 'patient-v1' : 'patient-v2'
      }}));
      const auth = TestBed.inject(AuthFacade);
      await auth.authReady;
      expect(auth.phoneRegistrationEnabled()).toBeFalse();
      await expectAsync(auth.patientPhoneRequest('start',phone,request,'','','patient-v1')).toBeRejected();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
  }

  it('never applies a session from registration verification', async () => {
    document.documentElement.setAttribute('data-mdp-android','true');
    const fetchSpy = spyOn(globalThis,'fetch').and.resolveTo(new Response('{}',{status:401,headers:{
      [header]:'patient-in-v1', 'X-MDP-Phone-Registration':'patient-v1'
    }}));
    const auth = TestBed.inject(AuthFacade);
    await auth.authReady;
    expect(auth.phoneRegistrationEnabled()).toBeTrue();
    fetchSpy.and.resolveTo(new Response(JSON.stringify({user:{id:'fixture',role:'patient'},accessToken:'fixture',expiresIn:600})));
    await expectAsync(auth.patientPhoneRequest('verify',phone,request,'fixture','123456','patient-v1')).toBeRejected();
    fetchSpy.and.resolveTo(new Response(null,{status:204}));
    expect(await auth.patientPhoneRequest('verify',phone,request,'fixture','123456','patient-v1')).toBeNull();
    expect(auth.currentUser()).toBeNull();
  });

  it('rejects malformed challenges and verification after a session change', async () => {
    document.documentElement.setAttribute('data-mdp-android','true');
    const fetchSpy = spyOn(globalThis,'fetch').and.resolveTo(new Response('{}',{status:401,headers:{[header]:'patient-in-v1'}}));
    const auth = TestBed.inject(AuthFacade);
    await auth.authReady;
    expect(auth.phoneLoginEnabled()).toBeTrue();
    fetchSpy.and.resolveTo(new Response('{"challengeId":"bad","resendAfterSeconds":0,"expiresInSeconds":900}',{status:202}));
    await expectAsync(auth.patientPhoneRequest('start',phone,request)).toBeRejected();
    fetchSpy.and.callFake(async () => {
      auth.currentUser.set({uid:'second'} as PlatformUser);
      return new Response(JSON.stringify({user:{role:'patient',id:'first'},expiresIn:120,accessToken:'fixture'}));
    });
    await expectAsync(auth.patientPhoneRequest('verify',phone,request,'fixture','123456')).toBeRejected();
    expect(auth.currentUser()?.uid).toBe('second');
  });
});
