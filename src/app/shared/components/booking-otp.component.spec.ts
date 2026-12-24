import { TestBed } from '@angular/core/testing';
import { BookingOtpComponent } from './booking-otp.component';
import { AnalyticsService } from '../../core/services/analytics.service';

describe('booking mobile verification', () => {
  beforeEach(() => TestBed.configureTestingModule({ imports: [BookingOtpComponent], providers: [{ provide: AnalyticsService, useValue: { trackEvent: jasmine.createSpy() } }] }));
  it('focuses the code field and uses Enter for verification without submitting the booking', async () => {
    const fetch = spyOn(globalThis, 'fetch').and.callFake(async url =>
      Response.json(String(url).endsWith('/verify') ? { proof: 'test-only' } : { required: true, available: true }));
    const fixture = TestBed.createComponent(BookingOtpComponent);
    fixture.componentRef.setInput('phone', '9999999999');
    fixture.detectChanges();
    await fixture.whenStable();
    await fixture.componentInstance.send();
    fixture.detectChanges();
    const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    input.value = '123456';
    input.dispatchEvent(new Event('input'));
    const verify = spyOn(fixture.componentInstance, 'verify').and.callThrough();
    const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
    input.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBeTrue();
    expect(verify).toHaveBeenCalledTimes(1);
    await verify.calls.mostRecent().returnValue;
    fixture.detectChanges();
    expect(fetch.calls.mostRecent().args[0]).toBe('/api/public/booking-verification/verify');
    expect(fixture.componentInstance.canSubmit()).toBeTrue();
    expect(document.activeElement?.getAttribute('role')).toBe('status');
  });
  it('blocks submission until verification and invalidates proof when the phone changes', async () => {
    spyOn(globalThis, 'fetch').and.callFake(async url => new Response(JSON.stringify(String(url).endsWith('/verify') ? { proof: 'temporary-proof' } : { required: true, available: true }), { status: 200 }));
    const fixture = TestBed.createComponent(BookingOtpComponent); fixture.componentRef.setInput('phone', '9999999999');
    fixture.detectChanges(); await fixture.whenStable();
    expect(fixture.componentInstance.canSubmit()).toBeFalse();
    await fixture.componentInstance.send(); fixture.componentInstance.code.set('123456'); await fixture.componentInstance.verify();
    expect(fixture.componentInstance.canSubmit()).toBeTrue();
    fixture.componentRef.setInput('phone', '8888888888'); fixture.detectChanges();
    expect(fixture.componentInstance.canSubmit()).toBeFalse(); expect(fixture.componentInstance.proof()).toBe('');
  });
  it('fails closed when verification settings cannot be loaded', async () => {
    spyOn(globalThis, 'fetch').and.resolveTo(new Response('{}', { status: 503 }));
    const fixture = TestBed.createComponent(BookingOtpComponent); fixture.detectChanges(); await fixture.whenStable();
    expect(fixture.componentInstance.canSubmit()).toBeFalse();
  });
});
