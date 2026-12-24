import { afterNextRender, ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, inject, input, NgZone, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { VideoConsultationService, WaitingCall } from '../../../core/services/video-consultation.service';
import { VideoConsultationComponent } from './video-consultation.component';

@Component({
  selector: 'app-video-alert', standalone: true, imports: [VideoConsultationComponent, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: ['.compact-alerts button { min-height: 44px; padding-inline: .25rem; font-size: .8125rem; }'],
  template: `
    <div class="flex flex-wrap items-center justify-end gap-2" [class.compact-alerts]="compact()">
      @if (failed()) { <span role="status" class="ui-caption">Call alerts unavailable. Retrying…</span> }
      @if (soundError()) { <span role="alert" class="ui-caption">Sound blocked. Check browser audio settings.</span> }
      @if (android) {
        <details class="app-alert-options" #options (keydown.escape)="options.open = false; toggle.focus()">
          <summary #toggle class="ui-btn ui-btn-ghost"><i class="ph ph-bell" aria-hidden="true"></i>Call alerts<i class="ph ph-caret-down" aria-hidden="true"></i></summary>
          <ng-container [ngTemplateOutlet]="controls" />
        </details>
      } @else { <ng-container [ngTemplateOutlet]="controls" /> }
      <ng-template #controls>
      <button type="button" class="ui-btn ui-btn-ghost" [attr.aria-pressed]="sound()" (click)="toggleSound()">
        <i class="ph" [class.ph-bell]="sound()" [class.ph-bell-slash]="!sound()" aria-hidden="true"></i>
        {{ compact() ? 'Call sound: ' + (sound() ? 'on' : 'off') : sound() ? 'Mute call alerts' : 'Enable call sound' }}
      </button>
      @if (supportsNotifications) {
        <button type="button" class="ui-btn ui-btn-ghost" [attr.aria-pressed]="notifications()" (click)="toggleNotifications()">
          {{ compact() ? 'Desktop alerts: ' + (notifications() ? 'on' : 'off') : notifications() ? 'Disable desktop alerts' : 'Enable desktop alerts' }}
        </button>
      }
      </ng-template>
      @if (notificationError()) { <span role="alert" class="ui-caption">{{ notificationError() }}</span> }
    </div>
    @if (waiting(); as call) {
      <aside class="ui-card fixed inset-x-3 top-20 z-50 mx-auto flex max-w-lg flex-wrap items-center justify-between gap-3 p-4 shadow-lg" aria-label="Incoming video consultation">
        <div role="status"><p class="ui-title">Patient waiting</p><p class="ui-caption">Video appointment · {{ call.time }} IST</p></div>
        <app-video-consultation [appointmentId]="call.appointmentId" [staff]="true" [dentist]="dentist()" (roomOpen)="setOpen($event)" />
        <button class="ui-btn ui-btn-secondary" type="button" (click)="dismiss()">Dismiss</button>
      </aside>
    }
  `,
})
export class VideoAlertComponent {
  readonly android = !!inject(DOCUMENT).documentElement.dataset['mdpAndroid'];
  readonly compact = input(false);
  readonly dentist = input(false);
  readonly waiting = signal<WaitingCall | null>(null);
  readonly failed = signal(false);
  readonly sound = signal(false);
  readonly soundError = signal(false);
  readonly supportsNotifications = typeof Notification !== 'undefined' && window.isSecureContext;
  readonly notifications = signal(false);
  readonly notificationError = signal('');
  private notice?: Notification;
  private readonly video = inject(VideoConsultationService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly dismissed = new Set<string>();
  private audio?: AudioContext;
  private open = false;
  private timer?: ReturnType<typeof setTimeout>;

  constructor() {
    const zone = inject(NgZone);
    afterNextRender(() => zone.runOutsideAngular(() => void this.poll()));
    this.destroyRef.onDestroy(() => {
      clearTimeout(this.timer);
      this.clearNotice();
      void this.audio?.close();
    });
  }

  private async poll(): Promise<void> {
    try {
      const calls = await this.video.waitingCalls(this.dentist());
      if (this.destroyRef.destroyed) return;
      for (const id of this.dismissed) {
        if (!calls.some(call => call.connectionId === id)) this.dismissed.delete(id);
      }
      this.failed.set(false);
      // Removing the join button would also destroy its active video dialog.
      if (!this.open) {
        const next = calls.find(call => !this.dismissed.has(call.connectionId)) ?? null;
        if (next?.connectionId !== this.waiting()?.connectionId) {
          this.clearNotice();
          if (next && this.notifications() && document.hidden) this.notify();
        }
        this.waiting.set(next);
        if (next && this.sound() && !document.querySelector('dialog.video-room[open]')) this.ring();
      }
    } catch {
      this.failed.set(true);
      this.clearNotice();
      if (!this.open) this.waiting.set(null);
    } finally {
      if (!this.destroyRef.destroyed) this.timer = setTimeout(() => void this.poll(), this.failed() ? 15000 : 5000);
    }
  }

  setOpen(open: boolean): void {
    this.clearNotice();
    this.open = open;
    if (!open) this.waiting.set(null);
  }

  dismiss(): void {
    this.clearNotice();
    const call = this.waiting();
    if (call) this.dismissed.add(call.connectionId);
    this.waiting.set(null);
  }

  async toggleNotifications(): Promise<void> {
    this.notificationError.set('');
    if (this.notifications()) {
      this.clearNotice();
      this.notifications.set(false);
      return;
    }
    try {
      const permission = await Notification.requestPermission();
      if (permission === 'granted') this.notifications.set(true);
      else this.notificationError.set('Allow notifications in your browser to receive desktop alerts.');
    } catch {
      this.notificationError.set('Desktop alerts are unavailable in this browser.');
    }
  }

  private notify(): void {
    try {
      this.notice = new Notification('Incoming video call', {
        body: 'Return to your workspace to join.', silent: true,
      });
      this.notice.onclick = () => { window.focus(); this.clearNotice(); };
    } catch {
      this.notifications.set(false);
      this.notificationError.set('Desktop alert unavailable. Keep this workspace visible.');
    }
  }

  private clearNotice(): void {
    this.notice?.close();
    this.notice = undefined;
  }

  async toggleSound(): Promise<void> {
    if (this.sound()) { this.sound.set(false); return; }
    try {
      this.audio ??= new AudioContext();
      await this.audio.resume();
      if (this.destroyRef.destroyed) return;
      this.soundError.set(false);
      this.sound.set(true);
      this.ring();
    } catch {
      this.sound.set(false);
      this.soundError.set(true);
    }
  }

  private ring(): void {
    const audio = this.audio;
    if (!audio || audio.state !== 'running') {
      this.soundError.set(true);
      this.sound.set(false);
      return;
    }
    for (const [offset, frequency] of [[0, 660], [0.28, 880]]) {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      const start = audio.currentTime + offset;
      tone.frequency.value = frequency;
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(0.12, start + 0.02);
      volume.gain.linearRampToValueAtTime(0, start + 0.25);
      tone.connect(volume);
      volume.connect(audio.destination);
      tone.start(start);
      tone.stop(start + 0.25);
    }
  }
}
