import { TestBed } from '@angular/core/testing';
import { AndroidStaffExit } from './android-staff-exit.service';
import { AuthFacade } from './auth-facade.service';

describe('Android staff sign-out', () => {
  const key = 'mdp.staff-logout-pending';
  beforeEach(() => {
    document.documentElement.setAttribute('data-mdp-android','true');
    localStorage.removeItem(key);
  });
  afterEach(() => {
    localStorage.removeItem(key);
    document.documentElement.removeAttribute('data-mdp-android');
  });

  it('blocks restore and login on a pending restart', async () => {
    localStorage.setItem(key,'1');
    const fetch = spyOn(globalThis,'fetch');
    const auth = TestBed.inject(AuthFacade);
    await auth.authReady;
    await expectAsync(auth.getFreshIdToken()).toBeRejected();
    await expectAsync(auth.signInWithEmail('staff@example.test','fixture')).toBeRejected();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('locks on inaccessible storage before restoring any user', async () => {
    spyOn(Storage.prototype,'getItem').and.throwError('denied');
    const fetch = spyOn(globalThis,'fetch');
    await TestBed.inject(AuthFacade).authReady;
    expect(TestBed.inject(AndroidStaffExit).locked()).toBeTrue();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('locks during cookie rotation and ignores duplicate retry and non-204 responses', async () => {
    let finish!: (response:Response)=>void;
    const refresh = new Promise<Response>(resolve=>finish=resolve);
    const fetch = spyOn(globalThis,'fetch').and.returnValues(refresh,Promise.resolve(new Response('unconfirmed')));
    const auth = TestBed.inject(AuthFacade);
    const exit = TestBed.inject(AndroidStaffExit);
    await auth.logout(true);
    await exit.retry();
    expect(exit.locked()).toBeTrue();
    expect(localStorage.getItem(key)).toBe('1');
    finish(new Response(JSON.stringify({user:{id:'stale',role:'clinic-admin'},accessToken:'stale',expiresIn:300})));
    await auth.authReady;
    await new Promise(resolve=>setTimeout(resolve,0));
    expect(auth.currentUser()).toBeNull();
    expect(exit.busy()).toBeFalse();
    expect(exit.locked()).toBeTrue();
    expect(fetch.calls.allArgs().filter(args=>args[0]==='/api/auth/logout').length).toBe(1);
  });
});
