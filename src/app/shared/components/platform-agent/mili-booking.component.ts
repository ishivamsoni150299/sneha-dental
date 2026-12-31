import { Component, DestroyRef, ElementRef, Injector, afterNextRender, Input, OnChanges, OnInit, SimpleChanges, Output, EventEmitter, ViewChild, inject, signal } from '@angular/core';
import { MarketplaceService, type MarketplaceAvailability, type MarketplaceAvailabilitySlot } from '../../../core/services/marketplace.service';
import { FormsModule } from '@angular/forms';
import { MarketplaceBookingComponent } from '../../../features/marketplace/marketplace-booking.component';
import { RequestDentistComponent } from '../../../features/marketplace/request-dentist.component';
import { BookingSubmission } from '../../../features/appointment/appointment.component';
import { formatDateInTimeZone } from '../../../core/utils/date-input';

export interface BookingCriteria { video?: boolean; time?: string; dentist?: string; query: string; locality: string; date: string; period: 'any' | 'morning' | 'afternoon' | 'evening' }
interface DentistChoice { id: string; slug: string; clinicName: string; dentistName: string; city: string; locality: string; consultationFee: number | null; acceptingNewPatients: boolean }

@Component({
  selector: 'app-mili-booking', standalone: true, imports: [FormsModule, MarketplaceBookingComponent, RequestDentistComponent],
  templateUrl: './mili-booking.component.html', styleUrl: './mili-booking.component.css',
})
export class MiliBookingComponent implements OnChanges, OnInit {
  private readonly marketplace = inject(MarketplaceService);
  private readonly slots = new Map<string,MarketplaceAvailabilitySlot>();
  chosenSlot?: MarketplaceAvailabilitySlot;
  private readonly services: Record<string,string> = {
    'root canal':'root-canal', cleaning:'cleaning-scaling', scaling:'cleaning-scaling',
    braces:'braces-orthodontics', implant:'dental-implants', implants:'dental-implants',
    filling:'tooth-fillings', extraction:'tooth-extraction',
  };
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
    this.slots.clear(); this.chosenSlot = undefined; this.times.set({});
    this.selected.set(null); this.loading.set(true); this.error.set(''); this.receipt.set(null);
    this.applied = { ...this.search }; this.offset.set(offset);
    try {
      const result = await this.matches(offset, checking.signal);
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

  private async matches(offset: number, signal: AbortSignal): Promise<{dentists:DentistChoice[];totalCount:number}> {
    const criteria = this.applied;
    const term = criteria.query.trim().toLowerCase();
    const service = this.preview && Object.hasOwn(this.services,term) ? this.services[term] : '';
    const query = criteria.dentist || (service ? '' : term);
    const limit = this.pageSize;
    if (this.preview) signal = AbortSignal.any([signal,AbortSignal.timeout(10000)]);
    if (this.preview && criteria.video) {
      const [clinics, providers] = await Promise.all([
        this.marketplace.getVerifiedClinics('india',undefined,signal),this.marketplace.getVerifiedProviders(signal)
      ]);
      const matches = (city:string, name:string, services:string[] = []) =>
        city.toLowerCase().includes(criteria.locality.trim().toLowerCase()) && name.toLowerCase().includes(query)
        && (!service || services.includes(service));
      const all: DentistChoice[] = [];
      for (const p of providers) {
        if (!p.isIndependent || !p.eligibleForVideo || !p.acceptingNewPatients ||
            !matches([p.city,p.locality].join(' '),p.fullName,p.serviceIds)) continue;
        all.push({id:p.id,slug:p.slug,clinicName:p.locationName,dentistName:p.fullName,city:p.city,
          locality:p.locality || '',consultationFee:p.consultationFee ?? null,acceptingNewPatients:true});
      }
      for (const c of clinics.dentists) {
        const profile=c.marketplaceProfile;
        if (!profile?.videoConsultationEnabled || !profile.acceptingNewPatients || !c.marketplaceSlug ||
            !matches([c.city,profile.locality].join(' '),[c.name,c.doctorName].join(' '),profile.serviceIds)) continue;
        all.push({id:c.id,slug:c.marketplaceSlug,clinicName:c.name,dentistName:c.doctorName || '',city:c.city || '',
          locality:profile.locality || '',consultationFee:profile.videoConsultationFee ?? null,acceptingNewPatients:true});
      }
      return {dentists:all.slice(offset,offset+limit),totalCount:all.length};
    }
    const params = new URLSearchParams({query,locality:criteria.locality.trim(),acceptingNewPatients:'true',limit:String(limit),offset:String(offset)});
    if (service) params.set('serviceId',service);
    const response=await fetch('/api/v1/dentists?'+params,{signal:this.preview ? signal : this.abort.signal,cache:'no-store'});
    if (!response.ok) throw new Error('Dentists could not be loaded. Please try again.');
    return response.json();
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
        .flatMap(day => day.slots).filter(slot => {
          const time = Date.parse(slot.startsAt);
          if (!(time > Date.now()) || !slot.doctorId || !slot.doctorName) return false;
          if (criteria.dentist && !slot.doctorName.toLowerCase().includes(criteria.dentist)) return false;
          const local = new Date(time + 330 * 60000);
          const hhmm = local.toISOString().slice(11,16);
          if (slot.time.slice(0,5) !== hhmm || (criteria.time && criteria.time !== hhmm)) return false;
          if (criteria.date && local.toISOString().slice(0,10) !== criteria.date) return false;
          const hour = local.getUTCHours();
          return criteria.period === 'any' || criteria.period === (hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening');
        }).sort((a,b)=>Date.parse(a.startsAt)-Date.parse(b.startsAt))[0];
      if (!first) return 'No matching times';
      if (signal.aborted) return unknown;
      this.slots.set(slug,first);
      return new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',hour:'numeric',
        minute:'2-digit',timeZone:'Asia/Kolkata'}).format(new Date(first.startsAt)) + ' IST';
    } catch { return unknown; }
  }

  get requestedService() {
    const term = this.applied.query.trim().toLowerCase();
    return this.preview && Object.hasOwn(this.services, term) ? this.services[term] : '';
  }

  offered(slug: string) { return this.slots.get(slug); }

  select(choice: DentistChoice): void {
    if (this.updating) return;
    if (this.preview) {
      this.chosenSlot = this.offered(choice.slug);
      this.slots.clear();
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
