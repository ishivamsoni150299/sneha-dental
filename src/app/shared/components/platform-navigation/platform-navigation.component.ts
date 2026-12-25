import { ChangeDetectionStrategy, Component, ViewEncapsulation, inject } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { AuthFacade } from '../../../core/services/auth-facade.service';

@Component({
  selector: 'app-platform-navigation',
  standalone: true,
  imports: [RouterLink, RouterLinkActive],
  templateUrl: './platform-navigation.component.html',
  styleUrl: './platform-navigation.component.css',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlatformNavigationComponent {
  readonly android = inject(DOCUMENT).documentElement.hasAttribute('data-mdp-android');
  readonly auth = inject(AuthFacade);
}
