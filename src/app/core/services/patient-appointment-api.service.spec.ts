import { TestBed } from '@angular/core/testing';
import { PatientAppointmentApiService } from './patient-appointment-api.service';
import { PatientAuthService } from './patient-auth.service';
import { AuthenticatedApiService } from './authenticated-api.service';

describe('PatientAppointmentApiService', () => {
  let fetchSpy: jasmine.Spy;
  const patientAuth = {
    user: () => ({ phoneNumber: '+919876543210' }),
  };

  beforeEach(() => {
    localStorage.clear();
    fetchSpy = jasmine.createSpy('authenticated fetch');
    TestBed.configureTestingModule({ providers: [
      { provide: PatientAuthService, useValue: patientAuth },
      { provide: AuthenticatedApiService, useValue: { fetch: fetchSpy } },
    ] });
  });

  it('requests a one-time challenge for a guest booking', async () => {
    fetchSpy.and.resolveTo(jsonResponse({
      challengeId: 'challenge-1',
    }));
    const service = TestBed.inject(PatientAppointmentApiService);

    await service.requestClaim('SC-ABCDEFGH');

    expect(fetchSpy).toHaveBeenCalledWith('/api/patient/account/claim/request', jasmine.objectContaining({
      method: 'POST',
      body: JSON.stringify({ bookingRef: 'SC-ABCDEFGH' }),
    }));
  });

  it('sends the matching phone when cancelling', async () => {
    fetchSpy.and.returnValues(
      Promise.resolve(jsonResponse({
        id: 'appointment-1', bookingRef: 'SC-ABCDEFGH', clinicId: 'clinic-1', status: 'pending',
      })),
      Promise.resolve(new Response(null, { status: 204 })),
    );
    const service = TestBed.inject(PatientAppointmentApiService);
    await service.completeClaim('challenge-1', '12345678');
    expect(localStorage.getItem('patient-booking-references')).toBeNull();

    await expectAsync(service.cancel('appointment-1')).toBeResolved();
    expect(fetchSpy).toHaveBeenCalledWith('/api/patient/account/appointments/appointment-1/cancel', jasmine.objectContaining({
      body: JSON.stringify({ phone: '+919876543210' }),
    }));
  });

  it('submits a review using the authenticated account', async () => {
    fetchSpy.and.resolveTo(jsonResponse({ id: 'review-1', rating: 5 }));
    const service = TestBed.inject(PatientAppointmentApiService);

    await service.submitReview('appointment-1', 5, 'Kind and clear care.', true);

    expect(fetchSpy).toHaveBeenCalledWith('/api/public/appointments/appointment-1/review', jasmine.objectContaining({
      body: JSON.stringify({
        rating: 5, text: 'Kind and clear care.', anonymous: true,
      }),
    }));
  });
});

function jsonResponse(body: object): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
