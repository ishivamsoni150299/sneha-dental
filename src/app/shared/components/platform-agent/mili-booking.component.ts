import { Component, DestroyRef, ElementRef, Injector, afterNextRender, Input, OnChanges, OnInit, SimpleChanges, Output, EventEmitter, ViewChild, inject, signal } from '@angular/core';
import type { MarketplaceAvailability } from '../../../core/services/marketplace.service';
import { FormsModule } from '@angular/forms';
import { MarketplaceBookingComponent } from '../../../features/marketplace/marketplace-booking.component';
import { RequestDentistComponent } from '../../../features/marketplace/request-dentist.component';
import { BookingSubmission } from '../../../features/appointment/appointment.component';
import { formatDateInTimeZone } from '../../../core/utils/date-input';

export interface BookingCriteria { query: string; locality: string; date: string; period: 'any' | 'morning' | 'afternoon' | 'evening' }
interface DentistChoice { id: string; slug: string; clinicName: string; dentistName: string; city: string; locality: string; consultationFee: number | null; acceptingNewPatients: boolean }

@Component({
  selector: 'app-mili-booking', standalone: true, imports: [FormsModule, MarketplaceBookingComponent, RequestDentistComponent],
  templateUrl: './mili-booking.component.html', styleUrl: './mili-booking.component.css',
})
export class MiliBookingComponent implements OnChanges, OnInit {
  readonly today = formatDateInTimeZone();
  readonly lastDate = formatDateInTimeZone(new Date(Date.now() + 90 * 86400000));
  @Input() criteria: BookingCriteria = { query: '', locality: '', date: '', period: 'any' };
  @Input() preview = false;
  get pageSize() { return this.preview ? 3 : 6; }
  readonly times = signal<Partial<Record<string,string>>>({});
  private checking?: AbortController;
  @Input() updating = false;
  @Output() readonly finished = new EventEmitter<void>();
  @Output() readonly sent = new EventEmitter<BookingSubmission>();
  @ViewChild(MarketplaceBookingComponent) checkout?: MarketplaceBookingComponent;
  readonly selected = signal<DentistChoice | null>(null);
  readonly choices = signal<DentistChoice[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly total = signal(0);
  readonly offset = signal(0);
  readonly receipt = signal<BookingSubmission | null>(null);
  readonly editingSearch = signal(false);
  readonly steps = ['Dentist', 'Time', 'Details', 'Sent'];
  private readonly element: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly injector = inject(Injector);
  readonly guidance = ['Choose a dentist to check live times. Nothing is reserved yet.', 'Choose a time that works for you.', 'Add your contact details, then send your request.', 'Request sent. Your practice will confirm the appointment.'];
  canVisitStep(index: number): boolean {
    if (this.updating || this.checkout?.submitting() || this.receipt() || index === this.step()) return false;
    return index === 0 && !!this.selected() || (index === 1 || index === 2) && !!this.checkout?.selectedSlot();
  }
  visitStep(index: number): void {
    if (!this.canVisitStep(index)) return;
    if (index === 0) this.back();
    else this.checkout?.setEditingTime(index === 1);
  }
  private focusSearch(): void {
    afterNextRender(() => {
      const heading = this.element.nativeElement.querySelector<HTMLElement>('.step-guidance');
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView({ block: 'nearest' });
    }, { injector: this.injector });
  }
  dateLabel(): string {
    if (!this.applied.date) return 'Next 7 days';
    const date = new Date(`${this.applied.date}T12:00:00+05:30`);
    return Number.isNaN(date.getTime()) ? this.applied.date : new Intl.DateTimeFormat('en-IN', {
      weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata',
    }).format(date);
  }
  step(): number {
    if (this.receipt()) return 3;
    if (!this.selected()) return 0;
    return this.checkout?.selectedSlot() && !this.checkout.editingTime() ? 2 : 1;
  }
  changeTime(): boolean {
    if (!this.checkout || this.checkout.submitting() || this.receipt() || !this.checkout.selectedSlot()) return false;
    this.checkout.setEditingTime(true);
    return true;
  }
  search: BookingCriteria = { query: '', locality: '', date: '', period: 'any' };
  applied: BookingCriteria = { ...this.search };
  private request = 0;
  private pendingCriteria = false;
  private readonly abort = new AbortController();
  constructor() { inject(DestroyRef).onDestroy(() => { this.request++; this.abort.abort(); this.checking?.abort(); }); }

  async ngOnChanges(changes: SimpleChanges): Promise<void> {
    if (changes['criteria']) this.pendingCriteria = true;
    if (this.pendingCriteria && !this.updating && !this.selected()) {
      this.pendingCriteria = false;
      this.search = { ...this.criteria };
      this.editingSearch.set(!this.search.locality && !this.search.query && !this.search.date && this.search.period === 'any');
      await this.find();
    }
  }
  async ngOnInit(): Promise<void> { if (!this.request && !this.updating) await this.find(); }

  widenSearch(): void {
    if (this.updating || this.loading() || this.checkout?.submitting()) return;
    this.search.locality = '';
    void this.find();
    this.focusSearch();
  }

  async find(offset = 0): Promise<void> {
    if (this.checkout?.submitting() || this.updating) return;
    this.checking?.abort();
    const request = ++this.request;
    const checking = this.checking = new AbortController();
    this.times.set({});
    this.selected.set(null); this.loading.set(true); this.error.set(''); this.receipt.set(null);
    this.applied = { ...this.search }; this.offset.set(offset);
    const params = new URLSearchParams({ query: this.search.query.trim(), locality: this.search.locality.trim(), acceptingNewPatients: 'true', limit: String(this.pageSize), offset: String(offset) });
    try {
      const response = await fetch(`/api/v1/dentists?${params}`, { signal: this.preview ? AbortSignal.any([checking.signal, AbortSignal.timeout(10000)]) : this.abort.signal });
      if (!response.ok) throw new Error('Dentists could not be loaded. Please try again.');
      const result = await response.json() as { dentists: DentistChoice[]; totalCount: number };
      if (request !== this.request) return;
      this.choices.set(result.dentists.filter(item => item.acceptingNewPatients && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.slug)).slice(0,this.pageSize));
      this.total.set(result.totalCount);
      if (this.preview) {
        this.loading.set(false);
        await Promise.all(this.choices().map(async choice => {
          const label = await this.previewTime(choice.slug, this.applied, checking.signal);
          if (request === this.request) this.times.update(times => ({...times,[choice.slug]:label}));
        }));
      }
    } catch (error) { if (request === this.request) this.error.set(error instanceof Error ? error.message : 'Search is unavailable.'); }
    finally { if (request === this.request) this.loading.set(false); }
  }

  private async previewTime(slug: string, criteria: BookingCriteria, signal: AbortSignal): Promise<string> {
    const unknown = 'Availability unverified';
    const params = new URLSearchParams({days: criteria.date ? '1' : '7'});
    if (criteria.date) params.set('from', criteria.date);
    try {
      const response = await fetch(`/api/v1/dentists/${encodeURIComponent(slug)}/availability?${params}`, {
        signal:AbortSignal.any([signal, AbortSignal.timeout(5000)]), cache:'no-store', redirect:'error'
      });
      if (!response.ok) return unknown;
      const data = await response.json() as MarketplaceAvailability;
      if (data.dentistSlug !== slug || data.timezone !== 'Asia/Kolkata') return unknown;
      const first = data.days.filter(day => !criteria.date || day.date === criteria.date)
        .flatMap(day => day.slots).map(slot => Date.parse(slot.startsAt))
        .filter(time => {
          if (!(time > Date.now())) return false;
          const local = new Date(time + 330 * 60000);
          if (criteria.date && local.toISOString().slice(0,10) !== criteria.date) return false;
          const hour = local.getUTCHours();
          return criteria.period === 'any' || criteria.period === (hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening');
        }).sort((a,b)=>a-b)[0];
      return first ? `${new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',hour:'numeric',
        minute:'2-digit',timeZone:'Asia/Kolkata'}).format(first)  } IST` : 'No matching times';
    } catch { return unknown; }
  }

  select(choice: DentistChoice): void {
    if (this.updating) return;
    if (this.preview) {
      this.checking?.abort();
      this.request++;
      this.times.set(Object.fromEntries(this.choices().map(item => [item.slug, 'Recheck availability'])));
    }
    this.selected.set(choice);
    this.focusSearch();
  }
  back(): void { if (!this.checkout?.submitting() && !this.updating) { this.selected.set(null); this.receipt.set(null); this.focusSearch(); } }
  complete(receipt: BookingSubmission): void { this.receipt.set(receipt); this.sent.emit(receipt); }
  close(): void { if (!this.checkout?.submitting() && !this.updating) this.finished.emit(); }
}
