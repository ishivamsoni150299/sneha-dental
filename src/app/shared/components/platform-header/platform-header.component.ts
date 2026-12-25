import { ChangeDetectionStrategy, Component, ViewEncapsulation, inject, signal } from '@angular/core';
import { DOCUMENT, Location } from '@angular/common';
import { AuthFacade } from '../../../core/services/auth-facade.service';
import { NavigationEnd, NavigationStart, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { PlatformBrandComponent } from '../platform-brand/platform-brand.component';
import { ModalDirective } from '../../directives/modal.directive';

@Component({
  selector: 'app-platform-header',
  standalone: true,
  imports: [RouterLink, RouterLinkActive, PlatformBrandComponent, ModalDirective],
  templateUrl: './platform-header.component.html',
  styleUrl: './platform-header.component.css',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformHeaderComponent {
  readonly auth = inject(AuthFacade);
  readonly menuOpen = signal(false);

  readonly android = inject(DOCUMENT).documentElement.hasAttribute('data-mdp-android');
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  readonly screen = signal('');

  back(): void {
    const nav = this.router.lastSuccessfulNavigation;
    const from = nav?.previousNavigation?.finalUrl?.root.children['primary']?.segments[0]?.path;
    if (nav?.trigger === 'imperative' && !nav.extras.replaceUrl && !nav.extras.skipLocationChange &&
        (from === 'dentists' || from === 'book' || from === 'appointments' || from === 'dentist')) {
      this.location.back();
    } else {
      void this.router.navigateByUrl('/dentists', { replaceUrl: true });
    }
  }

  constructor() {
    this.router.events.pipe(takeUntilDestroyed()).subscribe(event => {
      if (this.android && event instanceof NavigationEnd) {
        const path = event.urlAfterRedirects.split(/[?#]/)[0];
        this.screen.set(/^\/dentist\/[^/]+$/.test(path) ? 'Dentist profile' : path === '/account' && this.router.parseUrl(event.urlAfterRedirects).queryParams['mode'] !== 'signup' ? 'Account' : '');
      }
      if (event instanceof NavigationStart) this.closeMenu();
    });
  }

  openMenu(): void { this.menuOpen.set(true); }
  closeMenu(): void { this.menuOpen.set(false); }
}
