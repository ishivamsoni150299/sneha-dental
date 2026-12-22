import { TestBed } from '@angular/core/testing';
import { AuthFacade } from '../../core/services/auth-facade.service';
import { PatientRequestsComponent } from './patient-requests.component';

describe('Patient request inbox', () => {
  it('keeps overlapping saves independent and rolls back only the failed row', async () => {
    TestBed.configureTestingModule({
      imports: [PatientRequestsComponent],
      providers: [{ provide: AuthFacade, useValue: { getFreshIdToken: async () => 'test' } }],
    });
    const rows = ['one', 'two'].map(id => ({ id, patient_name: id, status: 'new' }));
    let finishFirst!: (response: Response) => void;
    const first = new Promise<Response>(resolve => { finishFirst = resolve; });
    spyOn(window, 'fetch').and.returnValues(Promise.resolve(Response.json(rows)), first,
      Promise.resolve(new Response(null, { status: 500 })));
    const fixture = TestBed.createComponent(PatientRequestsComponent);
    const load = spyOn(fixture.componentInstance, 'load').and.callThrough();
    fixture.detectChanges();
    await load.calls.mostRecent().returnValue;
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const selects = root.querySelectorAll('select');
    const requests = fixture.componentInstance.requests();
    selects[0].value = 'contacted';
    const pending = fixture.componentInstance.update(requests[0], selects[0]);
    selects[1].value = 'closed';
    await fixture.componentInstance.update(requests[1], selects[1]);
    fixture.detectChanges();
    expect(selects[0].disabled).toBeTrue();
    expect(selects[1].disabled).toBeFalse();
    expect(selects[1].value).toBe('new');
    finishFirst(new Response());
    await pending;
    fixture.detectChanges();
    expect(selects[0].disabled).toBeFalse();
    expect(selects[0].value).toBe('contacted');
    expect(root.querySelectorAll('article')[1].querySelector('[role=alert]')).not.toBeNull();
  });
});
