import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AnalyticsService } from '../../core/services/analytics.service';
import { RequestDentistComponent } from './request-dentist.component';

describe('Dentist request', () => {
  function setup() {
    TestBed.configureTestingModule({
      imports: [RequestDentistComponent],
      providers: [provideRouter([]), { provide: AnalyticsService, useValue: { trackEvent: jasmine.createSpy() } }],
    });
    const fixture = TestBed.createComponent(RequestDentistComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    component.form.patchValue({ location: 'Noida', problem: 'Cleaning', name: 'Test', mobile: '9876543210', consent: true });
    const post = spyOn(window, 'fetch').and.resolveTo(new Response(null, { status: 201 }));
    return { fixture, component, post };
  }

  it('refreshes search suggestions without overwriting patient edits', () => {
    const { fixture, component } = setup();
    component.form.controls.problem.markAsDirty();
    fixture.componentRef.setInput('location', 'Delhi');
    fixture.componentRef.setInput('problem', 'Checkup');
    fixture.detectChanges();
    expect(component.form.controls.location.value).toBe('Delhi');
    expect(component.form.controls.problem.value).toBe('Cleaning');
  });

  it('links blank and malformed fields to their own correction messages', async () => {
    const { fixture, component, post } = setup();
    component.form.patchValue({ name: '   ', email: 'not-an-email' });
    await component.submit();
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    for (const field of ['name', 'email']) {
      const input = root.querySelector(`[formcontrolname="${field}"]`);
      expect(input?.getAttribute('aria-invalid')).toBe('true');
      expect(root.querySelector(`#${input?.getAttribute('aria-describedby')}`)?.textContent).toBeTruthy();
    }
    expect(post).not.toHaveBeenCalled();
  });

  it('rejects dates beyond the API window and clears stale dates for flexible requests', async () => {
    const { fixture, component, post } = setup();
    component.form.patchValue({ schedule: 'preferred', preferredDate: '2099-12-31', preferredTime: '11:00' });
    fixture.detectChanges();
    await component.submit();
    expect(post).not.toHaveBeenCalled();
    component.form.controls.schedule.setValue('flexible');
    fixture.detectChanges();
    await component.submit();
    const body = JSON.parse(String(post.calls.mostRecent().args[1]?.body));
    expect(body.preferredDate).toBeNull();
    expect(body.preferredTime).toBeNull();
    expect(component.sent()).toBeTrue();
  });

  it('keeps details after a network failure and does not expose browser diagnostics', async () => {
    const { component, post } = setup();
    post.and.rejectWith(new TypeError('Failed to fetch'));
    await component.submit();
    expect(component.error()).toContain('connection');
    expect(component.form.controls.problem.value).toBe('Cleaning');
    expect(component.busy()).toBeFalse();
  });
});
