import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { AuthFacade } from '../../../core/services/auth-facade.service';
import { AuthenticatedApiService } from '../../../core/services/authenticated-api.service';
import { ClinicApiService } from '../../../core/services/clinic-api.service';
import { ClinicFormComponent } from './clinic-form.component';

describe('Clinic form recovery', () => {
  const store = jasmine.createSpyObj<ClinicApiService>('ClinicApiService', ['getById', 'getProviderVerification', 'getByHostedDomain']);

  function setup(id?: string) {
    TestBed.configureTestingModule({
      imports: [ClinicFormComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id }) } } },
        { provide: AuthFacade, useValue: { role: () => 'platform-admin', currentUser: () => null } },
        { provide: AuthenticatedApiService, useValue: {} },
        { provide: ClinicApiService, useValue: store },
      ],
    });
    return TestBed.createComponent(ClinicFormComponent);
  }

  it('does not offer to save a blank clinic after a failed edit load', async () => {
    store.getById.and.rejectWith(new Error('Offline'));
    store.getProviderVerification.and.resolveTo(null);
    const fixture = setup('sample');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#clinicForm')).toBeNull();
    expect(fixture.nativeElement.querySelector('.clinic-form-savebar')).toBeNull();
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('Retry');
  });

  it('shows the section containing the first error before any domain lookup', async () => {
    const component = setup().componentInstance;
    component.activeTab.set(6);
    await component.onSubmit();
    expect(component.activeTab()).toBe(1);
    component.form.patchValue({ name: 'Example', doctorName: 'Example', phone: '0000000000', city: 'Noida', addressLine1: 'Sector 18' });
    await component.onSubmit();
    expect(component.activeTab()).toBe(2);
    component.form.controls.bookingRefPrefix.setValue('EX');
    await component.onSubmit();
    expect(component.activeTab()).toBe(5);
    expect(component.form.controls.ownerLoginEmail.invalid).toBeTrue();
    expect(store.getByHostedDomain).not.toHaveBeenCalled();
  });
});
