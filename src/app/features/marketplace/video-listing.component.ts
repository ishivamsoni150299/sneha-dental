import { DOCUMENT, inject, ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { appointmentDayLabel, formatDateInTimeZone } from '../../core/utils/date-input';
import type { MarketplaceAvailabilitySlot } from '../../core/services/marketplace.service';

@Component({
  selector: 'app-video-listing',
  host: { style: 'display: contents' },
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './dentist-listing-card.component.css',
  template: `
    <div class="video-overview">
      <a [routerLink]="profile()" class="video-identity" [attr.aria-label]="'View profile of ' + name()">
        @if (photo()) { <img [src]="photo()" alt="" width="52" height="52" loading="lazy"> }
        @else { <span class="portrait-placeholder" aria-hidden="true">{{ initials() }}</span> }
        <div>
          <h3 class="ui-title">{{ name() }}</h3>
          @if (qualification()) { <p class="ui-body">{{ qualification() }}</p> }
          @if (practice()) { <p class="ui-caption">{{ practice() }}</p> }
        </div>
      </a>
      <strong class="video-price">{{ fee() == null ? 'Ask for fee' : '₹' + fee() }}</strong>
    </div>
    <div class="booking-panel video-options">
      @if (!accepting()) {
        <p class="ui-body">Not accepting new patients</p>
      } @else {
        @if (pending()) {
          <p class="ui-caption">Checking times…</p>
        } @else if (failed()) {
          <p role="status" class="ui-caption">Times could not be loaded.</p>
        } @else if (slots().length) {
          <details class="listing-details" [open]="android">
            <summary>{{ android ? day() + ' · IST' : 'Next: ' + day() + ' · ' + time(slots()[0]) + ' IST' }} <i class="ph ph-caret-down" aria-hidden="true"></i></summary>
            <div class="slot-options" role="group" [attr.aria-label]="'Appointment times for ' + name()">
              @for (slot of slots().slice(0, 3); track slot.startsAt + slot.doctorId) {
                <a [routerLink]="booking()" [queryParams]="slotQuery(slot)"
                   [attr.aria-label]="'Request ' + (clinicListing() ? slot.doctorName : name()) + ', ' + day() + ' at ' + time(slot) + ' IST'">{{ time(slot) }}</a>
              }
            </div>
          </details>
        } @else {
          <p class="ui-caption">Choose a time on the booking page.</p>
        }
        <a class="ui-btn ui-btn-primary more-times" [routerLink]="booking()" [queryParams]="query()"
           [attr.aria-label]="(failed() ? 'Check availability for ' : android && slots().length ? 'All video times for ' : 'Choose a video time for ') + name()">
          <i class="ph ph-video-camera" aria-hidden="true"></i>{{ failed() ? 'Check availability' : android && slots().length ? 'All video times' : 'Choose video time' }}
        </a>
      }
    </div>
    <ng-content />
  `,
})
export class VideoListingComponent {
  readonly android = !!inject(DOCUMENT).documentElement.dataset['mdpAndroid'];
  readonly clinicListing = input(false);
  readonly name = input.required<string>();
  readonly photo = input<string | undefined>();
  readonly qualification = input<string | null>();
  readonly practice = input<string>();
  readonly fee = input<number | null>();
  readonly accepting = input.required<boolean>();
  readonly failed = input(false);
  readonly profile = input.required<string[]>();
  readonly booking = input.required<string[]>();
  readonly query = input.required<Record<string, string>>();
  readonly pending = input(false);
  readonly slots = input.required<MarketplaceAvailabilitySlot[]>();
  readonly initials = computed(() => this.name().replace(/^dr\.?\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase());
  readonly day = computed(() => appointmentDayLabel(formatDateInTimeZone(new Date(this.slots()[0].startsAt))));

  slotQuery(slot: MarketplaceAvailabilitySlot) {
    return { ...this.query(), doctorId: slot.doctorId, startsAt: slot.startsAt };
  }

  time(slot: MarketplaceAvailabilitySlot): string {
    return new Date(slot.startsAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
  }
}
