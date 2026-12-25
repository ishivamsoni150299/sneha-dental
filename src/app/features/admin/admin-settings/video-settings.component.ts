import { DOCUMENT, Injector, afterNextRender, ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { VideoConsultationService } from '../../../core/services/video-consultation.service';

@Component({
  selector: 'app-video-settings', standalone: true, imports: [FormsModule], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="rounded-2xl border border-ui-line bg-white p-5 shadow-sm sm:p-6" aria-labelledby="video-settings-title">
      <div class="flex items-start gap-3"><span class="grid size-11 shrink-0 place-items-center rounded-xl bg-blue-50 text-2xl text-blue-600"><i class="ph ph-video-camera" aria-hidden="true"></i></span><div><h2 id="video-settings-title" class="text-lg font-semibold text-ui-ink">Video consultations</h2><p class="mt-1 text-sm leading-6 text-gray-500">Offer a private video appointment alongside visits to your clinic.</p></div></div>
      @if (loading()) {<p role="status" class="mt-4 text-sm text-gray-500">Loading video settings…</p>}
      @else if (android && failedToLoad()) {
        <p role="alert" class="ui-body mt-4">Could not load video settings.</p>
        <button type="button" class="ui-btn ui-btn-secondary mt-3" (click)="load(true)">Try again</button>
      }
      @else {
        @if (!providerReady()) {<p class="mt-4 rounded-xl bg-amber-50 p-4 text-sm leading-6 text-amber-900">Video calling is awaiting platform setup. Contact the platform administrator to activate it.</p>}
        <form (ngSubmit)="save()" class="mt-5 space-y-4">
          <label class="flex min-h-11 items-center gap-3 text-sm font-semibold text-ui-ink-soft"><input type="checkbox" name="videoEnabled" [(ngModel)]="enabled" [disabled]="!providerReady() && !enabled" class="size-5 rounded border-ui-line-strong text-blue-600"> Accept video consultation requests</label>
          <div>
            <label for="video-fee" class="ui-label">Video consultation fee (₹)</label>
            <input id="video-fee" name="videoFee" type="number" min="0" max="100000" step="1" [(ngModel)]="fee" class="ui-field sm:max-w-xs" placeholder="Confirm with patient" [attr.aria-invalid]="feeError() ? 'true' : null" [attr.aria-describedby]="feeError() ? 'video-fee-error video-fee-help' : 'video-fee-help'" (ngModelChange)="feeError.set(false)">
            @if (feeError()) {<p id="video-fee-error" role="alert" class="text-sm text-red-700">Enter a whole-number fee between ₹0 and ₹100,000.</p>}
            <p id="video-fee-help" class="ui-helper">Patients pay your clinic directly.</p>
          </div>
          <p class="ui-body">Video visits use your verified dentists’ existing slots. After confirmation, patients join from My appointments and staff join from the dashboard.</p>
          <button type="submit" [disabled]="saving() || failedToLoad()" class="ui-btn ui-btn-primary w-full sm:w-auto">{{ saving() ? 'Saving…' : 'Save video settings' }}</button>
        </form>
      }
      @if (message()) {<p role="status" class="mt-4 text-sm text-blue-700">{{ message() }}</p>}
      @if (error()) {<p role="alert" class="mt-4 text-sm text-red-700">{{ error() }}</p>}
    </section>
  `,
})
export class VideoSettingsComponent implements OnInit {
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  readonly android = !!this.document.documentElement.dataset['mdpAndroid'];
  private readonly video = inject(VideoConsultationService);
  readonly loading = signal(true);
  readonly providerReady = signal(false);
  readonly saving = signal(false);
  readonly failedToLoad = signal(false);
  readonly message = signal('');
  readonly error = signal('');
  readonly feeError = signal(false);
  enabled = false;
  fee: number | null = null;
  ngOnInit(): Promise<void> { return this.load(false); }

  async load(retry: boolean): Promise<void> {
    if (retry && (this.loading() || !this.failedToLoad())) return;
    this.loading.set(true);
    try {
      const settings = await this.video.settings();
      this.failedToLoad.set(false);
      this.providerReady.set(settings.providerReady);
      this.enabled = settings.enabled;
      this.fee = settings.fee == null ? null : Number(settings.fee);
    } catch {
      this.failedToLoad.set(true);
      if (!this.android) this.error.set('Could not load video settings. Refresh the page to try again.');
    } finally {
      this.loading.set(false);
      if (retry) afterNextRender(() => {
        const selector = this.failedToLoad() ? 'button' :
          (this.providerReady() || this.enabled ? 'input[name="videoEnabled"]' : '#video-fee');
        const target = this.document.querySelector<HTMLElement>(`app-video-settings ${  selector}`);
        target?.focus();
      }, { injector: this.injector });
    }
  }
  async save(): Promise<void> {
    if (this.loading() || this.saving() || this.failedToLoad()) return;
    if (this.fee != null && (!Number.isInteger(this.fee) || this.fee < 0 || this.fee > 100000)) {
      this.message.set('');
      this.error.set('');
      this.feeError.set(true);
      if (this.android) {
        const field = this.document.getElementById('video-fee');
        field?.focus({ preventScroll: true });
        field?.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
      return;
    }
    this.saving.set(true); this.error.set(''); this.message.set('');
    try { await this.video.saveSettings(this.enabled, this.fee); this.message.set('Video consultation settings saved.'); }
    catch (error) { this.error.set(error instanceof Error ? error.message : 'Could not save video settings.'); }
    finally { this.saving.set(false); }
  }
}
