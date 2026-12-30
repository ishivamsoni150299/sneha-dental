import { By } from '@angular/platform-browser';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { DEFAULT_SCHEDULE, DoctorService } from '../../core/services/doctor.service';
import type { MarketplaceClinic } from '../../core/services/marketplace.service';
import { MarketplaceService } from '../../core/services/marketplace.service';
import { AppointmentComponent } from '../appointment/appointment.component';
import { MarketplaceBookingComponent } from './marketplace-booking.component';
import { PatientAuthService } from '../../core/services/patient-auth.service';
import { AppointmentService } from '../../core/services/appointment.service';
import { AuthFacade } from '../../core/services/auth-facade.service';
import { PasswordLoginComponent } from '../../shared/components/password-login/password-login.component';

function clinic(): MarketplaceClinic {
  return {
    id: 'clinic-1', clinicId: 'clinic-1', name: 'Smile Care Dental', doctorName: 'Dr. Asha',
    doctorBio: [], patientCount: '500+', rating: '', phone: '+91 90000 00000',
    phoneE164: '919000000000', whatsappNumber: '919000000000', addressLine1: 'Sector 18',
    addressLine2: '', city: 'Noida', mapEmbedUrl: '', mapDirectionsUrl: '', active: true,
    marketplaceStatus: 'verified', marketplaceSlug: 'smile-care-noida',
    marketplaceVerifiedDoctorIds: ['doctor-1'], marketplaceProfile: {
      region: 'delhi-ncr', locality: 'Sector 18, Noida', serviceIds: ['root-canal'],
      languages: ['Hindi'], paymentMethods: ['upi'], acceptingNewPatients: true,
    }, theme: 'blue', bookingRefPrefix: 'SC', social: {},
    hours: [{ days: 'Monday - Saturday', time: '9:00 AM - 7:00 PM' }],
    services: [], plans: [], testimonials: [],
  };
}

describe('MarketplaceBookingComponent', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [{ provide: AuthFacade, useValue: {
      authReady: Promise.resolve(), role: signal(null), currentUser: signal(null),
    } }] });
  });

  async function createStateFixture(result: MarketplaceClinic | null, videoReady = false, mode = '', signedIn = false, query: Record<string, string> = {}) {
    const marketplace = jasmine.createSpyObj<MarketplaceService>('MarketplaceService', [
      'getVerifiedClinicBySlug', 'serviceLabel', 'videoAvailable', 'getAvailability',
    ]);
    marketplace.getVerifiedClinicBySlug.and.resolveTo(result);
    marketplace.videoAvailable.and.resolveTo(videoReady);
    const date = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    marketplace.getAvailability.and.resolveTo({ dentistSlug: 'missing-clinic', timezone: 'Asia/Kolkata', days: [{
      date, slots: [{ doctorId: result?.isIndependent ? result.id : 'doctor-1', doctorName: 'Dr. Asha', time: '10:00:00', startsAt: `${date}T10:00:00+05:30` }],
    }] });
    const doctors = jasmine.createSpyObj<DoctorService>('DoctorService', ['getDoctors']);
    doctors.getDoctors.and.resolveTo([{ id: 'doctor-1', name: 'Dr. Asha', available: true, qualification: 'BDS', speciality: '', schedule: DEFAULT_SCHEDULE }]);
    await TestBed.configureTestingModule({
      imports: [MarketplaceBookingComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              paramMap: convertToParamMap({ slug: 'missing-clinic' }),
              queryParamMap: convertToParamMap({ mode, ...query }),
            },
          },
        },
        { provide: MarketplaceService, useValue: marketplace },
        { provide: DoctorService, useValue: doctors },
        { provide: PatientAuthService, useValue: { ready: Promise.resolve(), isSignedIn: () => signedIn, user: () => null, matchingPatientUid: () => null, role: () => signedIn ? 'patient' : null } },
        { provide: AppointmentService, useValue: { holdSlot: async () => ({ holdToken: 'test-hold', expiresAt: `${date}T10:00:00Z` }), releaseHold: async () => undefined, bookAppointment: jasmine.createSpy('bookAppointment').and.resolveTo('TEST-REQUEST') } },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(MarketplaceBookingComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('distinguishes an unknown profile from a clinic that paused requests', async () => {
    const fixture = await createStateFixture(null);
    expect(fixture.nativeElement.textContent).toContain('Dentist not found');
    expect(fixture.nativeElement.textContent).not.toContain('Online requests are paused');
  });
  it('loads an embedded choice instead of the page route slug and emits only the submitted receipt', async () => {
    const fixture = await createStateFixture(clinic());
    fixture.componentRef.setInput('embeddedSlug', 'chosen-clinic');
    await fixture.componentInstance.loadBooking();
    expect(TestBed.inject(MarketplaceService).getVerifiedClinicBySlug).toHaveBeenCalledWith('chosen-clinic');
    const sent = spyOn(fixture.componentInstance.requestSent, 'emit');
    const receipt = { ref: 'SAVED-123', name: 'Patient', date: '2026-10-13', time: '18:00', service: 'Consultation', consultationMode: 'in_person' as const };
    fixture.componentInstance.onBooked(receipt);
    expect(sent).toHaveBeenCalledOnceWith(receipt);
    expect(fixture.componentInstance.submission()?.ref).toBe('SAVED-123');
  });

  it('makes doctor loading recoverable instead of showing unbookable times', async () => {
    const fixture = await createStateFixture(clinic());
    const doctors = TestBed.inject(DoctorService) as jasmine.SpyObj<DoctorService>;
    doctors.getDoctors.and.rejectWith(new Error('Offline'));
    await fixture.componentInstance.loadBooking(); fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Booking unavailable');
    expect(fixture.nativeElement.querySelector('app-slot-picker')).toBeNull();
    doctors.getDoctors.and.resolveTo([{ id: 'doctor-1', name: 'Dr. Asha', available: true, qualification: 'BDS', speciality: '', schedule: DEFAULT_SCHEDULE }]);
    fixture.nativeElement.querySelector('button').click();
    await fixture.whenStable(); fixture.detectChanges();
    expect(fixture.componentInstance.error()).toBeNull();
    expect(fixture.nativeElement.querySelector('app-slot-picker')).not.toBeNull();
  });

  it('keeps the time picker available when a directory time cannot be checked', async () => {
    const date = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const fixture = await createStateFixture(clinic(), false, '', false, { doctorId: 'doctor-1', date, time: '10:00' });
    const marketplace = TestBed.inject(MarketplaceService) as jasmine.SpyObj<MarketplaceService>;
    marketplace.getAvailability.and.rejectWith(new Error('Offline'));
    fixture.componentInstance.selectedSlot.set(null);
    await fixture.componentInstance.loadBooking(); fixture.detectChanges();
    expect(fixture.componentInstance.error()).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('We could not check that time');
    expect(fixture.nativeElement.querySelector('app-slot-picker')).not.toBeNull();
  });

  it('shows a paused state for a clinic that is not accepting new patients', async () => {
    const pausedClinic = clinic();
    pausedClinic.marketplaceProfile = {
      ...pausedClinic.marketplaceProfile!,
      acceptingNewPatients: false,
    };
    const fixture = await createStateFixture(pausedClinic);
    expect(fixture.nativeElement.textContent).toContain('Online requests are paused');
    expect(fixture.nativeElement.textContent).not.toContain('Dentist not found');
  });

  it('builds explicit context with only verified available doctors', async () => {
    const marketplace = jasmine.createSpyObj<MarketplaceService>('MarketplaceService', [
      'getVerifiedClinicBySlug', 'serviceLabel',
    ]);
    marketplace.getVerifiedClinicBySlug.and.resolveTo(clinic());
    marketplace.serviceLabel.and.returnValue('Root Canal Treatment');
    const doctors = jasmine.createSpyObj<DoctorService>('DoctorService', ['getDoctors']);
    doctors.getDoctors.and.resolveTo([
      { id: 'doctor-1', name: 'Dr. Verified', qualification: 'BDS', speciality: '', available: true, schedule: DEFAULT_SCHEDULE },
      { id: 'doctor-2', name: 'Dr. Unverified', qualification: 'BDS', speciality: '', available: true, schedule: DEFAULT_SCHEDULE },
    ]);

    await TestBed.configureTestingModule({
      imports: [MarketplaceBookingComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              paramMap: convertToParamMap({ slug: 'smile-care-noida' }),
              queryParamMap: convertToParamMap({}),
            },
          },
        },
        { provide: MarketplaceService, useValue: marketplace },
        { provide: DoctorService, useValue: doctors },
        { provide: PatientAuthService, useValue: { ready: Promise.resolve(), isSignedIn: () => false, user: () => null } },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(MarketplaceBookingComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    fixture.componentInstance.onSlotSelected({
      doctorId: 'doctor-1',
      doctorName: 'Dr. Verified',
      date: '2026-09-07',
      time: '10:00',
    });
    fixture.detectChanges();

    const form = fixture.debugElement.query(By.directive(AppointmentComponent)).componentInstance as AppointmentComponent;
    expect(form.bookingContext?.clinicId).toBe('clinic-1');
    expect(form.bookingContext?.source).toBe('marketplace');
    expect(form.bookingContext?.services).toEqual([{ name: 'Root Canal Treatment', price: undefined }]);
    expect(form.bookingContext?.doctors.map(doctor => doctor.id)).toEqual(['doctor-1']);
  });

  it('shows a pending receipt without claiming the request is confirmed', async () => {
    const marketplace = jasmine.createSpyObj<MarketplaceService>('MarketplaceService', [
      'getVerifiedClinicBySlug', 'serviceLabel',
    ]);
    marketplace.getVerifiedClinicBySlug.and.resolveTo(clinic());
    marketplace.serviceLabel.and.returnValue('Root Canal Treatment');
    const doctors = jasmine.createSpyObj<DoctorService>('DoctorService', ['getDoctors']);
    doctors.getDoctors.and.resolveTo([]);
    await TestBed.configureTestingModule({
      imports: [MarketplaceBookingComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              paramMap: convertToParamMap({ slug: 'smile-care-noida' }),
              queryParamMap: convertToParamMap({}),
            },
          },
        },
        { provide: MarketplaceService, useValue: marketplace },
        { provide: DoctorService, useValue: doctors },
        { provide: PatientAuthService, useValue: { ready: Promise.resolve(), isSignedIn: () => false, user: () => null } },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(MarketplaceBookingComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.componentInstance.onBooked({
      ref: 'SC-ABCDEFGH', name: 'Patient', date: '2026-09-10', time: '10:00', service: 'Consultation',
    });
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Pending clinic confirmation');
    expect(text).toContain('Your request was sent');
    expect(text).not.toContain('Booking confirmed');
  });

  it('moves focus between time selection and details without losing entered information', async () => {
    const fixture = await createStateFixture(clinic());
    fixture.componentInstance.onSlotSelected({ doctorId: 'doctor-1', doctorName: 'Dr. Asha',
      date: new Date(Date.now() + 86400000).toISOString().slice(0, 10), time: '10:00' });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement?.id).toBe('quick-booking-title');
    const form = fixture.debugElement.query(By.directive(AppointmentComponent)).componentInstance as AppointmentComponent;
    form.form.controls.name.setValue('Preview Patient');

    fixture.componentInstance.setEditingTime(true);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement?.id).toBe('booking-time-title');

    fixture.componentInstance.setEditingTime(false);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement?.id).toBe('quick-booking-title');
    expect(form.form.controls.name.value).toBe('Preview Patient');
  });

  it('preserves a video booking link and limits the form to the video service', async () => {
    const provider = clinic();
    provider.marketplaceProfile!.videoConsultationEnabled = true;
    provider.marketplaceProfile!.videoConsultationFee = 400;
    const fixture = await createStateFixture(provider, true, 'video');
    expect(fixture.componentInstance.consultationMode()).toBe('video');
    expect(fixture.componentInstance.selectedContext()?.services).toEqual([{ name: 'Video Consultation', price: '₹400' }]);
    fixture.componentInstance.onSlotSelected({ doctorId:'doctor-1', doctorName:'Doctor', date:'2026-12-01', time:'10:00' });
    fixture.componentInstance.chooseMode('in_person');
    expect(fixture.componentInstance.selectedSlot()).toBeNull();
    expect(fixture.componentInstance.selectedContext()?.consultationMode).toBe('in_person');
  });

  it('does not silently change an unavailable video request into an in-person booking', async () => {
    const fixture = await createStateFixture(clinic(), false, 'video');
    expect(fixture.componentInstance.videoUnavailable()).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('Video consultations are unavailable');
    expect(fixture.nativeElement.querySelector('app-slot-picker')).toBeNull();
    fixture.componentInstance.chooseMode('in_person'); fixture.detectChanges();
    expect(fixture.componentInstance.videoUnavailable()).toBeFalse();
  });

  it('does not offer independent video booking when the provider is unavailable', async () => {
    const provider = clinic();
    provider.isIndependent = true;
    provider.marketplaceProfile!.videoConsultationEnabled = true;
    const fixture = await createStateFixture(provider, false);
    expect(fixture.componentInstance.consultationMode()).toBe('video');
    expect(fixture.componentInstance.videoUnavailable()).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('Video consultations are unavailable');
    expect(fixture.nativeElement.querySelector('app-slot-picker')).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('In-clinic visit');
  });

  it('lets an independent video patient select a real API slot and continue to details', async () => {
    const provider = clinic();
    provider.isIndependent = true;
    provider.providerSchedule = {};
    provider.marketplaceProfile!.videoConsultationEnabled = true;
    const fixture = await createStateFixture(provider, true, 'video', true);
    const picker = fixture.nativeElement.querySelector('app-slot-picker');
    expect(picker).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#booking-time-picker [aria-current="step"]')?.textContent).toBe('Step 1 of 3');
    expect(fixture.nativeElement.querySelector('.video-progress')).toBeNull();
    const slot = Array.from(picker.querySelectorAll('button')).find(button => (button as HTMLButtonElement).textContent?.includes('10:00 AM')) as HTMLButtonElement;
    expect(slot).toBeDefined();
    slot.click(); fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    const form = fixture.debugElement.query(By.directive(AppointmentComponent)).componentInstance as AppointmentComponent;
    expect(form.form.value.time).toBe('10:00');
    expect(form.form.value.service).toBe('Video Consultation');
    expect(form.currentStep()).toBe(2);
    expect(form.bookingContext?.isIndependent).toBeTrue();
    expect(fixture.nativeElement.querySelector('.video-progress [aria-current="step"]')?.textContent).toContain('Your details');
    expect(fixture.nativeElement.textContent).not.toContain('Independent Dentist Profile:');
    expect(fixture.nativeElement.querySelector('#booking-time-picker').hidden).toBeTrue();
    expect(fixture.nativeElement.textContent).not.toContain('Step 2 of 3');
    expect(fixture.nativeElement.querySelector('[aria-label="Video consultation summary"]')).toBeNull();

    form.form.patchValue({ name: 'Saved patient', phone: '9876543210' });
    form.prevStep(); fixture.detectChanges();
    expect(fixture.componentInstance.editingTime()).toBeTrue();
    expect(fixture.nativeElement.querySelector('#booking-time-picker').hidden).toBeFalse();
    expect(fixture.nativeElement.querySelector('app-appointment').hidden).toBeTrue();
    expect(form.currentStep()).toBe(2);
    fixture.componentInstance.editingTime.set(false); fixture.detectChanges();
    expect(fixture.debugElement.query(By.directive(AppointmentComponent)).componentInstance).toBe(form);
    expect(form.form.value.name).toBe('Saved patient');
    expect(form.form.value.phone).toBe('9876543210');
    expect(fixture.nativeElement.querySelector('.booking-mobile-selection')).toBeNull();
    form.currentStep.set(3); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.booking-mobile-promises')).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('Response in 2 working hrs');
    expect(fixture.nativeElement.querySelector('#appointment-privacyAccepted')).not.toBeNull();
  });

  it('keeps the selected video slot while showing patient sign-in on the same page', async () => {
    const provider = clinic(); provider.isIndependent = true;
    const fixture = await createStateFixture(provider, true, 'video');
    fixture.componentInstance.onSlotSelected({ doctorId: provider.id, doctorName: 'Dr. Asha', date: '2026-12-01', time: '10:00:00' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Sign in to continue');
    expect(fixture.nativeElement.querySelector('.video-signin input[type="email"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('app-appointment')).toBeNull();
    expect(fixture.componentInstance.selectedSlot()?.time).toBe('10:00:00');
    expect(fixture.nativeElement.querySelector('#booking-time-picker').hidden).toBeTrue();
    const changeTime = Array.from(fixture.nativeElement.querySelectorAll('button')).find(button => (button as HTMLButtonElement).textContent?.trim() === 'Change time') as HTMLButtonElement;
    changeTime.click(); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#booking-time-picker').hidden).toBeFalse();
    expect(fixture.nativeElement.querySelector('[aria-labelledby="video-signin-heading"]').hidden).toBeTrue();
  });

  it('reopens sign-in after failed recovery without accepting the earlier role or losing the video time', async () => {
    const provider = clinic(); provider.isIndependent = true;
    const fixture = await createStateFixture(provider, true, 'video');
    const slot = { doctorId: provider.id, doctorName: 'Dr. Asha', date: '2030-01-10', time: '10:00:00' };
    const signedIn = signal(false);
    spyOn(TestBed.inject(PatientAuthService), 'isSignedIn').and.callFake(signedIn);
    Object.assign(TestBed.inject(AuthFacade), {
      createPatientAccount: async () => signedIn.set(true),
      currentUser: signal({ email: 'patient@example.test' }),
      generateRecoveryCode: async () => { throw { code: 'auth/invalid-credential' }; },
      signInWithEmail: async () => 'patient',
    });
    fixture.componentInstance.onSlotSelected(slot);
    fixture.componentInstance.setSignup(true);
    fixture.detectChanges();
    const login: PasswordLoginComponent = fixture.debugElement.query(By.directive(PasswordLoginComponent)).componentInstance;
    login.form.patchValue({ email: 'patient@example.test', password: 'test-only', confirm: 'test-only' });
    await login.submit();
    fixture.detectChanges();
    fixture.nativeElement.querySelector('app-password-login button.ui-link').click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement?.id).toBe('video-signin-heading');
    expect(login.form.getRawValue()).toEqual({ email: 'patient@example.test', password: '', confirm: '', name: '' });
    expect(fixture.nativeElement.querySelector('app-appointment')).toBeNull();
    login.form.controls.password.setValue('test-only');
    await login.submit();
    fixture.detectChanges();
    const form: AppointmentComponent = fixture.debugElement.query(By.directive(AppointmentComponent)).componentInstance;
    expect(form.preselectedSlot).toEqual(slot);
    expect(TestBed.inject(AppointmentService).bookAppointment).not.toHaveBeenCalled();
  });

  for (const signup of [false, true]) {
    it(`continues the selected video slot after inline ${signup ? 'signup and recovery' : 'sign-in'}`, async () => {
      const provider = clinic(); provider.isIndependent = true;
      const fixture = await createStateFixture(provider, true, 'video');
      const slot = { doctorId: provider.id, doctorName: 'Dr. Asha', date: '2030-01-10', time: '10:00:00' };
      fixture.componentInstance.onSlotSelected(slot);
      fixture.detectChanges();
      const patient = TestBed.inject(PatientAuthService);
      const signedIn = signal(false);
      spyOn(patient, 'isSignedIn').and.callFake(signedIn);
      Object.assign(TestBed.inject(AuthFacade), {
        signInWithEmail: async () => { signedIn.set(true); return 'patient'; },
        createPatientAccount: async () => signedIn.set(true),
        generateRecoveryCode: async () => 'sample-code',
        role: signal('patient'),
      });
      if (signup) fixture.nativeElement.querySelector('.video-signin .ui-link').click();
      fixture.detectChanges();
      const login: PasswordLoginComponent = fixture.debugElement.query(By.directive(PasswordLoginComponent)).componentInstance;
      login.form.patchValue({ email: 'patient@example.test', password: 'test-only', confirm: 'test-only' });
      await login.submit();
      fixture.detectChanges();
      if (signup) {
        expect(fixture.nativeElement.querySelector('[aria-label="Recovery code"]').value).toBe('sample-code');
        expect(fixture.nativeElement.querySelector('app-appointment')).toBeNull();
        fixture.nativeElement.querySelector('.video-signin .ui-btn-primary').click();
        fixture.detectChanges();
      }
      await fixture.whenStable();
      fixture.detectChanges();
      const form: AppointmentComponent = fixture.debugElement.query(By.directive(AppointmentComponent)).componentInstance;
      expect(form.preselectedSlot).toEqual(slot);
      expect(fixture.nativeElement.querySelector('.video-signin')).toBeNull();
      expect(TestBed.inject(AppointmentService).bookAppointment).not.toHaveBeenCalled();
    });
  }

  for (const confirmed of [true, false]) {
    it(`only fills confirmed patient contact data (verified: ${confirmed}) and leaves consent unchecked`, async () => {
      const provider = clinic(); provider.isIndependent = true;
      const fixture = await createStateFixture(provider, true, 'video', true);
      spyOn(TestBed.inject(PatientAuthService), 'user').and.returnValue({
        uid: 'patient', email: 'patient@example.test', emailVerified: confirmed,
        phoneNumber: confirmed ? '+919876543210' : null, clinicId: null,
      });
      fixture.componentInstance.onSlotSelected({ doctorId: provider.id, doctorName: 'Dr. Asha',
        date: new Date(Date.now() + 86400000).toISOString().slice(0, 10), time: '10:00:00' });
      fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
      const appointment = fixture.debugElement.query(By.directive(AppointmentComponent)).componentInstance as AppointmentComponent;
      expect(appointment.form.value.email).toBe(confirmed ? 'patient@example.test' : '');
      expect(appointment.form.value.phone).toBe(confirmed ? '9876543210' : '');
      expect(appointment.form.value.name).toBe('');
      expect(appointment.form.value.privacyAccepted).toBeFalse();
      expect(TestBed.inject(AppointmentService).bookAppointment).not.toHaveBeenCalled();
    });
  }

  it('requires fresh patient sign-in and a new hold after video session expiry', async () => {
    const provider = clinic(); provider.isIndependent = true;
    const fixture = await createStateFixture(provider, true, 'video', true);
    const patient = TestBed.inject(PatientAuthService);
    spyOn(patient, 'user').and.returnValue({ uid: 'patient', email: null, emailVerified: false, phoneNumber: null, clinicId: null });
    const service = TestBed.inject(AppointmentService);
    const hold = spyOn(service, 'holdSlot').and.callThrough();
    const release = spyOn(service, 'releaseHold').and.callThrough();
    const book = service.bookAppointment as jasmine.Spy;
    book.and.rejectWith(Object.assign(new Error('Expired'), { code: 'auth/invalid-credential' }));
    fixture.componentInstance.onSlotSelected({ doctorId: provider.id, doctorName: 'Dr. Asha',
      date: new Date(Date.now() + 86400000).toISOString().slice(0, 10), time: '10:00:00' });
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    const details = () => fixture.debugElement.query(By.directive(AppointmentComponent))?.componentInstance as AppointmentComponent;
    const form = details();
    form.form.patchValue({ name: 'Test Patient', phone: '9876543210', message: 'Private', privacyAccepted: true });
    spyOn(form.mobileVerification()!, 'canSubmit').and.returnValue(true);
    await form.onSubmit();
    fixture.detectChanges();
    expect(details()).toBeUndefined();
    expect(release).toHaveBeenCalledWith('test-hold');
    expect(document.activeElement?.id).toBe('video-signin-heading');
    fixture.componentInstance.resumeVideoBooking();
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    expect(details().form.controls.name.value).toBe('Test Patient');
    expect(details().form.controls.phone.value).toBe('9876543210');
    expect(details().form.controls.message.value).toBeFalsy();
    expect(details().form.controls.privacyAccepted.value).toBeFalse();
    expect(hold).toHaveBeenCalledTimes(2);
    expect(book).toHaveBeenCalledTimes(1);
  });

  it('shows a concise video receipt with one next action and no confirmation promise', async () => {
    const provider = clinic(); provider.isIndependent = true;
    const fixture = await createStateFixture(provider, true, 'video', true);
    fixture.componentInstance.onBooked({ consultationMode: 'video', ref: 'TEST-123', name: 'Patient', date: '2030-01-10', time: '10:00 AM', service: 'Video Consultation' });
    fixture.detectChanges();
    const receipt = fixture.nativeElement.querySelector('[aria-labelledby="booking-receipt-title"]');
    expect(receipt.textContent).toContain('Pending dentist confirmation');
    expect(receipt.textContent).toContain('10 minutes before your call');
    expect(receipt.querySelectorAll('a.ui-btn-primary').length).toBe(1);
    expect(receipt.querySelector('a.ui-btn-primary').getAttribute('href')).toBe('/appointments');
    expect(receipt.textContent).not.toContain('two working hours');
  });

  it('lets a patient choose a time and submit details directly without a review screen', async () => {
    const fixture = await createStateFixture(clinic());
    const slot = fixture.nativeElement.querySelector('button[aria-label="10:00 AM · Dr. Asha"]') as HTMLButtonElement;
    slot.click(); fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    const form = fixture.debugElement.query(By.directive(AppointmentComponent)).componentInstance as AppointmentComponent;
    expect(fixture.nativeElement.querySelector('#booking-time-picker').hidden).toBeTrue();
    expect(fixture.nativeElement.textContent).not.toContain('Review appointment');
    expect(fixture.nativeElement.querySelector('[aria-label="Booking progress"]')).toBeNull();
    form.form.patchValue({ name: 'Test Patient', phone: '9876543210' });
    spyOn(form.mobileVerification()!, 'canSubmit').and.returnValue(true);
    await form.onSubmit();
    expect(TestBed.inject(AppointmentService).bookAppointment).not.toHaveBeenCalled();
    form.form.patchValue({ privacyAccepted: true });
    await form.onSubmit(); fixture.detectChanges();
    expect(TestBed.inject(AppointmentService).bookAppointment).toHaveBeenCalledWith(
      jasmine.objectContaining({ name: 'Test Patient', phone: '9876543210', service: 'Other / Not Sure', doctorId: 'doctor-1', time: '10:00' }),
      jasmine.objectContaining({ source: 'marketplace' }), 'test-hold', undefined, false,
    );
    expect(fixture.nativeElement.textContent).toContain('Your request was sent');
    expect(fixture.nativeElement.textContent).toContain('Pending clinic confirmation');
  });

  it('checks the server deadline when returning to a suspended booking', async () => {
    const fixture = await createStateFixture(clinic());
    const service = TestBed.inject(AppointmentService);
    const now = Date.now();
    const clock = spyOn(Date, 'now').and.returnValue(now);
    spyOn(service, 'holdSlot').and.resolveTo({
      holdToken: 'fixture', expiresAt: new Date(now - 3600000 + 600000).toISOString(), clockOffsetMs: -3600000,
    });
    fixture.nativeElement.querySelector('button[aria-label="10:00 AM · Dr. Asha"]').click();
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    const form = fixture.debugElement.query(By.directive(AppointmentComponent)).componentInstance as AppointmentComponent;
    expect(form.holdToken()).toBe('fixture');
    clock.and.returnValue(now + 601000);
    window.dispatchEvent(new Event('pageshow'));
    expect(form.holdExpired()).toBeTrue();
    expect(form.holdToken()).toBeNull();
    expect(service.bookAppointment).not.toHaveBeenCalled();
  });

  it('blocks a stale hold even when the browser timer was suspended and lets the patient retry', async () => {
    const fixture = await createStateFixture(clinic());
    fixture.nativeElement.querySelector('button[aria-label="10:00 AM · Dr. Asha"]').click();
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    const form = fixture.debugElement.query(By.directive(AppointmentComponent)).componentInstance as AppointmentComponent;
    const service = TestBed.inject(AppointmentService);
    form.form.patchValue({ name: 'Test Patient', phone: '9876543210', privacyAccepted: true });
    spyOn(form.mobileVerification()!, 'canSubmit').and.returnValue(true);
    form.holdExpiresAt.set(new Date(Date.now() - 1000).toISOString());
    await form.onSubmit(); fixture.detectChanges();
    expect(service.bookAppointment).not.toHaveBeenCalled();
    expect(form.holdToken()).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Retry this time');
    spyOn(service, 'holdSlot').and.resolveTo({ holdToken: 'fresh', expiresAt: new Date(Date.now() + 60000).toISOString() });
    await form.retrySelectedTime(); fixture.detectChanges();
    expect(document.activeElement?.id).toBe('quick-booking-title');
    expect(form.form.controls.name.value).toBe('Test Patient');
    expect(form.holdToken()).toBe('fresh');
    expect(form.holdExpired()).toBeFalse();
    expect(service.bookAppointment).not.toHaveBeenCalled();
  });

  it('retains entered details when changing an in-clinic time', async () => {
    const fixture = await createStateFixture(clinic());
    fixture.nativeElement.querySelector('button[aria-label="10:00 AM · Dr. Asha"]').click();
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    const form = fixture.debugElement.query(By.directive(AppointmentComponent)).componentInstance as AppointmentComponent;
    form.form.patchValue({ name: 'Saved Patient', phone: '9876543210' });
    const change = Array.from(fixture.nativeElement.querySelectorAll('button')).find(button => (button as HTMLButtonElement).textContent?.trim() === 'Change time') as HTMLButtonElement;
    change.click(); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-appointment').hidden).toBeTrue();
    fixture.componentInstance.editingTime.set(false); fixture.detectChanges();
    expect(form.form.value.name).toBe('Saved Patient'); expect(form.form.value.phone).toBe('9876543210');
  });

  it('honours a directory slot link after validating availability in India time', async () => {
    const date = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const fixture = await createStateFixture(clinic(), false, '', false, { doctorId: 'doctor-1', startsAt: `${date}T04:30:00Z` });
    expect(fixture.componentInstance.selectedSlot()?.time).toBe('10:00:00');
    expect(fixture.nativeElement.querySelector('#booking-time-picker').hidden).toBeTrue();
    expect(fixture.nativeElement.querySelector('#appointment-name')).not.toBeNull();
  });

  it('releases a late hold rather than overwriting the current time reservation', async () => {
    const fixture = await createStateFixture(clinic());
    const service = TestBed.inject(AppointmentService);
    let completeOld!: (value: { holdToken: string; expiresAt: string }) => void;
    let firstStarted!: () => void, secondStarted!: () => void;
    const first = new Promise<void>(resolve => { firstStarted = resolve; });
    const second = new Promise<void>(resolve => { secondStarted = resolve; });
    const oldHold = new Promise<{ holdToken: string; expiresAt: string }>(resolve => { completeOld = resolve; });
    let calls = 0;
    spyOn(service, 'holdSlot').and.callFake(async () => {
      if (++calls === 1) { firstStarted(); return oldHold; }
      secondStarted(); return { holdToken: 'current-hold', expiresAt: '2030-01-01T00:00:00Z' };
    });
    const release = spyOn(service, 'releaseHold').and.resolveTo();
    fixture.nativeElement.querySelector('button[aria-label="10:00 AM · Dr. Asha"]').click(); fixture.detectChanges();
    await first;
    fixture.componentInstance.onSlotSelected({ ...fixture.componentInstance.selectedSlot()! }); fixture.detectChanges();
    await second;
    completeOld({ holdToken: 'stale-hold', expiresAt: '2030-01-01T00:00:00Z' });
    await fixture.whenStable(); fixture.detectChanges();
    const form = fixture.debugElement.query(By.directive(AppointmentComponent)).componentInstance as AppointmentComponent;
    expect(form.holdToken()).toBe('current-hold'); expect(release).toHaveBeenCalledWith('stale-hold');
  });

  it('offers recovery when a displayed slot disappears before it can be reserved', async () => {
    const fixture = await createStateFixture(clinic());
    const marketplace = TestBed.inject(MarketplaceService) as jasmine.SpyObj<MarketplaceService>;
    marketplace.getAvailability.and.resolveTo({ dentistSlug: 'missing-clinic', timezone: 'Asia/Kolkata', days: [] });
    fixture.nativeElement.querySelector('button[aria-label="10:00 AM · Dr. Asha"]').click();
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('This time is no longer available');
    expect(fixture.nativeElement.textContent).toContain('Choose another time');
    expect(TestBed.inject(AppointmentService).bookAppointment).not.toHaveBeenCalled();
  });

  it('links Back to profile using the canonical clinic path', async () => {
    const clinicFixture = await createStateFixture(clinic());
    expect(clinicFixture.nativeElement.querySelector('a[href="/clinic/smile-care-noida"]')?.textContent).toContain('Back to profile');
  });

  it('links Back to profile using the canonical dentist path for independent dentists', async () => {
    const dentistFixture = await createStateFixture({ ...clinic(), profileEntity: 'dentist', isIndependent: true, marketplaceSlug: 'dr-asha' }, true, 'video');
    expect(dentistFixture.nativeElement.querySelector('a[href="/dentist/dr-asha"]')?.textContent).toContain('Back to profile');
  });

  it('links Back to profile using the canonical dentist path for clinic-affiliated dentists', async () => {
    const dentistFixture = await createStateFixture({ ...clinic(), profileEntity: 'dentist', isIndependent: false, marketplaceSlug: 'dr-meera' });
    expect(dentistFixture.nativeElement.querySelector('a[href="/dentist/dr-meera"]')?.textContent).toContain('Back to profile');
  });
});
