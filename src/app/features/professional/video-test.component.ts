import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { DailyCall } from '@daily-co/daily-js';
import { AuthenticatedApiService } from '../../core/services/authenticated-api.service';
import { VIDEO_FRAME_FACTORY } from '../../shared/components/video-consultation/video-consultation.component';
import { VideoSession, validateVideoSession } from '../../core/services/video-consultation.service';
import { NativeVideoRoomComponent } from '../../shared/components/video-consultation/native-video-room.component';
import { CallViewportDirective } from '../../shared/components/video-consultation/call-viewport.directive';

@Component({
  selector: 'app-video-test', standalone: true, imports: [RouterLink, NativeVideoRoomComponent, CallViewportDirective], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="min-h-screen bg-ui-muted p-4 sm:p-6">
      <div class="mx-auto max-w-6xl">
        @if (host) { <a routerLink="/professional/workspace" class="ui-link inline-flex min-h-11 items-center text-sm">← Dentist workspace</a> }
        <div class="ui-card mx-auto my-4" [class.max-w-xl]="!joined()">
        <p class="ui-eyebrow">Video consultation</p>
        <h1 class="ui-heading ui-heading-interface mt-2">{{ host ? 'Test your camera and microphone' : 'Join a private test call' }}</h1>
        <p class="ui-body mt-3">{{ host ? 'Start a test call, then open the invitation on a second device. Use headphones to avoid feedback.' : 'Use the invitation from your dentist to check your camera and microphone. This is not an appointment.' }}</p>
        @if (guestLink()) {
          <section class="mt-4 rounded-xl bg-ui-muted p-4">
            <div class="flex flex-wrap items-center justify-between gap-3"><div><h2 class="ui-title">Invite your second device</h2><p class="ui-caption mt-1">Private link · expires {{ expires() }}</p></div><button (click)="copy()" class="ui-btn ui-btn-primary" aria-live="polite">{{ copied() ? 'Copied' : 'Copy invitation' }}</button></div>
            <details class="mt-2"><summary class="ui-disclosure-summary">Show invitation link</summary><input aria-label="Temporary guest invitation" readonly [value]="guestLink()" class="ui-field" (focus)="$any($event.target).select()"></details>
          </section>
        }
        @if (error()) { <p role="alert" class="ui-alert ui-alert-danger mt-4">{{ error() }}</p> }
        <div class="mt-5" [class.hidden]="!!nativeSession()">
          @if (joined()) { <button (click)="leave()" class="ui-btn ui-btn-danger">Leave call</button> }
          @else { <button (click)="join()" [disabled]="busy()" class="ui-btn ui-btn-primary w-full sm:w-auto"><i class="ph ph-video-camera text-lg" aria-hidden="true"></i>{{ busy() ? 'Opening room…' : host ? 'Start test call' : 'Join test call' }}</button> }
        </div>
        </div>
        @if (nativeSession(); as session) { <section appCallViewport [class.host-room]="host" class="test-room fixed inset-0 z-50 flex flex-col overflow-hidden bg-white sm:relative sm:inset-auto sm:h-[80dvh] sm:min-h-[28rem] sm:rounded-2xl sm:border sm:border-ui-line"><app-native-video-room [session]="session" [staff]="host" [refreshSession]="refreshSession" (closed)="leave()" /></section> }
        <div #frame class="overflow-hidden rounded-2xl border border-ui-line bg-white" style="height: 65dvh; min-height: 360px" [class.hidden]="!!nativeSession() || (!joined() && !busy())"></div>
      </div>
    </main>
  `,
  styles: [`@media(max-width:639px){
    .test-room{top:var(--call-viewport-top,0px);bottom:auto;height:var(--call-viewport-height,100dvh)}
    .test-room.host-room{position:relative;inset:auto;margin-inline:-1rem}
  }`],
})
export class VideoTestComponent implements OnDestroy {
  readonly host = inject(ActivatedRoute).snapshot.data['host'] === true;
  private readonly api = inject(AuthenticatedApiService);
  private readonly createFrame = inject(VIDEO_FRAME_FACTORY);
  private readonly frame = viewChild<ElementRef<HTMLDivElement>>('frame');
  private readonly guestToken = typeof location !== 'undefined' ? location.hash.slice(1) : '';
  private call: DailyCall | null = null;
  private generation = 0;
  readonly busy = signal(false);
  readonly joined = signal(false);
  readonly error = signal<string | null>(null);
  readonly guestLink = signal('');
  readonly expires = signal('');
  readonly copied = signal(false);
  readonly nativeSession = signal<VideoSession | null>(null);
  private invitation = '';
  readonly refreshSession = async (): Promise<VideoSession> => {
    const request = this.host ? this.api.fetch.bind(this.api) : globalThis.fetch.bind(globalThis);
    const response = await request(this.host ? '/api/providers/me/video-test/refresh' : '/api/public/video-tests/join', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: this.host ? this.invitation : this.guestToken }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || 'This invitation is no longer available.');
    return validateVideoSession(data);
  };
  private readonly onLeft = () => { void this.leave(); };
  private readonly onError = () => { this.error.set('Connection interrupted. Check your camera, microphone and network, then reconnect.'); void this.leave(); };

  async join(): Promise<void> {
    if (this.busy() || this.joined()) return;
    const generation = ++this.generation;
    this.busy.set(true); this.error.set(null);
    try {
      const request = this.host ? this.api.fetch.bind(this.api) : globalThis.fetch.bind(globalThis);
      const response = await request(this.host ? '/api/providers/me/video-test' : '/api/public/video-tests/join', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(this.host ? {} : { token: this.guestToken }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || data.message || 'Could not open this test room.');
      if (generation !== this.generation) return;
      const session = validateVideoSession((this.host ? data.session : data) as VideoSession);
      if (this.host) {
        this.copied.set(false);
        this.invitation = data.guestToken;
        this.guestLink.set(`${location.origin}/video-test#${data.guestToken}`);
        this.expires.set(new Date(data.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      }
      if (session.provider === 'livekit') { this.nativeSession.set(session); this.joined.set(true); return; }
      const call = await this.createFrame(this.frame()!.nativeElement);
      if (generation !== this.generation) { await call.destroy(); return; }
      this.call = call;
      call.on('left-meeting', this.onLeft); call.on('error', this.onError);
      this.joined.set(true);
      await call.join({ url: session.url, token: session.token });
    } catch (e) { if (generation === this.generation) { this.error.set((e as Error).message); await this.leave(); } }
    finally { if (generation === this.generation) this.busy.set(false); }
  }
  async copy(): Promise<void> {
    try { await navigator.clipboard.writeText(this.guestLink()); this.copied.set(true); }
    catch { this.error.set('Select the invitation above and copy it manually.'); }
  }
  async leave(): Promise<void> {
    this.generation++; this.joined.set(false); this.busy.set(false);
    this.nativeSession.set(null);
    const call = this.call; this.call = null;
    if (call) { call.off('left-meeting', this.onLeft); call.off('error', this.onError); await call.destroy().catch(() => undefined); }
  }
  ngOnDestroy(): void { void this.leave(); }
}
