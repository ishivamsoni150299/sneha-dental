import { Injectable, inject } from '@angular/core';
import { AuthenticatedApiService } from './authenticated-api.service';

export interface VideoSession { url: string; token: string; expiresAt: string; provider?: 'daily' | 'livekit' }
export function validateVideoSession(session: VideoSession): VideoSession {
  const url = new URL(session.url);
  const valid = session.provider === 'livekit'
    ? url.protocol === 'wss:' && !!url.hostname && url.pathname === '/' && !url.search && !url.hash && Number.isFinite(Date.parse(session.expiresAt))
    : (!session.provider || session.provider === 'daily') && url.protocol === 'https:' && url.hostname.endsWith('.daily.co') && !url.port;
  if (!valid || url.username || url.password || !session.token) throw new Error('The video room could not be opened. Please contact the clinic.');
  return session;
}
export interface VideoSettings { providerReady: boolean; enabled: boolean; fee: string | number | null }
export class VideoAccessError extends Error {}
export interface WaitingCall { appointmentId: string; connectionId: string; time: string }

@Injectable({ providedIn: 'root' })
export class VideoConsultationService {
  private readonly api = inject(AuthenticatedApiService);

  async waitingCalls(dentist: boolean): Promise<WaitingCall[]> {
    const prefix = dentist ? '/api/providers/me' : '/api/clinics/current';
    const response = await this.api.fetch(`${prefix}/video/waiting`, { cache: 'no-store' });
    return this.read<WaitingCall[]>(response);
  }

  async reportWaiting(id: string, connection: string, waiting: boolean): Promise<void> {
    const query = new URLSearchParams({ connection, waiting: String(waiting) });
    const response = await this.api.fetch(`/api/patient/account/appointments/${encodeURIComponent(id)}/video/waiting?${query}`, { method: 'POST' });
    if (!response.ok) await this.read(response);
  }

  async join(id: string, staff: boolean, bookingRef: string, phone: string, dentist = false): Promise<VideoSession> {
    const prefix = dentist ? '/api/providers/me/appointments/' : staff ? '/api/clinics/current/appointments/' : '/api/patient/account/appointments/';
    const request: RequestInit = { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(staff ? {} : { bookingRef, phone }) };
    const path = `${prefix}${encodeURIComponent(id)}/video/join`;
    const response = await this.api.fetch(path, request);
    const session = await this.read<VideoSession>(response);
    return validateVideoSession(session);
  }

  async settings(): Promise<VideoSettings> {
    return this.read<VideoSettings>(await this.api.fetch('/api/clinics/current/video-settings'));
  }

  async checkAccess(id: string, staff: boolean, bookingRef: string, phone: string, dentist = false): Promise<void> {
    const path = `${dentist ? '/api/providers/me' : staff ? '/api/clinics/current' : '/api/patient/account'}/appointments/${encodeURIComponent(id)}/video/access`;
    const init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(staff ? {} : { bookingRef, phone }) };
    const response = await this.api.fetch(path, init);
    if (!response.ok) await this.read(response);
  }

  async saveSettings(enabled: boolean, fee: number | null): Promise<void> {
    const response = await this.api.fetch('/api/clinics/current/video-settings', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled, fee }),
    });
    if (!response.ok) await this.read(response);
  }

  private async read<T>(response: Response): Promise<T> {
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new VideoAccessError(body.detail || body.message || 'Video consultations are temporarily unavailable.');
    return body as T;
  }
}
