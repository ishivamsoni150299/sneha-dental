import { TestBed } from '@angular/core/testing';
import { AuthFacade } from './auth-facade.service';
import { AuthenticatedApiService } from './authenticated-api.service';

describe('AuthenticatedApiService', () => {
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
