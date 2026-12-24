import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

export type DailyStatus = '' | 'pending' | 'confirmed';

@Component({
  selector: 'app-daily-queue',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div role="group" aria-label="Today in India" class="daily-queue">
      <span>Today</span>
      @for (option of options; track option.id) {
        <button type="button" [disabled]="disabled()" [attr.aria-pressed]="status() === option.id"
          (click)="changeStatus.emit(status() === option.id ? '' : option.id)">
          {{ option.label }} {{ counts()[option.id] }}
        </button>
      }
    </div>
    @if (status()) {
      <button class="queue-reset" type="button" [disabled]="disabled()" (click)="changeStatus.emit('')">{{ resetLabel() }}</button>
    }
  `,
})
export class DailyQueueComponent {
  readonly counts = input.required<{pending: number; confirmed: number}>();
  readonly status = input.required<DailyStatus>();
  readonly resetLabel = input.required<string>();
  readonly disabled = input(false);
  readonly changeStatus = output<DailyStatus>();
  readonly options = [{id:'pending',label:'Pending'}, {id:'confirmed',label:'Confirmed'}] as const;
}
