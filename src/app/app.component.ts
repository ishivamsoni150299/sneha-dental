import { AndroidStaffExit } from './core/services/android-staff-exit.service';
import { Component, HostListener, signal, inject } from '@angular/core';
import { focusFirstInvalidControl } from './shared/utils/form-focus';
import { RouterOutlet } from '@angular/router';
import { Router, NavigationStart, NavigationEnd, NavigationCancel, NavigationError } from '@angular/router';
import { SeoService } from './core/services/seo.service';
import { ClinicConfigService } from './core/services/clinic-config.service';
import { AnalyticsService } from './core/services/analytics.service';
import { PlatformAgentComponent } from './shared/components/platform-agent/platform-agent.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, PlatformAgentComponent],
  template: `
    @if (staffExit.locked()) {
      <main class="staff-exit" aria-labelledby="exit-title">
        <h1 id="exit-title" class="ui-heading ui-heading-interface">Workspace locked</h1>
        @if (staffExit.busy()) {
          <p role="status">Signing out…</p>
        } @else {
          <p role="alert">Sign-out isn’t confirmed. Keep this device with you. Check your connection and try again before handing it over.</p>
          @if (staffExit.storageFailed()) {
            <p>Storage unavailable. Keep the app open until sign-out finishes.</p>
          }
          <button type="button" class="ui-btn ui-btn-primary" (click)="staffExit.retry()">Retry sign-out</button>
        }
      </main>
    } @else if (staffExit.paused()) {
      <main class="staff-exit" aria-labelledby="privacy-title">
        <h1 id="privacy-title" class="ui-heading ui-heading-interface">Private details hidden</h1>
        <p role="alert">Reconnect to check your account. Sign out before sharing this phone.</p>
        <button type="button" class="ui-btn ui-btn-primary" (click)="staffExit.checkSession()">Check session</button>
        <button type="button" class="ui-btn ui-btn-ghost" (click)="staffExit.start(null)">Sign out</button>
      </main>
    } @else {
    <button type="button" class="ui-skip"  (click)="skipToContent()">Skip to main content</button>
    <!-- Route progress bar -->
    @if (navigating()) {
      <div role="status" class="route-progress fixed top-0 left-0 right-0 z-[9999] h-0.5 overflow-hidden">
        <span class="sr-only">Opening page…</span><div class="h-full animate-route-progress"></div>
      </div>
    }

    @if (failedNavigation()) {
      <div role="alert" class="fixed inset-x-4 top-4 z-[10000] mx-auto max-w-lg rounded-2xl border border-ui-line bg-ui-surface p-4 shadow-lg">
        <p class="text-sm text-ui-ink">That page couldn’t open. Your current page is still here.</p>
        <div class="mt-3 flex gap-2">
          <button type="button" class="ui-btn ui-btn-primary" (click)="retryNavigation()">Try again</button>
          <button type="button" class="ui-btn ui-btn-secondary" (click)="failedNavigation.set(null)">Dismiss</button>
        </div>
      </div>
    }

    <router-outlet />
    <app-platform-agent [mainPage]="miliPage()" />
    }
  `,
  styles: [`
    @keyframes route-progress {
      from { transform: translateX(-100%); }
      to { transform: translateX(300%); }
    }
    .route-progress { background: var(--ui-primary-soft); }
    .animate-route-progress { width: 35%; background: var(--ui-primary); animation: route-progress 1.5s ease-in-out infinite; }
    @media (prefers-reduced-motion: reduce) { .animate-route-progress { animation: none; width: 70%; } }
  `]
})
export class AppComponent {
  readonly staffExit = inject(AndroidStaffExit);
  readonly navigating = signal(false);
  readonly miliPage = signal(false);
  readonly failedNavigation = signal<string | null>(null);
  private readonly router = inject(Router);

  skipToContent(): void {
    const target = document.querySelector<HTMLElement>(this.miliPage() ? '#mili-title' : 'main');
    if (!target) return;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  @HostListener('submit', ['$event'])
  onFormSubmit(event: Event): void {
    const form = event.target;
    if (form instanceof HTMLFormElement && form.querySelector('input.ng-invalid, select.ng-invalid, textarea.ng-invalid, input:invalid, select:invalid, textarea:invalid')) {
      // Let the form handler expose errors first; removed forms are ignored.
      setTimeout(() => focusFirstInvalidControl(form), 0);
    }
  }

  retryNavigation(): void {
    const url = this.failedNavigation();
    if (url) void this.router.navigateByUrl(url).catch(() => { /* NavigationError keeps the retry available. */ });
  }

  constructor() {
    inject(SeoService);
    inject(AnalyticsService);
    const clinicConfig = inject(ClinicConfigService);
    this.miliPage.set(inject(Router).url.split(/[?#]/)[0] === '/mili');
    inject(Router).events.subscribe(e => {
      if (e instanceof NavigationStart) { this.navigating.set(true); this.failedNavigation.set(null); }
      if (e instanceof NavigationError) this.failedNavigation.set(e.url);
      if (e instanceof NavigationEnd || e instanceof NavigationCancel || e instanceof NavigationError) this.navigating.set(false);
      if (e instanceof NavigationEnd) this.miliPage.set(e.urlAfterRedirects.split(/[?#]/)[0] === '/mili');
      if (e instanceof NavigationEnd && typeof window !== 'undefined') {
        const isClinicAdminRoute =
          e.urlAfterRedirects === '/business/clinic' ||
          e.urlAfterRedirects.startsWith('/business/clinic/');
        if (e.urlAfterRedirects.startsWith('/business') && !isClinicAdminRoute) {
          clinicConfig.resetToPlatformTheme();
        }
      }
    });
  }
}
