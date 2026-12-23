import { TestBed } from '@angular/core/testing';
import { AuthFacade } from '../../../core/services/auth-facade.service';
import { PasswordLoginComponent } from './password-login.component';

describe('PasswordLoginComponent', () => {
  const setup = (signup = false, portal = 'clinic') => {
    const auth = jasmine.createSpyObj('AuthFacade', ['signInWithEmail', 'signInProfessional', 'createAccountWithEmail', 'createProfessionalAccount', 'generateRecoveryCode', 'role', 'logout'], { authReady: Promise.resolve() });
    auth.generateRecoveryCode.and.resolveTo('private-recovery-code');
    auth.signInWithEmail.and.resolveTo('clinic-admin');
    auth.createAccountWithEmail.and.resolveTo({});
    auth.role.and.returnValue('incomplete-signup');
    auth.logout.and.resolveTo();
    TestBed.configureTestingModule({ imports: [PasswordLoginComponent], providers: [{ provide: AuthFacade, useValue: auth }] });
    const fixture = TestBed.createComponent(PasswordLoginComponent);
    fixture.componentRef.setInput('signup', signup);
    fixture.componentRef.setInput('portal', portal);
    const component = fixture.componentInstance;
    component.form.patchValue({ email: 'owner@example.com', password: 'test-password', confirm: 'test-password' });
    return { component, auth, fixture };
  };
  it('signs in directly with a password', async () => {
    const { component, auth } = setup();
    const emit = spyOn(component.authenticated, 'emit');
    await component.submit();
    expect(auth.signInWithEmail).toHaveBeenCalledWith('owner@example.com', 'test-password');
    expect(emit).toHaveBeenCalledWith('clinic-admin');
  });
  it('creates an account and continues setup without an email link', async () => {
    const { component, auth } = setup(true);
    const emit = spyOn(component.authenticated, 'emit');
    await component.submit();
    expect(auth.createAccountWithEmail).toHaveBeenCalled();
    expect(component.recoveryCode()).toBe('private-recovery-code');
    component.continueAfterSignup();
    expect(emit).toHaveBeenCalledWith('incomplete-signup');
  });
  it('rejects mismatched passwords before making a request', async () => {
    const { component, auth } = setup(true);
    component.form.controls.confirm.setValue('different');
    await component.submit();
    expect(auth.createAccountWithEmail).not.toHaveBeenCalled();
    expect(component.error()).toContain('do not match');
  });
  it('retries recovery alone, prevents double submission and clears signup credentials', async () => {
    const { component, auth, fixture } = setup(true);
    fixture.detectChanges();
    auth.generateRecoveryCode.and.rejectWith(new Error('Offline'));
    await component.submit();
    fixture.detectChanges();
    expect(component.accountCreated()).toBeTrue();
    expect(component.form.controls.password.value).toBe('');
    expect(component.form.controls.confirm.value).toBe('');
    expect(fixture.nativeElement.textContent).toContain('Recovery code unavailable');
    expect(fixture.nativeElement.textContent).not.toContain('Save your recovery code');
    const emit = spyOn(component.authenticated, 'emit');
    auth.generateRecoveryCode.and.resolveTo('replacement');
    const retry = component.retryRecovery('test-password');
    component.continueAfterSignup();
    expect(emit).not.toHaveBeenCalled();
    await Promise.all([retry, component.retryRecovery('test-password'), component.submit()]);
    await component.retryRecovery('test-password');
    expect(auth.createAccountWithEmail).toHaveBeenCalledTimes(1);
    expect(auth.generateRecoveryCode).toHaveBeenCalledTimes(2);
    expect(component.recoveryCode()).toBe('replacement');
    expect(component.busy()).toBeFalse();
  });
  it('returns the actual role for routing without destroying a valid session', async () => {
    const { component, auth } = setup(false, 'platform');
    const emit = spyOn(component.authenticated, 'emit');
    await component.submit();
    expect(auth.logout).not.toHaveBeenCalled();
    expect(emit).toHaveBeenCalledWith('clinic-admin');
  });
  it('offers a fresh session check after recovery authorization fails without logging out', async () => {
    const { component, auth, fixture } = setup(true);
    fixture.detectChanges();
    auth.generateRecoveryCode.and.rejectWith({ code: 'auth/invalid-credential' });
    await component.submit();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('a[href="/account"]').textContent).toContain('Reopen sign-in');
    expect(auth.logout).not.toHaveBeenCalled();
    expect(auth.createAccountWithEmail).toHaveBeenCalledTimes(1);
    expect(auth.generateRecoveryCode).toHaveBeenCalledTimes(1);
  });
});
