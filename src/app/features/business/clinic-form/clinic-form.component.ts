import {
  Component, signal, ChangeDetectionStrategy, inject, OnInit, OnDestroy, ElementRef, afterNextRender, Injector,
} from '@angular/core';
import { Subscription } from 'rxjs';
import { focusFirstInvalidControl } from '../../../shared/utils/form-focus';
import {
  ReactiveFormsModule, FormBuilder, FormArray, FormGroup, Validators,
} from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  ClinicApiService, StoredClinic,
} from '../../../core/services/clinic-api.service';
import {
  MARKETPLACE_DENTAL_SERVICES,
  MARKETPLACE_REGIONS,
  PLATFORM_PLANS,
  type ProviderVerification,
} from '../../../core/config/clinic.config';
import { AuthFacade } from '../../../core/services/auth-facade.service';
import { ModalDirective } from '../../../shared/directives/modal.directive';
import { AuthenticatedApiService } from '../../../core/services/authenticated-api.service';
import {
  buildClinicApiPayload,
  buildMarketplaceListingUpdate,
  type ClinicFormRawValue,
  type MarketplaceFormRawValue,
} from './clinic-form.mapper';

const CLINIC_THEME_OPTIONS = [
  {
    value: 'blue',
    label: 'Clinical Blue',
    note: 'Trusted and premium',
    gradient: 'linear-gradient(135deg,#1E56DC,#1235A9)',
  },
  {
    value: 'teal',
    label: 'Sterile Teal',
    note: 'Clean and modern',
    gradient: 'linear-gradient(135deg,#0B7285,#085E6F)',
  },
  {
    value: 'emerald',
    label: 'Fresh Mint',
    note: 'Friendly preventive care',
    gradient: 'linear-gradient(135deg,#059669,#065F46)',
  },
  {
    value: 'purple',
    label: 'Specialist Navy',
    note: 'Confident and advanced',
    gradient: 'linear-gradient(135deg,#0F4C81,#0B3657)',
  },
  {
    value: 'rose',
    label: 'Aqua Mist',
    note: 'Soft family comfort',
    gradient: 'linear-gradient(135deg,#0891B2,#0E7490)',
  },
  {
    value: 'caramel',
    label: 'Porcelain Slate',
    note: 'Calm boutique finish',
    gradient: 'linear-gradient(135deg,#4D7C8A,#325764)',
  },
] as const;

function toSubdomainSlug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 30);
}

function normalizeHostedDomain(value: string): string {
  const clean = value.trim().toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');

  if (!clean) return '';
  if (clean.endsWith('.mydentalplatform.com')) return clean;

  const slug = toSubdomainSlug(clean);
  return slug ? `${slug}.mydentalplatform.com` : '';
}

@Component({
  selector: 'app-clinic-form',
  standalone: true,
  imports: [ReactiveFormsModule, RouterLink, ModalDirective],
  templateUrl: './clinic-form.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ClinicFormComponent implements OnInit, OnDestroy {
  private readonly _subs = new Subscription();
  private fb          = inject(FormBuilder);
  private clinicStore = inject(ClinicApiService);
  private superAuth   = inject(AuthFacade);
  private api         = inject(AuthenticatedApiService);
  private route       = inject(ActivatedRoute);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private router      = inject(Router);

  readonly platformPlans = PLATFORM_PLANS;
  readonly themeOptions  = CLINIC_THEME_OPTIONS;
  readonly marketplaceRegions = MARKETPLACE_REGIONS;
  readonly marketplaceServices = MARKETPLACE_DENTAL_SERVICES;
  readonly marketplacePaymentMethods = [
    { id: 'cash', label: 'Cash' },
    { id: 'upi', label: 'UPI' },
    { id: 'card', label: 'Card' },
    { id: 'insurance', label: 'Insurance' },
  ] as const;

  loading        = signal(false);
  loadError      = signal<string | null>(null);
  saving         = signal(false);
  error          = signal<string | null>(null);
  success        = signal(false);
  ownerLoginSynced = signal<{ email: string; password: string } | null>(null);
  activeTab      = signal<number>(1);
  ownedClinic    = signal<StoredClinic | null>(null);

  readonly TABS = [
    { num: 1, label: 'Essentials',       required: true,  hint: 'Clinic name, contact details, and opening hours — needed to go live.' },
    { num: 2, label: 'Brand',            required: true,  hint: 'Check the booking reference, theme colour, website address and social links.' },
    { num: 3, label: 'Services',         required: false, hint: 'Treatment menu and patient health plans.' },
    { num: 4, label: 'Website Content',  required: false, hint: 'Homepage copy, clinic photos, and patient testimonials.' },
    { num: 5, label: 'Billing & Access', required: true,  hint: 'Subscription plan and the clinic owner login credentials.' },
    { num: 6, label: 'Marketplace',      required: false, hint: 'Control the patient listing, public search details, and provider verification.' },
  ];

  private previewDomainManuallyEdited = false;
  private originalHostedDomain = '';
  private originalMarketplaceStatus = 'unlisted';
  private existingCustomization: StoredClinic['customization'] | undefined;

  isEdit   = false;
  clinicId: string | null = null;

  // ── Form ──────────────────────────────────────────────────────────────────
  form = this.fb.nonNullable.group({
    // Identity
    name:                ['', Validators.required],
    doctorName:          ['', Validators.required],
    doctorQualification: [''],
    patientCount:        [''],

    // Contact
    phone:            ['', Validators.required],
    phoneE164:        [''],   // auto-filled from phone — not shown to user
    whatsappNumber:   [''],   // auto-filled from phone — not shown to user
    addressLine1:     ['', Validators.required],
    addressLine2:     [''],
    city:             ['', Validators.required],
    mapEmbedUrl:      [''],
    mapDirectionsUrl: [''],

    // Platform
    googlePlaceId: [''],
    domain:        [''],
    hostedDomain:  [''],
    active:        [true],

    // Marketplace listing and provider verification
    marketplaceStatus:      ['unlisted'],
    marketplaceSlug:        [''],
    marketplaceRegion:      ['delhi-ncr'],
    marketplaceLocality:    [''],
    marketplaceLatitude:    this.fb.control<number | null>(null),
    marketplaceLongitude:   this.fb.control<number | null>(null),
    marketplaceServiceIds:  this.fb.nonNullable.control<string[]>([]),
    marketplaceLanguages:   [''],
    marketplaceConsultationFee: this.fb.control<number | null>(null),
    marketplaceExperienceYears: this.fb.control<number | null>(null),
    marketplaceSpeciality: [''],
    marketplaceGender: [''],
    marketplacePaymentMethods: this.fb.nonNullable.control<string[]>([]),
    marketplaceAcceptingNewPatients: [true],
    marketplaceVideoConsultationEnabled: [false],
    marketplaceVideoConsultationFee: this.fb.control<number | null>(null),
    marketplaceListingImageUrl: [''],
    marketplaceVerifiedDoctorIds: [''],
    verificationRegistrationNumber: [''],
    verificationRegistrationCouncil: [''],
    verificationClinicAddress: [false],
    verificationPhone: [false],
    verificationNotes: [''],

    // Subscription & Billing
    subscriptionPlan:    ['trial'],
    subscriptionStatus:  ['trial'],
    billingCycle:        ['monthly'],
    trialEndDate:        [''],
    subscriptionEndDate: [''],
    lastPaymentDate:     [''],
    lastPaymentAmount:   [0],
    lastPaymentRef:      [''],
    billingEmail:        [''],
    billingNotes:        [''],
    ownerLoginEmail: this.fb.nonNullable.control('', control => {
      const email = control.value.trim();
      if (!email) return this.isEdit ? null : { required: true };
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? null : { email: true };
    }),
    ownerLoginPassword: this.fb.nonNullable.control('', control => {
      const password = control.value.trim();
      if (!password) return this.isEdit ? null : { required: true };
      return password.length >= 8 ? null : { passwordLength: true };
    }),

    // Brand
    theme:            ['blue', Validators.required],
    bookingRefPrefix: ['', Validators.required],

    // Social
    facebook:  [''],
    instagram: [''],
    linkedin:  [''],

    // Public website customization
    homeEyebrow:        [''],
    homeHeroTitle:      [''],
    homeHeroHighlight:  [''],
    homeHeroSubtitle:   [''],
    homeDoctorQuote:    [''],
    homeWhyTitle:       [''],
    homeWhyBody:        [''],
    homeFinalCtaTitle:  [''],
    homeFinalCtaSubtitle: [''],
    firstTouchWhatsapp: [''],
    followupWhatsapp:  [''],
    knowledgeTreatmentFocus: [''],
    knowledgeLanguages:      [''],
    knowledgeConsultationFee: [''],
    knowledgePriceGuidance:  [''],
    knowledgePaymentOptions: [''],
    knowledgeEmergencyPolicy: [''],
    knowledgeAppointmentPolicy: [''],
    knowledgeInsurancePolicy: [''],
    knowledgeParkingInfo:    [''],
    knowledgeAccessibilityInfo: [''],
    knowledgePatientNotes:   [''],

    // Arrays
    doctorBio:    this.fb.nonNullable.array<string>([]),
    hours:        this.fb.nonNullable.array<FormGroup>([]),
    services:     this.fb.nonNullable.array<FormGroup>([]),
    plans:        this.fb.nonNullable.array<FormGroup>([]),
    testimonials: this.fb.nonNullable.array<FormGroup>([]),
    clinicImages: this.fb.nonNullable.array<FormGroup>([]),
  });

  // ── FormArray getters ─────────────────────────────────────────────────────
  get doctorBioArr()    { return this.form.controls.doctorBio    as FormArray; }
  get hoursArr()        { return this.form.controls.hours        as FormArray; }
  get servicesArr()     { return this.form.controls.services     as FormArray; }
  get plansArr()        { return this.form.controls.plans        as FormArray; }
  get testimonialsArr() { return this.form.controls.testimonials as FormArray; }
  get clinicImagesArr() { return this.form.controls.clinicImages as FormArray; }

  planFeaturesArr(planIndex: number): FormArray {
    return (this.plansArr.at(planIndex) as FormGroup).controls['features'] as FormArray;
  }

  // ── Star rating helpers (testimonials) ────────────────────────────────────
  readonly STARS = [1, 2, 3, 4, 5] as const;
  getStars(i: number): number {
    return (this.testimonialsArr.at(i) as FormGroup).get('rating')?.value as number ?? 5;
  }
  setStars(i: number, stars: number) {
    (this.testimonialsArr.at(i) as FormGroup).get('rating')!.setValue(stars);
  }

  // ── Field error helper ────────────────────────────────────────────────────
  hasErr(ctrl: { invalid: boolean; touched: boolean }): boolean {
    return ctrl.invalid && ctrl.touched;
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────
  async ngOnInit() {
    this.clinicId = this.route.snapshot.paramMap.get('id');
    this.isEdit   = !!this.clinicId;
    await this.loadClinic();
  }

  async loadClinic(): Promise<void> {
    this.loadError.set(null);
    if (this.isEdit) {
      this.loading.set(true);
      try {
        const [clinic, verification] = await Promise.all([
          this.clinicStore.getById(this.clinicId!),
          this.clinicStore.getProviderVerification(this.clinicId!),
        ]);
        if (clinic) this.patchForm(clinic, verification);
        else this.loadError.set('Clinic not found. Return to the clinic list to check the workspace.');
      } catch {
        this.loadError.set('Could not load this clinic. Check your connection and try again.');
      } finally {
        this.loading.set(false);
      }
    } else {
      this.loading.set(true);
      try {
        await this.superAuth.authReady;
        const uid = this.superAuth.currentUser()?.uid;
        if (uid && this.superAuth.role() !== 'platform-admin') {
          this.ownedClinic.set(await this.clinicStore.getByAdminUid(uid));
        }
        this.addHour();
        this.form.controls.subscriptionPlan.setValue('trial');
        this.form.controls.subscriptionStatus.setValue('trial');
      } catch {
        this.loadError.set('Could not open clinic setup. Check your connection and try again.');
      } finally {
        this.loading.set(false);
      }
    }

    if (!this.loadError()) this.setupAutoFills();
  }

  // ── Auto-fill helpers ─────────────────────────────────────────────────────

  /** Strips formatting from phone and auto-updates phoneE164 + whatsappNumber */
  private setupAutoFills() {
    this._subs.add(this.form.controls.phone.valueChanges.subscribe(val => {
      if (!val) return;
      const digits = val.replace(/\D/g, '');
      if (digits.length >= 10) {
        this.form.controls.phoneE164.setValue(digits, { emitEvent: false });
        this.form.controls.whatsappNumber.setValue(digits, { emitEvent: false });
      }
    }));

    // Auto-generate booking ref prefix from clinic name (new clinics only)
    if (!this.isEdit) {
      this._subs.add(this.form.controls.name.valueChanges.subscribe(name => {
        if (!name) return;
        const prefix = name.trim().split(/\s+/)
          .map(w => w[0]?.toUpperCase() ?? '')
          .join('')
          .slice(0, 4);
        if (prefix) this.form.controls.bookingRefPrefix.setValue(prefix, { emitEvent: false });

        const slug = toSubdomainSlug(name);
        if (slug && !this.previewDomainManuallyEdited) {
          this.form.controls.hostedDomain.setValue(`${slug}.mydentalplatform.com`, { emitEvent: false });
        }
        if (slug && !this.form.controls.marketplaceSlug.dirty) {
          this.form.controls.marketplaceSlug.setValue(slug, { emitEvent: false });
        }
      }));
    }

    // Billing auto-fills
    const updateAmount = () => {
      const plan  = this.form.controls.subscriptionPlan.value as 'trial' | 'starter' | 'pro';
      const cycle = this.form.controls.billingCycle.value as 'monthly' | 'yearly';
      const rate  = PLATFORM_PLANS[plan]
        ? (cycle === 'yearly' ? PLATFORM_PLANS[plan].yearly : PLATFORM_PLANS[plan].monthly)
        : 0;
      this.form.controls.lastPaymentAmount.setValue(rate, { emitEvent: false });
    };
    this._subs.add(this.form.controls.subscriptionPlan.valueChanges.subscribe(updateAmount));
    this._subs.add(this.form.controls.billingCycle.valueChanges.subscribe(updateAmount));

    // Auto-calculate subscriptionEndDate from lastPaymentDate + billingCycle
    const updateEndDate = () => {
      const paid  = this.form.controls.lastPaymentDate.value;
      const cycle = this.form.controls.billingCycle.value;
      if (!paid) return;
      const d = new Date(paid);
      if (cycle === 'yearly')  d.setFullYear(d.getFullYear() + 1);
      else                     d.setMonth(d.getMonth() + 1);
      this.form.controls.subscriptionEndDate.setValue(d.toISOString().split('T')[0], { emitEvent: false });
    };
    this._subs.add(this.form.controls.lastPaymentDate.valueChanges.subscribe(updateEndDate));
    this._subs.add(this.form.controls.billingCycle.valueChanges.subscribe(updateEndDate));
  }

  // ── Patch from the Java API ───────────────────────────────────────────────
  private patchForm(c: StoredClinic, verification: ProviderVerification | null) {
    this.originalHostedDomain = normalizeHostedDomain(c.hostedDomain ?? '');
    this.originalMarketplaceStatus = c.marketplaceStatus ?? 'unlisted';
    this.existingCustomization = c.customization;
    const home = c.customization?.content?.home ?? {};
    const communication = c.customization?.communication ?? {};
    const knowledge = c.customization?.knowledge ?? {};

    this.form.patchValue({
      name: c.name, doctorName: c.doctorName,
      doctorQualification: c.doctorQualification ?? '',
      patientCount: c.patientCount ?? '',
      phone: c.phone, phoneE164: c.phoneE164,
      whatsappNumber: c.whatsappNumber,
      addressLine1: c.addressLine1, addressLine2: c.addressLine2 ?? '',
      city: c.city, mapEmbedUrl: c.mapEmbedUrl ?? '',
      mapDirectionsUrl: c.mapDirectionsUrl ?? '',
      googlePlaceId: c.googlePlaceId ?? '',
      domain: c.domain ?? '', hostedDomain: c.hostedDomain ?? '', active: c.active ?? true,
      marketplaceStatus: c.marketplaceStatus ?? 'unlisted',
      marketplaceSlug: c.marketplaceSlug ?? '',
      marketplaceRegion: c.marketplaceProfile?.region ?? 'delhi-ncr',
      marketplaceLocality: c.marketplaceProfile?.locality ?? '',
      marketplaceLatitude: c.marketplaceProfile?.latitude ?? null,
      marketplaceLongitude: c.marketplaceProfile?.longitude ?? null,
      marketplaceServiceIds: c.marketplaceProfile?.serviceIds ?? [],
      marketplaceLanguages: (c.marketplaceProfile?.languages ?? []).join(', '),
      marketplaceConsultationFee: c.marketplaceProfile?.consultationFee ?? null,
      marketplaceExperienceYears: c.marketplaceProfile?.experienceYears ?? null,
      marketplaceSpeciality: c.marketplaceProfile?.speciality ?? '',
      marketplaceGender: c.marketplaceProfile?.gender ?? '',
      marketplacePaymentMethods: c.marketplaceProfile?.paymentMethods ?? [],
      marketplaceAcceptingNewPatients: c.marketplaceProfile?.acceptingNewPatients ?? true,
      marketplaceVideoConsultationEnabled: c.marketplaceProfile?.videoConsultationEnabled ?? false,
      marketplaceVideoConsultationFee: c.marketplaceProfile?.videoConsultationFee ?? null,
      marketplaceListingImageUrl: c.marketplaceProfile?.listingImageUrl ?? '',
      marketplaceVerifiedDoctorIds: (c.marketplaceVerifiedDoctorIds ?? []).join(', '),
      verificationRegistrationNumber: verification?.registrationNumber ?? '',
      verificationRegistrationCouncil: verification?.registrationCouncil ?? '',
      verificationClinicAddress: verification?.clinicAddressVerified ?? false,
      verificationPhone: verification?.phoneVerified ?? false,
      verificationNotes: verification?.notes ?? '',
      subscriptionPlan:    c.subscriptionPlan    ?? 'trial',
      subscriptionStatus:  c.subscriptionStatus  ?? 'trial',
      billingCycle:        c.billingCycle         ?? 'monthly',
      trialEndDate:        c.trialEndDate         ?? '',
      subscriptionEndDate: c.subscriptionEndDate?.slice(0, 10) ?? '',
      lastPaymentDate:     c.lastPaymentDate?.slice(0, 10) ?? '',
      lastPaymentAmount:   c.lastPaymentAmount    ?? 0,
      lastPaymentRef:      c.lastPaymentRef       ?? '',
      billingEmail:        c.billingEmail         ?? '',
      billingNotes:        c.billingNotes         ?? '',
      ownerLoginEmail:     c.adminEmail           ?? c.billingEmail ?? '',
      ownerLoginPassword:  '',
      theme: c.theme, bookingRefPrefix: c.bookingRefPrefix,
      facebook:  c.social?.facebook  ?? '',
      instagram: c.social?.instagram ?? '',
      linkedin:  c.social?.linkedin  ?? '',
      homeEyebrow:        home.eyebrow ?? '',
      homeHeroTitle:      home.heroTitle ?? '',
      homeHeroHighlight:  home.heroHighlight ?? '',
      homeHeroSubtitle:   home.heroSubtitle ?? '',
      homeDoctorQuote:    home.doctorQuote ?? '',
      homeWhyTitle:       home.whyTitle ?? '',
      homeWhyBody:        home.whyBody ?? '',
      homeFinalCtaTitle:  home.finalCtaTitle ?? '',
      homeFinalCtaSubtitle: home.finalCtaSubtitle ?? '',
      firstTouchWhatsapp: communication.firstTouchWhatsapp ?? '',
      followupWhatsapp:  communication.followupWhatsapp ?? '',
      knowledgeTreatmentFocus: (knowledge.treatmentFocus ?? []).join(', '),
      knowledgeLanguages:      (knowledge.languages ?? []).join(', '),
      knowledgeConsultationFee: knowledge.consultationFee ?? '',
      knowledgePriceGuidance:  knowledge.priceGuidance ?? '',
      knowledgePaymentOptions: (knowledge.paymentOptions ?? []).join(', '),
      knowledgeEmergencyPolicy: knowledge.emergencyPolicy ?? '',
      knowledgeAppointmentPolicy: knowledge.appointmentPolicy ?? '',
      knowledgeInsurancePolicy: knowledge.insurancePolicy ?? '',
      knowledgeParkingInfo:    knowledge.parkingInfo ?? '',
      knowledgeAccessibilityInfo: knowledge.accessibilityInfo ?? '',
      knowledgePatientNotes:   knowledge.patientNotes ?? '',
    });

    (c.doctorBio ?? []).forEach(p => this.addBio(p));
    (c.hours ?? []).forEach(h => this.addHour(h.days, h.time));
    (c.services ?? []).forEach(s => this.addService(s));
    (c.plans ?? []).forEach(p => this.addPlan(p));
    (c.testimonials ?? []).forEach(t => this.addTestimonial(t));
    (c.customization?.media?.clinicImages ?? []).forEach(image => this.addClinicImage(image));
  }

  // ── Add rows ──────────────────────────────────────────────────────────────
  addBio(value = '') {
    this.doctorBioArr.push(this.fb.nonNullable.control(value));
  }
  removeBio(i: number) { this.doctorBioArr.removeAt(i); }

  addHour(days = '', time = '') {
    this.hoursArr.push(this.fb.nonNullable.group({ days: [days], time: [time] }));
  }
  removeHour(i: number) { this.hoursArr.removeAt(i); }

  addService(s?: { iconPath?: string; name?: string; description?: string; benefit?: string; price?: string }) {
    this.servicesArr.push(this.fb.nonNullable.group({
      iconPath:    [s?.iconPath    ?? ''],
      name:        [s?.name        ?? '', Validators.required],
      description: [s?.description ?? ''],
      benefit:     [s?.benefit     ?? ''],
      price:       [s?.price       ?? ''],
    }));
  }
  removeService(i: number) { this.servicesArr.removeAt(i); }

  addPlan(p?: { tag?: string; name?: string; subtitle?: string; price?: string; period?: string; highlighted?: boolean; features?: string[] }) {
    const featArr = new FormArray(
      (p?.features ?? []).map(f => this.fb.nonNullable.control(f))
    );
    this.plansArr.push(this.fb.nonNullable.group({
      tag:         [p?.tag         ?? ''],
      name:        [p?.name        ?? '', Validators.required],
      subtitle:    [p?.subtitle    ?? ''],
      price:       [p?.price       ?? ''],
      period:      [p?.period      ?? '/year'],
      highlighted: [p?.highlighted ?? false],
      features:    featArr,
    }));
  }
  removePlan(i: number) { this.plansArr.removeAt(i); }

  addPlanFeature(planIndex: number, value = '') {
    this.planFeaturesArr(planIndex).push(this.fb.nonNullable.control(value));
  }
  removePlanFeature(planIndex: number, featureIndex: number) {
    this.planFeaturesArr(planIndex).removeAt(featureIndex);
  }

  addTestimonial(t?: { name?: string; location?: string; rating?: number; review?: string }) {
    this.testimonialsArr.push(this.fb.nonNullable.group({
      name:     [t?.name     ?? '', Validators.required],
      location: [t?.location ?? ''],
      rating:   [t?.rating   ?? 5],
      review:   [t?.review   ?? ''],
    }));
  }
  removeTestimonial(i: number) { this.testimonialsArr.removeAt(i); }

  addClinicImage(image?: { src?: string; alt?: string; label?: string }) {
    this.clinicImagesArr.push(this.fb.nonNullable.group({
      src:   [image?.src   ?? ''],
      alt:   [image?.alt   ?? ''],
      label: [image?.label ?? ''],
    }));
  }
  removeClinicImage(i: number) { this.clinicImagesArr.removeAt(i); }

  toggleMarketplaceService(serviceId: string, event: Event): void {
    this.toggleStringSelection(
      this.form.controls.marketplaceServiceIds,
      serviceId,
      (event.target as HTMLInputElement).checked,
    );
  }

  toggleMarketplacePaymentMethod(methodId: string, event: Event): void {
    this.toggleStringSelection(
      this.form.controls.marketplacePaymentMethods,
      methodId,
      (event.target as HTMLInputElement).checked,
    );
  }

  private toggleStringSelection(
    control: { value: string[]; setValue(value: string[]): void; markAsDirty(): void },
    value: string,
    selected: boolean,
  ): void {
    const next = selected
      ? [...new Set([...control.value, value])]
      : control.value.filter(item => item !== value);
    control.setValue(next);
    control.markAsDirty();
  }

  private marketplaceFieldsChanged(): boolean {
    return [
      'marketplaceStatus', 'marketplaceSlug', 'marketplaceRegion', 'marketplaceLocality',
      'marketplaceLatitude', 'marketplaceLongitude', 'marketplaceServiceIds',
      'marketplaceLanguages', 'marketplaceConsultationFee', 'marketplacePaymentMethods',
      'marketplaceExperienceYears', 'marketplaceSpeciality', 'marketplaceGender',
      'marketplaceAcceptingNewPatients', 'marketplaceListingImageUrl',
      'marketplaceVideoConsultationEnabled', 'marketplaceVideoConsultationFee',
      'marketplaceVerifiedDoctorIds', 'verificationRegistrationNumber',
      'verificationRegistrationCouncil', 'verificationClinicAddress',
      'verificationPhone', 'verificationNotes',
    ].some(field => this.form.get(field)?.dirty === true);
  }

  private marketplaceIdentityChanged(): boolean {
    return [
      'doctorName', 'doctorQualification', 'phone', 'phoneE164',
      'addressLine1', 'addressLine2', 'city', 'googlePlaceId',
    ].some(field => this.form.get(field)?.dirty === true);
  }

  private showInvalidSection(section: number, message: string): void {
    this.activeTab.set(section);
    this.error.set(message);
    afterNextRender(() => {
      const form = this.host.nativeElement.querySelector<HTMLFormElement>('#clinicForm');
      if (form) focusFirstInvalidControl(form);
    }, { injector: this.injector });
  }

  // ── Submit ────────────────────────────────────────────────────────────────
  async onSubmit() {
    if (this.loading() || this.loadError() || this.saving() || this.success() || this.accountAlreadyLinked) return;
    this.form.markAllAsTouched();
    const fields = this.form.controls;
    if ([fields.name, fields.doctorName, fields.phone, fields.addressLine1, fields.city].some(field => field.invalid)) {
      return this.showInvalidSection(1, 'Complete the required fields in Essentials.');
    }
    if (fields.theme.invalid || fields.bookingRefPrefix.invalid) {
      return this.showInvalidSection(2, 'Check the theme and booking reference in Brand.');
    }
    if (fields.services.invalid || fields.plans.invalid) {
      return this.showInvalidSection(3, 'Enter a name for each service and plan, or remove empty rows.');
    }
    if (fields.testimonials.invalid) {
      return this.showInvalidSection(4, 'Enter the patient name for each testimonial, or remove empty rows.');
    }
    if (fields.ownerLoginEmail.invalid) {
      return this.showInvalidSection(5, 'Enter a valid clinic owner email in Billing & Access.');
    }
    if (fields.ownerLoginPassword.invalid) {
      return this.showInvalidSection(5, 'Enter a temporary password of at least 8 characters in Billing & Access.');
    }
    if (this.form.invalid) return this.showInvalidSection(this.activeTab(), 'Check the highlighted fields before saving.');

    this.saving.set(true);
    this.error.set(null);
    this.ownerLoginSynced.set(null);

    try {
      const v = this.form.getRawValue();
      const ownerEmail = v.ownerLoginEmail.trim().toLowerCase();
      const ownerPassword = v.ownerLoginPassword.trim();
      const hostedDomain = await this.resolveHostedDomain(v.name, v.hostedDomain);
      const shouldRegisterHostedDomain = !this.isEdit || hostedDomain !== this.originalHostedDomain;

      // The API accepts explicit nulls for optional fields, so
      // existing values are cleared when the admin empties them.
      const clinicPayload = buildClinicApiPayload({
        values: v as unknown as ClinicFormRawValue,
        hostedDomain,
        ownerEmail,
        existingCustomization: this.existingCustomization,
      });
      const marketplaceUpdate = buildMarketplaceListingUpdate(
        v as unknown as MarketplaceFormRawValue,
        v.doctorName,
        v.googlePlaceId,
      );
      const saveMarketplace = this.marketplaceFieldsChanged();
      if (
        this.isEdit &&
        this.originalMarketplaceStatus === 'verified' &&
        this.marketplaceIdentityChanged() &&
        marketplaceUpdate.status === 'verified'
      ) {
        throw new Error('Set the marketplace listing to Pending before changing verified dentist, phone, or address details.');
      }
      let savedClinicId = this.clinicId;

      if (this.isEdit && saveMarketplace) {
        await this.saveMarketplaceListing(this.clinicId!, marketplaceUpdate);
      }

      if (this.isEdit) {
        await this.clinicStore.update(
          this.clinicId!,
          clinicPayload as Partial<Omit<StoredClinic, 'id' | 'createdAt'>>,
        );
        savedClinicId = this.clinicId!;
        if (shouldRegisterHostedDomain) {
          await this.registerHostedDomain(hostedDomain);
          this.originalHostedDomain = hostedDomain;
        }
      } else {
        await this.superAuth.authReady;
        const user = this.superAuth.currentUser();
        if (!user) {
          throw new Error('You must be signed in to create a clinic.');
        }

        savedClinicId = await this.clinicStore.create(
          clinicPayload as Omit<StoredClinic, 'id' | 'createdAt'>,
        );
        await this.registerHostedDomain(hostedDomain);
        this.originalHostedDomain = hostedDomain;
      }

      if (!this.isEdit && saveMarketplace) {
        await this.saveMarketplaceListing(savedClinicId!, marketplaceUpdate);
      }

      if (ownerEmail) {
        await this.createOrUpdateClinicOwner(savedClinicId!, ownerEmail, ownerPassword, v.name);
      }

      this.success.set(true);
      if (!ownerEmail) {
        setTimeout(() => {
          void this.router.navigate(['/business/clinics']);
        }, 1200);
      }
      // When credentials were set, navigation is triggered by the modal dismiss button
    } catch (err) {
      console.error('[ClinicForm] save failed:', err);
      const msg = err instanceof Error ? err.message : String(err);
      this.error.set(`Failed to save: ${msg.slice(0, 120)}`);
    } finally {
      this.saving.set(false);
    }
  }

  private async saveMarketplaceListing(
    clinicId: string,
    update: ReturnType<typeof buildMarketplaceListingUpdate>,
  ): Promise<void> {
    await this.superAuth.authReady;
    const reviewer = this.superAuth.currentUser();
    if (!reviewer) {
      throw new Error('Your session expired before marketplace verification could be saved.');
    }
    await this.clinicStore.saveMarketplaceListing(clinicId, update, reviewer.uid);
  }

  private async createOrUpdateClinicOwner(
    clinicId: string,
    email: string,
    password: string,
    clinicName: string,
  ): Promise<void> {
    await this.superAuth.authReady;
    const user = this.superAuth.currentUser();
    if (!user) throw new Error('You must be signed in to create the clinic owner login.');

    const response = await this.api.fetch(`/api/admin/clinics/${encodeURIComponent(clinicId)}/owner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password: password || undefined,
        clinicName,
      }),
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({})) as { error?: string };
      throw new Error(`Clinic saved, but owner login was not configured: ${data.error ?? 'Unknown error'}`);
    }

    this.ownerLoginSynced.set({ email, password: password || '' });
  }

  dismissCredentials() {
    this.ownerLoginSynced.set(null);
    void this.router.navigate(['/business/clinics']);
  }

  copyToClipboard(text: string) {
    navigator.clipboard.writeText(text).catch(() => {});
  }

  markPreviewDomainManual() {
    this.previewDomainManuallyEdited = true;
  }

  normalizePreviewDomain() {
    const normalized = normalizeHostedDomain(this.form.controls.hostedDomain.value);
    if (normalized) {
      this.form.controls.hostedDomain.setValue(normalized, { emitEvent: false });
    }
  }

  private async generateAvailableSubdomain(name: string): Promise<string> {
    const baseSlug = toSubdomainSlug(name);
    if (!baseSlug) return '';

    for (let attempt = 0; attempt < 20; attempt += 1) {
      const suffix = attempt === 0 ? '' : String(attempt + 1);
      const candidate = `${baseSlug}${suffix}.mydentalplatform.com`;
      const existing = await this.clinicStore.getByHostedDomain(candidate);
      if (!existing || existing.id === this.clinicId) return candidate;
    }

    return `${baseSlug}${Date.now().toString(36).slice(-4)}.mydentalplatform.com`;
  }

  private async resolveHostedDomain(name: string, value: string): Promise<string> {
    const normalized = normalizeHostedDomain(value);
    if (!normalized) return this.generateAvailableSubdomain(name);

    const existing = await this.clinicStore.getByHostedDomain(normalized);
    if (!existing || existing.id === this.clinicId) return normalized;

    if (this.isEdit) {
      throw new Error('This preview website address is already used by another clinic.');
    }

    const slug = normalized.replace(/\.mydentalplatform\.com$/, '');
    return this.generateAvailableSubdomain(slug);
  }

  private async registerHostedDomain(domain: string): Promise<void> {
    if (!domain.endsWith('.mydentalplatform.com')) return;
    // A single wildcard DNS record routes all clinic subdomains to the Render service.
  }

  /** Quick-fill: populate standard dental services in one click */
  fillDentalServices() {
    this.servicesArr.clear();
    [
      { name: 'Dental Check-up & Cleaning', description: 'Comprehensive oral exam, scaling, polishing', benefit: 'Pain-free in 30 mins', price: '₹500 – ₹1,000' },
      { name: 'Tooth Filling', description: 'Composite resin fillings — tooth-colored, durable', benefit: 'Looks completely natural', price: '₹800 – ₹2,000' },
      { name: 'Root Canal Treatment', description: 'Single-sitting RCT with advanced rotary files', benefit: 'Save your natural tooth', price: '₹3,000 – ₹8,000' },
      { name: 'Tooth Extraction', description: 'Simple and surgical extractions with local anaesthesia', benefit: 'Minimal pain, quick healing', price: '₹500 – ₹3,000' },
      { name: 'Teeth Whitening', description: 'Professional laser whitening — 4–8 shades brighter', benefit: 'Instant visible results', price: '₹4,000 – ₹8,000' },
      { name: 'Dental Implants', description: 'Titanium implants — permanent, looks & feels like real teeth', benefit: 'Lifetime solution', price: '₹25,000 – ₹50,000' },
    ].forEach(s => this.addService(s));
  }

  /** Quick-fill: standard clinic hours */
  fillStandardHours() {
    this.hoursArr.clear();
    [
      { days: 'Monday – Saturday', time: '9:00 AM – 8:00 PM' },
      { days: 'Sunday', time: '10:00 AM – 2:00 PM' },
    ].forEach(h => this.addHour(h.days, h.time));
  }

  ngOnDestroy() {
    this._subs.unsubscribe();
  }

  get accountAlreadyLinked(): boolean {
    return !this.isEdit && this.superAuth.role() !== 'platform-admin' && !!this.ownedClinic();
  }
}
