import { ChangeDetectionStrategy, Component, effect, input, signal } from '@angular/core';

@Component({
  selector: 'app-call-presence', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex shrink-0 flex-wrap items-center justify-center gap-x-4 gap-y-1 border-b border-ui-line bg-ui-surface px-3 py-2 text-xs font-semibold text-ui-ink">
      <span role="status" class="flex flex-wrap justify-center gap-x-4">
        @if (reconnecting()) { Reconnecting… }
        @else {
          @for (role of ['Dentist', 'Patient']; track role) {
            @let local = (role === 'Dentist') === staff();
            @let online = local || peer();
            <span class="inline-flex items-center gap-1">
              <span aria-hidden="true" class="h-2 w-2 rounded-full" [class.bg-emerald-600]="online" [class.bg-gray-400]="!online"></span>
              {{ role }}{{ local ? ' (you)' : '' }}: {{ online ? 'Online' : 'Offline' }}
            </span>
          }
        }
      </span>
      @if (!peer() && !reconnecting()) {
        <span role="timer" class="tabular-nums text-ui-ink-muted">Waiting {{ elapsed() }}</span>
      }
    </div>
  `,
})
export class CallPresenceComponent {
  readonly staff = input.required<boolean>();
  readonly peer = input.required<boolean>();
  readonly reconnecting = input(false);
  readonly elapsed = signal('0:00');

  constructor() {
    effect(cleanup => {
      if (this.peer() || this.reconnecting()) return;
      this.elapsed.set('0:00');
      const start = Date.now();
      const timer = setInterval(() => {
        const seconds = Math.floor((Date.now() - start) / 1000);
        this.elapsed.set(`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`);
      }, 1000);
      cleanup(() => clearInterval(timer));
    });
  }
}
