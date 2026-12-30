import { TestBed } from '@angular/core/testing';
import { AuthFacade } from './auth-facade.service';
import { AuthenticatedApiService } from './authenticated-api.service';

describe('AuthenticatedApiService', () => {
  it('drops a late successful patient response after logout even for the same returning account', async () => {
    const auth = {
      sessionVersion: 1, role: () => 'patient', currentUser: () => ({uid:'first'}),
      getFreshIdToken: async () => 'fixture',
    };
    TestBed.configureTestingModule({ providers: [{ provide: AuthFacade, useValue: auth }] });
    spyOn(globalThis, 'fetch').and.callFake(async () => {
      auth.sessionVersion++;
      return new Response('{}');
    });
    await expectAsync(TestBed.inject(AuthenticatedApiService).fetch('/api/patient/account/session'))
      .toBeRejectedWith(jasmine.objectContaining({code:'auth/session-expired'}));
  });

  it('does not replay a patient request when refresh switches accounts', async () => {
    let uid = 'original';
    const auth = {
      role: () => 'patient',
      currentUser: () => ({ uid }),
      getFreshIdToken: async (refresh: boolean) => {
        if (refresh) uid = 'another';
        return 'fixture';
      },
    };
    TestBed.configureTestingModule({ providers: [{ provide: AuthFacade, useValue: auth }] });
    const send = spyOn(globalThis, 'fetch').and.resolveTo(new Response(null, { status: 401 }));
    const api = TestBed.inject(AuthenticatedApiService);
    await expectAsync(api.fetch('/api/public/appointments', { method: 'POST' }, uid))
      .toBeRejectedWith(jasmine.objectContaining({ code: 'auth/session-expired' }));
    expect(send).toHaveBeenCalledTimes(1);
  });
});
