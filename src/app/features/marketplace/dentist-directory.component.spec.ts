import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { DentistDirectoryComponent } from './dentist-directory.component';
import { MarketplaceService, type MarketplaceClinic, type MarketplaceProvider } from '../../core/services/marketplace.service';
import { formatDateInTimeZone } from '../../core/utils/date-input';

function createMockClinic(overrides: Partial<MarketplaceClinic> = {}): MarketplaceClinic {
  return {
    id: 'clinic-noida-1',
    clinicId: 'clinic-noida-1',
    name: 'Smile Perfect Dental',
    doctorName: 'Dr. Neha Gupta',
    doctorQualification: 'BDS, MDS - Endodontics',
    doctorBio: [],
    patientCount: '1200+',
    rating: '4.9',
    phone: '+91 98765 43210',
    phoneE164: '919876543210',
    whatsappNumber: '919876543210',
    addressLine1: 'Sector 18 Market',
    addressLine2: '',
    city: 'Noida',
    mapEmbedUrl: '',
    mapDirectionsUrl: 'https://maps.example/smile-perfect',
    active: true,
    marketplaceStatus: 'verified',
    marketplaceSlug: 'smile-perfect-noida',
    marketplaceVerifiedDoctorIds: ['doc-1'],
    marketplaceProfile: {
      region: 'delhi-ncr',
      locality: 'Sector 18, Noida',
      serviceIds: ['root-canal', 'dental-implants', 'cleaning-scaling', 'teeth-whitening'],
      languages: ['Hindi', 'English'],
      consultationFee: 500,
      experienceYears: 12,
      gender: 'female',
      paymentMethods: ['cash', 'upi', 'card'],
      acceptingNewPatients: true,
      listingImageUrl: 'https://images.example/clinic1.jpg',
      latitude: 28.57,
      longitude: 77.32,
    },
    subscriptionPlan: 'pro',
    subscriptionStatus: 'active',
    hostedDomain: 'smileperfect.mydentalplatform.com',
    theme: 'blue',
    bookingRefPrefix: 'SP',
    social: {},
    hours: [{ days: 'Monday - Saturday', time: '10:00 AM - 8:00 PM' }],
    services: [],
    plans: [],
    testimonials: [],
    ...overrides,
  };
}

function createDelhiClinic(): MarketplaceClinic {
  return createMockClinic({
    id: 'clinic-delhi-1',
    clinicId: 'clinic-delhi-1',
    name: 'Apex Dental Care',
    doctorName: 'Dr. Rajesh Khanna',
    doctorQualification: 'BDS, MDS - Orthodontics',
    city: 'Delhi',
    marketplaceSlug: 'apex-dental-delhi',
    marketplaceProfile: {
      region: 'delhi-ncr',
      locality: 'South Extension, Delhi',
      serviceIds: ['braces-orthodontics', 'clear-aligners', 'emergency-dental-care'],
      languages: ['Hindi', 'English', 'Punjabi'],
      consultationFee: 800,
      experienceYears: 16,
      gender: 'male',
      paymentMethods: ['cash', 'upi', 'card'],
      acceptingNewPatients: true,
      listingImageUrl: null,
      latitude: 28.57,
      longitude: 77.22,
    },
  });
}

describe('DentistDirectoryComponent', () => {
  let marketplaceSpy: jasmine.SpyObj<MarketplaceService>;
  const provider: MarketplaceProvider = {
    id: 'provider-1', slug: 'test-dentist', fullName: 'Dr Test Dentist', qualification: 'BDS',
    speciality: 'General Dentistry', experienceYears: 2, languages: ['Hindi'],
    locationId: 'location-1', locationName: 'Noida', locality: 'Sector 75', city: 'Noida',
    consultationFee: 500, acceptingNewPatients: true, isIndependent: true, eligibleForVideo: true,
  };

  beforeEach(() => {
    marketplaceSpy = jasmine.createSpyObj<MarketplaceService>('MarketplaceService', [
      'getVerifiedClinics',
      'getVerifiedProviders',
      'getPublishedReviews',
      'getAvailability',
      'serviceLabel',
      'listingImage',
      'hasListingPhoto',
      'clinicWebsiteUrl',
    ]);

    marketplaceSpy.getVerifiedProviders.and.resolveTo([]);
    marketplaceSpy.getVerifiedClinics.and.resolveTo({
      dentists: [createMockClinic(), createDelhiClinic()],
      totalCount: 2,
      limit: 50,
      offset: 0,
    });
    marketplaceSpy.getPublishedReviews.and.resolveTo([
      {
        id: 'rev-1',
        clinicId: 'clinic-noida-1',
        rating: 5,
        text: 'Very gentle root canal treatment.',
        patientAlias: 'Ankit M.',
        publishedAt: '2026-08-01T10:00:00Z',
        clinicResponse: 'Thank you Ankit!',
        clinicRespondedAt: '2026-08-02T10:00:00Z',
      },
    ]);
    marketplaceSpy.getAvailability.and.resolveTo({
      dentistSlug: 'smile-perfect-noida',
      timezone: 'Asia/Kolkata',
      days: [
        {
          date: '2026-09-06',
          slots: [
            {
              doctorId: 'doc-1',
              doctorName: 'Dr. Neha Gupta',
              time: '11:00 AM',
              startsAt: '2026-09-06T11:00:00+05:30',
            },
            {
              doctorId: 'doc-1',
              doctorName: 'Dr. Neha Gupta',
              time: '02:30 PM',
              startsAt: '2026-09-06T14:30:00+05:30',
            },
          ],
        },
      ],
    });
    marketplaceSpy.serviceLabel.and.callFake((id: string) => {
      const map: Record<string, string> = {
        'root-canal': 'Root Canal Treatment',
        'dental-implants': 'Dental Implants',
        'cleaning-scaling': 'Cleaning & Scaling',
        'teeth-whitening': 'Teeth Whitening',
        'braces-orthodontics': 'Braces & Orthodontics',
        'clear-aligners': 'Clear Aligners',
        'emergency-dental-care': 'Emergency Dental Care',
      };
      return map[id] || id;
    });
    marketplaceSpy.listingImage.and.returnValue('https://images.example/clinic1.jpg');
    marketplaceSpy.hasListingPhoto.and.callFake((c: MarketplaceClinic) => Boolean(c.marketplaceProfile?.listingImageUrl));
  });

  afterEach(() => TestBed.resetTestingModule());

  async function setupComponent(initialData: Record<string, unknown> = {}) {
    await TestBed.configureTestingModule({
      imports: [DentistDirectoryComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { data: initialData } },
        },
        { provide: MarketplaceService, useValue: marketplaceSpy },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(DentistDirectoryComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance };
  }

  it('cycles highlights in both directions and pauses after manual selection', async () => {
    const { fixture, component } = await setupComponent();
    component.selectPromotion(-1);
    fixture.detectChanges();
    expect(component.activePromotion().id).toBe('planning');
    expect(component.promotionsPaused()).toBeTrue();
    expect(fixture.nativeElement.querySelectorAll('.promotion-campaign:not([hidden])').length).toBe(1);
    component.selectPromotion(component.promotionIndex() + 1);
    expect(component.activePromotion().id).toBe('preventive');
  });
  it('restores filters after leaving the directory without retaining precise location', async () => {
    const { fixture, component } = await setupComponent();
    component.searchTerm.set('cleaning'); component.locality.set('Noida'); component.maxFee.set(500);
    component.language.set('Hindi'); component.sortBy.set('distance');
    component.userCoordinates.set({ latitude: 28.5, longitude: 77.3 });
    fixture.destroy();
    const returned = TestBed.createComponent(DentistDirectoryComponent);
    returned.detectChanges(); await returned.whenStable();
    expect(returned.componentInstance.searchTerm()).toBe('cleaning');
    expect(returned.componentInstance.locality()).toBe('Noida');
    expect(returned.componentInstance.maxFee()).toBe(500);
    expect(returned.componentInstance.language()).toBe('Hindi');
    expect(returned.componentInstance.userCoordinates()).toBeNull();
    expect(returned.componentInstance.sortBy()).toBe('recommended');
    returned.componentInstance.clearFilters(); returned.destroy();
    const reset = TestBed.createComponent(DentistDirectoryComponent);
    reset.detectChanges(); await reset.whenStable();
    expect(reset.componentInstance.searchTerm()).toBe('');
    expect(reset.componentInstance.maxFee()).toBeNull();
  });
  it('keeps a saved search separate from another city landing page', async () => {
    const { fixture, component } = await setupComponent({ initialLocation: 'Noida' });
    component.locality.set('Gurugram'); component.searchTerm.set('cleaning'); fixture.destroy();
    TestBed.inject(ActivatedRoute).snapshot.data['initialLocation'] = 'Delhi';
    const otherCity = TestBed.createComponent(DentistDirectoryComponent);
    otherCity.detectChanges(); await otherCity.whenStable();
    expect(otherCity.componentInstance.locality()).toBe('Delhi');
    expect(otherCity.componentInstance.searchTerm()).toBe('');
  });

  it('offers the next bookable day directly without calling it available today', async () => {
    const tomorrow = formatDateInTimeZone(new Date(Date.now() + 86400000));
    marketplaceSpy.getAvailability.and.resolveTo({ dentistSlug: 'smile-perfect-noida', timezone: 'Asia/Kolkata', days: [
      { date: formatDateInTimeZone(), slots: [] },
      { date: tomorrow, slots: [{ doctorId: 'doc-1', doctorName: 'Dr. Neha Gupta', time: '10:00', startsAt: `${tomorrow}T10:00:00+05:30` }] },
    ] });
    const { component, fixture } = await setupComponent();
    expect(component.slotsFor('clinic-noida-1')).toEqual([]);
    expect(component.upcomingSlotsFor('clinic-noida-1').length).toBe(1);
    expect(fixture.nativeElement.querySelector('.availability-title').textContent).toContain('Tomorrow');
    const link = fixture.nativeElement.querySelector('.slot-options a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toContain('doctorId=doc-1');
    expect(link.getAttribute('href')).toContain('startsAt=');
    component.availableTodayOnly.set(true);
    expect(component.filteredClinics().length).toBe(0);
  });

  it('does not rotate while paused, hovered or keyboard focused', async () => {
    const { component } = await setupComponent();
    component.promotionsPaused.set(false);
    component.promotionHovered.set(true);
    component.rotatePromotion();
    expect(component.promotionIndex()).toBe(0);
    component.promotionHovered.set(false);
    component.promotionFocused.set(true);
    component.rotatePromotion();
    expect(component.promotionIndex()).toBe(0);
    component.promotionFocused.set(false);
    component.rotatePromotion();
    expect(component.promotionIndex()).toBe(1);
    component.promotionsPaused.set(true);
    component.rotatePromotion();
    expect(component.promotionIndex()).toBe(1);
  });

  it('opens the existing treatment search while retaining the selected location', async () => {
    const { component } = await setupComponent({ initialLocation: 'Noida' });
    spyOn(component, 'findDentists');
    component.openPromotion();
    expect(component.serviceId()).toBe('cleaning-scaling');
    expect(component.locality()).toBe('Noida');
    expect(component.findDentists).toHaveBeenCalledTimes(1);
  });

  it('moves keyboard focus to the existing guide from the planning highlight', async () => {
    const { fixture, component } = await setupComponent();
    component.selectPromotion(2);
    fixture.detectChanges();
    const guide = fixture.nativeElement.querySelector('#cost-guide-heading') as HTMLElement;
    const scroll = spyOn(guide, 'scrollIntoView');
    component.openPromotion();
    expect(scroll).toHaveBeenCalled();
    expect(document.activeElement).toBe(guide);
  });

  it('keeps promotions out of the urgent-care guidance journey', async () => {
    const { fixture, component } = await setupComponent({ initialServiceId: 'emergency-dental-care' });
    const note = fixture.nativeElement.querySelector('[aria-labelledby="emergency-guidance-heading"]') as HTMLElement;
    expect(note.compareDocumentPosition(fixture.nativeElement.querySelector('form[role="search"]')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.discovery-promotions')).toBeNull();
    component.promotionsPaused.set(false);
    component.rotatePromotion();
    expect(component.promotionIndex()).toBe(0);
  });

  it('does not put a removed route treatment back into a request for help', async () => {
    marketplaceSpy.getVerifiedClinics.and.resolveTo({ dentists: [], totalCount: 0, limit: 50, offset: 0 });
    marketplaceSpy.getVerifiedProviders.and.resolveTo([]);
    const { fixture, component } = await setupComponent({ initialServiceId: 'root-canal' });
    const problem = fixture.nativeElement.querySelector('app-request-dentist textarea') as HTMLTextAreaElement;
    expect(problem.value).toBeTruthy();
    component.removeFilter('service');
    fixture.detectChanges();
    expect(problem.value).toBe('');
    expect(component.currentBreadcrumbTreatment()).toBeTruthy();
  });

  it('makes assistance primary when the whole directory is empty, without offering a redundant reset', async () => {
    marketplaceSpy.getVerifiedClinics.and.resolveTo({ dentists: [], totalCount: 0, limit: 50, offset: 0 });
    marketplaceSpy.getVerifiedProviders.and.resolveTo([]);
    const { fixture } = await setupComponent();
    expect(fixture.nativeElement.querySelector('.care-request summary.request-primary').textContent).toContain('Request help');
    expect(fixture.nativeElement.querySelector('.empty-actions button')).toBeNull();
  });

  it('keeps video selected when widening a filtered search and restores matching listings', async () => {
    marketplaceSpy.getVerifiedProviders.and.resolveTo([provider]);
    const { fixture, component } = await setupComponent();
    component.chooseVideo();
    component.searchTerm.set('nonexistent');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Join from My appointments');
    fixture.nativeElement.querySelector('.empty-actions button').click();
    fixture.detectChanges();
    expect(component.videoOnly()).toBeTrue();
    expect(component.filteredProviders()).toEqual([provider]);
    expect(fixture.nativeElement.textContent).toContain('Join from My appointments');
  });

  it('offers clinic visits without silently changing the search when video is unavailable', async () => {
    marketplaceSpy.getVerifiedProviders.and.resolveTo([]);
    const { fixture, component } = await setupComponent();
    component.chooseVideo();
    component.locality.set('Noida');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Explore in-clinic visits');
    fixture.nativeElement.querySelector('.empty-actions button').click();
    expect(component.videoOnly()).toBeFalse();
    expect(component.locality()).toBe('Noida');
    expect(component.resultCount()).toBeGreaterThan(0);
  });

  it('cleans up highlight rotation when the directory is destroyed', async () => {
    const { fixture } = await setupComponent();
    const clearTimer = spyOn(window, 'clearInterval').and.callThrough();
    fixture.destroy();
    expect(clearTimer).toHaveBeenCalled();
  });

  it('selects the route location after options render', async () => {
    const { fixture } = await setupComponent({ initialLocation: 'Noida' });
    expect(fixture.nativeElement.querySelector('#dentist-locality').value).toBe('Noida');
  });

  it('keeps a nested locality selectable without inventing a breadcrumb route', async () => {
    marketplaceSpy.getVerifiedClinics.and.resolveTo({ dentists: [], totalCount: 0, limit: 50, offset: 0 });
    const { fixture } = await setupComponent({ initialLocation: 'Sector 75' });
    expect(fixture.nativeElement.querySelector('#dentist-locality').value).toBe('Sector 75');
    expect(fixture.nativeElement.querySelector('a[href="/dentists/sector-75"]')).toBeNull();
  });

  it('keeps video search and filters visible and shows sorting for multiple results or an active sort', async () => {
    marketplaceSpy.getVerifiedClinics.and.resolveTo({ dentists: [], totalCount: 0, limit: 50, offset: 0 });
    marketplaceSpy.getVerifiedProviders.and.resolveTo([provider]);
    const { fixture, component } = await setupComponent();
    component.chooseVideo();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.video-search #dentist-locality')).toBeTruthy();
    expect(root.querySelector('.video-search #dentist-search')).toBeTruthy();
    expect(root.querySelector('.video-results [aria-controls="advanced-filters"]')).toBeTruthy();
    expect(root.querySelector('.result-sort')).toBeNull();
    component.providers.set([provider, { ...provider, id: 'second', fullName: 'Another dentist', consultationFee: 700 }]);
    fixture.detectChanges();
    const sort = root.querySelector('.result-sort select') as HTMLSelectElement;
    sort.value = 'fee';
    sort.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(component.filteredProviders()[0].id).toBe(provider.id);
    component.searchTerm.set('Another');
    fixture.detectChanges();
    expect(component.resultCount()).toBe(1);
    expect(root.querySelector('.result-sort select')).toBe(sort);
    expect(sort.value).toBe('fee');
  });

  it('shows an approved independent dentist even when no clinics are published', async () => {
    marketplaceSpy.getVerifiedClinics.and.resolveTo({ dentists: [], totalCount: 0, limit: 50, offset: 0 });
    marketplaceSpy.getVerifiedProviders.and.resolveTo([{
      id: 'provider-1', slug: 'sneha-soni', fullName: 'Sneha Soni', qualification: 'BDS',
      speciality: 'Endodontics', experienceYears: 2, languages: ['Hindi'],
      locationId: 'location-1', locationName: 'Noida', locality: 'Kanchanjunga', city: 'Noida',
      consultationFee: 200, acceptingNewPatients: true, serviceIds: ['root-canal'],
      isIndependent: true, eligibleForVideo: true,
    }]);
    const { fixture, component } = await setupComponent();
    component.videoOnly.set(true);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Sneha Soni');
    expect(fixture.nativeElement.querySelector('a[href="/dentist/sneha-soni"]')).not.toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('We’re verifying the first dentists.');
    expect(component.resultCount()).toBe(1);
    component.locality.set('Delhi');
    expect(component.resultCount()).toBe(0);
    component.locality.set('Noida');
    component.serviceId.set('root-canal');
    expect(component.resultCount()).toBe(1);
    component.discoveryType.set('clinics');
    expect(component.resultCount()).toBe(0);
  });

  it('submits the labelled search and moves focus to the matching results', async () => {
    const { fixture, component } = await setupComponent();
    const input = fixture.nativeElement.querySelector('#dentist-search') as HTMLInputElement;
    input.value = 'Neha';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const submit = fixture.nativeElement.querySelector('.directory-search [type="submit"]') as HTMLButtonElement;
    submit.click();
    expect(component.filteredClinics().map(clinic => clinic.id)).toEqual(['clinic-noida-1']);
    expect(document.activeElement?.id).toBe('marketplace-results');
    expect((fixture.nativeElement.querySelector('.directory-extras') as HTMLDetailsElement).open).toBeFalse();
  });

  it('widens an empty search without losing the treatment and returns focus to results', async () => {
    const { fixture, component } = await setupComponent();
    component.locality.set('Gurugram');
    component.searchTerm.set('Neha');
    fixture.detectChanges();
    const widen = fixture.nativeElement.querySelector('.empty-actions button') as HTMLButtonElement;
    expect(widen.textContent).toContain('Search all India');
    widen.click();
    fixture.detectChanges();
    expect(component.locality()).toBe('');
    expect(component.searchTerm()).toBe('Neha');
    expect(component.resultCount()).toBe(1);
    expect(document.activeElement?.id).toBe('marketplace-results');
  });

  it('offers video discovery instead of a reset loop when only video dentists are listed', async () => {
    marketplaceSpy.getVerifiedClinics.and.resolveTo({ dentists: [], totalCount: 0, limit: 50, offset: 0 });
    marketplaceSpy.getVerifiedProviders.and.resolveTo([provider]);
    const { fixture, component } = await setupComponent();
    expect(fixture.nativeElement.textContent).toContain('No in-clinic dentists listed yet.');
    (fixture.nativeElement.querySelector('.empty-actions button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(component.videoOnly()).toBeTrue();
    expect(component.resultCount()).toBe(1);
    expect(fixture.nativeElement.querySelector('.active-filters')).toBeNull();
    expect(fixture.nativeElement.querySelector('.filter-count')).toBeNull();
    component.videoOnly.set(false);
    component.locality.set('Delhi');
    expect(component.canSuggestVideo()).toBeFalse();
    component.clearFilters();
    component.providers.set([{ ...provider, eligibleForVideo: false }]);
    expect(component.canSuggestVideo()).toBeFalse();
  });

  it('keeps provider time links accessible and preserves the selected booking context', async () => {
    marketplaceSpy.getVerifiedProviders.and.resolveTo([{ ...provider, bookingSlug: 'provider-booking', bookingDoctorId: 'provider-doctor' }]);
    const { fixture, component } = await setupComponent();
    component.chooseVideo();
    component.locality.set('Noida');
    fixture.detectChanges();
    const card = fixture.nativeElement.querySelector('.dentist-list > .dentist-row') as HTMLElement;
    expect(card.querySelectorAll('.ui-btn-primary').length).toBe(1);
    expect(card.querySelector('.video-identity')?.getAttribute('href')).toBe(`/dentist/${provider.slug}`);
    const link = card.querySelector('.slot-options a') as HTMLAnchorElement;
    const url = new URL(link.href);
    expect(url.pathname).toBe('/dentists/provider-booking/book');
    expect(url.searchParams.get('mode')).toBe('video');
    expect(url.searchParams.get('location')).toBe('Noida');
    expect(url.searchParams.get('doctorId')).toBe('doc-1');
    expect(url.searchParams.get('startsAt')).toBe('2026-09-06T11:00:00+05:30');
    expect(link.getAttribute('aria-label')).toContain(provider.fullName);
    expect(link.getAttribute('aria-label')).toContain('IST');
    const moreTimes = card.querySelector('.more-times') as HTMLAnchorElement;
    expect(new URL(moreTimes.href).searchParams.get('doctorId')).toBe('provider-doctor');
    expect((card.querySelector('.listing-details') as HTMLDetailsElement).open).toBeFalse();
  });

  it('shows provider availability failures and non-bookable intake without misleading time actions', async () => {
    marketplaceSpy.getVerifiedProviders.and.resolveTo([provider]);
    const { fixture, component } = await setupComponent();
    component.chooseVideo();
    component.availabilityErrors.set({ [provider.id]: true });
    fixture.detectChanges();
    const card = fixture.nativeElement.querySelector('.dentist-list > .dentist-row') as HTMLElement;
    expect(card.querySelector('[role="status"]')?.textContent).toContain('Times could not be loaded');
    expect(card.querySelector('.slot-options')).toBeNull();
    expect(card.querySelector('.more-times')?.textContent).toContain('Check availability');
    component.availabilityErrors.set({});
    component.upcomingAvailability.set({});
    fixture.detectChanges();
    expect(card.querySelector('.booking-panel')?.textContent).toContain('Choose a time on the booking page.');
    component.providers.set([{ ...provider, acceptingNewPatients: false }]);
    fixture.detectChanges();
    expect(card.querySelector('.booking-panel')?.textContent).toContain('Not accepting new patients');
    expect(card.querySelector('a[href*="/book"]')).toBeNull();
  });

  it('renders verified clinics with doctor details, consultation fees, and trust badges', async () => {
    const { fixture } = await setupComponent();
    const text = fixture.nativeElement.textContent as string;

    expect(marketplaceSpy.getVerifiedClinics).toHaveBeenCalledWith('india');
    expect(text).toContain('Smile Perfect Dental');
    expect(text).toContain('Dr. Neha Gupta');
    expect(text).toContain('Apex Dental Care');
    expect(text).toContain('Dr. Rajesh Khanna');
    expect(text).toContain('₹500');
    expect(text).toContain('₹800');
    expect(text).toContain('Council registration checks');
    expect(text).toContain('Available Today');
  });

  it('filters clinics by search term matching doctor name or treatment', async () => {
    const { fixture, component } = await setupComponent();

    component.searchTerm.set('Neha');
    fixture.detectChanges();
    expect(component.filteredClinics().length).toBe(1);
    expect(component.filteredClinics()[0].name).toBe('Smile Perfect Dental');

    component.searchTerm.set('Braces');
    fixture.detectChanges();
    expect(component.filteredClinics().length).toBe(1);
    expect(component.filteredClinics()[0].name).toBe('Apex Dental Care');
  });

  it('filters clinics by locality', async () => {
    const { fixture, component } = await setupComponent();

    component.chooseLocation('Noida');
    fixture.detectChanges();
    expect(component.filteredClinics().length).toBe(1);
    expect(component.filteredClinics()[0].city).toBe('Noida');

    component.chooseLocation('Delhi');
    fixture.detectChanges();
    expect(component.filteredClinics().length).toBe(1);
    expect(component.filteredClinics()[0].city).toBe('Delhi');
  });

  it('filters clinics when choosing a symptom from the quick problem triage bar', async () => {
    const { fixture, component } = await setupComponent();

    component.chooseService('root-canal');
    fixture.detectChanges();
    expect(component.filteredClinics().length).toBe(1);
    expect(component.filteredClinics()[0].name).toBe('Smile Perfect Dental');
  });

  it('lets patients enter any city and suggests cities from verified profiles', async () => {
    marketplaceSpy.getVerifiedProviders.and.resolveTo([{ ...provider, city: 'Kochi', locality: 'Fort Kochi' }]);
    const { fixture, component } = await setupComponent();
    component.chooseVideo();
    fixture.detectChanges();
    const city = fixture.nativeElement.querySelector('#dentist-locality') as HTMLInputElement;
    expect(component.localities()).toContain('Kochi');
    city.value = 'kochi';
    city.dispatchEvent(new Event('input'));
    expect(component.resultCount()).toBe(1);
    city.value = 'Mysuru';
    city.dispatchEvent(new Event('input'));
    expect(component.resultCount()).toBe(0);
    expect(document.activeElement?.id).not.toBe('marketplace-results');
  });

  it('generates active filter chips and allows individual chip removal', async () => {
    const { fixture, component } = await setupComponent();

    component.locality.set('Noida');
    component.serviceId.set('root-canal');
    component.availableTodayOnly.set(true);
    fixture.detectChanges();

    expect(component.activeFilterCount()).toBe(3);
    const chips = component.activeFilterChips();
    expect(chips.some(c => c.id === 'locality')).toBeTrue();
    expect(chips.some(c => c.id === 'service')).toBeTrue();
    expect(chips.some(c => c.id === 'today')).toBeTrue();

    component.removeFilter('locality');
    fixture.detectChanges();
    expect(component.locality()).toBe('');
    expect(component.activeFilterCount()).toBe(2);

    component.clearFilters();
    fixture.detectChanges();
    expect(component.activeFilterCount()).toBe(0);
    expect(component.filteredClinics().length).toBe(2);
  });

  it('removes a search chip without clearing the selected location', async () => {
    const { fixture, component } = await setupComponent();
    component.locality.set('Noida');
    component.searchTerm.set('No matching dentist');
    fixture.detectChanges();

    expect(component.filteredClinics().length).toBe(0);
    expect(component.activeFilterCount()).toBe(2);
    const removeSearch = fixture.nativeElement.querySelector('button[aria-label="Remove Search: No matching dentist"]') as HTMLButtonElement;
    expect(removeSearch).not.toBeNull();
    removeSearch.focus();
    removeSearch.click();
    fixture.detectChanges();

    expect(document.activeElement?.id).toBe('marketplace-results');
    expect(component.searchTerm()).toBe('');
    expect(component.locality()).toBe('Noida');
    expect(component.filteredClinics().length).toBe(1);
    expect(component.activeFilterCount()).toBe(1);
  });

  it('adds and removes clinics for comparison up to a maximum of 3', async () => {
    const { component } = await setupComponent();

    expect(component.comparedClinics().length).toBe(0);

    component.toggleCompare('clinic-noida-1');
    expect(component.isCompared('clinic-noida-1')).toBeTrue();
    expect(component.comparedClinics().length).toBe(1);

    component.toggleCompare('clinic-delhi-1');
    expect(component.comparedClinics().length).toBe(2);

    component.toggleCompare('clinic-noida-1');
    expect(component.isCompared('clinic-noida-1')).toBeFalse();
    expect(component.comparedClinics().length).toBe(1);
  });

  it('toggles the mobile filter drawer', async () => {
    const { component } = await setupComponent();

    expect(component.isMobileFilterOpen()).toBeFalse();
    component.toggleMobileFilter();
    expect(component.isMobileFilterOpen()).toBeTrue();
    component.toggleMobileFilter();
    expect(component.isMobileFilterOpen()).toBeFalse();
  });

  it('switches between Dentists view and Dental Clinics view', async () => {
    const { fixture, component } = await setupComponent();

    expect(component.discoveryType()).toBe('dentists');
    component.toggleMobileFilter();
    fixture.detectChanges();
    const type = fixture.nativeElement.querySelector('#filter-provider-type') as HTMLSelectElement;
    type.value = 'clinics';
    type.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(component.discoveryType()).toBe('clinics');
    expect(component.activeFilterChips()).toContain({ id: 'provider-type', label: 'Dental clinics' });
    expect(fixture.nativeElement.querySelector('button[aria-label="Remove Dental clinics"]')).not.toBeNull();
    component.clearFilters();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(type.value).toBe('dentists');
    component.closeFilters();
  });

  it('preserves search choices when switching to video consultation', async () => {
    const { component } = await setupComponent();
    component.locality.set('Noida');
    component.serviceId.set('root-canal');
    component.chooseVideo();
    expect(component.videoOnly()).toBeTrue();
    expect(component.locality()).toBe('Noida');
    expect(component.serviceId()).toBe('root-canal');
  });

  it('computes SEO page heading, kicker and lead paragraph dynamically based on search intent', async () => {
    const { fixture, component } = await setupComponent();

    expect(component.pageHeading()).toBe('Find a Dentist Near You in India');
    expect(component.pageKicker()).toBe('Dental appointments · India');

    marketplaceSpy.serviceLabel.and.returnValue('Root Canal Treatment');
    component.serviceId.set('root-canal');
    component.locality.set('Noida');
    fixture.detectChanges();

    expect(component.pageHeading()).toBe('Root Canal Treatment in Noida');
    expect(component.pageKicker()).toBe('Specialist Care · Noida Directory');
    expect(component.pageLead()).toContain('Noida');

    component.locality.set('');
    fixture.detectChanges();
    expect(component.pageHeading()).toBe('Root Canal Treatment Specialists in India');
  });

  it('renders breadcrumbs matching Schema.org BreadcrumbList specification', async () => {
    const { fixture, component } = await setupComponent({ initialLocation: 'Noida' });

    const breadcrumbsNav = fixture.nativeElement.querySelector('.breadcrumbs-trail');
    expect(breadcrumbsNav).toBeTruthy();
    expect(breadcrumbsNav.textContent).toContain('Home');
    expect(breadcrumbsNav.textContent).toContain('Dentists');

    marketplaceSpy.serviceLabel.and.returnValue('Dental Implants');
    component.locality.set('Delhi');
    component.serviceId.set('dental-implants');
    fixture.detectChanges();

    expect(breadcrumbsNav.textContent).toContain('Delhi');
    expect(breadcrumbsNav.textContent).toContain('Dental Implants');
  });

  it('renders the treatment cost guide with indicative pricing', async () => {
    const { fixture, component } = await setupComponent();

    const costSection = fixture.nativeElement.querySelector('.cost-guide-section');
    expect(costSection).toBeTruthy();
    expect(costSection.textContent).toContain('Understand your care. Plan your budget.');
    expect(costSection.textContent).toContain('These are estimates, not clinic quotes.');
    expect(costSection.textContent).toContain('Root Canal Treatment (RCT)');
    expect(costSection.textContent).toContain('Dental Implants');
    expect(costSection.textContent).toContain('₹2,500 – ₹7,500');

    expect(component.treatmentCostGuide.length).toBeGreaterThanOrEqual(6);
  });

  it('expands treatment choices and applies a service from the guide', async () => {
    const { fixture, component } = await setupComponent();
    const guide = fixture.nativeElement.querySelector('.cost-guide-section') as HTMLElement;
    expect(guide.querySelectorAll('article').length).toBe(4);
    (guide.querySelector('button[aria-controls="treatment-options"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(guide.querySelectorAll('article').length).toBe(component.treatmentCostGuide.length);
    (guide.querySelector('button[aria-label="View dentists for Teeth Whitening"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(component.serviceId()).toBe('teeth-whitening');
  });

  it('opens a modal filter panel and returns to results with the chosen filters', async () => {
    const { fixture, component } = await setupComponent();
    component.toggleMobileFilter();
    fixture.detectChanges();
    const dialog = fixture.nativeElement.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.open).toBeTrue();
    const treatment = dialog.querySelector('#filter-treatment') as HTMLSelectElement;
    treatment.value = 'root-canal';
    treatment.dispatchEvent(new Event('change'));
    (dialog.querySelector('.filter-footer .primary') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(dialog.open).toBeFalse();
    expect(component.isMobileFilterOpen()).toBeFalse();
    expect(component.filteredClinics().map(clinic => clinic.id)).toEqual(['clinic-noida-1']);
  });

  it('connects the listing card comparison action and preserves booking links', async () => {
    const { fixture, component } = await setupComponent();
    const card = fixture.nativeElement.querySelector('app-dentist-listing-card') as HTMLElement;
    (card.querySelector('.listing-details') as HTMLDetailsElement).open = true;
    (card.querySelector('.detail-actions button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(component.comparedClinics().length).toBe(1);
    expect(card.querySelector('.booking-panel a')?.getAttribute('href')).toContain('/book');
    expect(card.querySelector('.slot-options a')?.getAttribute('href')).toContain('doctorId=doc-1');
  });

  it('provides dynamic FAQs tailored to active treatment service', async () => {
    const { component } = await setupComponent();

    expect(component.dynamicFaqs().length).toBeGreaterThan(0);

    component.serviceId.set('root-canal');
    const rctFaqs = component.dynamicFaqs();
    expect(rctFaqs.some(f => f.question.includes('root canal'))).toBeTrue();

    component.serviceId.set('dental-implants');
    const implantFaqs = component.dynamicFaqs();
    expect(implantFaqs.some(f => f.question.includes('dental implant'))).toBeTrue();
  });
});
