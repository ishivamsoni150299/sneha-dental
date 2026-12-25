import { BillingStatusComponent } from '../../../shared/components/billing-status/billing-status.component';
import {
  DOCUMENT, Injector, afterNextRender, Component, signal, ChangeDetectionStrategy,
  inject, OnInit, OnDestroy, DestroyRef, viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  ReactiveFormsModule, FormBuilder, FormArray, FormGroup, Validators, ValidatorFn,
} from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ClinicConfigService } from '../../../core/services/clinic-config.service';
import { ClinicApiService } from '../../../core/services/clinic-api.service';
import {
  Testimonial,
  ClinicHours,
  ClinicConfig,
  ClinicService,
  PLATFORM_FEATURE_LABELS,
  PLATFORM_PLANS,
  clinicHasPlatformFeature,
  formatPlatformPlanPrice,
  hasPlatformFeature,
} from '../../../core/config/clinic.config';
import { BillingService, BillingPlan, BillingCycle, type SubscriptionStatus } from '../../../core/services/billing.service';
import { AuthenticatedApiService } from '../../../core/services/authenticated-api.service';
import { VideoSettingsComponent } from './video-settings.component';
import { AdminDoctorsComponent } from '../admin-doctors/admin-doctors.component';
import { phoneDigits } from '../../../core/utils/phone';

const httpUrlValidator: ValidatorFn = control => {
  const value = String(control.value ?? '').trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !!url.hostname && !url.username && !url.password
      ? null : { httpUrl: true };
  } catch { return { httpUrl: true }; }
};

type TabId =
  | 'info'
  | 'doctors'
  | 'contact'
  | 'hours'
  | 'services'
  | 'testimonials'
  | 'social'
  | 'theme'
  | 'logo'
  | 'subscription'
  | 'voice';

export interface ThemeOption {
  value: ClinicConfig['theme'];
  label: string;
  note: string;
  primary: string;
  dark: string;
  light: string;
  gradient: string;
}

const GENERIC_SERVICE_ICON =
  'M12 2.5c-2.4 0-4.2 1.5-5.1 3.4-.5.9-.7 2-.7 3 0 1.8.8 3.1.8 4.9 0 1.3.8 4.5 2 6 .4.5.9.1 1.1-.6.3-1.8.4-3.2 1.9-3.2s1.6 1.4 1.9 3.2c.2.7.7 1.1 1.1.6 1.2-1.5 2-4.7 2-6 0-1.8.8-3.1.8-4.9 0-1-.2-2.1-.7-3C16.2 4 14.4 2.5 12 2.5z';

const DEFAULT_SERVICE_LIBRARY: ClinicService[] = [
  {
    iconPath: GENERIC_SERVICE_ICON,
    name: 'Dental Check-up & Cleaning',
    description: 'Routine exam, cleaning, polishing, and preventive guidance.',
    benefit: 'Best for regular visits',
    price: 'On consultation',
  },
  {
    iconPath: GENERIC_SERVICE_ICON,
    name: 'Tooth Filling',
    description: 'Tooth-coloured fillings for cavities and minor damage.',
    benefit: 'Natural-looking restoration',
    price: 'On consultation',
  },
  {
    iconPath: GENERIC_SERVICE_ICON,
    name: 'Root Canal Treatment',
    description: 'Modern rotary treatment for infected or painful teeth.',
    benefit: 'Save your natural tooth',
    price: 'On consultation',
  },
  {
    iconPath: GENERIC_SERVICE_ICON,
    name: 'Tooth Extraction',
    description: 'Simple and surgical extraction with gentle pain control.',
    benefit: 'Quick relief and recovery',
    price: 'On consultation',
  },
  {
    iconPath: GENERIC_SERVICE_ICON,
    name: 'Teeth Whitening',
    description: 'Professional smile-brightening for stains and dull enamel.',
    benefit: 'Visible cosmetic boost',
    price: 'On consultation',
  },
  {
    iconPath: GENERIC_SERVICE_ICON,
    name: 'Dental Implants',
    description: 'Long-term replacement for missing teeth with stable function.',
    benefit: 'Fixed replacement option',
    price: 'On consultation',
  },
];

@Component({
  selector: 'app-admin-settings',
  standalone: true,
  imports: [BillingStatusComponent, ReactiveFormsModule, VideoSettingsComponent, AdminDoctorsComponent],
  templateUrl: './admin-settings.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminSettingsComponent implements OnInit, OnDestroy {
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  readonly android = !!this.document.documentElement.dataset['mdpAndroid'];
  private clinicCfg  = inject(ClinicConfigService);
  private store      = inject(ClinicApiService);
  private billing    = inject(BillingService);
  private api        = inject(AuthenticatedApiService);
  private fb         = inject(FormBuilder);
  private route      = inject(ActivatedRoute);
  private router     = inject(Router);
  private destroyRef = inject(DestroyRef);

  loading            = signal(true);
  upgrading          = signal(false);
  checkoutUrl = signal<string | null>(null);
  upgradeError       = signal<string | null>(null);
  subscriptionStatus = signal<SubscriptionStatus | null>(null);
  private readonly paymentStatusPanel = viewChild(BillingStatusComponent);
  cancellationError = signal<string | null>(null);
  confirmingCancellation = signal(false);
  cancellingSubscription = signal(false);
  activeTab          = signal<TabId>('info');
  savingInfo         = signal(false);
  savingContact      = signal(false);
  savingHours        = signal(false);
  savingServices     = signal(false);
  savingTestimonials = signal(false);
  savingSocial       = signal(false);
  savingTheme        = signal(false);
  savingVoice        = signal(false);
  creatingVoiceAgent = signal(false);
  savingLogo         = signal(false);
  dirtyTabs          = signal<Set<TabId>>(new Set());
  selectedTheme      = signal<ClinicConfig['theme']>('blue');
  readonly readingLogo = signal(false);
  logoPreview        = signal<string | null>(null);
  logoError          = signal<string | null>(null);
  voiceUsage         = signal<{ conversations: number; minutesUsed: number; minutesLimit: number } | null>(null);
  loadingUsage       = signal(false);
  toast              = signal<{ msg: string; type: 'success' | 'error' } | null>(null);

  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private persistedTheme = signal<ClinicConfig['theme']>('blue');

  readonly tabs: Array<{ id: TabId; label: string }> = [
    { id: 'info',         label: 'Profile' },
    { id: 'contact',      label: 'Contact' },
    { id: 'hours',        label: 'Hours' },
    { id: 'doctors',      label: 'Doctors' },
    { id: 'services',     label: 'Services' },
    { id: 'testimonials', label: 'Testimonials' },
    { id: 'social',       label: 'Social' },
    { id: 'theme',        label: 'Theme' },
    { id: 'logo',         label: 'Logo' },
    { id: 'subscription', label: 'Plan' },
  ];

  readonly PLANS = (['trial', 'starter', 'pro'] as const).map(id => ({
    id,
    label: PLATFORM_PLANS[id].label,
    description: PLATFORM_PLANS[id].description,
    period: id === 'trial' ? 'forever' : '/month',
    features: PLATFORM_PLANS[id].features.map(feature => PLATFORM_FEATURE_LABELS[feature]),
    locked: PLATFORM_PLANS.pro.features
      .filter(feature => !hasPlatformFeature(id, feature))
      .map(feature => PLATFORM_FEATURE_LABELS[feature]),
  }));

  readonly themeOptions: ThemeOption[] = [
    { value: 'blue',    label: 'Clinical Blue',   note: 'Trusted and premium',      primary: '#1E56DC', dark: '#1235A9', light: '#EBF2FF', gradient: 'linear-gradient(135deg,#1E56DC,#1235A9)' },
    { value: 'teal',    label: 'Sterile Teal',    note: 'Clean and modern',         primary: '#0B7285', dark: '#085E6F', light: '#ECFEFF', gradient: 'linear-gradient(135deg,#0B7285,#085E6F)' },
    { value: 'emerald', label: 'Fresh Mint',      note: 'Friendly preventive care', primary: '#059669', dark: '#065F46', light: '#ECFDF5', gradient: 'linear-gradient(135deg,#059669,#065F46)' },
    { value: 'purple',  label: 'Specialist Navy', note: 'Confident and advanced',   primary: '#0F4C81', dark: '#0B3657', light: '#EEF6FB', gradient: 'linear-gradient(135deg,#0F4C81,#0B3657)' },
    { value: 'rose',    label: 'Aqua Mist',       note: 'Soft family comfort',      primary: '#0891B2', dark: '#0E7490', light: '#ECFEFF', gradient: 'linear-gradient(135deg,#0891B2,#0E7490)' },
    { value: 'caramel', label: 'Porcelain Slate', note: 'Calm boutique finish',     primary: '#4D7C8A', dark: '#325764', light: '#F4F9FB', gradient: 'linear-gradient(135deg,#4D7C8A,#325764)' },
  ];

  readonly VOICE_OPTIONS = [
    { id: 'marin',   name: 'Marin',   style: 'Natural and expressive', recommended: true },
    { id: 'cedar',   name: 'Cedar',   style: 'Warm and composed',      recommended: true },
    { id: 'coral',   name: 'Coral',   style: 'Friendly and clear',     recommended: false },
    { id: 'sage',    name: 'Sage',    style: 'Calm and measured',      recommended: false },
    { id: 'shimmer', name: 'Shimmer', style: 'Bright and welcoming',   recommended: false },
    { id: 'verse',   name: 'Verse',   style: 'Smooth and balanced',    recommended: false },
  ] as const;

  readonly STARS = [1, 2, 3, 4, 5] as const;
  readonly Math = Math;

  infoForm = this.fb.nonNullable.group({
    name:                ['', Validators.required],
    doctorName:          ['', Validators.required],
    doctorQualification: [''],
    patientCount:        [''],
    doctorBio:           [''],
  });

  contactForm = this.fb.nonNullable.group({
    phone:            ['', [Validators.required, Validators.pattern(/^[\d\s+\-()\u0966-\u096F]{7,15}$/)]],
    addressLine1:     ['', Validators.required],
    addressLine2:     [''],
    city:             ['', Validators.required],
    mapEmbedUrl:      [''],
    mapDirectionsUrl: [''],
  });

  hoursForm = this.fb.nonNullable.group({
    hours: this.fb.nonNullable.array<FormGroup>([]),
  });

  servicesForm = this.fb.nonNullable.group({
    services: this.fb.nonNullable.array<FormGroup>([]),
  });

  testimonialsForm = this.fb.nonNullable.group({
    testimonials: this.fb.nonNullable.array<FormGroup>([]),
  });

  socialForm = this.fb.nonNullable.group({
    facebook:          ['', httpUrlValidator],
    instagram:         ['', httpUrlValidator],
    linkedin:          ['', httpUrlValidator],
    googleAnalyticsId: ['', [Validators.pattern(/^G-[A-Za-z0-9]+$/)]],
  });

  voiceForm = this.fb.nonNullable.group({
    greeting:  [''],
    language:  ['bilingual' as 'hindi' | 'english' | 'bilingual'],
    persona:   [''],
    voiceId:   ['marin'],
  });

  get cfg() { return this.clinicCfg.config; }
  get plan() { return this.cfg.subscriptionPlan ?? 'trial'; }
  get planStatus() { return this.cfg.subscriptionStatus ?? 'trial'; }
  get hoursArr() { return this.hoursForm.controls.hours as FormArray; }
  get servicesArr() { return this.servicesForm.controls.services as FormArray; }
  get testimonialsArr() { return this.testimonialsForm.controls.testimonials as FormArray; }
  get clinicInitial(): string {
    return (this.infoForm.get('name')?.value || this.cfg.name || 'C').trim().charAt(0).toUpperCase() || 'C';
  }
  get websiteHost(): string {
    return this.cfg.domain || this.cfg.hostedDomain || 'yourclinic.mydentalplatform.com';
  }
  get selectedThemeMeta(): ThemeOption {
    return this.themeOptions.find(opt => opt.value === this.selectedTheme()) ?? this.themeOptions[0];
  }
  get isVoiceEnabled() { return this.cfg.voiceAgentEnabled === true; }
  get isExpired() { return this.plan !== 'trial' && this.planStatus === 'expired'; }
  get isPending() { return this.planStatus === 'pending'; }
  get isTrial() { return this.plan === 'trial'; }
  get isStarter() { return this.plan === 'starter' && this.planStatus === 'active'; }
  get isPro() { return this.plan === 'pro' && this.planStatus === 'active'; }
  get canManageBranding() { return clinicHasPlatformFeature(this.cfg, 'customBranding'); }
  get canManageVoice() { return clinicHasPlatformFeature(this.cfg, 'aiVoiceReceptionist'); }

  get setupChecklist(): Array<{ label: string; done: boolean; tab: TabId; hint: string }> {
    const c = this.cfg;
    return [
      { label: 'Clinic name and doctor profile', done: !!(c.name && c.doctorName && c.doctorQualification), tab: 'info',         hint: 'This drives branding across the website and booking flow' },
      { label: 'Phone number & address',         done: !!(c.phone && c.addressLine1),                         tab: 'contact',      hint: 'Required for patients to reach you quickly' },
      { label: 'Map link added',                 done: !!(c.mapEmbedUrl || c.mapDirectionsUrl),               tab: 'contact',      hint: 'Helps patients find your clinic easily' },
      { label: 'Clinic hours set',               done: c.hours.length > 0,                                    tab: 'hours',        hint: 'Shows when the clinic is open on the website' },
      { label: 'Services listed',                done: c.services.length > 0,                                 tab: 'services',     hint: 'Used on the homepage, services page, and booking form' },
      { label: 'At least one testimonial',       done: c.testimonials.length > 0,                             tab: 'testimonials', hint: 'Social proof improves booking conversions' },
      { label: 'Logo uploaded',                  done: !!c.logoDataUrl,                                       tab: 'logo',         hint: 'Builds patient trust and improves brand recall' },
    ];
  }

  get setupDoneCount(): number { return this.setupChecklist.filter(item => item.done).length; }
  get setupScore(): number {
    return Math.round((this.setupDoneCount / this.setupChecklist.length) * 100);
  }

  planPrice(plan: BillingPlan): string {
    return formatPlatformPlanPrice(plan, 'monthly');
  }

  currentPlanLabel(): string {
    const cycle = this.cfg.billingCycle ?? 'monthly';

    if (this.isExpired) return 'Subscription expired';
    if (this.isPending) {
      const pendingPlan = PLATFORM_PLANS[this.plan].label;
      return `${pendingPlan} pending payment`;
    }
    if (this.isTrial) return 'Free - active forever';
    if (this.isStarter) return `Basic - ${formatPlatformPlanPrice('starter', cycle)}`;
    if (this.isPro) return `Pro - ${formatPlatformPlanPrice('pro', cycle)}`;
    return 'Free';
  }

  upgradeTargetPlan(): BillingPlan {
    if (this.plan === 'pro' && this.isPending) return 'pro';
    if (this.isStarter) return 'pro';
    return 'starter';
  }

  upgradeButtonLabel(plan: BillingPlan): string {
    if (this.android && this.isPro && plan === 'starter') return `Switch to ${PLATFORM_PLANS[plan].label} - ${this.planPrice(plan)}`;
    const prefix = this.isPending && this.plan === plan ? 'Complete' : 'Upgrade to';
    return `${prefix} ${PLATFORM_PLANS[plan].label} - ${this.planPrice(plan)}`;
  }

  markDirty(tab: TabId) { this.dirtyTabs.update(set => new Set([...set, tab])); }
  clearDirty(tab: TabId) {
    this.dirtyTabs.update(set => {
      const next = new Set(set);
      next.delete(tab);
      return next;
    });
  }
  isTabDirty(tab: TabId) { return this.dirtyTabs().has(tab); }

  selectTab(tab: TabId): void {
    if (tab !== this.activeTab()) this.toast.set(null);
    this.activeTab.set(tab);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { tab }, queryParamsHandling: 'merge' });
  }

  selectSection(value: string): void {
    const section = this.tabs.find(tab => tab.id === value);
    if (section) this.selectTab(section.id);
  }

  get canManageDoctors() { return clinicHasPlatformFeature(this.cfg, 'doctorManagement'); }

  ngOnInit() {
    if (this.isStarter || this.isPro) void this.loadSubscriptionStatus();
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      const tab = params.get('tab') as TabId | null;
      if (tab && this.tabs.some(item => item.id === tab)) {
        this.activeTab.set(tab);
      } else {
        this.activeTab.set('info');
      }
    });

    const cfg = this.clinicCfg.config;
    this.infoForm.patchValue({
      name:                cfg.name ?? '',
      doctorName:          cfg.doctorName ?? '',
      doctorQualification: cfg.doctorQualification ?? '',
      patientCount:        cfg.patientCount ?? '',
      doctorBio:           (cfg.doctorBio ?? []).join('\n'),
    });

    this.contactForm.patchValue({
      phone:            cfg.phone ?? '',
      addressLine1:     cfg.addressLine1 ?? '',
      addressLine2:     cfg.addressLine2 ?? '',
      city:             cfg.city ?? '',
      mapEmbedUrl:      cfg.mapEmbedUrl ?? '',
      mapDirectionsUrl: cfg.mapDirectionsUrl ?? '',
    });

    this.selectedTheme.set(cfg.theme ?? 'blue');
    this.persistedTheme.set(cfg.theme ?? 'blue');

    (cfg.hours ?? []).forEach(hour => this.addHour(hour.days, hour.time));
    (cfg.services ?? []).forEach(service => this.addService(service));
    (cfg.testimonials ?? []).forEach(item => this.addTestimonial(item));

    this.socialForm.patchValue({
      facebook:          cfg.social?.facebook ?? '',
      instagram:         cfg.social?.instagram ?? '',
      linkedin:          cfg.social?.linkedin ?? '',
      googleAnalyticsId: cfg.googleAnalyticsId ?? '',
    });

    this.voiceForm.patchValue({
      greeting: cfg.voiceAgentGreeting ?? '',
      language: cfg.voiceAgentLanguage ?? 'bilingual',
      persona:  cfg.voiceAgentPersona ?? '',
      voiceId:  this.VOICE_OPTIONS.some(voice => voice.id === cfg.voiceAgentVoiceId)
        ? cfg.voiceAgentVoiceId
        : 'marin',
    });

    if (this.isVoiceEnabled && cfg.clinicId && cfg.clinicId !== 'default') {
      void this.fetchUsage();
    }

    this.loading.set(false);

    this.infoForm.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.markDirty('info'));
    this.contactForm.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.markDirty('contact'));
    this.hoursForm.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.markDirty('hours'));
    this.servicesForm.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.markDirty('services'));
    this.testimonialsForm.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.markDirty('testimonials'));
    this.socialForm.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.markDirty('social'));
    this.voiceForm.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.markDirty('voice'));
  }

  async loadSubscriptionStatus(): Promise<void> {
    try {
      this.subscriptionStatus.set(await this.billing.currentSubscription());
    } catch (error) {
      this.cancellationError.set(error instanceof Error ? error.message : 'Could not load subscription status.');
    }
  }

  async cancelCurrentSubscription(): Promise<void> {
    const id = this.subscriptionStatus()?.subscriptionId;
    if (!id || !this.confirmingCancellation() || this.cancellingSubscription()) return;
    this.cancellingSubscription.set(true);
    this.cancellationError.set(null);
    try {
      const result = await this.billing.cancelSubscription(id);
      this.subscriptionStatus.update(current => ({ ...(current ?? {}), cancellationEffectiveAt: result.effectiveAt }));
      this.confirmingCancellation.set(false);
      this.paymentStatusPanel()?.refresh();
      this.showToast(result.status === 'scheduled'
        ? 'Cancellation scheduled. Paid access continues until the current cycle ends.'
        : 'Checkout cancelled. Payment status is being refreshed.', 'success');
    } catch (error) {
      this.cancellationError.set(error instanceof Error ? error.message : 'Could not schedule cancellation.');
    } finally {
      this.cancellingSubscription.set(false);
    }
  }

  cancellationEffectiveLabel(): string {
    const value = this.subscriptionStatus()?.cancellationEffectiveAt;
    if (!value) return '';
    return new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeZone: 'Asia/Kolkata' }).format(new Date(value));
  }

  ngOnDestroy() {
    if (this.selectedTheme() !== this.persistedTheme()) {
      this.clinicCfg.updateConfig({ theme: this.persistedTheme() });
    }
    if (this.toastTimer) clearTimeout(this.toastTimer);
  }

  addHour(days = '', time = '') {
    this.hoursArr.push(this.fb.nonNullable.group({
      days: [days],
      time: [time],
    }));
  }

  appendHour() {
    this.addHour();
    this.focusHour(this.hoursArr.length - 1);
  }

  private focusHour(index: number) {
    if (!this.android) return;
    afterNextRender(() => {
      const days = this.document.querySelectorAll<HTMLInputElement>('.clinic-hours-row input[formcontrolname="days"]');
      const target = days[index] ?? days[days.length - 1] ?? this.document.querySelector<HTMLButtonElement>('.clinic-hours-add');
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, { injector: this.injector });
  }

  removeHour(index: number) {
    this.hoursArr.removeAt(index);
    this.focusHour(index);
  }

  addService(service?: Partial<ClinicService>) {
    this.servicesArr.push(this.fb.nonNullable.group({
      name:        [service?.name ?? '', Validators.required],
      description: [service?.description ?? ''],
      benefit:     [service?.benefit ?? ''],
      price:       [service?.price ?? ''],
      iconPath:    [service?.iconPath ?? GENERIC_SERVICE_ICON],
    }));
  }

  addCustomService() {
    this.addService();
    this.focusService(this.servicesArr.length - 1);
  }

  private focusService(index: number) {
    if (!this.document.documentElement.dataset['mdpAndroid'] || index < 0) return;
    afterNextRender(() => {
      const input = this.document.querySelectorAll<HTMLInputElement>('.clinic-settings-shell [formarrayname="services"] input[formcontrolname="name"]')[index];
      input?.focus({ preventScroll: true });
      input?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, { injector: this.injector });
  }

  removeService(index: number) {
    this.servicesArr.removeAt(index);
  }

  fillSuggestedServices() {
    this.servicesArr.clear();
    DEFAULT_SERVICE_LIBRARY.forEach(service => this.addService(service));
  }

  addTestimonial(testimonial?: Partial<Testimonial>) {
    this.testimonialsArr.push(this.fb.nonNullable.group({
      name:     [testimonial?.name ?? '', Validators.required],
      location: [testimonial?.location ?? ''],
      rating:   [testimonial?.rating ?? 5],
      review:   [testimonial?.review ?? '', Validators.required],
    }));
  }

  appendTestimonial() {
    this.addTestimonial();
    this.focusReview(this.testimonialsArr.length - 1);
  }

  private focusReview(index: number) {
    if (!this.android) return;
    afterNextRender(() => {
      const inputs = this.document.querySelectorAll<HTMLInputElement>('.brand-reviews input[formcontrolname="name"]');
      const field = inputs[index] ?? inputs[inputs.length - 1] ?? this.document.querySelector<HTMLButtonElement>('.brand-reviews button');
      field?.focus({ preventScroll: true });
      field?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, { injector: this.injector });
  }

  removeTestimonial(index: number) {
    this.testimonialsArr.removeAt(index);
    this.focusReview(index);
  }

  getStars(index: number): number {
    return (this.testimonialsArr.at(index) as FormGroup).get('rating')?.value as number ?? 5;
  }

  setStars(index: number, stars: number) {
    (this.testimonialsArr.at(index) as FormGroup).get('rating')!.setValue(stars);
    this.markDirty('testimonials');
  }

  hasError(form: FormGroup, name: string, error = 'required'): boolean {
    const control = form.get(name);
    return !!(control?.hasError(error) && (control.dirty || control.touched));
  }

  private get clinicId(): string {
    return this.clinicCfg.config.clinicId ?? '';
  }

  private guardClinicId(): boolean {
    if (!this.clinicId || this.clinicId === 'default') {
      this.showToast('Cannot save - clinic not fully configured.', 'error');
      return false;
    }
    return true;
  }

  async saveInfo() {
    this.infoForm.markAllAsTouched();
    if (this.infoForm.invalid || !this.guardClinicId()) return;

    this.savingInfo.set(true);
    try {
      const values = this.infoForm.getRawValue();
      const doctorBio = values.doctorBio.split('\n').map(item => item.trim()).filter(Boolean);

      await this.store.updateClinicSettings(this.clinicId, {
        name:                values.name.trim(),
        doctorName:          values.doctorName,
        doctorQualification: values.doctorQualification,
        patientCount:        values.patientCount,
        doctorBio,
      });

      this.clinicCfg.updateConfig({
        name:                values.name.trim(),
        doctorName:          values.doctorName,
        doctorQualification: values.doctorQualification || undefined,
        patientCount:        values.patientCount || undefined,
        doctorBio,
      });

      this.clearDirty('info');
      this.showToast('Clinic profile saved.', 'success');
    } catch {
      this.showToast('Failed to save clinic profile.', 'error');
    } finally {
      this.savingInfo.set(false);
    }
  }

  get contactPhoneError(): boolean {
    return this.hasError(this.contactForm, 'phone') || this.hasError(this.contactForm, 'phone', 'pattern');
  }

  async saveContact() {
    this.contactForm.markAllAsTouched();
    if (this.contactForm.invalid || !this.guardClinicId()) return;

    this.savingContact.set(true);
    try {
      const values = this.contactForm.getRawValue();
      const e164 = phoneDigits(values.phone);

      await this.store.updateClinicSettings(this.clinicId, {
        phone:            values.phone,
        phoneE164:        e164,
        whatsappNumber:   e164,
        addressLine1:     values.addressLine1,
        addressLine2:     values.addressLine2,
        city:             values.city,
        mapEmbedUrl:      values.mapEmbedUrl || undefined,
        mapDirectionsUrl: values.mapDirectionsUrl || undefined,
      });

      this.clinicCfg.updateConfig({
        phone:            values.phone,
        phoneE164:        e164,
        whatsappNumber:   e164,
        addressLine1:     values.addressLine1,
        addressLine2:     values.addressLine2 || undefined,
        city:             values.city,
        mapEmbedUrl:      values.mapEmbedUrl || undefined,
        mapDirectionsUrl: values.mapDirectionsUrl || undefined,
      });

      this.clearDirty('contact');
      this.showToast('Contact details saved.', 'success');
    } catch {
      this.showToast('Failed to save contact details.', 'error');
    } finally {
      this.savingContact.set(false);
    }
  }

  async saveHours() {
    if (!this.guardClinicId()) return;

    this.savingHours.set(true);
    try {
      const hours = (this.hoursForm.getRawValue().hours as Array<{ days: string; time: string }>)
        .filter(slot => slot.days.trim() || slot.time.trim()) as ClinicHours[];

      await this.store.updateClinicSettings(this.clinicId, { hours });
      this.clinicCfg.updateConfig({ hours });

      this.clearDirty('hours');
      this.showToast('Clinic hours saved.', 'success');
    } catch {
      this.showToast('Failed to save clinic hours.', 'error');
    } finally {
      this.savingHours.set(false);
    }
  }

  async saveServices() {
    this.servicesForm.markAllAsTouched();
    if (this.servicesForm.invalid) {
      this.focusService(this.servicesArr.controls.findIndex(control => control.invalid));
      return;
    }
    if (!this.guardClinicId()) return;

    this.savingServices.set(true);
    try {
      const services = (this.servicesForm.getRawValue().services as Array<{
        name: string;
        description: string;
        benefit: string;
        price: string;
        iconPath: string;
      }>)
        .filter(service =>
          service.name.trim() ||
          service.description.trim() ||
          service.benefit.trim() ||
          service.price.trim())
        .map(service => ({
          ...service,
          name:        service.name.trim(),
          description: service.description.trim(),
          benefit:     service.benefit.trim(),
          price:       service.price.trim(),
          iconPath:    service.iconPath || GENERIC_SERVICE_ICON,
        })) as ClinicService[];

      await this.store.updateClinicSettings(this.clinicId, { services });
      this.clinicCfg.updateConfig({ services });

      this.clearDirty('services');
      this.showToast('Services saved.', 'success');
    } catch {
      this.showToast('Failed to save services.', 'error');
    } finally {
      this.savingServices.set(false);
    }
  }

  async saveTestimonials() {
    if (this.savingTestimonials()) return;
    this.testimonialsForm.markAllAsTouched();
    if (this.testimonialsForm.invalid || !this.guardClinicId()) return;

    this.savingTestimonials.set(true);
    try {
      const testimonials = this.testimonialsForm.getRawValue().testimonials as Testimonial[];
      await this.store.updateClinicSettings(this.clinicId, { testimonials });
      this.clinicCfg.updateConfig({ testimonials });

      this.clearDirty('testimonials');
      this.showToast('Testimonials saved.', 'success');
    } catch {
      this.showToast('Failed to save testimonials.', 'error');
    } finally {
      this.savingTestimonials.set(false);
    }
  }

  readonly socialFailed = signal(false);

  async saveSocial() {
    if (this.savingSocial()) return;
    this.socialFailed.set(false);
    this.socialForm.markAllAsTouched();
    if (this.socialForm.invalid || !this.guardClinicId()) return;

    this.savingSocial.set(true);
    try {
      const values = this.socialForm.getRawValue();
      const social = {
        ...(values.facebook ? { facebook: values.facebook } : {}),
        ...(values.instagram ? { instagram: values.instagram } : {}),
        ...(values.linkedin ? { linkedin: values.linkedin } : {}),
      };
      const googleAnalyticsId = values.googleAnalyticsId?.trim() || undefined;

      await this.store.updateClinicSettings(this.clinicId, {
        social,
        googleAnalyticsId,
      });
      this.clinicCfg.updateConfig({
        social,
        googleAnalyticsId,
      });

      this.clearDirty('social');
      this.showToast('Social links and analytics saved.', 'success');
    } catch {
      this.socialFailed.set(true);
    } finally {
      this.savingSocial.set(false);
    }
  }

  private guardBrandingAccess(feature: 'theme controls' | 'custom logo uploads'): boolean {
    if (this.canManageBranding) return true;

    this.activeTab.set('subscription');
    this.showToast(`Upgrade to Basic to unlock ${feature}.`, 'error');
    return false;
  }

  private guardVoiceAccess(): boolean {
    this.activeTab.set('subscription');
    this.upgradeError.set('AI Voice is coming soon and is not available in any current plan.');
    this.showToast('AI Voice is coming soon.', 'error');
    return false;
  }

  pickTheme(theme: ClinicConfig['theme']) {
    if (!this.guardBrandingAccess('theme controls')) return;

    this.selectedTheme.set(theme);
    this.clinicCfg.updateConfig({ theme });

    if (theme === this.persistedTheme()) {
      this.clearDirty('theme');
      return;
    }
    this.markDirty('theme');
  }

  async saveTheme() {
    if (this.savingTheme() || !this.guardClinicId() || !this.guardBrandingAccess('theme controls')) return;

    this.savingTheme.set(true);
    try {
      await this.store.updateClinicSettings(this.clinicId, { theme: this.selectedTheme() });
      this.persistedTheme.set(this.selectedTheme());
      this.clinicCfg.updateConfig({ theme: this.selectedTheme() });
      this.clearDirty('theme');
      this.showToast('Theme saved.', 'success');
    } catch {
      this.showToast('Failed to save theme.', 'error');
    } finally {
      this.savingTheme.set(false);
    }
  }

  async enableVoiceAgent() {
    if (!this.guardClinicId() || !this.guardVoiceAccess()) return;

    this.creatingVoiceAgent.set(true);
    try {
      const response = await this.api.fetch('/api/openai-voice?action=enable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clinicId: this.clinicId }),
      });

      const data = await response.json() as { ok?: boolean; voice?: string; error?: string };
      if (!response.ok) {
        throw new Error(data.error ?? 'OpenAI voice could not be enabled.');
      }

      this.clinicCfg.updateConfig({
        voiceAgentEnabled: true,
        voiceProvider: 'openai',
        voiceAgentVoiceId: data.voice ?? 'marin',
      });
      this.voiceForm.controls.voiceId.setValue(data.voice ?? 'marin', { emitEvent: false });
      await this.fetchUsage();
      this.showToast('OpenAI voice is enabled. Your receptionist is live.', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      this.showToast(`Failed: ${message.slice(0, 120)}`, 'error');
    } finally {
      this.creatingVoiceAgent.set(false);
    }
  }

  async fetchUsage() {
    if (!this.canManageVoice || !this.isVoiceEnabled) return;

    this.loadingUsage.set(true);
    try {
      const response = await this.api.fetch(`/api/openai-voice?action=usage&clinicId=${this.clinicId}`);
      if (response.ok) this.voiceUsage.set(await response.json());
    } catch {
      // Usage is non-critical.
    } finally {
      this.loadingUsage.set(false);
    }
  }

  async saveVoice() {
    if (!this.guardClinicId() || !this.guardVoiceAccess()) return;

    this.savingVoice.set(true);
    try {
      const values = this.voiceForm.getRawValue();
      const response = await this.api.fetch('/api/openai-voice?action=update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clinicId: this.clinicId,
          greeting: values.greeting.trim(),
          language: values.language,
          persona:  values.persona.trim(),
          voiceId:  values.voiceId,
        }),
      });

      const data = await response.json() as {
        ok?: boolean;
        error?: string;
        voice?: string;
      };
      if (!response.ok) throw new Error(data.error ?? 'API error');

      this.clinicCfg.updateConfig({
        voiceAgentEnabled: true,
        voiceProvider: 'openai',
        voiceAgentGreeting: values.greeting.trim() || undefined,
        voiceAgentLanguage: values.language,
        voiceAgentPersona:  values.persona.trim() || undefined,
        voiceAgentVoiceId:  data.voice ?? values.voiceId,
      });

      this.clearDirty('voice');
      this.showToast('OpenAI voice settings updated.', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to update voice agent.';
      this.showToast(message.slice(0, 140), 'error');
    } finally {
      this.savingVoice.set(false);
    }
  }

  async upgradePlan(plan: BillingPlan, billingCycle: BillingCycle = 'monthly') {
    if (this.upgrading()) return;

    this.upgrading.set(true);
    this.upgradeError.set(null);
    try {
      const { paymentUrl } = await this.billing.createSubscription(
        this.cfg.clinicId ?? '',
        plan,
        billingCycle,
        this.cfg.name,
        this.cfg.phone,
      );
      this.checkoutUrl.set(paymentUrl);
      this.activeTab.set('subscription');
      await this.loadSubscriptionStatus();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not initiate payment. Try again.';
      this.upgradeError.set(message);
    } finally {
      this.upgrading.set(false);
    }
  }

  cancelLogo() {
    if (this.savingLogo()) return;
    this.logoPreview.set(null);
    this.logoError.set(null);
    if (this.android) afterNextRender(() => this.document.querySelector<HTMLInputElement>('.brand-logo input[type=file]')?.focus(), { injector: this.injector });
  }

  async onLogoFile(event: Event): Promise<void> {
    if (this.savingLogo() || this.readingLogo()) return;
    if (!this.guardBrandingAccess('custom logo uploads')) return;

    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    this.logoError.set(null);

    if (file.size > 5 * 1024 * 1024) {
      this.logoError.set('File too large - max 5 MB.');
      input.value = '';
      return;
    }

    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'image/gif'];
    if (!allowed.includes(file.type)) {
      this.logoError.set('Use PNG, JPG, WebP, SVG, or GIF.');
      input.value = '';
      return;
    }

    this.readingLogo.set(true);
    try {
      const dataUrl = await this.compressLogo(file);
      this.logoPreview.set(dataUrl);
      if (this.android) afterNextRender(() => this.document.getElementById('logo-heading')?.focus(), { injector: this.injector });
    } catch {
      this.logoError.set('Could not read the image. Try a different file.');
    } finally {
      this.readingLogo.set(false);
      input.value = '';
    }
  }

  private compressLogo(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      if (file.type === 'image/svg+xml') {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(file);
        return;
      }

      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        try {
          const maxWidth = 400;
          const maxHeight = 160;
          let width = img.naturalWidth;
          let height = img.naturalHeight;
          const ratio = Math.min(maxWidth / width, maxHeight / height, 1);

          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d')!;
          ctx.drawImage(img, 0, 0, width, height);

          const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
          resolve(canvas.toDataURL(mime, 0.88));
        } catch (error) {
          reject(error);
        } finally {
          URL.revokeObjectURL(url);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('load failed'));
      };
      img.src = url;
    });
  }

  async saveLogo(): Promise<void> {
    const dataUrl = this.logoPreview();
    if (this.savingLogo() || !dataUrl || !this.guardClinicId() || !this.guardBrandingAccess('custom logo uploads')) return;

    this.logoError.set(null);
    this.savingLogo.set(true);
    try {
      await this.store.updateClinicSettings(this.clinicId, { logoDataUrl: dataUrl });
      this.clinicCfg.updateConfig({ logoDataUrl: dataUrl });
      this.logoPreview.set(null);
      this.showToast('Logo saved - now live on your website.', 'success');
    } catch {
      this.logoError.set('Logo not saved. Your preview is ready to retry.');
    } finally {
      this.savingLogo.set(false);
    }
  }

  async removeLogo(): Promise<void> {
    if (!this.guardClinicId() || !this.guardBrandingAccess('custom logo uploads')) return;

    this.savingLogo.set(true);
    try {
      await this.store.updateClinicSettings(this.clinicId, { logoDataUrl: null });
      this.clinicCfg.updateConfig({ logoDataUrl: undefined });
      this.logoPreview.set(null);
      this.showToast('Logo removed - default icon restored.', 'success');
    } catch {
      this.showToast('Failed to remove logo.', 'error');
    } finally {
      this.savingLogo.set(false);
    }
  }

  private showToast(msg: string, type: 'success' | 'error') {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toast.set({ msg, type });
    if (type === 'success') this.toastTimer = setTimeout(() => this.toast.set(null), 5000);
  }
}
