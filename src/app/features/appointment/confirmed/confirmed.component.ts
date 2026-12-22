import { Component, OnInit, signal, ChangeDetectionStrategy, inject } from '@angular/core';
import { Location } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import type { BookingSubmission } from '../appointment.component';
import { ClinicConfigService } from '../../../core/services/clinic-config.service';
import { formatSlotDisplay } from '../../../core/services/doctor.service';
import { AnalyticsService } from '../../../core/services/analytics.service';

@Component({
  selector: 'app-confirmed',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './confirmed.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConfirmedComponent implements OnInit {
  private readonly location = inject(Location);
  private readonly router = inject(Router);
  private analytics = inject(AnalyticsService);
  readonly clinic = inject(ClinicConfigService);

  bookingRef = signal('');
  name = signal('');
  date = signal('');
  time = signal('');
  service = signal('');
  copied = signal(false);

  ngOnInit() {
    const navigation = this.router.currentNavigation();
    const state = navigation?.extras.state ?? this.location.getState();
    if (!state || typeof state !== 'object' || !('submittedRequestRef' in state)
      || typeof state.submittedRequestRef !== 'string' || !state.submittedRequestRef.trim()) return;
    this.bookingRef.set(state.submittedRequestRef);
    // Keep personal details out of URLs and browser history. A refresh retains just the receipt reference.
    const details = navigation?.extras.info as BookingSubmission | undefined;
    if (details?.ref === this.bookingRef()) {
      this.name.set(details.name);
      this.date.set(details.date);
      this.time.set(details.time);
      this.service.set(details.service);
    }
    this.analytics.trackEvent('appointment_confirmed_view', {
      booking_ref: this.bookingRef(), service: this.service() || undefined, date: this.date() || undefined,
    });
  }

  get formattedTime(): string {
    return this.time() ? formatSlotDisplay(this.time()) : '';
  }

  get formattedDate(): string {
    if (!this.date()) return '';
    const d = new Date(`${this.date()  }T00:00:00`);
    return d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }

  get whatsappUrl(): string {
    const msg = `Hi ${this.clinic.displayName}! I just booked an appointment.\nName: ${this.name()}\nBooking Ref: ${this.bookingRef()}\nDate: ${this.formattedDate}\nService: ${this.service()}\n\nPlease confirm my slot. Thank you!`;
    return this.clinic.whatsappUrl(msg);
  }

  get calendarUrl(): string {
    if (!this.date()) return '';
    const title    = encodeURIComponent(`Dental Appointment - ${this.clinic.displayName}`);
    const details  = encodeURIComponent(`Booking Ref: ${this.bookingRef()}\nService: ${this.service()}\nAddress: ${this.clinic.address}`);
    const location = encodeURIComponent(this.clinic.address);

    // Build a timed event (YYYYMMDDTHHMMSS) when we have a time value,
    // otherwise fall back to an all-day event so the URL is still valid.
    let dates: string;
    const timeStr = this.time(); // e.g. "09:30" or "09:30 AM"
    if (timeStr) {
      // Normalise "09:30 AM" / "9:30AM" / "09:30" → 24-h HH:MM
      const match = timeStr.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
      if (match) {
        let h = parseInt(match[1], 10);
        const m = match[2];
        const period = (match[3] ?? '').toUpperCase();
        if (period === 'PM' && h !== 12) h += 12;
        if (period === 'AM' && h === 12) h = 0;
        const pad = (n: number) => String(n).padStart(2, '0');
        const dateBase = this.date().replace(/-/g, '');
        const startTime = `${pad(h)}${m}00`;
        const endH = h + 1 < 24 ? h + 1 : 23;
        const endTime = `${pad(endH)}${m}00`;
        dates = `${dateBase}T${startTime}/${dateBase}T${endTime}`;
      } else {
        const d = this.date().replace(/-/g, '');
        dates = `${d}/${d}`;
      }
    } else {
      const d = this.date().replace(/-/g, '');
      dates = `${d}/${d}`;
    }

    return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&dates=${dates}&details=${details}&location=${location}`;
  }

  get phoneHref(): string {
    return this.clinic.config.phoneE164 ? `tel:+${this.clinic.config.phoneE164}` : '';
  }

  async copyBookingReference(): Promise<void> {
    if (!this.bookingRef() || typeof navigator === 'undefined' || !navigator.clipboard) return;

    try {
      await navigator.clipboard.writeText(this.bookingRef());
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 1800);
    } catch {
      this.copied.set(false);
    }
  }

  onWhatsAppClick(): void {
    this.analytics.trackCtaClick('whatsapp', 'confirmed_page');
  }

  onCalendarClick(): void {
    this.analytics.trackCtaClick('add_to_calendar', 'confirmed_page');
  }
}
