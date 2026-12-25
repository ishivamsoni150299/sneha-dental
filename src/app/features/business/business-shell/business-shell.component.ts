import { Component, ChangeDetectionStrategy, inject, signal, HostListener } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { RouterOutlet, RouterLink, RouterLinkActive } from '@angular/router';
import { AuthFacade } from '../../../core/services/auth-facade.service';
import { Router } from '@angular/router';
import { PlatformBrandComponent } from '../../../shared/components/platform-brand/platform-brand.component';
import { ModalDirective } from '../../../shared/directives/modal.directive';

@Component({
  selector: 'app-business-shell',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, PlatformBrandComponent, ModalDirective],
  templateUrl: './business-shell.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BusinessShellComponent {
  readonly auth        = inject(AuthFacade);
  private readonly router      = inject(Router);

  menuOpen     = signal(false);
  private readonly android = inject(DOCUMENT).documentElement.hasAttribute('data-mdp-android');
  private readonly requests = { path: '/business/patient-requests', label: 'Requests', icon: 'ph-inbox' };
  private readonly leads = { path: '/business/leads', label: 'Leads', icon: 'ph-users' };
  readonly primaryLinks = [
    { path: '/business/dentists/verification', label: 'Dentists', icon: 'ph-seal-check' },
    { path: '/business/clinics', label: 'Clinics', icon: 'ph-buildings' },
    this.android ? this.requests : this.leads,
  ];
  readonly moreLinks = [
    this.android ? this.leads : { path: '/business/patient-requests', label: 'Patient dentist requests' },
    { path: '/business/reviews', label: 'Reviews' },
    { path: '/business/analytics', label: 'Analytics' },
    { path: '/business/revenue', label: 'Revenue' },
    { path: '/account/recovery', label: 'Account recovery' },
  ];
  get moreActive(): boolean { return this.moreLinks.some(link => this.router.url.split('?')[0] === link.path); }

  @HostListener('document:keydown.escape')
  closeMenu(): void { this.menuOpen.set(false); }

  async logout(): Promise<void> {
    if (await this.auth.logout(true) === 'staff-exit') return;
    await this.router.navigate(['/platform/login'], { replaceUrl: true });
  }
}
