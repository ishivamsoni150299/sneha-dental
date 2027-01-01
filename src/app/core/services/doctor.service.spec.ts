import { filterBookableSlots, generateSlots, normalizeTimeValue } from './doctor.service';

describe('Doctor appointment durations', () => {
  it('normalizes API LocalTime values before comparing them with form slots', () => {
    expect(normalizeTimeValue('09:30:00')).toBe('09:30');
    expect(normalizeTimeValue('09:30:00.000')).toBe('09:30');
    expect(normalizeTimeValue('9:30 AM')).toBe('09:30');
    expect(normalizeTimeValue('09:30:15')).toBe('09:30:15');
  });
  it('offers only appointments that fit fully before closing', () => {
    expect(generateSlots('09:00', '10:15')).toEqual(['09:00', '09:30']);
    expect(generateSlots('23:00', '23:59')).toEqual(['23:00']);
  });
  it('does not offer slots for reversed or too-short working hours', () => {
    expect(generateSlots('17:00', '09:00')).toEqual([]);
    expect(generateSlots('09:00', '09:15')).toEqual([]);
  });
});

describe('IST slot cutoff', () => {
  it('rejects elapsed clinic times even on a UTC device across New Year', () => {
    const slots = ['00:00','00:01','12:02 AM','23:59'];
    expect(filterBookableSlots('2028-01-01',slots,new Date('2027-12-31T18:29Z'))).toEqual(slots);
    const now = new Date('2027-12-31T18:31Z');
    expect(filterBookableSlots('2027-12-31',slots,now)).toEqual([]);
    expect(filterBookableSlots('2028-01-01',slots,now)).toEqual(['12:02 AM','23:59']);
  });
});
