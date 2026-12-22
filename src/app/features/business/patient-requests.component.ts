import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { AuthFacade } from '../../core/services/auth-facade.service';
import { formatIndiaDate } from '../../core/utils/date';

interface PatientRequest { id: string; location: string; problem: string; preferred_date: string | null; preferred_time: string | null; patient_name: string; mobile: string; email: string | null; status: string; }
@Component({
  selector: 'app-patient-requests', standalone: true, changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<section class="ui-page"><h1 class="ui-heading">Patient dentist requests</h1><p class="ui-body mt-3">Latest 200 requests. Contact the patient before arranging care; these are not confirmed appointments.</p>
    @if (error()) { <p role="alert" class="ui-alert ui-alert-danger mt-4">{{ error() }}</p><button class="ui-btn ui-btn-secondary" (click)="load()">Try again</button> }
    @if (loading()) { <p role="status" class="ui-body mt-4">Loading requests…</p> }
    @for (request of requests(); track request.id) {
      <article class="ui-card mt-4 space-y-3 p-5"><div><h2 class="text-lg font-semibold">{{ request.patient_name }}</h2><p class="mt-1 text-sm text-ui-ink-muted">{{ request.location }}</p></div><p class="text-sm leading-6">{{ request.problem }}</p>
      <div class="rounded-xl bg-ui-muted p-3 text-sm leading-6"><p class="font-semibold">Scheduling preference</p><p>@if (request.preferred_date) { {{ formatDate(request.preferred_date) }} · {{ request.preferred_time }} (India) } @else { Flexible date and time }</p></div><div class="space-y-1 text-sm"><p>{{ request.mobile }}</p>@if (request.email) { <p class="break-all">{{ request.email }}</p> }</div>
      <label class="ui-label">Status<span class="sr-only"> for {{ request.patient_name }}</span>
        <select #status class="ui-field mt-2" [value]="request.status" [disabled]="saves()[request.id] === 'saving'" (change)="update(request, status)">
          <option value="new">New</option><option value="contacted">Contacted</option><option value="closed">Closed</option>
        </select>
      </label>
      @switch (saves()[request.id]) {
        @case ('saving') { <p role="status" class="ui-body">Saving status…</p> }
        @case ('saved') { <p role="status" class="ui-body">Status saved.</p> }
        @case ('failed') { <p role="alert" class="ui-error">Could not confirm the change. Select the status again to retry.</p> }
      }
      </article>
    } @empty { @if (!loading() && !error()) { <p class="ui-body mt-6">No dentist requests yet.</p> } }
  </section>`,
})
export class PatientRequestsComponent implements OnInit {
  readonly formatDate = formatIndiaDate;
  private readonly auth = inject(AuthFacade);
  readonly requests = signal<PatientRequest[]>([]); readonly loading = signal(true); readonly error = signal('');
  readonly saves = signal<Record<string, 'saving' | 'saved' | 'failed'>>({});
  async ngOnInit(): Promise<void> { await this.load(); }
  async load(): Promise<void> {
    this.loading.set(true); this.error.set('');
    try { const response = await fetch('/api/admin/dentist-requests', { headers: { Authorization: `Bearer ${await this.auth.getFreshIdToken()}` } });
      if (!response.ok) throw new Error('Could not load patient requests.'); this.requests.set(await response.json());
    } catch (e) { this.error.set((e as Error).message); } finally { this.loading.set(false); }
  }
  async update(request: PatientRequest, select: HTMLSelectElement): Promise<void> {
    const { id } = request;
    const status = select.value;
    this.saves.update(states => ({ ...states, [id]: 'saving' }));
    try {
      const response = await fetch(`/api/admin/dentist-requests/${id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${await this.auth.getFreshIdToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) throw new Error(`Status update failed (${response.status})`);
    } catch {
      select.value = request.status;
      this.saves.update(states => ({ ...states, [id]: 'failed' }));
      return;
    }
    this.requests.update(rows => rows.map(row => row.id === id ? { ...row, status } : row));
    this.saves.update(states => ({ ...states, [id]: 'saved' }));
  }
}
