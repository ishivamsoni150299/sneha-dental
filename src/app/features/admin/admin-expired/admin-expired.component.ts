import { BillingStatusComponent } from '../../../shared/components/billing-status/billing-status.component';
import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { formatPlatformPlanPrice } from '../../../core/config/clinic.config';
import { AuthFacade } from '../../../core/services/auth-facade.service';
import { BillingPlan, BillingService } from '../../../core/services/billing.service';
import { ClinicConfigService } from '../../../core/services/clinic-config.service';

@Component({
  selector: 'app-admin-expired',
  standalone: true,
  imports: [RouterLink, BillingStatusComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="clinic-admin-shell min-h-screen flex flex-col">
      <header class="admin-topbar">
        <div class="admin-topbar-inner max-w-6xl">
          <a routerLink="/business" class="flex items-center gap-2 group">
            <div class="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 shadow-sm">
              <svg class="h-[15px] w-[15px] text-white" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 2.5c-2.4 0-4.2 1.5-5.1 3.4-.5.9-.7 2-.7 3 0 1.8.8 3.1.8 4.9 0 1.3.8 4.5 2 6 .4.5.9.1 1.1-.6.3-1.8.4-3.2 1.9-3.2s1.6 1.4 1.9 3.2c.2.7.7 1.1 1.1.6 1.2-1.5 2-4.7 2-6 0-1.8.8-3.1.8-4.9 0-1-.2-2.1-.7-3C16.2 4 14.4 2.5 12 2.5z"/>
              </svg>
            </div>
            <span class="text-[15px] font-bold tracking-tight">
              <span class="text-ui-ink">mydental</span><span class="text-blue-600">platform</span>
            </span>
          </a>
          <button (click)="logout()" class="ui-btn ui-btn-ghost ui-btn-sm shrink-0">
            Sign out
          </button>
        </div>
      </header>

      <main class="flex flex-1 items-start justify-center">
        <div class="w-full max-w-xl text-center">
          <h1 class="ui-heading ui-heading-interface">Clinic plan</h1>
          <p class="ui-body">{{ clinicName }}</p>
          <app-billing-status [renewal]="true" [checkoutUrl]="checkoutUrl()" (statusChange)="onPaymentStatus($event.status)" />
          <h2 class="ui-heading ui-heading-interface">Monthly plans</h2>
          <p class="ui-body">Access resumes after payment confirmation.</p>

          <div class="mb-6 grid gap-3 text-left sm:grid-cols-2">
            <div class="admin-panel p-5 transition-colors hover:border-blue-300">
              <p class="mb-0.5 font-bold text-ui-ink">Basic</p>
              <p class="mb-1 text-2xl font-extrabold text-blue-600">{{ starterPrice }}</p>
              <ul class="space-y-1.5 text-xs text-ui-ink-muted">
                <li class="flex items-center gap-1.5"><svg class="h-3 w-3 flex-shrink-0 text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>Hosted clinic website</li>
                <li class="flex items-center gap-1.5"><svg class="h-3 w-3 flex-shrink-0 text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>Online appointment booking</li>
                <li class="flex items-center gap-1.5"><svg class="h-3 w-3 flex-shrink-0 text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>Custom domain setup</li>
                <li class="flex items-center gap-1.5"><svg class="h-3 w-3 flex-shrink-0 text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>WhatsApp contact link</li>
              </ul>
              <button
                type="button"
                (click)="reactivate('starter')"
                [disabled]="upgrading() !== null"
                class="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white transition-all hover:bg-blue-700 disabled:cursor-wait disabled:opacity-60">
                @if (upgrading() === 'starter') {
                  <span class="h-4 w-4 rounded-full border-2 border-white/30 border-t-white animate-spin"></span>
                  Opening checkout...
                } @else {
                  Reactivate with Basic
                }
              </button>
            </div>

            <div class="relative overflow-hidden rounded-lg border-2 border-blue-600 bg-blue-600 p-5 text-white">
              <p class="mb-0.5 mt-1 font-bold">Pro</p>
              <p class="mb-1 text-2xl font-extrabold">{{ proPrice }}</p>
              <ul class="space-y-1.5 text-xs opacity-90">
                <li class="flex items-center gap-1.5"><svg class="h-3 w-3 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>Everything in Basic</li>
                <li class="flex items-center gap-1.5"><svg class="h-3 w-3 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>Priority support</li>
                <li class="flex items-center gap-1.5"><svg class="h-3 w-3 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>Revenue and payment insights</li>
              </ul>
              <button
                type="button"
                (click)="reactivate('pro')"
                [disabled]="upgrading() !== null"
                class="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-3 text-sm font-bold text-blue-700 transition-all hover:bg-blue-50 disabled:cursor-wait disabled:opacity-60">
                @if (upgrading() === 'pro') {
                  <span class="h-4 w-4 rounded-full border-2 border-blue-200 border-t-blue-700 animate-spin"></span>
                  Opening checkout...
                } @else {
                  Reactivate with Pro
                }
              </button>
            </div>
          </div>


          @if (checkoutError()) {
            <p tabindex="-1" role="alert" class="mb-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-left text-sm text-red-700">
              {{ checkoutError() }}
            </p>
          }

          <p class="text-xs text-gray-400">
            Questions? Email
            <a href="mailto:support@mydentalplatform.com" class="text-blue-500 hover:underline">support&#64;mydentalplatform.com</a>
            and we will help quickly.
          </p>
        </div>
      </main>
    </div>
  `,
})
export class AdminExpiredComponent {
  private readonly clinicCfg = inject(ClinicConfigService);
  private readonly auth = inject(AuthFacade);
  private readonly router = inject(Router);
  private readonly billing = inject(BillingService);

  readonly upgrading = signal<BillingPlan | null>(null);
  readonly checkoutUrl = signal<string | null>(null);
  readonly checkoutError = signal<string | null>(null);

  get clinicName(): string {
    return this.clinicCfg.config.name || 'Your clinic';
  }

  get starterPrice(): string {
    return formatPlatformPlanPrice('starter', 'monthly');
  }

  get proPrice(): string {
    return formatPlatformPlanPrice('pro', 'monthly');
  }

  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  async reactivate(plan: BillingPlan): Promise<void> {
    if (this.upgrading()) return;

    this.upgrading.set(plan);
    this.checkoutError.set(null);

    try {
      const { paymentUrl } = await this.billing.createSubscription(
        this.clinicCfg.config.clinicId ?? '',
        plan,
        'monthly',
        this.clinicName,
        this.clinicCfg.config.phone,
      );
      this.checkoutUrl.set(paymentUrl);
    } catch (error) {
      this.checkoutError.set(error instanceof Error ? error.message : 'Could not open checkout. Please try again.');
    } finally {
      this.upgrading.set(null);
      const target = this.checkoutError() ? 'main > div > [role=alert]' : 'app-billing-status a';
      afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(target)?.focus(), { injector: this.injector });
    }
  }

  onPaymentStatus(status?: string): void {
    if (status === 'active' || status === 'trial') void this.router.navigate(['/business/clinic/dashboard']);
  }

  async logout(): Promise<void> {
    if (await this.auth.logout(true) === 'staff-exit') return;
    void this.router.navigate(['/business/login']);
  }
}
