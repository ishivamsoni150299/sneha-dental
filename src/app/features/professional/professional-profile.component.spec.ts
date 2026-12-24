import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { AuthenticatedApiService } from '../../core/services/authenticated-api.service';
import { ProfessionalProfileComponent } from './professional-profile.component';

describe('Professional profile feedback', () => {
  let api: jasmine.SpyObj<AuthenticatedApiService>;

  beforeEach(() => {
    api = jasmine.createSpyObj('AuthenticatedApiService', ['fetch']);
    TestBed.configureTestingModule({ imports: [ProfessionalProfileComponent], providers: [
      { provide: AuthenticatedApiService, useValue: api },
      { provide: Router, useValue: { navigateByUrl: () => Promise.resolve(true) } },
    ] });
  });

  it('shows one combined setup action and uses the saved name without re-entry', async () => {
    api.fetch.and.resolveTo({ ok: true, json: async () => ({ fullName: 'Test Dentist', verificationStatus: 'draft', locations: [] }) } as Response);
    const fixture = TestBed.createComponent(ProfessionalProfileComponent);
    fixture.componentRef.setInput('embedded', true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const next = root.querySelector<HTMLButtonElement>('form button.ui-btn-primary')!;
    next.click();
    fixture.detectChanges();
    expect(document.activeElement).toBe(root.querySelector('[formControlName="qualification"]'));
    expect(root.querySelectorAll('.ui-btn-primary').length).toBe(1);
    expect(next.textContent).toContain('Save and set hours');
    expect(fixture.componentInstance.profileForm.controls.fullName.value).toBe('Test Dentist');
    expect(fixture.componentInstance.locationForm.controls.consultationFee.value).toBeNull();
    expect(root.textContent).not.toContain('Submit for verification');
    expect(api.fetch).toHaveBeenCalledTimes(1);
  });

  it('offers a retry instead of blank editable details when the profile fails to load', async () => {
    api.fetch.and.resolveTo(new Response('{}', { status: 503 }));
    const fixture = TestBed.createComponent(ProfessionalProfileComponent);
    fixture.componentRef.setInput('embedded', true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('form')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Retry profile');
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('Could not load profile');
  });

  function readyForReview() {
    const fixture = TestBed.createComponent(ProfessionalProfileComponent);
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('hasHours', true);
    component.loading.set(false);
    component.profile.set({ id: 'fixture', fullName: 'Dr Test', qualification: 'BDS', speciality: 'General dentistry', biography: '', experienceYears: 5, registrationNumber: 'TEST123', registrationCouncil: 'Test council', phoneE164: null, photoUrl: null, languages: [], verificationStatus: 'draft', locations: [{ id: 'practice', name: 'Practice', city: 'Noida', status: 'active' }] });
    return component;
  }

  it('groups matching hours for review without inventing missing times', () => {
    const component = readyForReview();
    const slot = { enabled: true, start: '09:00', end: '14:00' };
    expect(component.hoursSummary(JSON.stringify({ mon: slot, tue: slot, wed: { enabled: false } })))
      .toEqual(['Mon, Tue · 09:00–14:00 IST']);
    expect(component.hoursSummary({ mon: slot, tue: { ...slot, breaks: [{ start: '11:00', end: '11:30' }] } }))
      .toEqual(['Mon · 09:00–14:00 IST', 'Tue · 09:00–14:00 (breaks 11:00–11:30) IST']);
    expect(component.hoursSummary('invalid')[0]).toContain('Hours unavailable');
  });

  it('submits once and restores the action only after confirming the draft', async () => {
    const component = readyForReview();
    let finish!: (response: Response) => void;
    api.fetch.and.returnValues(new Promise(resolve => { finish = resolve; }), Promise.resolve(Response.json(component.profile())));
    const pending = component.submitVerification();
    expect(component.saving()).toBeTrue();
    expect(component.canSubmitVerification()).toBeFalse();
    await component.submitVerification();
    expect(api.fetch).toHaveBeenCalledTimes(1);
    finish(new Response('{"message":"Please try again"}', { status: 503 }));
    await pending;
    expect(component.saving()).toBeFalse();
    expect(component.canSubmitVerification()).toBeTrue();
    expect(component.checkedStatus()).toBeTrue();
    expect(api.fetch.calls.argsFor(1)).toEqual(['/api/providers/me']);
  });

  it('recognizes a pending review after a lost response without submitting again', async () => {
    const component = readyForReview();
    component.profile.update(p => ({ ...p!, verificationStatus: 'rejected' }));
    api.fetch.and.callFake(async url => {
      if (url === '/api/providers/me/submit-verification') throw new TypeError('Failed to fetch');
      return Response.json({ id: 'fixture', verificationStatus: 'pending' });
    });
    await component.submitVerification();
    await component.submitVerification();
    expect(component.profile()?.verificationStatus).toBe('pending');
    expect(component.canSubmitVerification()).toBeFalse();
    expect(api.fetch).toHaveBeenCalledTimes(2);
  });

  it('keeps status retries read-only and preserves edits without accepting another profile', async () => {
    const component = readyForReview();
    api.fetch.and.returnValues(
      Promise.resolve(new Response(null, { status: 202 })),
      Promise.resolve(new Response(null, { status: 503 })),
      Promise.resolve(Response.json({ id: 'other', verificationStatus: 'verified' })),
      Promise.resolve(Response.json({ id: 'fixture', verificationStatus: 'pending' })),
    );
    await component.submitVerification();
    expect(component.statusUnknown()).toBeTrue();
    await component.submitVerification();
    expect(api.fetch).toHaveBeenCalledTimes(2);
    component.profileForm.controls.registrationNumber.setValue('EDIT');
    component.profileForm.markAsDirty();
    await component.checkVerification();
    expect(component.statusUnknown()).toBeTrue();
    expect(component.profile()?.verificationStatus).toBe('draft');
    await component.checkVerification();
    expect(component.statusUnknown()).toBeFalse();
    expect(component.profileForm.dirty).toBeTrue();
    expect(component.profileForm.controls.registrationNumber.value).toBe('EDIT');
    expect(api.fetch.calls.allArgs().slice(1).every(args => args.length === 1 && args[0] === '/api/providers/me')).toBeTrue();
  });

  it('explains invalid professional details without making a request', async () => {
    const component = TestBed.createComponent(ProfessionalProfileComponent).componentInstance;
    await component.saveProfile();
    expect(component.error()).toContain('required professional details');
    expect(api.fetch).not.toHaveBeenCalled();
  });
  it('rejects unsupported photo files without sending them', async () => {
    const component = TestBed.createComponent(ProfessionalProfileComponent).componentInstance;
    await component.uploadPhoto({ target: { files: [new File(['svg'], 'photo.svg', { type: 'image/svg+xml' })], value: '' } } as unknown as Event);
    expect(component.error()).toContain('JPG or PNG');
    expect(api.fetch).not.toHaveBeenCalled();
  });
  it('shows an upload failure and allows another attempt', async () => {
    const component = TestBed.createComponent(ProfessionalProfileComponent).componentInstance;
    api.fetch.and.resolveTo(new Response('{"message":"Photo unavailable"}', { status: 503 }));
    await component.uploadPhoto({ target: { files: [new File(['png'], 'photo.png', { type: 'image/png' })], value: '' } } as unknown as Event);
    expect(component.error()).toContain('Photo unavailable');
    expect(component.saving()).toBeFalse();
  });

  it('explains invalid practice fees without making a request', async () => {
    const component = TestBed.createComponent(ProfessionalProfileComponent).componentInstance;
    component.locationForm.setValue({ name: 'Practice', addressLine1: 'Address', locality: '', city: 'Noida', consultationFee: -1 });
    await component.addLocation();
    expect(component.locationError()).toContain('zero or more');
    expect(api.fetch).not.toHaveBeenCalled();
  });

  it('keeps unsaved credentials and practice entries on the page instead of navigating away', async () => {
    const component = TestBed.createComponent(ProfessionalProfileComponent).componentInstance;
    component.locationForm.patchValue({ name: 'Example', addressLine1: 'Sector 18', city: 'Noida' });
    component.profileForm.controls.fullName.setValue('Edited name');
    component.profileForm.controls.fullName.markAsDirty();
    await component.addLocation();
    expect(api.fetch).not.toHaveBeenCalled();
    expect(component.locationError()).toContain('Save your professional details');
    expect(component.profileForm.controls.fullName.value).toBe('Edited name');
    expect(component.locationForm.controls.name.value).toBe('Example');
  });

  it('saves draft credentials before adding the first practice and stops on a failed save', async () => {
    const component = TestBed.createComponent(ProfessionalProfileComponent).componentInstance;
    const profile = { fullName: 'Dr Test', qualification: 'BDS', speciality: 'General dentistry', biography: '', experienceYears: 5, registrationNumber: 'TEST123', registrationCouncil: 'Test council', phoneE164: '', photoUrl: null, languages: [], verificationStatus: 'draft', locations: [] };
    component.profile.set(profile);
    component.profileForm.patchValue({ ...profile, languages: '' });
    component.profileForm.markAsDirty();
    component.locationForm.patchValue({ name: 'Practice', addressLine1: 'Address', city: 'Noida', consultationFee: 500 });
    const added = spyOn(component.locationAdded, 'emit');
    api.fetch.and.returnValues(Promise.resolve(new Response(null, { status: 400 })),
      Promise.resolve(new Response()), Promise.resolve(Response.json(profile)),
      Promise.resolve(Response.json({ id: 'saved' }, { status: 201 })));
    await component.addLocation();
    expect(api.fetch).toHaveBeenCalledTimes(1);
    expect(component.locationForm.controls.name.value).toBe('Practice');
    expect(added).not.toHaveBeenCalled();
    await component.addLocation();
    expect(api.fetch.calls.argsFor(1)[1]?.method).toBe('PATCH');
    expect(api.fetch.calls.argsFor(3)[0]).toBe('/api/providers/me/locations');
    expect(added).toHaveBeenCalledOnceWith('saved');
  });

  it('keeps the practice draft after an interrupted response and accepts a matching retry', async () => {
    const component = TestBed.createComponent(ProfessionalProfileComponent).componentInstance;
    component.locationForm.patchValue({ name: 'Practice', addressLine1: 'Address', city: 'Noida', consultationFee: 500 });
    const added = spyOn(component.locationAdded, 'emit');
    api.fetch.and.rejectWith(new TypeError('Failed to fetch'));
    await component.addLocation();
    expect(component.locationError()).toContain('Retry with the same details');
    expect(added).not.toHaveBeenCalled();
    api.fetch.and.resolveTo(Response.json({ id: 'existing' }));
    await component.addLocation();
    expect(api.fetch.calls.argsFor(1)[1]?.body).toBe(api.fetch.calls.argsFor(0)[1]?.body);
    expect(added).toHaveBeenCalledOnceWith('existing');
    expect(component.locationError()).toBeNull();
  });

  it('does not reload or emit from a destroyed practice editor', async () => {
    const fixture = TestBed.createComponent(ProfessionalProfileComponent);
    const component = fixture.componentInstance;
    component.locationForm.setValue({ name: 'Practice', addressLine1: 'Address', locality: '', city: 'Noida', consultationFee: 0 });
    let finish!: (response: Response) => void;
    api.fetch.and.returnValue(new Promise(resolve => { finish = resolve; }));
    const reload = spyOn(component, 'load');
    const saving = component.addLocation();
    expect(component.savingLocation()).toBeTrue();
    await component.addLocation();
    expect(api.fetch).toHaveBeenCalledTimes(1);
    fixture.destroy();
    finish(new Response('{}', { status: 201 }));
    await saving;
    expect(reload).not.toHaveBeenCalled();
    expect(component.savingLocation()).toBeFalse();
  });
});
