import { TestBed } from '@angular/core/testing';
import { MarketplaceService, type MarketplaceAvailability } from '../../../core/services/marketplace.service';
import { SlotPickerComponent } from './slot-picker.component';

describe('SlotPickerComponent', () => {
  beforeEach(() => {
    spyOn(Date, 'now').and.returnValue(Date.parse('2026-09-07T10:00:00+05:30'));
  });
  const availability: MarketplaceAvailability = {
    dentistSlug: 'sample', timezone: 'Asia/Kolkata', days: [
      { date: '2026-09-08', slots: [{ doctorId: 'one', doctorName: 'Dr. One', time: '10:00', startsAt: '2026-09-08T10:00:00+05:30' }] },
      { date: '2026-09-09', slots: [{ doctorId: 'one', doctorName: 'Dr. One', time: '11:00', startsAt: '2026-09-09T11:00:00+05:30' }] },
    ],
  };

  async function setup(failed = false, empty = false) {
    const service = jasmine.createSpyObj<MarketplaceService>('MarketplaceService', ['getAvailability']);
    if (failed) service.getAvailability.and.rejectWith(new Error('Offline'));
    else service.getAvailability.and.resolveTo(empty ? { ...availability, days: [] } : availability);
    await TestBed.configureTestingModule({ imports: [SlotPickerComponent], providers: [{ provide: MarketplaceService, useValue: service }] }).compileComponents();
    const fixture = TestBed.createComponent(SlotPickerComponent);
    fixture.componentRef.setInput('slug', 'sample');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance, service };
  }

  it('rejects a stale click and advances to the next available day at the start time', async () => {
    const { component } = await setup();
    const selected = spyOn(component.slotSelected, 'emit');
    const day = availability.days[0];
    (Date.now as jasmine.Spy).and.returnValue(Date.parse(day.slots[0].startsAt));
    component.selectSlot(day.slots[0], day);
    expect(selected).not.toHaveBeenCalled();
    expect(component.currentDay()?.date).toBe(availability.days[1].date);
    expect(component.days()[0].slots).toEqual([]);
  });

  it('keeps the chosen date through a refresh and falls back when that day fills up', async () => {
    const { component, service } = await setup();
    component.selectDate(1);
    const day = availability.days[1];
    component.selectSlot(day.slots[0], day);
    await component.loadAvailability();
    expect(component.currentDay()?.date).toBe(day.date);
    expect(component.isSelected(day, day.slots[0])).toBeTrue();
    service.getAvailability.and.resolveTo({ ...availability, days: [availability.days[0], { ...day, slots: [] }] });
    await component.loadAvailability();
    expect(component.currentDay()?.date).toBe(availability.days[0].date);
    expect(component.selectedSlotKey()).toBeNull();
  });

  it('ignores a late availability response after a more recent refresh', async () => {
    const { component, service } = await setup();
    let resolveOld!: (data: MarketplaceAvailability) => void;
    service.getAvailability.and.returnValue(new Promise(resolve => resolveOld = resolve));
    const old = component.loadAvailability();
    service.getAvailability.and.resolveTo(availability);
    await component.loadAvailability(availability.days[1].date);
    resolveOld({ ...availability, days: [] });
    await old;
    expect(component.currentDay()?.date).toBe(availability.days[1].date);
    expect(component.loading()).toBeFalse();
  });

  it('clears a selected time when the patient switches dates', async () => {
    const { fixture, component } = await setup();
    const selected = spyOn(component.slotSelected, 'emit');
    const cleared = spyOn(component.slotCleared, 'emit');
    component.selectSlot(availability.days[0].slots[0], availability.days[0]);
    expect(selected).toHaveBeenCalledWith(jasmine.objectContaining({ date: '2026-09-08', time: '10:00' }));
    (fixture.nativeElement.querySelectorAll('[aria-label="Appointment dates"] button')[1] as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(cleared).toHaveBeenCalledTimes(1);
    expect(component.selectedSlotKey()).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('11:00 AM');
  });

  it('keeps the selected time when the same date is pressed again', async () => {
    const { component } = await setup();
    component.selectSlot(availability.days[0].slots[0], availability.days[0]);
    component.selectDate(0);
    expect(component.isSelected(availability.days[0], availability.days[0].slots[0])).toBeTrue();
  });
  it('moves between dates with accessible controls and guards the available range', async () => {
    const { fixture, component } = await setup();
    const previous = fixture.nativeElement.querySelector('[aria-label="Previous appointment date"]') as HTMLButtonElement;
    const next = fixture.nativeElement.querySelector('[aria-label="Next appointment date"]') as HTMLButtonElement;
    expect(previous.disabled).toBeTrue();
    next.click(); fixture.detectChanges();
    expect(component.selectedDateIndex()).toBe(1);
    expect(next.disabled).toBeTrue();
    component.selectDate(99); component.selectDate(-1);
    expect(component.selectedDateIndex()).toBe(1);
    previous.click(); fixture.detectChanges();
    expect(component.selectedDateIndex()).toBe(0);
  });
  it('checks the requested date and only offers live evening slots', async () => {
    const { component, service } = await setup();
    component.fromDate = '2026-10-13'; component.period = 'evening';
    service.getAvailability.and.resolveTo({ ...availability, days: [{ date: '2026-10-13', slots: [
      { doctorId: 'one', doctorName: 'Dr. One', time: '10:00', startsAt: '2026-10-13T10:00:00+05:30' },
      { doctorId: 'one', doctorName: 'Dr. One', time: '18:00', startsAt: '2026-10-13T18:00:00+05:30' },
    ] }] });
    await component.loadAvailability();
    expect(service.getAvailability).toHaveBeenCalledWith('sample', 1, '2026-10-13');
    expect(component.slots().map(slot => slot.time)).toEqual(['18:00']);
  });

  it('recovers from an availability error using the retry control', async () => {
    const { fixture, component, service } = await setup(true);
    expect(fixture.nativeElement.textContent).toContain('Could not load available times');
    service.getAvailability.and.resolveTo(availability);
    (fixture.nativeElement.querySelector('[role="alert"] button') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(component.error()).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('10:00 AM');
  });

  it('offers a valid practice call link and recovers when empty availability changes', async () => {
    const { fixture, service } = await setup(false, true);
    fixture.componentRef.setInput('contactPhone', '9876543210');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('a').getAttribute('href')).toBe('tel:+919876543210');
    service.getAvailability.and.resolveTo(availability);
    (fixture.nativeElement.querySelector('button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="status"]').getAttribute('aria-label')).toContain('Loading');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('10:00 AM');
    expect(fixture.nativeElement.textContent).not.toContain('No slots available');
  });

  it('keeps empty availability recoverable without a published phone number', async () => {
    const { fixture } = await setup(false, true);
    expect(fixture.nativeElement.querySelector('a')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Check again');
    expect(fixture.nativeElement.textContent).not.toContain('call the practice');
  });
});
