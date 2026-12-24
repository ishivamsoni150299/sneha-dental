import { DOCUMENT, Injector, afterNextRender, computed, ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  AppointmentReviewManagementService,
  type ManagedAppointmentReview,
} from '../../../core/services/appointment-review-management.service';
import { ClinicConfigService } from '../../../core/services/clinic-config.service';

@Component({
  selector: 'app-admin-reviews',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './admin-reviews.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminReviewsComponent implements OnInit {
  private readonly reviewsApi = inject(AppointmentReviewManagementService);
  readonly clinic = inject(ClinicConfigService);
  readonly reviews = signal<ManagedAppointmentReview[]>([]);
  private readonly document = inject(DOCUMENT);
  readonly android = !!this.document.documentElement.dataset['mdpAndroid'];
  private readonly injector = inject(Injector);
  readonly unanswered = computed(() => this.reviews().filter(review => !review.clinicResponse?.trim()));
  readonly needsReply = signal(false);
  readonly drafts = new Map<string, string>();
  readonly loading = signal(true);
  readonly editingId = signal<string | null>(null);
  readonly updatingId = signal<string | null>(null);
  readonly response = signal('');
  readonly message = signal<string | null>(null);
  readonly error = signal<string | null>(null);

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    if (this.updatingId()) return;
    this.loading.set(true);
    this.error.set(null);
    try {
      const clinicId = this.clinic.config.clinicId;
      if (!clinicId) throw new Error('Clinic workspace is unavailable.');
      this.reviews.set(await this.reviewsApi.getClinicPublishedReviews(clinicId));
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'Patient reviews could not be loaded.');
    } finally {
      this.loading.set(false);
    }
  }

  closeEditor(review: ManagedAppointmentReview, keep: boolean): void {
    if (this.updatingId()) return;
    if (keep && this.response() !== (review.clinicResponse ?? '')) this.drafts.set(review.id, this.response());
    else this.drafts.delete(review.id);
    this.editingId.set(null);
    this.response.set('');
    this.error.set(null);
    if (this.android) afterNextRender(() => {
      const buttons = this.document.querySelectorAll<HTMLButtonElement>('.review-response-start');
      Array.from(buttons).find(button => button.dataset['review'] === review.id)?.focus({ preventScroll: true });
    }, { injector: this.injector });
  }

  edit(review: ManagedAppointmentReview): void {
    if (this.updatingId()) return;
    this.editingId.set(review.id);
    this.response.set(this.drafts.get(review.id) ?? review.clinicResponse ?? '');
    if (this.android) afterNextRender(() => this.document.querySelector<HTMLTextAreaElement>('.clinic-reviews-page textarea')?.focus(), { injector: this.injector });
    this.message.set(null);
  }

  async save(reviewId: string): Promise<void> {
    if (this.updatingId()) return;
    const response = this.response().trim();
    if (response.length < 2 || response.length > 600) {
      this.error.set('Write a response of 2–600 characters before publishing.');
      return;
    }
    this.updatingId.set(reviewId);
    this.error.set(null);
    try {
      const clinicId = this.clinic.config.clinicId;
      if (!clinicId) throw new Error('Clinic workspace is unavailable.');
      await this.reviewsApi.respond(clinicId, reviewId, response);
      this.reviews.update(reviews => reviews.map(review => review.id === reviewId
        ? { ...review, clinicResponse: response }
        : review));
      this.editingId.set(null);
      this.drafts.delete(reviewId);
      this.response.set('');
      this.message.set('Response published.');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'Response could not be published.');
    } finally {
      this.updatingId.set(null);
    }
  }
}
