import { TestBed } from '@angular/core/testing';
import {
  AppointmentReviewManagementService,
  type AppointmentReviewReport,
} from '../../../core/services/appointment-review-management.service';
import { ReviewModerationComponent } from './review-moderation.component';

function reportedReview(): AppointmentReviewReport {
  return {
    id: 'report-1',
    reviewId: 'review-1',
    clinicId: 'clinic-1',
    reason: 'privacy',
    details: 'Contains personal information.',
    status: 'pending',
    createdAt: null,
    review: {
      id: 'review-1',
      clinicId: 'clinic-1',
      rating: 2,
      text: 'The reported review text.',
      patientAlias: 'Verified patient',
      moderationStatus: 'published',
      clinicResponse: '',
      createdAt: null,
      publishedAt: null,
    },
  };
}

describe('ReviewModerationComponent', () => {
  it('distinguishes a failed queue from a successfully loaded empty queue', async () => {
    const service = jasmine.createSpyObj<AppointmentReviewManagementService>('Reviews', ['getModerationQueue', 'getOpenReports']);
    service.getModerationQueue.and.resolveTo([]);
    service.getOpenReports.and.rejectWith(new Error('Could not load reports'));
    TestBed.configureTestingModule({ imports: [ReviewModerationComponent], providers: [{ provide: AppointmentReviewManagementService, useValue: service }] });
    const fixture = TestBed.createComponent(ReviewModerationComponent);
    fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    const badges = () => Array.from(fixture.nativeElement.querySelectorAll('.ui-badge') as NodeListOf<HTMLElement>, el => el.textContent?.trim());
    expect(badges()).toEqual(['Unavailable', 'Unavailable']);
    service.getOpenReports.and.resolveTo([]);
    await fixture.componentInstance.load(); fixture.detectChanges();
    expect(badges()).toEqual(['0', '0']);
  });
  it('shows reported content and removes the review through one moderation decision', async () => {
    const service = jasmine.createSpyObj<AppointmentReviewManagementService>(
      'AppointmentReviewManagementService',
      ['getModerationQueue', 'getOpenReports', 'moderate', 'resolveReport'],
    );
    service.getModerationQueue.and.resolveTo([]);
    service.getOpenReports.and.resolveTo([reportedReview()]);
    service.resolveReport.and.resolveTo();
    await TestBed.configureTestingModule({
      imports: [ReviewModerationComponent],
      providers: [{ provide: AppointmentReviewManagementService, useValue: service }],
    }).compileComponents();
    const fixture = TestBed.createComponent(ReviewModerationComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('The reported review text.');
    await fixture.componentInstance.resolveReport('report-1', 'resolved', true);

    expect(service.resolveReport).toHaveBeenCalledWith('report-1', 'resolved', true);
    expect(fixture.componentInstance.reports()).toEqual([]);
  });
});