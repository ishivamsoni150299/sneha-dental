import type { MarketplaceClinic } from './marketplace.service';
import { MarketplaceService } from './marketplace.service';

function clinic(overrides: Partial<MarketplaceClinic> = {}): MarketplaceClinic {
  return {
    id: 'clinic-1',
    clinicId: 'clinic-1',
    name: 'Smile Care',
    doctorName: 'Dr. Asha Verma',
    doctorBio: [],
    patientCount: '500+',
    rating: '',
    phone: '+91 90000 00000',
    phoneE164: '919000000000',
    whatsappNumber: '919000000000',
    addressLine1: 'Sector 18',
    addressLine2: '',
    city: 'Noida',
    mapEmbedUrl: '',
    mapDirectionsUrl: '',
    active: true,
    marketplaceStatus: 'verified',
    marketplaceSlug: 'smile-care-noida',
    marketplaceProfile: {
      region: 'delhi-ncr',
      locality: 'Sector 18, Noida',
      serviceIds: ['root-canal'],
      languages: ['Hindi', 'English'],
      paymentMethods: ['upi'],
      acceptingNewPatients: true,
    },
    subscriptionPlan: 'trial',
    subscriptionStatus: 'trial',
    domain: 'smilecare.example',
    hostedDomain: 'smilecare.mydentalplatform.com',
    theme: 'blue',
    bookingRefPrefix: 'SC',
    social: {},
    hours: [],
    services: [],
    plans: [],
    testimonials: [],
    ...overrides,
  };
}

describe('MarketplaceService public URLs', () => {
  const service = new MarketplaceService();

  it('includes clinics beyond the first 50 in nationwide searches', async () => {
    const fetch = spyOn(window, 'fetch').and.returnValues(
      Promise.resolve(Response.json(Array.from({ length: 50 }, (_, id) => ({ id: String(id) })))),
      Promise.resolve(Response.json([{ id: 'last', city: 'Kochi' }])),
    );
    const results = await service.getVerifiedClinics('india');
    expect(results.dentists[50].city).toBe('Kochi');
    expect(fetch.calls.mostRecent().args[0]).toContain('offset=50');
  });

  it('stops when a later clinic page repeats instead of fetching it indefinitely', async () => {
    const page = (start: number) => Response.json(Array.from({ length: 50 }, (_, i) => ({ id: String(start + i) })));
    const fetch = spyOn(window, 'fetch').and.returnValues(
      Promise.resolve(page(0)), Promise.resolve(page(50)), Promise.resolve(page(50)),
    );
    await expectAsync(service.getVerifiedClinics('india')).toBeRejectedWithError('Could not load the next page of dentists.');
    expect(fetch.calls.count()).toBe(3);
  });

  it('uses the independent practice fee and schedule without inventing hours', async () => {
    spyOn(window, 'fetch').and.resolveTo(new Response(JSON.stringify({
      id: 'sneha', slug: 'sneha', fullName: 'Sneha Soni', services: [],
      verification: { registrationVerified: true, registrationCouncil: 'Test council' },
      practiceLocations: [{ city: 'Noida', locality: 'Sector 53', addressLine1: 'Noida', consultationFee: 200, acceptingNewPatients: true, schedule: {} }],
    })));
    const profile = await service.getVerifiedProviderBySlug('sneha');
    expect(profile?.marketplaceProfile?.videoConsultationFee).toBe(200);
    expect(profile?.registrationCouncil).toBe('Test council');
    expect(profile?.providerSchedule).toEqual({});
    expect(profile?.hours).toEqual([]);
    expect(profile?.city).toBe('Noida');
  });

  it('uses the hosted site for Free clinics even when a custom domain value exists', () => {
    expect(service.clinicWebsiteUrl(clinic())).toBe('https://smilecare.mydentalplatform.com');
  });

  it('preserves an affiliated dentist and every practice instead of substituting the booking clinic', async () => {
    const locations = [
      { id: 'pune', name: 'Pune Practice', clinicSlug: 'smile-care-noida', city: 'Pune', consultationFee: 500, acceptingNewPatients: true },
      { id: 'mumbai', name: 'Mumbai Practice', clinicSlug: 'mumbai-clinic', city: 'Mumbai', consultationFee: 700, acceptingNewPatients: false },
    ];
    spyOn(window, 'fetch').and.callFake(async input => new Response(JSON.stringify(
      String(input).includes('/api/v1/providers/')
        ? { id: 'person-id', slug: 'asha-verma', fullName: 'Dr Asha Verma', isIndependent: false, bookingSlug: 'smile-care-noida', practiceLocations: locations, services: ['root-canal'] }
        : clinic(),
    )));
    const profile = await service.getVerifiedProviderBySlug('asha-verma');
    expect(profile?.id).toBe('person-id'); expect(profile?.name).toBe('Dr Asha Verma');
    expect(profile?.marketplaceSlug).toBe('asha-verma'); expect(profile?.bookingSlug).toBe('smile-care-noida');
    expect(profile?.profileEntity).toBe('dentist'); expect(profile?.practiceLocations?.length).toBe(2);
    expect(profile?.marketplaceProfile?.consultationFee).toBe(500);
    expect(profile?.marketplaceProfile?.videoConsultationFee).toBeUndefined();
  });

  it('uses only the booking clinic video fee for affiliated dentists, including zero', async () => {
    const provider = { id: 'person', slug: 'example', fullName: 'Example', isIndependent: false,
      bookingSlug: 'second', practiceLocations: [{ clinicSlug: 'second', consultationFee: 500 }, { clinicSlug: 'other', consultationFee: 700 }] };
    const fetch = spyOn(window, 'fetch');
    for (const fee of [350, 0]) {
      const booking = clinic();
      booking.marketplaceProfile!.videoConsultationFee = fee;
      booking.marketplaceProfile!.videoConsultationEnabled = true;
      fetch.and.returnValues(Promise.resolve(Response.json(provider)), Promise.resolve(Response.json(booking)));
      const result = await service.getVerifiedProviderBySlug('example');
      expect(fetch.calls.mostRecent().args[0]).toBe('/api/marketplace/clinics/second');
      expect(result?.marketplaceProfile?.videoConsultationFee).toBe(fee);
      expect(result?.marketplaceProfile?.consultationFee).toBe(500);
    }
  });

  it('does not use a provider fallback for the strict clinic namespace', async () => {
    const fetch = spyOn(window, 'fetch').and.resolveTo(new Response('', { status: 404 }));
    expect(await service.getVerifiedClinicBySlug('unpublished', false)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('uses the custom domain only for an active paid entitlement', () => {
    const basicClinic = clinic({ subscriptionPlan: 'starter', subscriptionStatus: 'active' });
    const expiredClinic = clinic({ subscriptionPlan: 'starter', subscriptionStatus: 'expired' });

    expect(service.clinicWebsiteUrl(basicClinic)).toBe('https://smilecare.example');
    expect(service.clinicWebsiteUrl(expiredClinic)).toBe('https://smilecare.mydentalplatform.com');
  });

  it('prefers a real listing image and resolves canonical service labels', () => {
    const listedClinic = clinic({
      marketplaceProfile: {
        ...clinic().marketplaceProfile!,
        listingImageUrl: 'https://images.example/clinic.jpg',
      },
    });

    expect(service.listingImage(listedClinic)).toBe('https://images.example/clinic.jpg');
    expect(service.hasListingPhoto(listedClinic)).toBeTrue();
    expect(service.serviceLabel('root-canal')).toBe('Root Canal Treatment');
  });
});
