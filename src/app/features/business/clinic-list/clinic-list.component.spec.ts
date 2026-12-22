import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthenticatedApiService } from '../../../core/services/authenticated-api.service';
import { ClinicListComponent } from './clinic-list.component';

describe('Platform clinic list', () => {
  const clinic = { id: 'sample', name: 'Example Dental', active: true, city: 'Noida' };

  async function setup() {
    const fetch = jasmine.createSpy<AuthenticatedApiService['fetch']>('fetch');
    fetch.and.resolveTo(new Response(JSON.stringify([clinic])));
    TestBed.configureTestingModule({
      imports: [ClinicListComponent],
      providers: [provideRouter([]), { provide: AuthenticatedApiService, useValue: { fetch } }],
    });
    const fixture = TestBed.createComponent(ClinicListComponent);
    const list = fixture.componentInstance;
    await list.load();
    list.toggleOperations(clinic.id);
    list.requestDelete(list.clinics()[0]);
    return { list, fetch };
  }

  it('keeps the clinic and explains linked records rather than inviting another delete', async () => {
    const { list, fetch } = await setup();
    fetch.and.resolveTo(new Response(null, { status: 409 }));
    await list.confirmRemove();
    expect(list.deleteError()?.message).toContain('Linked records');
    expect(list.confirmDelete()?.id).toBe(clinic.id);
    expect(list.totalCount()).toBe(1);
    await list.confirmRemove();
    expect(fetch).toHaveBeenCalledTimes(2);
    list.cancelDelete();
    expect(list.deleteError()).toBeNull();
  });

  it('sends one delete, retains the row until success and resets stale filters', async () => {
    const { list, fetch } = await setup();
    list.search.set('Noida');
    let finish!: (response: Response) => void;
    fetch.and.returnValue(new Promise(resolve => { finish = resolve; }));
    const removal = list.confirmRemove();
    await list.confirmRemove();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenCalledWith('/api/admin/clinics/sample', { method: 'DELETE' });
    expect(list.totalCount()).toBe(1);
    finish(new Response(null, { status: 204 }));
    await removal;
    expect(list.totalCount()).toBe(0);
    expect(list.confirmDelete()).toBeNull();
    expect(list.search()).toBe('');
  });

  it('does not claim a deletion succeeded when the network drops', async () => {
    const { list, fetch } = await setup();
    fetch.and.rejectWith(new TypeError('Offline'));
    await list.confirmRemove();
    expect(list.deleteError()?.message).toContain('Refresh');
    expect(list.totalCount()).toBe(1);
    expect(list.deleting()).toBeNull();
  });
});
