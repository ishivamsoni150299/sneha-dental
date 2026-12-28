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

  private readonly document = inject(DOCUMENT);
  readonly android = this.document.documentElement.hasAttribute('data-mdp-android');
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  readonly teams = [
    {type:'dentist', label:'For dentists', path:'/professional', workspace:'/professional/workspace', login:'Sign in as a dentist', register:'Join as a dentist'},
    {type:'clinic', label:'For clinics', path:'/business', workspace:'/business/clinic/dashboard', login:'Sign in to a clinic', register:'Register a clinic'}
  ];
  readonly screen = signal('');

  back(): void {
    const change = this.document.querySelector<HTMLButtonElement>('app-phone-login [data-phone-change]');
    if (change) { if (!change.disabled) change.click(); return; }
    const nav = this.router.lastSuccessfulNavigation;
    const from = nav?.previousNavigation?.finalUrl?.root.children['primary']?.segments[0]?.path;
    if (nav?.trigger === 'imperative' && !nav.extras.replaceUrl && !nav.extras.skipLocationChange &&
        (this.teams.some(team => team.path === nav.previousNavigation?.finalUrl?.toString()) || from === 'mili' || from === 'account' || from === 'clinic' || from === 'dentists' || from === 'book' || from === 'appointments' || from === 'dentist')) {
      this.location.back();
    } else {
      // Reuse the resolved clinic or independent dentist route on cold checkout links.
      const parent = this.document.querySelector('[data-parent-profile]')?.getAttribute('href');
      const slug = this.router.url.split(/[?#]/)[0].match(/^\/dentists\/([^/]+)\/book$/)?.[1];
      const target = parent && /^\/(clinic|dentist)\/[^/]+$/.test(parent) ? parent : slug ? '/dentist/' + slug : '/dentists';
      void this.router.navigateByUrl(target, { replaceUrl: true });
    }
  }

  constructor() {
    this.router.events.pipe(takeUntilDestroyed()).subscribe(event => {
      if (this.android && event instanceof NavigationEnd) {
        const path = event.urlAfterRedirects.split(/[?#]/)[0];
        const team = this.teams.find(item => item.path === path);
        const query = this.router.parseUrl(event.urlAfterRedirects).queryParams;
        const destination = this.teams.find(item => item.workspace === query['returnUrl']);
        if (team) this.screen.set(team.label);
        else if (/^\/clinic\/[^/]+$/.test(path)) this.screen.set('Clinic profile');
        else if (/^\/dentist\/[^/]+$/.test(path)) this.screen.set('Dentist profile');
        else if (path === '/account/recovery') this.screen.set('Security');
        else if (path === '/account' && query['mode'] === 'signup') this.screen.set('Registration');
        else if (path.endsWith('/book') || path.startsWith('/book/')) this.screen.set('Appointment');
        else if (path === '/account') this.screen.set(destination?.label ?? 'Account');
        else this.screen.set('');
      }
      if (event instanceof NavigationStart) this.closeMenu();
    });
  }

  openMenu(): void { this.menuOpen.set(true); }
  closeMenu(): void { this.menuOpen.set(false); }
}
