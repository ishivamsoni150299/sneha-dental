import { ChangeDetectorRef, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, NgZone, OnInit, PLATFORM_ID, computed, inject, signal, viewChild, viewChildren, effect, DOCUMENT } from '@angular/core';
import { TreatmentGuideComponent, type TreatmentCostGuideItem } from './treatment-guide.component';
import { DentistListingCardComponent } from './dentist-listing-card.component';
import { isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { Meta } from '@angular/platform-browser';
import { MARKETPLACE_DENTAL_SERVICES } from '../../core/config/marketplace.config';
import type { MarketplaceDentalServiceId } from '../../core/config/marketplace.config';
import {
  MarketplaceService,
  type MarketplaceAvailabilitySlot,
  type MarketplaceClinic,
  type MarketplaceProvider,
} from '../../core/services/marketplace.service';
import { AnalyticsService } from '../../core/services/analytics.service';
import { RequestDentistComponent } from './request-dentist.component';
import { VideoListingComponent } from './video-listing.component';
import { formatDateInTimeZone } from '../../core/utils/date-input';
import { DirectoryStateService, type DirectoryPreferences } from './directory-state.service';

export interface ActiveFilterChip {
  id: string;
  label: string;
}

@Component({
  selector: 'app-dentist-directory',
  standalone: true,
  imports: [VideoListingComponent, RouterLink, FormsModule, TreatmentGuideComponent, DentistListingCardComponent, RequestDentistComponent],
  templateUrl: './dentist-directory.component.html',
  styleUrls: ['./dentist-listing-card.component.css', './dentist-directory.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DentistDirectoryComponent implements OnInit {
  private readonly marketplace = inject(MarketplaceService);
  private readonly route = inject(ActivatedRoute);
  private readonly directoryState = inject(DirectoryStateService);
  private get preferenceKey(): string {
    const snapshot = this.route.snapshot;
    return JSON.stringify([snapshot.pathFromRoot?.flatMap(part => part.url.map(segment => segment.path)) ?? [],
      snapshot.data['initialLocation'] ?? '', snapshot.data['initialServiceId'] ?? '',
      snapshot.queryParamMap?.keys.slice().sort().map(key => [key, snapshot.queryParamMap.getAll(key)]) ?? []]);
  }
  private readonly analytics = inject(AnalyticsService);
  private readonly meta = inject(Meta);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  readonly isDiscoveryHome = !this.route.snapshot.data['initialLocation'] && !this.route.snapshot.data['initialServiceId'];
  readonly routeHeading = this.route.snapshot.data['initialLocation']
    ? String(this.route.snapshot.data['title']).replace(/^Best /, '')
    : 'Good dental care. Close to you.';

  private readonly document = inject(DOCUMENT);
  readonly androidApp = this.isBrowser && this.document.documentElement.dataset['mdpAndroid'] === 'true';
  readonly tip = signal(0);
  readonly careTips = [
    ['Search by area or treatment', 'Compare fees and times', 'Check the clinic address'],
    ['Pick a time that suits you', 'Check your camera and mic', 'Join from Visits']
  ];
  private startPoint?: PointerEvent;

  beginSwipe(event: PointerEvent): void {
    this.startPoint = event.isPrimary ? event : undefined;
  }

  finishSwipe(event: PointerEvent): void {
    const start = this.startPoint;
    this.startPoint = undefined;
    if (!start || start.pointerId !== event.pointerId) return;
    const dx = event.clientX - start.clientX;
    if (Math.abs(dx) > Math.max(36, Math.abs(event.clientY - start.clientY) * 1.5)) {
      this.moveTip(dx < 0 ? 1 : -1);
    }
  }

  moveTip(step: number): void {
    this.tip.update(index => (index + step + this.careTips[0].length) % this.careTips[0].length);
  }

  readonly offline = signal(this.androidApp && !navigator.onLine);
  private retryOnReconnect = false;
  private readonly reducedMotion = this.isBrowser && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  readonly promotions = [
    {
      id: 'preventive', label: 'Everyday dental care', title: 'A little care. A healthier smile.',
      description: 'Explore dental check-ups and professional cleaning. Your dentist recommends the right care for you.',
      action: 'Explore cleaning', serviceId: 'cleaning-scaling',
      image: '/assets/dental-preventive.webp',
      imageAlt: 'Illustrative dental examination',
    },
    {
      id: 'alignment', label: 'Smile alignment', title: 'Your smile. Your options.',
      description: 'Explore braces and orthodontic care. Suitability, treatment time and fees depend on your consultation.',
      action: 'Explore orthodontics', serviceId: 'braces-orthodontics',
      image: '/assets/dental-alignment.webp',
      imageAlt: 'Illustrative dentist reviewing dental imaging',
    },
    {
      id: 'planning', label: 'Plan your visit', title: 'Understand care before you book.',
      description: 'Explore treatments and indicative costs for Delhi NCR. Final treatment plans and fees come from your dentist.',
      action: 'See treatment guide', serviceId: '',
      image: '/assets/dental-planning.webp',
      imageAlt: 'Illustrative dental treatment room',
    },
  ];
  readonly promotionIndex = signal(0);
  readonly activePromotion = computed(() => this.promotions[this.promotionIndex()]);
  readonly promotionsPaused = signal(this.reducedMotion);
  readonly promotionHovered = signal(false);
  readonly promotionFocused = signal(false);

  constructor() {
    if (!this.isBrowser) return;
    const preferences = (): DirectoryPreferences => this.appliedFilters ?? this.currentPreferences();
    const destroy = inject(DestroyRef);
    if (this.androidApp) {
      this.watchTimes(destroy);
      const syncConnection = () => {
        const wasOffline = this.offline();
        this.offline.set(!navigator.onLine);
        if (!wasOffline || this.offline()) return;
        if (this.loading()) this.retryOnReconnect = true;
        else if (this.error()) void this.retry();
      };
      window.addEventListener('online', syncConnection);
      window.addEventListener('offline', syncConnection);
      this.document.addEventListener('visibilitychange', syncConnection);
      destroy.onDestroy(() => {
        this.retryOnReconnect = false;
        window.removeEventListener('online', syncConnection);
        window.removeEventListener('offline', syncConnection);
        this.document.removeEventListener('visibilitychange', syncConnection);
      });
    }
    destroy.onDestroy(() => this.directoryState.save(this.preferenceKey, preferences()));
    const rememberForReload = () => {
      const values = preferences();
      // Retain only the last directory's controlled filters for a reload in this tab.
      const safe = { ...values, search: '', locality: this.locationChoices.includes(values.locality)
        || values.locality === this.route.snapshot.data['initialLocation'] ? values.locality : '',
        treatment: this.services.some(service => service.id === values.treatment) ? values.treatment : '' };
      try {
        if (!window.location.search) window.sessionStorage.setItem('directory-reload', JSON.stringify({ path: window.location.pathname, filters: safe }));
        else window.sessionStorage.removeItem('directory-reload');
      }
      catch (error) { console.warn('[Marketplace] Search preferences could not be kept for refresh.', error); }
    };
    window.addEventListener('pagehide', rememberForReload);
    destroy.onDestroy(() => window.removeEventListener('pagehide', rememberForReload));
    const zone = inject(NgZone);
    const timer = zone.runOutsideAngular(() => window.setInterval(() => {
      if (!this.document.hidden) zone.run(() => this.rotatePromotion());
    }, 8000));
    inject(DestroyRef).onDestroy(() => { this.locationRequest++; window.clearInterval(timer); });
  }

  rotatePromotion(): void {
    if (this.serviceId() === 'emergency-dental-care' || this.promotionsPaused() || this.promotionHovered() || this.promotionFocused()) return;
    this.promotionIndex.update(index => (index + 1) % this.promotions.length);
  }

  selectPromotion(index: number): void {
    this.promotionsPaused.set(true);
    this.promotionIndex.set((index + this.promotions.length) % this.promotions.length);
  }

  leavePromotionFocus(event: FocusEvent): void {
    this.promotionFocused.set(Boolean(event.relatedTarget && (event.currentTarget as HTMLElement).contains(event.relatedTarget as Node)));
  }

  openPromotion(): void {
    this.promotionsPaused.set(true);
    const service = this.activePromotion().serviceId;
    if (service) this.chooseService(service);
    else {
      const extras = this.document.querySelector<HTMLDetailsElement>('.directory-extras');
      if (extras) extras.open = true;
      const guide = this.document.getElementById('cost-guide-heading');
      guide?.scrollIntoView({ behavior: this.reducedMotion ? 'auto' : 'smooth', block: 'start' });
      guide?.focus({ preventScroll: true });
    }
  }

  readonly pageHeading = computed(() => {
    const service = this.serviceId();
    const loc = this.locality();
    const routeTitle = this.route.snapshot.data['title'] as string | undefined;

    if (!service && !loc && routeTitle) {
      return routeTitle.replace(/ \| mydentalplatform$/, '');
    }
    if (service && loc) {
      const serviceLabel = this.marketplace.serviceLabel(service as MarketplaceDentalServiceId);
      return `${serviceLabel} in ${loc}`;
    }
    if (service) {
      const serviceLabel = this.marketplace.serviceLabel(service as MarketplaceDentalServiceId);
      return `${serviceLabel} Specialists in India`;
    }
    if (loc) {
      return `Dental Care Directory for ${loc}`;
    }
    return routeTitle?.replace(/ \| mydentalplatform$/, '') || 'Find a Dentist Near You in India';
  });

  readonly pageKicker = computed(() => {
    const service = this.serviceId();
    const loc = this.locality();
    if (service && loc) {
      return `Specialist Care · ${loc} Directory`;
    }
    if (service) {
      return 'Specialist Dental Care · India';
    }
    if (loc) {
      return `Dental Clinic Coverage · ${loc}`;
    }
    return 'Dental appointments · India';
  });

  readonly pageLead = computed(() => {
    const service = this.serviceId();
    const loc = this.locality();
    if (service && loc) {
      const label = this.marketplace.serviceLabel(service as MarketplaceDentalServiceId);
      return `Learn what to consider for ${label.toLowerCase()} in ${loc}. Verified profiles, published fees and appointment times will appear here as local dentists complete our checks.`;
    }
    if (service) {
      const label = this.marketplace.serviceLabel(service as MarketplaceDentalServiceId);
      return `Explore ${label.toLowerCase()} guidance across India. Dentist profiles, fees and appointment times appear only after verification and may not yet be available in every area.`;
    }
    if (loc) {
      return `We are building verified dental coverage in ${loc}. When approved profiles are available, you can compare published fees and appointment times here with zero platform booking fees.`;
    }
    return 'Search across India, compare verified dentists and clinic fees, and request an available appointment.';
  });

  readonly currentBreadcrumbCity = computed(() => {
    const loc = this.locality();
    if (loc && loc !== 'All Delhi NCR') return loc;
    const initialLoc = this.route.snapshot.data['initialLocation'] as string | undefined;
    return initialLoc && initialLoc !== 'All Delhi NCR' ? initialLoc : '';
  });

  readonly currentBreadcrumbCitySlug = computed(() => {
    const city = this.currentBreadcrumbCity();
    return this.locationChoices.slice(1).includes(city) ? city.toLowerCase().replace(/\s+/g, '-') : '';
  });

  readonly requestProblem = computed(() => {
    const service = this.serviceId();
    return this.searchTerm().trim() || (service ? this.marketplace.serviceLabel(service as MarketplaceDentalServiceId) : '');
  });

  readonly currentBreadcrumbTreatment = computed(() => {
    const sid = this.serviceId() || (this.route.snapshot.data['initialServiceId'] as string | undefined);
    return sid ? this.marketplace.serviceLabel(sid as MarketplaceDentalServiceId) : '';
  });

  readonly treatmentCostGuide: TreatmentCostGuideItem[] = [
    {
      treatment: 'Root Canal Treatment (RCT)',
      serviceId: 'root-canal',
      specialty: 'Endodontics',
      priceRange: '₹2,500 – ₹7,500',
      sittings: '1 – 2 Sittings',
      overview: 'Root canal treatment is usually performed with local anaesthesia; comfort, number of visits and crown needs vary after examination.',
    },
    {
      treatment: 'Dental Implants',
      serviceId: 'dental-implants',
      specialty: 'Implantology',
      priceRange: '₹20,000 – ₹45,000',
      sittings: '2 – 3 Visits',
      overview: 'Permanent titanium or zirconia fixture with custom abutment and lifelike ceramic crown.',
    },
    {
      treatment: 'Braces & Teeth Alignment',
      serviceId: 'braces-orthodontics',
      specialty: 'Orthodontics',
      priceRange: '₹25,000 – ₹70,000',
      sittings: '12 – 18 Months',
      overview: 'Metal, ceramic, or self-ligating brackets to correct crooked teeth, spacing, and bite issues.',
    },
    {
      treatment: 'Clear Aligners',
      serviceId: 'clear-aligners',
      specialty: 'Orthodontics',
      priceRange: '₹55,000 – ₹1,50,000',
      sittings: '6 – 14 Months',
      overview: 'Custom transparent removable aligners for discreet, comfortable smile straightening without metal.',
    },
    {
      treatment: 'Teeth Cleaning & Scaling',
      serviceId: 'cleaning-scaling',
      specialty: 'Preventive Dentistry',
      priceRange: '₹800 – ₹2,200',
      sittings: '1 Sitting (30–45 min)',
      overview: 'Ultrasonic calculus removal, deep stain elimination, and surface polishing to prevent gum disease.',
    },
    {
      treatment: 'Teeth Whitening',
      serviceId: 'teeth-whitening',
      specialty: 'Cosmetic Dentistry',
      priceRange: '₹5,000 – ₹12,000',
      sittings: '1 Sitting (45–60 min)',
      overview: 'In-office professional LED or laser bleaching to lighten teeth up to 8 shades in a single session.',
    },
    {
      treatment: 'Wisdom Tooth Extraction',
      serviceId: 'wisdom-tooth',
      specialty: 'Oral Surgery',
      priceRange: '₹1,800 – ₹6,500',
      sittings: '1 Sitting',
      overview: 'Gentle, safe removal of impacted, painful, or misaligned third molars under local anesthesia.',
    },
    {
      treatment: 'Tooth Fillings & Restoration',
      serviceId: 'dental-fillings',
      specialty: 'Conservative Dentistry',
      priceRange: '₹1,000 – ₹2,800',
      sittings: '1 Sitting',
      overview: 'Tooth-colored composite resin fillings to repair cavities, restore chewing, and halt decay.',
    },
  ];

  readonly availabilityErrors = signal<Record<string, boolean>>({});
  profilePath(clinic: MarketplaceClinic): string[] {
    return [this.discoveryType() === 'dentists' ? '/dentist' : '/clinic', clinic.marketplaceSlug ?? ''];
  }

  readonly services = MARKETPLACE_DENTAL_SERVICES;
  readonly totalCount = signal(0);
  readonly clinics = signal<MarketplaceClinic[]>([]);
  readonly providers = signal<MarketplaceProvider[]>([]);
  readonly filteredProviders = computed(() => this.matchingProviders().filter(p =>
    !this.availableTodayOnly() || this.slotsFor(p.id).length > 0));
  private readonly matchingProviders = computed(() => {
    if (this.discoveryType() !== 'dentists'
      || this.minRating() || this.gender() || this.userCoordinates()) return [];
    const search = this.searchTerm().trim().toLowerCase();
    return this.providers().filter(p => {
      // Clinic-affiliated dentists use the verified clinic cards and their real booking slugs.
      if (!p.isIndependent) return false;

      if (!this.videoOnly() && p.isIndependent) return false;
      if (this.videoOnly() && !p.eligibleForVideo && !p.consultationModes?.includes('video')) {
        return false;
      }
      return (!search || [p.fullName, p.qualification, p.speciality, p.locationName, p.city, p.locality, ...(p.serviceIds ?? []).map(id => this.marketplace.serviceLabel(id as MarketplaceDentalServiceId))].join(' ').toLowerCase().includes(search)) &&
        (!this.locality() || [p.city, p.locality].join(' ').toLowerCase().includes(this.locality().trim().toLowerCase())) &&
        (!this.serviceId() || (p.serviceIds ?? []).includes(this.serviceId())) &&
        (!this.language() || p.languages.includes(this.language())) &&
        (!this.minExperience() || (p.experienceYears ?? 0) >= this.minExperience()) &&
        (this.maxFee() == null || (p.consultationFee != null && p.consultationFee <= this.maxFee()!));
    }).sort((a, b) => this.sortBy() === 'fee' ? (a.consultationFee ?? Infinity) - (b.consultationFee ?? Infinity)
      : this.sortBy() === 'experience' ? (b.experienceYears ?? 0) - (a.experienceYears ?? 0) : a.fullName.localeCompare(b.fullName));
  });
  readonly resultCount = computed(() => this.filteredClinics().length + this.filteredProviders().length);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly searchTerm = signal('');
  readonly locality = signal('');
  readonly serviceId = signal('');
  readonly discoveryType = signal<'dentists' | 'clinics'>('dentists');
  readonly availableTodayOnly = signal(false);
  readonly videoOnly = signal(false);
  readonly maxFee = signal<number | null>(null);
  readonly minExperience = signal(0);
  readonly gender = signal('');
  readonly minRating = signal(0);
  readonly language = signal('');
  readonly sortBy = signal('recommended');
  readonly userCoordinates = signal<{ latitude: number; longitude: number } | null>(null);
  readonly locating = signal(false);
  private locationRequest = 0;
  readonly locationError = signal<string | null>(null);
  readonly compareIds = signal<string[]>([]);
  readonly availability = signal<Record<string, MarketplaceAvailabilitySlot[]>>({});
  readonly upcomingAvailability = signal<Record<string, MarketplaceAvailabilitySlot[]>>({});
  readonly hasTodaySlots = computed(() => this.filteredClinics().some(item => item.marketplaceProfile?.acceptingNewPatients && this.slotsFor(item.id).length > 0)
    || this.filteredProviders().some(item => item.acceptingNewPatients && this.slotsFor(item.id).length > 0));
  readonly nextAppointments = signal<Record<string, string>>({});
  readonly reviewStats = signal<Record<string, { rating: number; count: number }>>({});
  readonly isMobileFilterOpen = signal(false);
  readonly filtersDialog = viewChild<ElementRef<HTMLDialogElement>>('filtersDialog');
  readonly isCompareModalOpen = signal(false);

  readonly popularServices = MARKETPLACE_DENTAL_SERVICES.filter(service =>
    ['root-canal', 'dental-implants', 'braces-orthodontics', 'teeth-whitening', 'emergency-dental-care'].includes(service.id),
  );

  readonly patientProblems = [
    { label: 'Severe Toothache', icon: '⚡', serviceId: 'emergency-dental-care', subtitle: 'Same-day relief' },
    { label: 'Root Canal', icon: '🦷', serviceId: 'root-canal', subtitle: 'Save natural tooth' },
    { label: 'Dental Implants', icon: '🔩', serviceId: 'dental-implants', subtitle: 'Permanent replacement' },
    { label: 'Braces & Aligners', icon: '😁', serviceId: 'braces-orthodontics', subtitle: 'Teeth straightening' },
    { label: 'Cleaning & Scaling', icon: '✨', serviceId: 'cleaning-scaling', subtitle: 'Plaque removal' },
    { label: 'Wisdom Tooth Pain', icon: '🩺', serviceId: 'wisdom-tooth', subtitle: 'Safe extraction' },
    { label: 'Child Dentistry', icon: '👧', serviceId: 'pediatric-dentistry', subtitle: 'Gentle pediatric care' },
    { label: 'Teeth Whitening', icon: '💎', serviceId: 'teeth-whitening', subtitle: 'Smile brightening' },
  ];

  readonly locationChoices = ['All India', 'Noida', 'Delhi', 'Gurugram', 'Ghaziabad', 'Faridabad'];

  readonly locationHighlights = computed(() => {
    const highlights: Record<string, { icon: string; title: string; text: string }[]> = {
      Noida: [
        { icon: 'ph-buildings', title: 'Neighbourhood coverage', text: 'Search across established residential sectors and central Noida.' },
        { icon: 'ph-car', title: 'Plan the journey', text: 'Check the clinic address and travel time before requesting a slot.' },
        { icon: 'ph-clock', title: 'Published availability', text: 'Only times supplied by participating practices are shown.' },
      ],
      Delhi: [
        { icon: 'ph-map-trifold', title: 'Area-by-area search', text: 'Narrow a large city by locality, treatment and practical travel distance.' },
        { icon: 'ph-train', title: 'Transport matters', text: 'Compare the clinic location with your preferred road or Metro route.' },
        { icon: 'ph-clock', title: 'Published availability', text: 'Only times supplied by participating practices are shown.' },
      ],
      Gurugram: [
        { icon: 'ph-buildings', title: 'Work and home', text: 'Consider clinics near your office corridor or residential sector.' },
        { icon: 'ph-car', title: 'Travel-aware choice', text: 'Allow for peak-hour travel when choosing an appointment time.' },
        { icon: 'ph-clock', title: 'Published availability', text: 'Only times supplied by participating practices are shown.' },
      ],
    };
    return highlights[this.locality()] ?? [];
  });

  readonly faqs = [
    {
      question: 'How are dentists verified on mydentalplatform?',
      answer: 'Every clinic and dentist must pass verified clinical checks: state Dental Council registration numbers are verified, the physical clinic address and contact numbers are confirmed, and consultation guidelines are checked before appearing.',
    },
    {
      question: 'Are there extra booking charges or hidden fees?',
      answer: 'No. Booking an appointment is 100% free for patients. All consultation and treatment fees are paid directly at the dental clinic with complete transparency.',
    },
    {
      question: 'Can I compare consultation fees before booking?',
      answer: 'Yes. Each verified clinic publishes its standard consultation fee, available dental treatments, experience of the dentist, and whether they are currently accepting new patients.',
    },
    {
      question: 'How do I request an appointment online?',
      answer: 'Select a dentist or clinic, choose an available appointment time, and submit your contact details. Your request needs confirmation from the clinic before the appointment is confirmed.',
    },
    {
      question: 'Can I find same-day dental appointments for emergencies?',
      answer: 'Use the "Available Today" filter to check whether a participating clinic has published a suitable time. Availability is not guaranteed; severe symptoms may require a hospital emergency department.',
    },
    {
      question: 'Can I search anywhere in India?',
      answer: 'Yes. Enter any Indian city or neighbourhood. Listings depend on verified practices in that area. If there are no matches, you can request help finding a dentist.',
    },
  ];

  readonly dynamicFaqs = computed(() => {
    const service = this.serviceId();
    if (service === 'root-canal') {
      return [
        {
          question: 'Is a root canal treatment painful?',
          answer: 'Local anaesthesia is commonly used to reduce discomfort, but experiences vary. Your dentist can explain pain control, expected soreness and after-care after examining the tooth.',
        },
        {
          question: 'How much does a root canal cost in Delhi NCR?',
          answer: 'Root canal therapy typically ranges between ₹2,500 and ₹7,500 depending on tooth location (anterior vs. molar) and whether rotary micro-endodontics is required. Post-RCT dental crowns are priced separately.',
        },
        {
          question: 'Can a root canal be completed in a single sitting?',
          answer: 'Some cases may be suitable for one visit, while infection, anatomy and restoration needs can require more. Only the treating dentist can estimate the number and length of visits after examination.',
        },
        {
          question: 'Is a dental crown always necessary after RCT?',
          answer: 'For premolars and molars that endure heavy chewing forces, a crown (ceramic or zirconia) is strongly recommended to prevent the brittle tooth from fracturing.',
        },
        ...this.faqs.slice(0, 2),
      ];
    }
    if (service === 'dental-implants') {
      return [
        {
          question: 'What is the average cost of a dental implant in Delhi NCR?',
          answer: 'Standard titanium dental implants range from ₹20,000 to ₹45,000 per tooth, including the titanium fixture, abutment, and ceramic crown. Premium Swiss or German implants may cost between ₹35,000 and ₹55,000.',
        },
        {
          question: 'How long do dental implants last?',
          answer: 'With good oral hygiene and regular dental checkups, dental implants have a clinical success rate of over 95% and can easily last a lifetime.',
        },
        {
          question: 'Am I a candidate for dental implants?',
          answer: 'Most adults with adequate jawbone density and healthy gums are good candidates. For patients with bone loss, bone grafting or sinus lifts can restore eligibility.',
        },
        ...this.faqs.slice(0, 3),
      ];
    }
    return this.faqs;
  });

  readonly bookingContext = computed<Record<string, string>>(() => {
    const context: Record<string, string> = {};
    if (this.serviceId()) context['treatment'] = this.serviceId();
    if (this.locality()) context['location'] = this.locality();
    return context;
  });

  readonly localCareNote = computed(() => {
    const location = this.locality();
    const service = this.serviceId();
    if (!location && !service) return '';
    const treatment = service ? this.marketplace.serviceLabel(service as MarketplaceDentalServiceId) : 'dental care';
    return location
      ? `For ${treatment.toLowerCase()} in ${location}, ask about the dentist's relevant experience, total expected fees, follow-up visits and the clinic's plan for urgent complications before you confirm.`
      : `For ${treatment.toLowerCase()}, compare the clinician's relevant experience, the full treatment estimate and the follow-up plan—not only the first consultation fee.`;
  });

  bookingQuery(mode: 'video' | 'in_person'): Record<string, string> {
    return { mode, ...this.bookingContext() };
  }

  readonly localities = computed(() => [...new Set(
    [String(this.route.snapshot.data['initialLocation'] ?? ''),
      ...this.clinics().flatMap(clinic => [clinic.city, clinic.marketplaceProfile?.locality]),
      ...this.providers().flatMap(provider => [provider.city, provider.locality])]
      .map(value => value?.trim()).filter((value): value is string => Boolean(value)),
  )].sort((first, second) => first.localeCompare(second)));

  readonly languages = computed(() => [...new Set(
    [...this.clinics().flatMap(clinic => clinic.marketplaceProfile?.languages ?? []),
      ...this.providers().flatMap(provider => provider.languages)],
  )].sort((first, second) => first.localeCompare(second)));

  readonly activeFilterCount = computed(() => {
    let count = 0;
    if (this.discoveryType() === 'clinics') count++;
    if (this.videoOnly()) count++;
    if (this.searchTerm().trim()) count++;
    if (this.locality()) count++;
    if (this.serviceId()) count++;
    if (this.availableTodayOnly()) count++;
    if (this.maxFee() != null) count++;
    if (this.minExperience() > 0) count++;
    if (this.gender()) count++;
    if (this.minRating() > 0) count++;
    if (this.language()) count++;
    if (this.userCoordinates()) count++;
    return count;
  });

  readonly activeFilterChips = computed<ActiveFilterChip[]>(() => {
    const chips: ActiveFilterChip[] = [];
    if (this.discoveryType() === 'clinics') chips.push({ id: 'provider-type', label: 'Dental clinics' });
    if (this.videoOnly()) chips.push({ id: 'video', label: 'Video consultation' });
    if (this.searchTerm().trim()) {
      chips.push({ id: 'search', label: `Search: ${this.searchTerm().trim()}` });
    }
    if (this.locality()) {
      chips.push({ id: 'locality', label: `Location: ${this.locality()}` });
    }
    if (this.userCoordinates()) {
      chips.push({ id: 'gps', label: 'Near Me (GPS)' });
    }
    if (this.serviceId()) {
      chips.push({ id: 'service', label: this.marketplace.serviceLabel(this.serviceId() as MarketplaceDentalServiceId) });
    }
    if (this.availableTodayOnly()) {
      chips.push({ id: 'today', label: 'Available Today' });
    }
    if (this.maxFee() != null) {
      chips.push({ id: 'fee', label: `Max Fee: ₹${this.maxFee()}` });
    }
    if (this.minExperience() > 0) {
      chips.push({ id: 'experience', label: `${this.minExperience()}+ Yrs Exp` });
    }
    if (this.minRating() > 0) {
      chips.push({ id: 'rating', label: `${this.minRating()}+ ★ Rating` });
    }
    if (this.gender()) {
      chips.push({ id: 'gender', label: this.gender() === 'female' ? 'Female Dentist' : 'Male Dentist' });
    }
    if (this.language()) {
      chips.push({ id: 'language', label: `Language: ${this.language()}` });
    }
    return chips;
  });

  readonly filteredClinics = computed(() => this.matchingClinics().filter(c =>
    !this.availableTodayOnly() || this.slotsFor(c.id).length > 0));
  private readonly matchingClinics = computed(() => {
    const search = this.searchTerm().trim().toLowerCase();
    const locality = this.locality().trim().toLowerCase();
    const serviceId = this.serviceId();

    return this.clinics()
      .filter(clinic => {
        const profile = clinic.marketplaceProfile!;
        const haystack = [
          clinic.name,
          clinic.doctorName,
          clinic.city,
          profile.locality,
          clinic.doctorQualification,
          profile.speciality,
          ...profile.serviceIds.map(id => this.marketplace.serviceLabel(id)),
        ].join(' ').toLowerCase();
        const fee = this.videoOnly() ? profile.videoConsultationFee : profile.consultationFee;
        const rating = this.ratingFor(clinic.id);
        return (!this.videoOnly() || (profile.videoConsultationEnabled === true && profile.acceptingNewPatients)) &&
          (!search || haystack.includes(search)) &&
          (!locality || `${profile.locality} ${clinic.city}`.toLowerCase().includes(locality)) &&
          (!serviceId || profile.serviceIds.includes(serviceId as MarketplaceDentalServiceId)) &&

          (this.maxFee() == null || (fee != null && fee <= this.maxFee()!)) &&
          (!this.minExperience() || (profile.experienceYears ?? 0) >= this.minExperience()) &&
          (!this.gender() || profile.gender === this.gender()) &&
          (!this.minRating() || rating >= this.minRating()) &&
          (!this.language() || profile.languages.includes(this.language())) &&
          (!this.userCoordinates() || (this.distanceFor(clinic) !== null && this.distanceFor(clinic)! <= 25));
      })
      .sort((first, second) => this.compareListings(first, second));
  });

  readonly hasFilters = computed(() => this.activeFilterCount() > 0);
  readonly displayedFilterChips = computed(() => this.activeFilterChips().filter(chip => chip.id !== 'video'));
  readonly hasVideoListings = computed(() => this.providers().some(provider =>
    provider.isIndependent && (provider.eligibleForVideo || provider.consultationModes?.includes('video'))) ||
    this.clinics().some(clinic => clinic.marketplaceProfile?.videoConsultationEnabled && clinic.marketplaceProfile.acceptingNewPatients));
  readonly canSuggestVideo = computed(() => !this.hasFilters() && this.hasVideoListings());
  readonly canSuggestClinic = computed(() => this.videoOnly() && !this.hasVideoListings() && this.clinics().length > 0);
  readonly canWidenSearch = computed(() => this.displayedFilterChips().length > 0 &&
    (this.videoOnly() ? this.hasVideoListings() : this.clinics().length > 0));
  readonly showUrgentGuidance = computed(() => this.serviceId() === 'emergency-dental-care'
    || this.route.snapshot.data['initialServiceId'] === 'emergency-dental-care');

  readonly comparedClinics = computed(() => {
    const selected = new Set(this.compareIds());
    return this.clinics().filter(clinic => selected.has(clinic.id));
  });

  async ngOnInit(): Promise<void> {
    this.videoOnly.set(this.route.snapshot.queryParamMap?.get('mode') === 'video');
    this.searchTerm.set(this.route.snapshot.queryParamMap?.get('q') ?? '');
    const initialLocation = String(this.route.snapshot.queryParamMap?.get('location') ?? this.route.snapshot.data['initialLocation'] ?? '');
    if (initialLocation && initialLocation !== 'All Delhi NCR') {
      this.locality.set(initialLocation);
    }
    this.serviceId.set(String(this.route.snapshot.queryParamMap?.get('treatment') ?? this.route.snapshot.data['initialServiceId'] ?? ''));
    const memory = this.isBrowser ? this.directoryState.read(this.preferenceKey) : undefined;
    let saved = memory;
    if (!saved && this.isBrowser && !window.location.search) {
      try {
        const cached = window.sessionStorage.getItem('directory-reload');
        window.sessionStorage.removeItem('directory-reload');
        if (cached && (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'reload') {
          const entry = JSON.parse(cached);
          if (entry?.path === window.location.pathname && typeof entry.filters?.video === 'boolean') saved = entry.filters;
        }
      } catch (error) { console.warn('[Marketplace] Search preferences could not be restored.', error); }
    }
    if (saved) {
      if (memory) this.searchTerm.set(memory.search);
      this.locality.set(saved.locality); this.serviceId.set(saved.treatment);
      this.videoOnly.set(saved.video); this.discoveryType.set(saved.type); this.availableTodayOnly.set(saved.today);
      this.maxFee.set(saved.fee); this.minExperience.set(saved.experience); this.gender.set(saved.gender);
      this.minRating.set(saved.rating); this.language.set(saved.language); this.sortBy.set(saved.sort);
    }
    if (!this.isBrowser) {
      if (!this.isDiscoveryHome) {
        this.meta.updateTag({ name: 'robots', content: 'noindex,follow' });
        this.meta.updateTag({ name: 'googlebot', content: 'noindex,follow' });
      }
      return;
    }
    if (!this.androidApp && !saved && !initialLocation && !this.videoOnly() && this.isDiscoveryHome) void this.useGrantedLocation();
    await this.loadClinics();
  }

  async retry(): Promise<void> {
    if (this.loading()) return;
    await this.loadClinics();
  }

  // The directory keeps every listing searchable. Only request detailed times for
  // nearby cards unless an explicit availability filter needs the full set.
  private readonly cards = viewChildren('timeCard', {read: ElementRef});
  private readonly nearby = signal(new Set<string>());
  private readonly requests = new Map<string, AbortController>();
  private listingRead?: AbortController;
  private readonly candidates = computed(() => [
    ...this.matchingProviders().filter(p => p.acceptingNewPatients).map(p => ({id:p.id, slug:p.slug})),
    ...this.matchingClinics().filter(c => c.marketplaceProfile?.acceptingNewPatients && c.marketplaceSlug)
      .map(c => ({id:c.id, slug:c.marketplaceSlug!})),
  ]);
  readonly allTimes = computed(() => this.androidApp && (this.availableTodayOnly() || this.sortBy() === 'earliest'));
  readonly checkingTimes = computed(() => this.allTimes() && this.candidates().some(c => this.pending(c.id)));
  readonly missingTimes = computed(() => this.allTimes() && this.candidates().some(c => this.availabilityErrors()[c.id]));
  pending(id: string): boolean {
    return this.androidApp && !this.availabilityErrors()[id] && !this.upcomingAvailability()[id];
  }

  private watchTimes(destroy: DestroyRef): void {
    const observe = typeof IntersectionObserver !== 'undefined';
    if (observe) effect(cleanup => {
      const observer = new IntersectionObserver(entries => {
        const ids = new Set(this.nearby());
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset['listing'];
          if (id) entry.isIntersecting ? ids.add(id) : ids.delete(id);
        }
        this.nearby.set(ids);
      }, {rootMargin:'320px'});
      this.nearby.set(new Set());
      for (const card of this.cards()) observer.observe(card.nativeElement);
      cleanup(() => observer.disconnect());
    });
    effect(() => {
      const items = this.loading() || this.error() || this.offline() ? [] : this.candidates();
      const visible = this.nearby();
      const all = this.allTimes() || !observe;
      const wanted = new Map<string, string[]>();
      items.forEach(({id,slug}, index) => {
        if (!this.pending(id) || !(all || index < 3 || visible.has(id))) return;
        const ids = wanted.get(slug) ?? [];
        if (!ids.includes(id)) ids.push(id);
        wanted.set(slug,ids);
      });
      for (const [slug, controller] of this.requests) {
        if (!items.some(item => item.slug === slug)) {
          controller.abort();
          this.requests.delete(slug);
        }
      }
      for (const [slug,ids] of wanted) {
        if (this.requests.size >= 4) break;
        if (this.requests.has(slug)) continue;
        const controller = new AbortController();
        this.requests.set(slug,controller);
        void this.readTimes(slug,ids,controller);
      }
    });
    destroy.onDestroy(() => {
      this.listingRead?.abort();
      for (const controller of this.requests.values()) controller.abort();
    });
  }

  private async readTimes(slug: string, ids: string[], controller: AbortController): Promise<void> {
    const signal = controller.signal;
    const timeout = window.setTimeout(() => {
      if (!signal.aborted) {
        controller.abort();
        for (const id of ids) this.availabilityErrors.update(v => ({...v,[id]:true}));
      }
    },12000);
    try {
      const result = await this.marketplace.getAvailability(slug,7,undefined,signal);
      if (signal.aborted) return;
      const today = result.days.find(day => day.date === formatDateInTimeZone())?.slots.slice(0,4) ?? [];
      const upcoming = result.days.find(day => day.slots.length)?.slots.slice(0,3) ?? [];
      for (const id of ids) {
        this.availability.update(v => ({...v,[id]:today}));
        this.upcomingAvailability.update(v => ({...v,[id]:upcoming}));
      }
    } catch {
      if (!signal.aborted) for (const id of ids) this.availabilityErrors.update(v => ({...v,[id]:true}));
    } finally {
      clearTimeout(timeout);
      if (this.requests.get(slug) === controller) this.requests.delete(slug);
    }
  }

  private async loadClinics(): Promise<void> {
    if (this.offline()) {
      this.loading.set(false);
      this.error.set('Waiting for a connection.');
      return;
    }
    this.listingRead?.abort();
    const read = this.listingRead = new AbortController();
    this.loading.set(true);
    this.error.set(null);
    this.availability.set({}); this.upcomingAvailability.set({}); this.availabilityErrors.set({}); this.nextAppointments.set({});
    try {
      const [response, providers] = await Promise.all([
        this.androidApp ? this.marketplace.getVerifiedClinics('india', undefined, read.signal) : this.marketplace.getVerifiedClinics('india'),
        this.androidApp ? this.marketplace.getVerifiedProviders(read.signal) : this.marketplace.getVerifiedProviders(),
      ]);
      if (read.signal.aborted) return;
      this.providers.set(providers);
      this.clinics.set(response.dentists);
      this.totalCount.set(response.totalCount);
      // Supply-aware noindex: pages with zero verified supply are noindexed to avoid
      // thin-content penalties. Once supply appears, the page restores indexability.
      if (!this.isDiscoveryHome && this.providers().length === 0 && this.clinics().length === 0) {
        this.meta.updateTag({ name: 'robots', content: 'noindex,follow' });
        this.meta.updateTag({ name: 'googlebot', content: 'noindex,follow' });
      }
      if (this.androidApp) {
        this.reviewStats.set(Object.fromEntries(response.dentists.map(c =>
          [c.id, {rating:c.averageRating ?? 0, count:c.ratingCount ?? 0}])));
      } else {
        await Promise.all(response.dentists.map(async clinic => {
          await this.checkAvailability(clinic);
          try {
            const reviews = await this.marketplace.getPublishedReviews(clinic.id);
            const rating = reviews.length ? reviews.reduce((sum, review) => sum + review.rating, 0) / reviews.length : 0;
            this.reviewStats.update(current => ({ ...current, [clinic.id]: { rating, count: reviews.length } }));
          } catch {
            this.reviewStats.update(current => ({ ...current, [clinic.id]: { rating: 0, count: 0 } }));
          }
        }));
        await Promise.all(providers.map(async provider => {
          try {
            if (!provider.isIndependent) return;
            const availability = await this.marketplace.getAvailability(provider.slug, 7);
            this.availability.update(current => ({ ...current, [provider.id]: availability.days.find(day => day.date === formatDateInTimeZone())?.slots ?? [] }));
            this.upcomingAvailability.update(current => ({ ...current, [provider.id]: availability.days.find(day => day.slots.length)?.slots.slice(0, 3) ?? [] }));
            const next = availability.days.flatMap(day => day.slots)[0]?.startsAt;
            if (next) this.nextAppointments.update(current => ({ ...current, [provider.id]: this.appointmentLabel(next) }));
          } catch { this.availabilityErrors.update(current => ({ ...current, [provider.id]: true })); }
        }));
      }
      this.analytics.trackMarketplaceSearch({ results_count: this.resultCount() });
      this.trackResults();
    } catch {
      if (read.signal.aborted) return;
      read.abort();
      this.error.set('Dentist listings could not be loaded. Please try again shortly.');
    } finally {
      this.loading.set(false);
      // A connection can return before the failed read settles. Retry once, only on this page.
      const retry = this.retryOnReconnect && this.error() && !this.offline();
      this.retryOnReconnect = false;
      if (retry) void this.retry();
    }
  }

  updateSearch(event: Event): void {
    this.searchTerm.set((event.target as HTMLInputElement).value);
  }

  updateLocality(event: Event): void {
    this.cancelLocation();
    this.locality.set((event.target as HTMLInputElement).value);
  }

  updateService(event: Event): void {
    this.serviceId.set((event.target as HTMLSelectElement).value);
  }

  clearFilters(): void {
    this.cancelLocation();
    this.discoveryType.set('dentists');
    this.searchTerm.set('');
    this.locality.set('');
    this.serviceId.set('');
    this.availableTodayOnly.set(false);
    this.maxFee.set(null);
    this.minExperience.set(0);
    this.gender.set('');
    this.minRating.set(0);
    this.language.set('');
    this.userCoordinates.set(null);
    this.locationError.set(null);
    this.sortBy.set('recommended');
  }

  removeFilter(chipId: string): void {
    switch (chipId) {
      case 'provider-type':
        this.discoveryType.set('dentists');
        break;
      case 'video':
        this.videoOnly.set(false);
        break;
      case 'search':
        this.searchTerm.set('');
        break;
      case 'locality':
        this.locality.set('');
        break;
      case 'gps':
        this.cancelLocation();
        break;
      case 'service':
        this.serviceId.set('');
        break;
      case 'today':
        this.availableTodayOnly.set(false);
        break;
      case 'fee':
        this.maxFee.set(null);
        break;
      case 'experience':
        this.minExperience.set(0);
        break;
      case 'rating':
        this.minRating.set(0);
        break;
      case 'gender':
        this.gender.set('');
        break;
      case 'language':
        this.language.set('');
        break;
    }
  }

  chooseLocation(location: string): void {
    this.cancelLocation();
    this.locality.set(location === 'All Delhi NCR' ? '' : location);
    this.findDentists();
  }

  chooseVideo(): void {
    this.cancelLocation();
    this.videoOnly.set(true);
    if (!this.loading() && !this.error()) this.trackResults();
  }

  chooseService(serviceId: string): void {
    this.searchTerm.set('');
    this.serviceId.set(serviceId);
    this.findDentists();
  }

  private cancelLocation(): void {
    this.locationRequest++;
    this.locating.set(false);
    this.userCoordinates.set(null);
    this.locationError.set(null);
    if (this.sortBy() === 'distance') this.sortBy.set('recommended');
  }

  private async useGrantedLocation(): Promise<void> {
    const request = this.locationRequest;
    if (!navigator.permissions?.query) return;
    try {
      const permission = await navigator.permissions.query({ name: 'geolocation' });
      if (request === this.locationRequest && permission.state === 'granted') this.useMyLocation(true);
    } catch {
      // Some browsers expose Permissions but cannot query geolocation. Keep manual choice available.
    }
  }

  useMyLocation(automatic = false): void {
    const request = ++this.locationRequest;
    if (!this.isBrowser || !navigator.geolocation) {
      this.locationError.set('Geolocation is not supported in this browser.');
      return;
    }
    this.locating.set(true);
    this.locationError.set(null);
    navigator.geolocation.getCurrentPosition(
      position => {
        if (request !== this.locationRequest) return;
        this.locality.set('');
        this.userCoordinates.set({ latitude: position.coords.latitude, longitude: position.coords.longitude });
        this.sortBy.set('distance');
        this.locating.set(false);
        if (!automatic) this.findDentists();
      },
      () => {
        if (request !== this.locationRequest) return;
        this.locating.set(false);
        this.locationError.set(this.androidApp
          ? 'Location unavailable. Enter a city or area to search without sharing your location.'
          : 'Please allow location access or choose your city.');
        if (this.androidApp) this.document.getElementById('dentist-locality')?.focus();
      },
      { timeout: 8000 }
    );
  }

  findDentists(): void {
    if (!this.loading() && !this.error()) {
      this.analytics.trackMarketplaceSearch({ results_count: this.resultCount() });
      this.trackResults();
    }
    if (this.isBrowser) {
      const results = document.getElementById('marketplace-results');
      results?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
      results?.focus({ preventScroll: true });
    }
  }

  private trackResults(): void {
    if (this.resultCount() === 0) this.analytics.trackEvent('empty_result', { results_count: 0 });
    const thin = this.route.snapshot.data['noIndex'] === true || this.resultCount() === 0 || this.hasFilters();
    this.meta.updateTag({ name: 'robots', content: thin ? 'noindex,follow' : 'index,follow' });
    this.meta.updateTag({ name: 'googlebot', content: thin ? 'noindex,follow' : 'index,follow' });
  }

  updateFee(event: Event): void {
    const value = Number((event.target as HTMLSelectElement).value);
    this.maxFee.set(value > 0 ? value : null);
  }

  updateExperience(event: Event): void {
    this.minExperience.set(Number((event.target as HTMLSelectElement).value));
  }

  updateGender(event: Event): void {
    this.gender.set((event.target as HTMLSelectElement).value);
  }

  updateRating(event: Event): void {
    this.minRating.set(Number((event.target as HTMLSelectElement).value));
  }

  updateLanguage(event: Event): void {
    this.language.set((event.target as HTMLSelectElement).value);
  }

  updateSort(event: Event): void {
    this.sortBy.set((event.target as HTMLSelectElement).value);
  }

  private currentPreferences(): DirectoryPreferences {
    return ({
      search: this.searchTerm(), locality: this.locality(), treatment: this.serviceId(), video: this.videoOnly(),
      type: this.discoveryType(), today: this.availableTodayOnly(), fee: this.maxFee(), experience: this.minExperience(),
      gender: this.gender(), rating: this.minRating(), language: this.language(),
      sort: this.sortBy() === 'distance' ? 'recommended' : this.sortBy(),
    });
  }

  // Only the Android sheet previews changes. Save the applied values on pagehide or navigation.
  private appliedFilters?: DirectoryPreferences;
  private readonly filterView = inject(ChangeDetectorRef);

  resetSheet(): void {
    if (!this.androidApp) return this.clearFilters();
    this.discoveryType.set('dentists');
    this.serviceId.set('');
    this.minExperience.set(0);
    this.gender.set('');
    this.language.set('');
    this.minRating.set(0);
    this.maxFee.set(null);
  }

  cancelSheet(): void {
    const saved = this.appliedFilters;
    if (!saved) return;
    // A picker change and Back can arrive before Angular paints the new option.
    // Flush the pending selection so restoration updates the native select too.
    this.filterView.detectChanges();
    this.discoveryType.set(saved.type);
    this.serviceId.set(saved.treatment);
    this.minExperience.set(saved.experience);
    this.gender.set(saved.gender);
    this.language.set(saved.language);
    this.minRating.set(saved.rating);
    this.maxFee.set(saved.fee);
    this.appliedFilters = undefined;
    this.filterView.detectChanges();
  }

  toggleMobileFilter(): void {
    if (this.isMobileFilterOpen()) {
      this.closeFilters();
    } else {
      if (this.androidApp) this.appliedFilters = this.currentPreferences();
      this.filtersDialog()?.nativeElement.showModal();
      this.isMobileFilterOpen.set(true);
    }
  }

  closeFilters(apply = false): void {
    if (apply) this.appliedFilters = undefined;
    else this.cancelSheet();
    this.analytics.trackEvent('filter', { results_count: this.resultCount() });
    this.filtersDialog()?.nativeElement.close();
    this.isMobileFilterOpen.set(false);
  }

  changeLocation(): void {
    if (!this.isBrowser) return;
    const location = document.getElementById('dentist-locality');
    location?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' });
    location?.focus({ preventScroll: true });
  }

  openCompareModal(): void {
    this.isCompareModalOpen.set(true);
  }

  closeCompareModal(): void {
    this.isCompareModalOpen.set(false);
  }

  serviceLabels(clinic: MarketplaceClinic): string[] {
    return clinic.marketplaceProfile!.serviceIds
      .slice(0, 3)
      .map(serviceId => this.marketplace.serviceLabel(serviceId));
  }

  listingImage(clinic: MarketplaceClinic): string {
    return this.marketplace.listingImage(clinic);
  }

  hasListingPhoto(clinic: MarketplaceClinic): boolean {
    return this.marketplace.hasListingPhoto(clinic);
  }

  getInitials(clinic: MarketplaceClinic): string {
    const name = this.discoveryType() === 'dentists'
      ? (clinic.doctorName || clinic.name)
      : clinic.name;
    const clean = name.replace(/^Dr\.\s*/i, '').trim();
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return clean.slice(0, 2).toUpperCase() || 'DR';
  }

  getRatingText(rating: number): string {
    if (rating >= 4.8) return 'Exceptional';
    if (rating >= 4.5) return 'Excellent';
    if (rating >= 4.0) return 'Very Good';
    if (rating > 0) return 'Good';
    return 'New';
  }

  toggleCompare(clinicId: string): void {
    this.compareIds.update(current => {
      if (current.includes(clinicId)) return current.filter(id => id !== clinicId);
      return current.length < 3 ? [...current, clinicId] : current;
    });
  }

  isCompared(clinicId: string): boolean {
    return this.compareIds().includes(clinicId);
  }

  async checkAvailability(clinic: MarketplaceClinic): Promise<void> {
    if (!clinic.marketplaceSlug) return;
    if (this.androidApp) {
      this.availabilityErrors.update(v => ({...v,[clinic.id]:false}));
      return;
    }
    try {
      this.availabilityErrors.update(current => ({...current, [clinic.id]: false}));
      const response = await this.marketplace.getAvailability(clinic.marketplaceSlug, 7);
      const slots = (response.days.find(day => day.date === formatDateInTimeZone())?.slots ?? []).slice(0, 4);
      this.availability.update(current => ({ ...current, [clinic.id]: slots }));
      this.upcomingAvailability.update(current => ({ ...current, [clinic.id]: response.days.find(day => day.slots.length)?.slots.slice(0, 3) ?? [] }));
      const next = response.days.flatMap(day => day.slots)[0]?.startsAt;
      this.nextAppointments.update(current => ({ ...current, [clinic.id]: next ? this.appointmentLabel(next) : '' }));
    } catch {
      this.availabilityErrors.update(current => ({...current, [clinic.id]: true}));
      this.availability.update(current => ({ ...current, [clinic.id]: [] }));
      this.upcomingAvailability.update(current => ({ ...current, [clinic.id]: [] }));
    }
  }

  slotsFor(clinicId: string): MarketplaceAvailabilitySlot[] {
    return this.availability()[clinicId] ?? [];
  }

  upcomingSlotsFor(id: string): MarketplaceAvailabilitySlot[] {
    return this.upcomingAvailability()[id] ?? [];
  }

  readonly multiplePractices = computed(() => {
    const seen = new Set<string>();
    const repeated = new Set<string>();
    for (const provider of this.providers()) {
      if (seen.has(provider.id)) repeated.add(provider.id);
      seen.add(provider.id);
    }
    return repeated;
  });

  providerBookingQuery(provider: MarketplaceProvider): Record<string, string> {
    return {
      ...this.bookingQuery('video'),
      ...(provider.bookingDoctorId ? { doctorId: provider.bookingDoctorId } : {}),
    };
  }

  private appointmentLabel(value: string): string {
    return new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  }

  ratingFor(clinicId: string): number {
    return this.reviewStats()[clinicId]?.rating ?? 0;
  }

  reviewCountFor(clinicId: string): number {
    return this.reviewStats()[clinicId]?.count ?? 0;
  }


  distanceFor(clinic: MarketplaceClinic): number | null {
    const user = this.userCoordinates();
    const profile = clinic.marketplaceProfile;
    if (!user || profile?.latitude == null || profile.longitude == null) return null;
    const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
    const latitude = toRadians(profile.latitude - user.latitude);
    const longitude = toRadians(profile.longitude - user.longitude);
    const value =
      Math.sin(latitude / 2) ** 2 +
      Math.cos(toRadians(user.latitude)) *
        Math.cos(toRadians(profile.latitude)) *
        Math.sin(longitude / 2) ** 2;
    return Math.round(6371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value)) * 10) / 10;
  }

  private compareListings(first: MarketplaceClinic, second: MarketplaceClinic): number {
    if (['recommended', 'distance'].includes(this.sortBy())) {
      const bookable = (clinic: MarketplaceClinic) => Number(!!clinic.marketplaceProfile?.acceptingNewPatients && this.upcomingSlotsFor(clinic.id).length > 0);
      const availabilityOrder = bookable(second) - bookable(first);
      if (availabilityOrder) return availabilityOrder;
    }
    if (this.sortBy() === 'distance') {
      const dist1 = this.distanceFor(first) ?? 999999;
      const dist2 = this.distanceFor(second) ?? 999999;
      return dist1 - dist2;
    }
    if (this.sortBy() === 'rating') return this.ratingFor(second.id) - this.ratingFor(first.id);
    if (this.sortBy() === 'fee') {
      const fee = (clinic: MarketplaceClinic) => this.videoOnly()
        ? clinic.marketplaceProfile?.videoConsultationFee : clinic.marketplaceProfile?.consultationFee;
      return (fee(first) ?? 999999) - (fee(second) ?? 999999);
    }
    if (this.sortBy() === 'experience')
      return (second.marketplaceProfile?.experienceYears ?? 0) - (first.marketplaceProfile?.experienceYears ?? 0);
    if (this.sortBy() === 'earliest') return (Date.parse(this.upcomingSlotsFor(first.id)[0]?.startsAt) || Infinity) - (Date.parse(this.upcomingSlotsFor(second.id)[0]?.startsAt) || Infinity);
    return this.listingScore(second) - this.listingScore(first);
  }

  private listingScore(clinic: MarketplaceClinic): number {
    const profile = clinic.marketplaceProfile!;
    return (
      (profile.acceptingNewPatients ? 20 : 0) +
      (this.locality() && profile.locality.toLowerCase().includes(this.locality().toLowerCase()) ? 12 : 0) +
      (this.slotsFor(clinic.id).length > 0 ? 8 : 0) +
      (this.marketplace.hasListingPhoto(clinic) ? 4 : 0) +
      (profile.consultationFee != null ? 3 : 0) +
      Math.min(profile.serviceIds.length, 5)
    );
  }
}
