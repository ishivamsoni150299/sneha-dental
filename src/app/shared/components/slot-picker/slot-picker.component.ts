import {
  ChangeDetectionStrategy,
  DOCUMENT,
  Component,
  EventEmitter,
  Input,
  OnInit,
  Output,
  inject,
  signal,
  computed,
  ElementRef,
  Injector,
  afterNextRender,
  DestroyRef,
  HostListener,
  NgZone,
  PLATFORM_ID,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { phoneHref } from '../../../core/utils/phone';
import { appointmentDayLabel } from '../../../core/utils/date-input';
import {
  MarketplaceService,
  type MarketplaceAvailability,
  type MarketplaceAvailabilityDay,
  type MarketplaceAvailabilitySlot,
} from '../../../core/services/marketplace.service';

export interface SelectedSlot {
  doctorId: string;
  doctorName: string;
  date: string;
  time: string;
}

@Component({
  selector: 'app-slot-picker',
  standalone: true,
  templateUrl: './slot-picker.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SlotPickerComponent implements OnInit {
  readonly androidApp = !!inject(DOCUMENT).documentElement.dataset["mdpAndroid"];
  private readonly marketplace = inject(MarketplaceService);
  private readonly element: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly injector = inject(Injector);
  private destroyed = false;
  private availabilityRequest = 0;

  constructor() {
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(() => { this.destroyed = true; });
    if (isPlatformBrowser(inject(PLATFORM_ID))) {
      const timer = inject(NgZone).runOutsideAngular(() =>
        window.setInterval(() => this.refreshClock(), 30000));
      destroyRef.onDestroy(() => window.clearInterval(timer));
    }
  }

  @Input({ required: true }) slug!: string;
  @Input() compact = false;
  @Input() contactPhone = '';
  @Input() fromDate = '';
  @Input() period: 'any' | 'morning' | 'afternoon' | 'evening' = 'any';
  readonly phoneHref = phoneHref;
  @Output() slotSelected = new EventEmitter<SelectedSlot>();
  @Output() slotCleared = new EventEmitter<void>();

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly availability = signal<MarketplaceAvailability | null>(null);
  readonly selectedDateIndex = signal(0);
  readonly selectedSlotKey = signal<string | null>(null);

  private readonly now = signal(Date.now());
  readonly days = computed(() => this.availability()?.days.map(day => ({
    ...day, slots: day.slots.filter(slot => Date.parse(slot.startsAt) > this.now()),
  })) ?? []);
  readonly currentDay = computed(() => this.days()[this.selectedDateIndex()] ?? null);
  readonly slots = computed(() => this.currentDay()?.slots ?? []);
  readonly groups = computed(() => ['Morning', 'Afternoon', 'Evening'].map((label, index) => ({
    label, slots: this.slots().filter(slot => this.periodIndex(slot) === index),
  })).filter(group => group.slots.length));
  readonly nextSlot = computed(() => this.days().find(day => day.slots.length)?.slots[0]);
  readonly multipleDoctors = computed(() => new Set(this.slots().map(slot => slot.doctorId)).size > 1);
  readonly hasAnySlots = computed(() => this.days().some(day => day.slots.length > 0));

  async ngOnInit(): Promise<void> {
    await this.loadAvailability();
  }

  private periodIndex(slot: MarketplaceAvailabilitySlot): number {
    const hour = Number(slot.time.split(':')[0]);
    return hour < 12 ? 0 : hour < 17 ? 1 : 2;
  }

  @HostListener('document:visibilitychange')
  refreshClock(): void {
    if (document.hidden) return;
    const hadSlots = this.slots().length > 0;
    this.now.set(Date.now());
    if (hadSlots && !this.slots().length && this.hasAnySlots()) {
      this.selectedDateIndex.set(this.days().findIndex(day => day.slots.length > 0));
      this.revealSelectedDate();
    }
  }

  async loadAvailability(preferredDate = this.currentDay()?.date): Promise<void> {
    const request = ++this.availabilityRequest;
    this.loading.set(true);
    this.error.set(null);
    try {
      const data = this.fromDate
        ? await this.marketplace.getAvailability(this.slug, 1, this.fromDate)
        : await this.marketplace.getAvailability(this.slug, 7);
      if (request !== this.availabilityRequest || this.destroyed) return;
      const period = ['morning', 'afternoon', 'evening'].indexOf(this.period);
      this.now.set(Date.now());
      this.availability.set({ ...data, days: data.days.map(day => ({
        ...day, slots: day.slots.filter(slot => period < 0 || this.periodIndex(slot) === period)
          .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt)),
      })) });
      // The seven-day window can shift while the patient enters their details.
      const days = this.days();
      const preferred = days.findIndex(day => day.date === preferredDate && day.slots.length > 0);
      const index = preferred >= 0 ? preferred : days.findIndex(day => day.slots.length > 0);
      this.selectedDateIndex.set(Math.max(index, 0));
      const day = this.currentDay();
      if (!day?.slots.some(slot => this.isSelected(day, slot))) this.selectedSlotKey.set(null);
    } catch {
      if (request === this.availabilityRequest) this.error.set('Could not load available times. Please try again.');
    } finally {
      if (request === this.availabilityRequest) {
        this.loading.set(false);
        this.revealSelectedDate();
      }
    }
  }

  selectDate(index: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.days().length || index === this.selectedDateIndex()) return;
    this.selectedDateIndex.set(index);
    this.selectedSlotKey.set(null);
    this.slotCleared.emit();
    this.revealSelectedDate();
  }

  private revealSelectedDate(): void {
    if (this.destroyed) return;
    afterNextRender(() => {
      const strip = this.element.nativeElement.querySelector<HTMLElement>('[aria-label="Appointment dates"]');
      const selected = strip?.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (!strip || !selected) return;
      const item = selected.getBoundingClientRect(), viewport = strip.getBoundingClientRect();
      if (item.left < viewport.left) strip.scrollLeft -= viewport.left - item.left;
      else if (item.right > viewport.right) strip.scrollLeft += item.right - viewport.right;
    }, { injector: this.injector });
  }

  selectSlot(slot: MarketplaceAvailabilitySlot, day: MarketplaceAvailabilityDay): void {
    if (!(Date.parse(slot.startsAt) > Date.now())) {
      this.refreshClock();
      return;
    }
    const key = `${day.date}-${slot.doctorId}-${slot.time}`;
    this.selectedSlotKey.set(key);
    this.slotSelected.emit({
      doctorId: slot.doctorId,
      doctorName: slot.doctorName,
      date: day.date,
      time: slot.time,
    });
  }

  slotKey(day: MarketplaceAvailabilityDay, slot: MarketplaceAvailabilitySlot): string {
    return `${day.date}-${slot.doctorId}-${slot.time}`;
  }

  isSelected(day: MarketplaceAvailabilityDay, slot: MarketplaceAvailabilitySlot): boolean {
    return this.selectedSlotKey() === this.slotKey(day, slot);
  }

  formatDayLabel(dateStr: string): string {
    return appointmentDayLabel(dateStr, this.availability()?.timezone, new Date(this.now())).split(',')[0];
  }

  formatDate(dateStr: string): string {
    return new Date(`${dateStr}T00:00:00`).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
    });
  }

  formatTime(time: string): string {
    const [h, m] = time.split(':').map(Number);
    const period = h >= 12 ? 'PM' : 'AM';
    const hour = h === 0 ? 12 : h > 12 ? h - 12 : h;
    return `${hour}:${m.toString().padStart(2, '0')} ${period}`;
  }
}
