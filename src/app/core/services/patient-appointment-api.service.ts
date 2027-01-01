import { Injectable, inject, effect } from '@angular/core';
import { DEFAULT_BOOKING_SLOTS } from './doctor.service';
import { PatientAuthService } from './patient-auth.service';
import { AuthenticatedApiService } from './authenticated-api.service';

export interface PatientAppointmentReview {
  id: string;
  rating: number;
  text: string;
  patientAlias: string;
  moderationStatus: 'pending' | 'published' | 'rejected';
  clinicResponse: string;
  createdAt: string | null;
  publishedAt: string | null;
  clinicRespondedAt: string | null;
}

export interface PatientAppointmentSummary {
  phone?: string;
  consultationMode?: 'in_person' | 'video';
  id: string;
  clinicId: string;
  clinicName: string;
  clinicPhone: string;
  clinicAddress: string;
  marketplaceSlug: string;
  bookingRef: string;
  patientName: string;
  service: string;
  date: string;
  time: string;
  doctorName: string;
  doctorId?: string | null;
  status: string;
  cancellationReason: string;
  confirmationDeadline: string | null;
  confirmationRespondedAt: string | null;
  confirmedAt: string | null;
  declinedAt: string | null;
  expiredAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  review: PatientAppointmentReview | null;
}

export interface PatientSession {
  profile: { accountLabel: string };
  appointments: PatientAppointmentSummary[];
}

@Injectable({ providedIn: 'root' })
export class PatientAppointmentApiService {
  private readonly api = inject(AuthenticatedApiService);
  private readonly patientAuth = inject(PatientAuthService);
  private readonly cache = new Map<string, PatientAppointmentSummary>();

  constructor() {
    effect(() => {
      const owner = this.patientAuth.user()?.uid;
      if (owner !== this.cacheOwner) this.cache.clear();
      this.cacheOwner = owner;
    });
  }
  private cacheOwner = this.patientAuth.user()?.uid;

  async session(): Promise<PatientSession> {
    const session = await this.request<PatientSession>('/api/patient/account/session');
    this.cache.clear();
    for (const appointment of session.appointments) this.cache.set(appointment.id, appointment);
    return session;
  }

  async requestClaim(bookingRef: string): Promise<string> {
    const result = await this.request<{ challengeId: string }>('/api/patient/account/claim/request', {
      method: 'POST', body: JSON.stringify({ bookingRef }),
    });
    return result.challengeId;
  }

  async completeClaim(challengeId: string, code: string): Promise<PatientAppointmentSummary> {
    const appointment = await this.request<PatientAppointmentSummary>('/api/patient/account/claim/complete', {
      method: 'POST', body: JSON.stringify({ challengeId, code }),
    });
    this.cache.set(appointment.id, appointment);
    return appointment;
  }

  async cancel(appointmentId: string): Promise<PatientAppointmentSummary> {
    await this.request(`/api/patient/account/appointments/${encodeURIComponent(appointmentId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ phone: this.phone() }),
    });
    return this.updateCached(appointmentId, { status: 'cancelled' });
  }

  async availability(appointmentId: string, date: string): Promise<string[]> {
    const appointment = this.requireCached(appointmentId);
    if (!appointment.doctorId) return DEFAULT_BOOKING_SLOTS;
    return this.request<string[]>(
      `/api/public/clinics/${encodeURIComponent(appointment.clinicId)}/doctors/${encodeURIComponent(appointment.doctorId)}/slots?date=${encodeURIComponent(date)}`,
    );
  }

  async reschedule(appointmentId: string, date: string, time: string): Promise<PatientAppointmentSummary> {
    const appointment = this.requireCached(appointmentId);
    await this.request(`/api/patient/account/appointments/${encodeURIComponent(appointmentId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ phone: this.phone(), date, time }),
    });
    return this.lookup(appointment, date, time);
  }

  async submitReview(
    appointmentId: string,
    rating: number,
    text: string,
    anonymous: boolean,
  ): Promise<PatientAppointmentReview> {
    return this.request<PatientAppointmentReview>(`/api/public/appointments/${encodeURIComponent(appointmentId)}/review`, {
      method: 'POST',
      body: JSON.stringify({ rating, text, anonymous }),
    });
  }

  async reportReview(reviewId: string, reason: string, details: string): Promise<void> {
    await this.request(`/api/public/reviews/${encodeURIComponent(reviewId)}/reports`, {
      method: 'POST',
      body: JSON.stringify({ reason, details }),
    });
  }

  private async lookup(previous: PatientAppointmentSummary, date: string, time: string): Promise<PatientAppointmentSummary> {
    const bookingRef = previous.bookingRef;
    const phone = this.phone();
    const appointment = await this.request<PatientAppointmentSummary>('/api/patient/account/lookup', {
      method: 'POST',
      body: JSON.stringify({ bookingRef, phone }),
    });
    if (appointment.id !== previous.id || appointment.bookingRef !== bookingRef || appointment.clinicId !== previous.clinicId
        || appointment.date !== date || appointment.time?.slice(0, 5) !== time.slice(0, 5)) {
      throw new Error('Check your visits.');
    }
    this.cache.set(appointment.id, appointment);
    return appointment;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const owner = this.patientAuth.user()?.uid;
    const mobile = typeof document !== 'undefined' && !!document.documentElement.dataset['mdpAndroid'];
    const write = mobile && (init.method === 'PATCH' || path.endsWith('/cancel'));
    const bounded = write || (mobile && (path.endsWith('/session') || path.endsWith('/lookup')));
    const options: RequestInit = {
      ...(bounded ? { signal: AbortSignal.timeout(20000) } : {}),
      cache: 'no-store',
      ...init,
      headers: { 'Content-Type': 'application/json', ...init.headers },
    };
    const response = write ? await this.api.fetch(path, options, owner, false) : await this.api.fetch(path, options);
    const payload = await response.json().catch(() => ({})) as T & { detail?: string; message?: string };
    if (this.patientAuth.user()?.uid !== owner) throw new Error('Sign in again.');
    if (!response.ok) throw new Error(payload.detail || payload.message || 'Patient appointments are temporarily unavailable.');
    return payload;
  }

  private phone(): string {
    const phone = this.patientAuth.user()?.phoneNumber;
    return phone ?? 'account';
  }

  private requireCached(appointmentId: string): PatientAppointmentSummary {
    if (this.cacheOwner !== this.patientAuth.user()?.uid) throw new Error('Sign in again.');
    const appointment = this.cache.get(appointmentId);
    if (!appointment) throw new Error('Reload this appointment and try again.');
    return appointment;
  }

  private updateCached(appointmentId: string, update: Partial<PatientAppointmentSummary>): PatientAppointmentSummary {
    const appointment = { ...this.requireCached(appointmentId), ...update };
    this.cache.set(appointmentId, appointment);
    return appointment;
  }
}
