import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { AuthenticatedApiService } from '../../core/services/authenticated-api.service';
import { AuthFacade } from '../../core/services/auth-facade.service';
import { ProfessionalWorkspaceComponent } from './professional-workspace.component';

describe('ProfessionalWorkspaceComponent', () => {
  let api: jasmine.SpyObj<AuthenticatedApiService>;
  beforeEach(() => {
    api = jasmine.createSpyObj('AuthenticatedApiService', ['fetch']);
    TestBed.configureTestingModule({
      imports: [ProfessionalWorkspaceComponent],
      providers: [
        provideRouter([]),
        { provide: AuthenticatedApiService, useValue: api },
        // The real facade schedules a session restore that can outlive this fixture.
        { provide: AuthFacade, useValue: jasmine.createSpyObj<AuthFacade>('AuthFacade', ['logout']) },
      ],
    });
  });
  it('loads existing breaks and days off and preserves them on save', async () => {
    const component = TestBed.createComponent(ProfessionalWorkspaceComponent).componentInstance;
    component.practices.set([{ id: 'location-1', name: 'Practice', city: 'Noida', status: 'active', schedule: JSON.stringify({ mon: { enabled: true, start: '09:00', end: '17:00', breaks: [{ start: '13:00', end: '14:00' }] }, daysOff: ['2026-12-25'] }) }]);
    component.selectLocation('location-1');
    expect(component.hours[0].breaks.length).toBe(1);
    expect(component.hours[1].enabled).toBeFalse();
    api.fetch.and.resolveTo(new Response('{}'));
    await component.saveSchedule();
    const body = JSON.parse(String(api.fetch.calls.mostRecent().args[1]?.body));
    expect(body.schedule.mon.breaks).toEqual([{ start: '13:00', end: '14:00' }]);
    expect(body.schedule.daysOff).toEqual(['2026-12-25']);
    expect(api.fetch.calls.mostRecent().args[0]).toBe('/api/providers/me/locations/location-1/schedule');
  });
  it('copies independent weekday breaks without touching weekends or replacing edited hours', () => {
    const component = TestBed.createComponent(ProfessionalWorkspaceComponent).componentInstance;
    component.selectLocation('practice');
    component.hours[0] = { enabled: true, start: '10:00', end: '18:00', breaks: [{ start: '12:00', end: '13:00' }] };
    component.hours[2].start = '08:00';
    expect(component.copyTargets()).toEqual([1, 3, 4]);
    component.copyMonday();
    component.hours[1].breaks[0].start = '12:30';
    expect(component.hours[4]).toEqual(component.hours[0]);
    expect(component.hours[0].breaks[0].start).toBe('12:00');
    expect(component.hours[5].enabled).toBeFalse();
    expect(component.hours[2].start).toBe('08:00');
    expect(component.hours[2].enabled).toBeFalse();
    expect(component.copyTargets()).toEqual([]);
  });
  it('skips shorter shifts, explicitly closed days and saved breaks when copying Monday', () => {
    const component = TestBed.createComponent(ProfessionalWorkspaceComponent).componentInstance;
    component.selectLocation('first');
    component.hours[0].enabled = true;
    component.hours[2].enabled = true;
    component.hours[2].end = '12:00';
    component.editedDays.add(3);
    component.hours[4].breaks.push({ start: '12:30', end: '13:30' });
    expect(component.copyTargetNames()).toBe('Tue');
    component.copyMonday();
    expect(component.hours[1].enabled).toBeTrue();
    expect(component.hours[2].end).toBe('12:00');
    expect(component.hours[3].enabled).toBeFalse();
    expect(component.hours[4].breaks.length).toBe(1);
    component.selectLocation('second');
    component.hours[0].enabled = true;
    expect(component.copyTargets()).toEqual([1, 2, 3, 4]);
  });
  it('prevents duplicate dates and keeps days off separate by practice', () => {
    const component = TestBed.createComponent(ProfessionalWorkspaceComponent).componentInstance;
    const input = document.createElement('input');
    input.type = 'date';
    input.value = '2027-03-15';
    component.addDayOff(input);
    input.value = '2027-03-15';
    component.addDayOff(input);
    expect(component.daysOff).toEqual(['2027-03-15']);
    expect(component.dateError()).toContain('already');
    component.selectLocation('another');
    expect(component.daysOff).toEqual([]);
    expect(component.dateError()).toBeNull();
  });
  it('blocks overlapping or out-of-shift breaks before saving and accepts adjacent intervals in either order', async () => {
    const component = TestBed.createComponent(ProfessionalWorkspaceComponent).componentInstance;
    component.practices.set([{ id: 'a', name: 'A', city: 'Delhi', status: 'active', schedule: {} }]);
    component.selectLocation('a');
    const mon = component.hours[0];
    mon.enabled = true;
    mon.breaks = [{ start: '13:00', end: '14:00' }, { start: '12:00', end: '13:01' }];
    expect(component.breakError(mon, 1)).toContain('overlaps break 1');
    expect(component.copyTargets()).toEqual([]);
    await component.saveSchedule();
    expect(api.fetch).not.toHaveBeenCalled();
    mon.breaks[1].start = '08:00';
    expect(component.breakError(mon, 1)).toContain('working hours');
    mon.breaks[1] = { start: '12:00', end: '13:00' };
    expect(component.breakError(mon, 1)).toBe('');
    api.fetch.and.resolveTo(new Response(null, { status: 204 }));
    await component.saveSchedule();
    expect(api.fetch).toHaveBeenCalledTimes(1);
    expect(component.hasChanges()).toBeFalse();
  });

  it('retains independent location drafts and never redirects a pending save to another practice', async () => {
    const component = TestBed.createComponent(ProfessionalWorkspaceComponent).componentInstance;
    component.practices.set(['a', 'b'].map(id => ({ id, name: id, city: 'Delhi', status: 'active', schedule: {} })));
    component.selectLocation('a');
    component.hours[0].enabled = true;
    component.daysOff = ['2030-03-14'];
    component.editedDays.add(3);
    component.selectLocation('b');
    expect(component.hasChanges()).toBeFalse();
    component.pendingDate = '2030-05-01';
    component.selectLocation('a');
    expect(component.daysOff).toEqual(['2030-03-14']);
    expect(component.copyTargets()).toEqual([1, 2, 4]);
    let finish!: (value: Response) => void;
    api.fetch.and.returnValue(new Promise(resolve => { finish = resolve; }));
    const saving = component.saveSchedule();
    component.selectLocation('b');
    await component.saveSchedule();
    expect(component.selectedId).toBe('a');
    expect(api.fetch).toHaveBeenCalledTimes(1);
    expect(api.fetch.calls.first().args[0]).toBe('/api/providers/me/locations/a/schedule');
    finish(new Response(null, { status: 204 }));
    await saving;
    component.selectLocation('b');
    expect(component.pendingDate).toBe('2030-05-01');
    component.discardHours();
    expect(component.pendingDate).toBe('');
    expect(component.hasChanges()).toBeFalse();
    component.selectLocation('a');
    expect(component.hours[0].enabled).toBeTrue();
    expect(api.fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps schedule edits after a conflict and shows the error', async () => {
    const component = TestBed.createComponent(ProfessionalWorkspaceComponent).componentInstance;
    component.practices.set([{ id: 'location-1', name: 'Practice', city: 'Noida', status: 'active', schedule: {} }]);
    component.selectLocation('location-1');
    component.hours[0].enabled = true;
    api.fetch.and.resolveTo(new Response(JSON.stringify({ detail: 'Reschedule affected appointments first.' }), { status: 409 }));
    await component.saveSchedule();
    expect(component.error()).toContain('Reschedule');
    expect(component.hours[0].enabled).toBeTrue();
    expect(component.saving()).toBeFalse();
  });
  it('keeps the weekday controls aligned when switching immediately after a toggle', async () => {
    spyOn(ProfessionalWorkspaceComponent.prototype, 'ngOnInit').and.resolveTo();
    const fixture = TestBed.createComponent(ProfessionalWorkspaceComponent);
    const component = fixture.componentInstance;
    component.practices.set(['a', 'b'].map(id => ({ id, name: id, city: 'Delhi', status: 'active', schedule: {} })));
    component.selectLocation('a');
    component.tab.set('availability');
    fixture.detectChanges();
    await fixture.whenStable();
    const tuesday = () => fixture.nativeElement.querySelector('[aria-label="Tuesday"] input') as HTMLInputElement;
    tuesday().click();
    component.selectLocation('b');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(tuesday().checked).toBeFalse();
    expect(component.hours[1].enabled).toBeFalse();
    component.selectLocation('a');
    fixture.detectChanges();
    expect(tuesday().checked).toBeTrue();
    expect(component.hours[1].enabled).toBeTrue();
  });

  it('only asks for a practice choice when more than one practice exists', () => {
    const practice = { id: 'location-1', name: 'Practice One', city: 'Noida', status: 'active', schedule: {} };
    spyOn(ProfessionalWorkspaceComponent.prototype, 'ngOnInit').and.resolveTo();
    const fixture = TestBed.createComponent(ProfessionalWorkspaceComponent);
    const component = fixture.componentInstance;
    component.practices.set([practice]);
    component.selectLocation(practice.id);
    component.tab.set('availability');
    fixture.detectChanges();
    const page = fixture.nativeElement as HTMLElement;
    expect(page.querySelector('select')).toBeNull();
    expect(page.textContent).toContain('Practice One');
    component.practices.set([practice, { ...practice, id: 'location-2', name: 'Practice Two' }]);
    fixture.detectChanges();
    expect(page.querySelector('select')?.options.length).toBe(2);
    expect(component.selectedId).toBe('location-1');
  });
  it('opens profile setup for an unverified dentist', async () => {
    api.fetch.and.callFake(async url => new Response(
      url === '/api/providers/me' ? JSON.stringify({ verificationStatus: 'draft', locations: [] }) : '[]',
      { headers: { 'Content-Type': 'application/json' } },
    ));
    const component = TestBed.createComponent(ProfessionalWorkspaceComponent).componentInstance;
    await component.ngOnInit();
    expect(component.tab()).toBe('profile');
    expect(component.hasBookableHours()).toBeFalse();
  });
  it('keeps the selected task in the URL for reloads', () => {
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const component = TestBed.createComponent(ProfessionalWorkspaceComponent).componentInstance;
    component.selectTab('availability');
    expect(component.tab()).toBe('availability');
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { tab: 'availability' }, queryParamsHandling: 'merge' }));
    component.saving.set(true);
    component.selectTab('profile');
    expect(component.tab()).toBe('availability');
  });
  it('does not mount the profile editor while deciding which task to open', async () => {
    api.fetch.and.callFake(async url => new Response(url === '/api/providers/me'
      ? JSON.stringify({ verificationStatus: 'verified', locations: [] }) : '[]'));
    const fixture = TestBed.createComponent(ProfessionalWorkspaceComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-professional-profile')).toBeNull();
    await fixture.whenStable();
    expect(api.fetch).toHaveBeenCalledTimes(2);
  });

  it('does not show visits from the previous filter when the new view fails', async () => {
    const component = TestBed.createComponent(ProfessionalWorkspaceComponent).componentInstance;
    api.fetch.and.resolveTo(new Response('[{"id":"one"}]'));
    await component.loadVisits();
    component.view.set('history');
    api.fetch.and.resolveTo(new Response('{"detail":"History unavailable"}', { status: 503 }));
    await component.loadVisits();
    expect(component.visits()).toEqual([]);
    expect(component.visitError()).toBe('History unavailable');
    expect(component.error()).toBeNull();
  });

  it('opens appointments for a verified dentist', async () => {
    api.fetch.and.callFake(async url => new Response(
      url === '/api/providers/me' ? JSON.stringify({ verificationStatus: 'verified', locations: [] }) : '[]',
      { headers: { 'Content-Type': 'application/json' } },
    ));
    const component = TestBed.createComponent(ProfessionalWorkspaceComponent).componentInstance;
    await component.ngOnInit();
    expect(component.tab()).toBe('appointments');
  });

  it('waits for the saved practice instead of opening hours for the first location', async () => {
    const component = TestBed.createComponent(ProfessionalWorkspaceComponent).componentInstance;
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const first = { id: 'first', status: 'active', schedule: {} };
    api.fetch.and.resolveTo(Response.json({ locations: [first] }));
    await component.onLocationAdded('saved');
    expect(component.practicesError()).toContain('saved practice');
    api.fetch.and.resolveTo(Response.json({ locations: [first, { ...first, id: 'saved' }] }));
    await component.loadPractices();
    expect(component.selectedId).toBe('saved');
    expect(component.practicesError()).toBeNull();
    expect(api.fetch.calls.allArgs().every(args => args[0] === '/api/providers/me')).toBeTrue();
  });

  it('keeps failed practice loading separate from appointment errors and clears it on retry', async () => {
    const component = TestBed.createComponent(ProfessionalWorkspaceComponent).componentInstance;
    component.error.set('Appointment update failed');
    api.fetch.and.resolveTo(new Response('{"message":"Locations unavailable"}', { status: 503 }));
    await component.loadPractices();
    expect(component.practicesError()).toBe('Locations unavailable');
    expect(component.error()).toBe('Appointment update failed');
    api.fetch.and.resolveTo(new Response('{"locations":[],"verificationStatus":"draft"}'));
    await component.loadPractices();
    expect(component.practicesError()).toBeNull();
    expect(component.error()).toBe('Appointment update failed');
  });

  it('shows a readable visit date and time without expanding private details', () => {
    const visit = { id: 'one', booking_ref: 'REF-ONE', patient_name: 'Asha', phone_e164: '+919999999999', service: 'Consultation', date: '2026-10-11', time: '14:30:00', status: 'pending', source: 'marketplace', location_name: 'Practice' };
    const fixture = TestBed.createComponent(ProfessionalWorkspaceComponent);
    const component = fixture.componentInstance;
    spyOn(component, 'loadVisits').and.resolveTo();
    spyOn(component, 'loadPractices').and.resolveTo();
    component.tab.set('appointments');
    component.visits.set([visit]);
    fixture.detectChanges();
    const card = fixture.nativeElement.querySelector('.professional-visit-card');
    expect(card.querySelector('time').textContent).toContain('Sun, 11 Oct 2026');
    expect(card.textContent).toMatch(/2:30\s*PM\s+IST/i);
    expect(card.querySelector('details').open).toBeFalse();
  });

  it('prioritizes pending requests and finds patients without another screen', () => {
    const component = TestBed.createComponent(ProfessionalWorkspaceComponent).componentInstance;
    const visit = { id: 'one', booking_ref: 'REF-ONE', patient_name: 'Asha', phone_e164: '+919999999999', service: 'Consultation', date: '2026-10-11', time: '10:00', status: 'confirmed', source: 'marketplace', location_name: 'Practice' };
    component.visits.set([visit, { ...visit, id: 'two', patient_name: 'Rahul', status: 'pending' }]);
    expect(component.visibleVisits()[0].id).toBe('two');
    component.search.set('asha');
    expect(component.visibleVisits().map(item => item.id)).toEqual(['one']);
  });
});
