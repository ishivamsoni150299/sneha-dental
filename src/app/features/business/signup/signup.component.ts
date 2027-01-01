import { BillingService } from '../../../core/services/billing.service';
import { BillingStatusComponent } from '../../../shared/components/billing-status/billing-status.component';
import {
  DOCUMENT, Component, ChangeDetectionStrategy, signal, computed,
  inject, DestroyRef, OnInit, NgZone, afterNextRender, ElementRef, Injector,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators, AbstractControl } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { debounceTime, distinctUntilChanged, switchMap, of } from 'rxjs';
import type { PlatformUser } from '../../../core/services/auth-facade.service';
import { environment } from '../../../../environments/environment';
import {
  getPlatformPlanAmount,
  PLATFORM_FEATURE_LABELS,
  PLATFORM_PLANS,
  type ClinicTheme,
  type PlatformPlanId,
} from '../../../core/config/clinic.config';
import { AuthFacade, type AuthRole } from '../../../core/services/auth-facade.service';
import { AuthenticatedApiService } from '../../../core/services/authenticated-api.service';
import { PlatformBrandComponent } from '../../../shared/components/platform-brand/platform-brand.component';

async function isSlugAvailable(slug: string): Promise<boolean> {
  if (!slug) return false;
  const response = await fetch(`/api/public/clinics/slug-available?slug=${encodeURIComponent(slug)}`);
  if (!response.ok) return false;
  return (await response.json() as { available: boolean }).available;
}

function toSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 30);
}

type SignupPlan = PlatformPlanId;
type SignupBillingCycle = 'monthly' | 'yearly';

interface MarketingAttribution {
  plan: SignupPlan;
  source: string;
  campaign: string;
  offer: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmTerm: string | null;
  utmContent: string | null;
}

// ── Theme definitions ─────────────────────────────────────────────────────────
export interface Theme {
  id: ClinicTheme;
  name: string;
  note: string;
  hex: string;
  hexTo: string;
}

export const THEMES: Theme[] = [
  { id: 'blue',    name: 'Clinical Blue',  note: 'Trusted and premium',        hex: '#1E56DC', hexTo: '#1235A9' },
  { id: 'teal',    name: 'Sterile Teal',   note: 'Clean and modern',           hex: '#0B7285', hexTo: '#085E6F' },
  { id: 'emerald', name: 'Fresh Mint',     note: 'Friendly preventive care',   hex: '#059669', hexTo: '#065F46' },
  { id: 'purple',  name: 'Specialist Navy', note: 'Confident and advanced',    hex: '#0F4C81', hexTo: '#0B3657' },
  { id: 'rose',    name: 'Aqua Mist',      note: 'Soft family comfort',        hex: '#0891B2', hexTo: '#0E7490' },
  { id: 'caramel', name: 'Porcelain Slate', note: 'Calm boutique finish',      hex: '#4D7C8A', hexTo: '#325764' },
];

export const ALL_SERVICES = [
  'General Dentistry', 'Dental Cleaning', 'Tooth Filling',
  'Tooth Extraction', 'Root Canal Treatment', 'Dental Implants',
  'Teeth Whitening', 'Orthodontics / Braces', 'Cosmetic Dentistry',
  'Laser Dentistry', 'Pediatric Dentistry', 'Dental X-Ray',
  'Dentures', 'Crown & Bridge', 'Gum Treatment',
];

export interface DayHour { day: string; open: string; close: string; closed: boolean }

function defaultHours(): DayHour[] {
  return [
    { day: 'Monday',    open: '09:00', close: '18:00', closed: false },
    { day: 'Tuesday',   open: '09:00', close: '18:00', closed: false },
    { day: 'Wednesday', open: '09:00', close: '18:00', closed: false },
    { day: 'Thursday',  open: '09:00', close: '18:00', closed: false },
    { day: 'Friday',    open: '09:00', close: '18:00', closed: false },
    { day: 'Saturday',  open: '09:00', close: '14:00', closed: false },
    { day: 'Sunday',    open: '09:00', close: '13:00', closed: true  },
  ];
}

// ── Minimal Places type stubs (avoids @types/google.maps install) ─────────────
interface PlacePrediction {
  place_id:              string;
  description:           string;
  structured_formatting: { main_text: string; secondary_text: string };
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const google: any;

// ── Component ─────────────────────────────────────────────────────────────────
@Component({
  selector: 'app-signup',
  standalone: true,
  imports: [ReactiveFormsModule, RouterLink, PlatformBrandComponent, BillingStatusComponent],
  templateUrl: './signup.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SignupComponent implements OnInit {
  private readonly fb         = inject(FormBuilder);
  private readonly route      = inject(ActivatedRoute);
  private readonly router     = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly zone       = inject(NgZone);
  private readonly auth       = inject(AuthFacade);
  private readonly api        = inject(AuthenticatedApiService);
  private readonly element: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly injector = inject(Injector);
  readonly invalidTime = signal<string | null>(null);
  readonly workspaceUnknown = signal(false);
  readonly workspaceNotice = signal('');

  // ── Step: 0=auth, 1=clinic, 2=services, 4=plan, 5=success ───────────────
  readonly step       = signal<0 | 1 | 2 | 4 | 5>(0);
  private readonly billing = inject(BillingService);
  readonly checkoutError = signal<string | null>(null);
  readonly checkoutLoading = signal(false);
  private createdClinicId = '';
  readonly submitting = signal(false);
  readonly error      = signal<string | null>(null);
  readonly result     = signal<{
    siteUrl: string; adminUrl: string; email: string;
    plan: string;
    billingCycle: SignupBillingCycle;
    paymentUrl: string | null;
    manualPaymentUrl: string | null;
    paymentMode: 'subscription' | 'manual' | null;
    trialEndDate: string | null;
  } | null>(null);
  readonly attribution = signal<MarketingAttribution | null>(null);

  readonly activeOffer = computed(() => {
    const attribution = this.attribution();
    if (!attribution) return null;

    if (attribution.offer) return attribution.offer;
    if (attribution.plan === 'pro') return 'After-hours booking capture';
    if (attribution.plan === 'starter') return 'Domain-ready growth plan';
    return 'Free clinic launch';
  });

  readonly showCampaignBanner = computed(() => {
    const attribution = this.attribution();
    if (!attribution) return false;
    return attribution.source !== 'direct' || attribution.campaign !== 'organic-signup' || attribution.offer !== null;
  });

  // Visual step 1/2/3 for the progress stepper
  readonly visualStep = computed(() => {
    const s = this.step();
    if (s === 1) return 1;
    if (s === 2) return 2;
    if (s >= 4)  return 3;
    return 0;
  });

  // ── Auth ─────────────────────────────────────────────────────────────────
  private  authUser      = signal<PlatformUser | null>(null);
  readonly authEmail     = computed(() => this.authUser()?.email ?? '');

  async onAuthenticated(role: AuthRole): Promise<void> {
    const user = this.auth.currentUser();
    if (user) await this.routeAuthenticatedUser(user, role);
  }

  // ── Theme ────────────────────────────────────────────────────────────────
  readonly themes        = THEMES;
  readonly selectedTheme = signal<Theme>(THEMES[0]);
  selectTheme(t: Theme) { this.selectedTheme.set(t); }
  themeGradient(t: Theme = this.selectedTheme()) {
    return `linear-gradient(135deg, ${t.hex}, ${t.hexTo})`;
  }

  // ── Google Places Autocomplete ───────────────────────────────────────────
  readonly placesReady      = signal(false);
  readonly suggestions      = signal<PlacePrediction[]>([]);
  readonly showDropdown     = signal(false);
  readonly manualMode       = signal(false);  // user chose "Enter manually"
  readonly loadingSuggestions = signal(false);
  private  placeCity        = '';
  private  autocompleteService: unknown = null;
  private  placesService:       unknown = null;

  private loadPlacesApi(): void {
    if (typeof window === 'undefined') { this.manualMode.set(true); return; }
    const key = environment.googleMapsApiKey;
    if (!key) { this.manualMode.set(true); return; }

    // Already loaded?
    if (typeof google !== 'undefined' && google?.maps?.places) {
      this.initPlaces(); return;
    }

    const cbName = '__gmpSignupCallback';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any)[cbName] = () => this.zone.run(() => this.initPlaces());

    const s = document.createElement('script');
    s.src   = `https://maps.googleapis.com/maps/api/js?key=${key}&libraries=places&callback=${cbName}`;
    s.async = true;
    s.onerror = () => this.zone.run(() => this.manualMode.set(true));
    document.head.appendChild(s);
  }

  private initPlaces(): void {
    const div = document.createElement('div');
    document.body.appendChild(div);
    this.autocompleteService = new google.maps.places.AutocompleteService();
    this.placesService       = new google.maps.places.PlacesService(div);
    this.placesReady.set(true);
  }

  onNameInput(event: Event): void {
    const val = (event.target as HTMLInputElement).value;
    this.step1.controls.name.setValue(val, { emitEvent: true });

    if (!val || val.length < 2 || this.manualMode() || !this.autocompleteService) {
      this.suggestions.set([]);
      this.showDropdown.set(false);
      return;
    }

    this.loadingSuggestions.set(true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (this.autocompleteService as any).getPlacePredictions(
      { input: val, types: ['establishment'] },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (predictions: PlacePrediction[] | null, status: any) => {
        this.zone.run(() => {
          this.loadingSuggestions.set(false);
          if (status === 'OK' && predictions?.length) {
            this.suggestions.set(predictions.slice(0, 5));
            this.showDropdown.set(true);
          } else {
            this.suggestions.set([]);
            this.showDropdown.set(false);
          }
        });
      }
    );
  }

  selectSuggestion(p: PlacePrediction): void {
    this.showDropdown.set(false);
    this.suggestions.set([]);
    const clinicName = p.structured_formatting.main_text;
    this.step1.controls.name.setValue(clinicName, { emitEvent: true });

    if (!this.placesService) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (this.placesService as any).getDetails(
      { placeId: p.place_id, fields: ['address_components', 'formatted_phone_number', 'international_phone_number'] },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (place: any, status: any) => {
        this.zone.run(() => {
          if (status !== 'OK' || !place) return;
          // Auto-fill phone (prefer international format)
          const phone = (place.international_phone_number ?? place.formatted_phone_number ?? '').replace(/\s/g, '');
          if (phone) this.step1.controls.phone.setValue(phone);
          // Extract city
          const cityComp = (place.address_components as Array<{ long_name: string; types: string[] }> ?? [])
            .find(c => c.types.includes('locality') || c.types.includes('administrative_area_level_2'));
          this.placeCity = cityComp?.long_name ?? '';
        });
      }
    );
  }

  dismissDropdown(): void {
    // Small delay so click on suggestion registers before blur hides it
    setTimeout(() => this.zone.run(() => this.showDropdown.set(false)), 180);
  }

  enterManually(): void {
    this.manualMode.set(true);
    this.showDropdown.set(false);
    this.suggestions.set([]);
  }

  // ── Services ─────────────────────────────────────────────────────────────
  readonly android = !!inject(DOCUMENT).documentElement.dataset['mdpAndroid'];
  readonly moreServices = signal(false);
  readonly allServices      = ALL_SERVICES;
  readonly selectedServices = signal<Set<string>>(
    new Set(['General Dentistry', 'Dental Cleaning', 'Root Canal Treatment', 'Dental Implants'])
  );
  private readonly initialServices = new Set(this.selectedServices());
  readonly visibleServices = computed(() => this.android && !this.moreServices()
    ? this.allServices.filter(service => this.initialServices.has(service) || this.isServiceSelected(service))
    : this.allServices);

  toggleServices(): void {
    const firstHidden = this.allServices.findIndex(service => !this.visibleServices().includes(service));
    this.moreServices.update(open => !open);
    if (firstHidden >= 0) this.focusAfterRender(`setup-service-${firstHidden}`);
  }

  toggleService(s: string): void {
    const cur = new Set(this.selectedServices());
    if (cur.has(s)) cur.delete(s);
    else cur.add(s);
    this.selectedServices.set(cur);
  }
  isServiceSelected(s: string) { return this.selectedServices().has(s); }

  // ── Hours ────────────────────────────────────────────────────────────────
  readonly clinicHours = signal<DayHour[]>(defaultHours());
  readonly previousHours = signal<DayHour[] | null>(null);
  readonly copyTargets = computed(() => {
    const [monday, ...rest] = this.clinicHours();
    if (monday.closed || !monday.open || !monday.close || monday.open >= monday.close) return [];
    return rest.slice(0, 4).filter(day => !day.closed &&
      (day.open !== monday.open || day.close !== monday.close));
  });

  copyOrUndo(): void {
    if (this.submitting() || this.workspaceUnknown()) return;
    const old = this.previousHours();
    if (old) {
      this.clinicHours.set(old);
      this.previousHours.set(null);
      return;
    }
    const targets = this.copyTargets();
    if (!targets.length) return;
    const days = this.clinicHours();
    this.previousHours.set(days);
    this.clinicHours.set(days.map(day => targets.includes(day)
      ? { ...day, open: days[0].open, close: days[0].close } : day));
    if (this.invalidTime()) {
      this.invalidTime.set(null);
      this.error.set(null);
    }
  }

  updateHour(i: number, field: keyof DayHour, val: string | boolean): void {
    this.previousHours.set(null);
    if (this.invalidTime()?.startsWith(`hours-${i}-`)) {
      this.invalidTime.set(null);
      this.error.set(null);
    }
    this.clinicHours.set(this.clinicHours().map((h, idx) => idx === i ? { ...h, [field]: val } : h));
  }

  // ── Plan ─────────────────────────────────────────────────────────────────
  readonly selectedPlan = signal<SignupPlan>('trial');
  readonly selectedBillingCycle = signal<SignupBillingCycle>('monthly');

  readonly plans = (['trial', 'starter', 'pro'] as const).map(id => ({
    id,
    name: PLATFORM_PLANS[id].label,
    price: `₹${PLATFORM_PLANS[id].monthly.toLocaleString('en-IN')}`,
    period: id === 'trial' ? 'forever' : '/month',
    desc: PLATFORM_PLANS[id].description,
    features: PLATFORM_PLANS[id].features.map(feature => PLATFORM_FEATURE_LABELS[feature]),
  }));

  planAmount(plan: SignupPlan): number {
    if (plan === 'trial') return 0;
    return getPlatformPlanAmount(plan, this.selectedBillingCycle());
  }

  planAmountLabel(plan: SignupPlan): string {
    return `₹${this.planAmount(plan).toLocaleString('en-IN')}`;
  }

  planPeriodLabel(plan: SignupPlan): string {
    if (plan === 'trial') return 'forever';
    return this.selectedBillingCycle() === 'yearly' ? '/year' : '/month';
  }

  // ── Slug availability ────────────────────────────────────────────────────
  readonly slugChecking  = signal(false);
  readonly slugAvailable = signal<boolean | null>(null);

  readonly slugStatus = computed<'idle' | 'checking' | 'available' | 'taken'>(() => {
    if (this.slugChecking())            return 'checking';
    if (this.slugAvailable() === true)  return 'available';
    if (this.slugAvailable() === false) return 'taken';
    return 'idle';
  });

  // ── Step 1 form — name, slug, phone ──────────────────────────────────────
  readonly step1 = this.fb.nonNullable.group({
    name:  ['', [Validators.required, Validators.minLength(3)]],
    slug:  ['', [Validators.required, Validators.pattern(/^[a-z0-9]{3,30}$/)]],
    phone: ['', [Validators.required, Validators.minLength(7)]],
  });

  readonly previewName     = computed(() => this.step1.controls.name.value  || 'Your Clinic Name');
  readonly previewServices = computed(() => Array.from(this.selectedServices()).slice(0, 4));

  // ── Lifecycle ────────────────────────────────────────────────────────────
  ngOnInit(): void {
    this.captureMarketingContext();
    this.loadPlacesApi();

    // Auto-fill slug from clinic name
    this.step1.controls.name.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(name => {
        if (!this.step1.controls.slug.dirty) this.step1.controls.slug.setValue(toSlug(name), { emitEvent: true });
      });

    // Real-time slug availability check
    this.step1.controls.slug.valueChanges.pipe(
      debounceTime(450),
      distinctUntilChanged(),
      switchMap(slug => {
        const clean = toSlug(slug ?? '');
        if (!clean || clean.length < 3) { this.slugAvailable.set(null); return of(null); }
        this.slugChecking.set(true);
        return isSlugAvailable(clean);
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(available => {
      this.slugChecking.set(false);
      if (available !== null) this.slugAvailable.set(available);
    });

    void this.resumeAuthenticatedSignup();
  }

  // ── Navigation ───────────────────────────────────────────────────────────
  private captureMarketingContext(): void {
    const queryParams = this.route.snapshot.queryParamMap;
    const plan = this.normalizePlan(queryParams.get('plan'));
    const billingCycle: SignupBillingCycle = 'monthly';
    const attribution: MarketingAttribution = {
      plan,
      source: queryParams.get('source') ?? 'direct',
      campaign: queryParams.get('campaign') ?? 'organic-signup',
      offer: queryParams.get('offer'),
      utmSource: queryParams.get('utm_source'),
      utmMedium: queryParams.get('utm_medium'),
      utmCampaign: queryParams.get('utm_campaign'),
      utmTerm: queryParams.get('utm_term'),
      utmContent: queryParams.get('utm_content'),
    };

    this.selectedPlan.set(plan);
    this.selectedBillingCycle.set(billingCycle);
    this.attribution.set(attribution);
  }

  private normalizePlan(value: string | null): SignupPlan {
    if (value === 'starter' || value === 'pro') return value;
    return 'trial';
  }

    private async resumeAuthenticatedSignup(): Promise<void> {
      await this.auth.authReady;
    const user = this.auth.currentUser();
    const role = this.auth.role();
    if (user && role) await this.routeAuthenticatedUser(user, role);
    else await this.router.navigate(['/account'], { queryParams: { mode: 'signup', type: 'clinic', returnUrl: this.router.url }, replaceUrl: true });
  }

  private async routeAuthenticatedUser(user: PlatformUser, role: AuthRole): Promise<void> {
    if (role === 'dentist') {
      await this.router.navigate(['/professional/workspace']);
      return;
    }
    if (role === 'patient') {
      await this.router.navigate(['/appointments']);
      return;
    }
    if (role === 'platform-admin') {
      await this.router.navigate(['/business/clinics']);
      return;
    }
    if (role === 'clinic-admin') {
      await this.router.navigate(['/business/clinic/dashboard']);
      return;
    }
    this.authUser.set(user);
    this.step.set(1);
  }

  next(): void {
    if (this.submitting() || this.workspaceUnknown()) return;
    this.error.set(null);
    const s = this.step();
    if (s === 1) {
      this.step1.markAllAsTouched();
      if (this.step1.invalid) return;
      if (this.slugStatus() === 'taken' || this.slugStatus() === 'checking') return;
      this.step.set(2);
      if (this.android) this.focusAfterRender('setup-hours-title');
    } else if (s === 2) {
      if (!this.validateHours()) return;
      this.step.set(4);
    }
  }

  private validateHours(): boolean {
    const invalid = this.clinicHours().find(hour => !hour.closed &&
      (!/^([01]\d|2[0-3]):[0-5]\d$/.test(hour.open) ||
       !/^([01]\d|2[0-3]):[0-5]\d$/.test(hour.close) || hour.open >= hour.close));
    if (!invalid) return true;
    const field = invalid.open ? 'close' : 'open';
    const id = `hours-${this.clinicHours().indexOf(invalid)}-${field}`;
    this.invalidTime.set(id);
    this.error.set(`${invalid.day}: enter both times with closing after opening, or mark the day closed.`);
    this.step.set(2);
    this.focusAfterRender(id);
    return false;
  }

  private focusAfterRender(id: string): void {
    afterNextRender(() => this.element.nativeElement.querySelector<HTMLElement>(`#${id}`)?.focus(), { injector: this.injector });
  }

  back(): void {
    if (this.submitting() || this.workspaceUnknown()) return;
    this.error.set(null);
    this.invalidTime.set(null);
    this.workspaceNotice.set('');
    const s = this.step();
    if (s === 1) void this.router.navigate(['/business']);
    else if (s === 2 || s === 4) {
      this.step.set(s === 2 ? 1 : 2);
      if (this.android) this.focusAfterRender(s === 2 ? 'setup-start' : 'setup-hours-title');
    }
  }

  selectPlan(plan: SignupPlan): void { this.selectedPlan.set(plan); }

  onSlugInput(event: Event): void {
    const v = toSlug((event.target as HTMLInputElement).value);
    this.step1.controls.slug.markAsDirty();
    this.step1.controls.slug.setValue(v, { emitEvent: true });
  }

  isInvalid(ctrl: AbstractControl): boolean { return ctrl.invalid && ctrl.touched; }

  // ── Submit ───────────────────────────────────────────────────────────────
  async checkWorkspace(): Promise<void> {
    if (!this.workspaceUnknown() || this.submitting()) return;
    this.submitting.set(true);
    try {
      const role = await this.auth.resolveCurrentUser();
      if (this.destroyRef.destroyed) return;
      const user = this.auth.currentUser();
      if (user && user.uid === this.authUser()?.uid) {
        if (role === 'clinic-admin') {
          await this.routeAuthenticatedUser(user, role);
          return;
        }
        if (role === 'incomplete-signup') {
          this.workspaceUnknown.set(false);
          this.workspaceNotice.set('No workspace was found for this account. Your entries are still here. Review them and try again.');
          return;
        }
      }
      this.workspaceNotice.set('We couldn’t confirm this account. Check your connection or sign in again with the original account.');
    } finally {
      this.submitting.set(false);
      this.focusAfterRender('workspace-notice');
    }
  }

  async submit(): Promise<void> {
    if (this.submitting() || this.workspaceUnknown() || this.result()) return;
    const user = this.authUser();
    if (!user) { this.error.set('Session expired. Please go back and sign in again.'); return; }
    if (this.android && (this.auth.currentUser()?.uid !== user.uid || this.auth.role() !== 'incomplete-signup')) {
      this.auth.protectUnverifiedView();
      return;
    }
    if (!this.validateHours()) return;

    this.error.set(null);
    this.workspaceNotice.set('');
    this.submitting.set(true);

    const s1   = this.step1.getRawValue();
    const slug = s1.slug;

    const hours = this.clinicHours()
      .filter(h => !h.closed)
      .map(h => ({ days: h.day, time: `${h.open} – ${h.close}` }));

    const services = Array.from(this.selectedServices()).map(name => ({
      name, iconPath: '', description: '', benefit: '', price: 'On consultation',
    }));

    try {
      const resp = await this.api.fetch('/api/clinics/onboarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name:                s1.name.trim(),
          doctorName:          '',
          doctorQualification: '',
          city:                this.placeCity,
          phone:               s1.phone.trim(),
          phoneE164:           s1.phone.replace(/\D/g, ''),
          whatsappNumber:      s1.phone.replace(/\D/g, ''),
          slug,
          plan:  this.selectedPlan(),
          billingCycle: this.selectedBillingCycle(),
          theme: this.selectedPlan() === 'trial' ? 'blue' : this.selectedTheme().id,
          marketing: this.attribution(),
          logoDataUrl: null,
          hours,
          services,
        }),
      });

      const data = await resp.json() as {
        clinicId?: string; siteUrl?: string; adminUrl?: string; email?: string;
        plan?: string;
        billingCycle?: SignupBillingCycle;
        paymentUrl?: string | null;
        manualPaymentUrl?: string | null;
        paymentMode?: 'subscription' | 'manual' | null;
        trialEndDate?: string | null;
        error?: string;
      };
      if (this.destroyRef.destroyed || (this.android && this.auth.currentUser()?.uid !== user.uid)) return;
      if (resp.status >= 500 || [408, 409, 401].includes(resp.status) || (resp.ok && !data.clinicId)) {
        throw new Error('Workspace status unknown');
      }
      if (!resp.ok) {
        this.error.set(data.error ?? 'Something went wrong. Please try again.');
        return;
      }

      const role = await this.auth.resolveCurrentUser();
      if (this.destroyRef.destroyed) return;
      if (this.android && data.clinicId !== this.auth.currentUser()?.clinicId) throw new Error('Workspace status unknown');
      if (role !== 'clinic-admin' || this.auth.currentUser()?.uid !== user.uid) throw new Error('Workspace status unknown');

      this.result.set({
        siteUrl:      data.siteUrl ?? '',
        adminUrl:     data.adminUrl     ?? '',
        email:        data.email        ?? '',
        plan:         data.plan         ?? 'trial',
        billingCycle: data.billingCycle ?? this.selectedBillingCycle(),
        paymentUrl:   data.paymentUrl   ?? null,
        manualPaymentUrl: data.manualPaymentUrl ?? null,
        paymentMode:  data.paymentMode  ?? null,
        trialEndDate: data.trialEndDate ?? null,
      });
      this.createdClinicId = data.clinicId ?? '';
      this.step.set(5);
      if (data.plan === 'starter' || data.plan === 'pro') await this.prepareCheckout();
    } catch {
      this.workspaceUnknown.set(true);
      this.workspaceNotice.set('We couldn’t confirm whether your clinic was created. Check your account before trying again. This check won’t create a clinic or start payment.');
      this.focusAfterRender('workspace-notice');
    } finally {
      this.submitting.set(false);
    }
  }

  async prepareCheckout(): Promise<void> {
    const result = this.result();
    if (!result || this.checkoutLoading() || !this.createdClinicId || (result.plan !== 'starter' && result.plan !== 'pro')) return;
    this.checkoutLoading.set(true);
    this.checkoutError.set(null);
    try {
      const checkout = await this.billing.createSubscription(this.createdClinicId, result.plan, 'monthly', this.step1.getRawValue().name);
      this.result.update(value => value ? { ...value, ...checkout } : value);
    } catch (error) {
      this.checkoutError.set(error instanceof Error ? error.message : 'Checkout is unavailable. Open your Plan settings to retry.');
    } finally { this.checkoutLoading.set(false); }
  }

  // ── Step label helper (visual steps 1–3) ─────────────────────────────────
  stepLabel(vs: number): string {
    return ['', 'Clinic', 'Services & hours', 'Plan'][vs] ?? '';
  }

  // ── Step 5 — Congratulation page ─────────────────────────────────────────
  readonly copiedUrl = signal(false);

  /** 35 confetti pieces with deterministic pseudo-random positions/timing */
  readonly confettiPieces = Array.from({ length: 35 }, (_, i) => {
    const palette = ['#2563eb','#10b981','#f59e0b','#ef4444','#8b5cf6','#06b6d4','#ec4899','#14b8a6','#f97316','#a855f7'];
    const left    = ((i * 97  + 17) % 100);               // 0–99%
    const delay   = ((i * 37  + 11) % 30) / 10;           // 0–2.9s
    const dur     = (22 + ((i * 53  +  7) % 18)) / 10;    // 2.2–3.9s
    const size    = 6 + (i % 5) * 2;                      // 6–14 px
    return {
      id:    i,
      left:  `${left  }%`,
      delay: `${delay  }s`,
      dur:   `${dur.toFixed(1)  }s`,
      color: palette[i % palette.length],
      size,
      cls:   i % 3 === 0 ? 'round' : (i % 5 === 0 ? 'strip' : ''),
    };
  });

  readonly nextTips = [
    { text: 'Visit your website and try booking an appointment as a patient' },
    { text: 'Log into your admin dashboard to manage and confirm bookings' },
    { text: 'Share your website link on WhatsApp with existing patients' },
    { text: 'Upgrade to Basic for patient records, clinic branding, and a custom domain' },
  ];

  copyUrl(url: string): void {
    navigator.clipboard.writeText(url).then(() => {
      this.copiedUrl.set(true);
      setTimeout(() => this.copiedUrl.set(false), 2500);
    }).catch(() => {/* clipboard not available */});
  }

  shareOnWhatsApp(): void {
    const url = this.result()?.siteUrl;
    if (!url) return;
    const msg = `My dental clinic website is now live! 🦷\n\nVisit us at: ${url}\n\nBook your appointment online in just 60 seconds!`;
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank');
  }
}
