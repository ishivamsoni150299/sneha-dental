import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NativeVideoRoomComponent } from './native-video-room.component';
import { CallPresenceComponent } from './call-presence.component';
import type { DailyCall } from '@daily-co/daily-js';
import { VIDEO_FRAME_FACTORY, VideoConsultationComponent } from './video-consultation.component';
import { VideoAccessError, VideoConsultationService } from '../../../core/services/video-consultation.service';

describe('VideoConsultationComponent', () => {
  const session = { url: 'https://example.daily.co/test', token: 'private-token', expiresAt: '2026-12-01T05:30:00Z' };
  let video: jasmine.SpyObj<VideoConsultationService>;
  let call: jasmine.SpyObj<DailyCall>;
  beforeEach(() => {
    video = jasmine.createSpyObj('VideoConsultationService', ['join', 'checkAccess', 'reportWaiting']);
    video.reportWaiting.and.resolveTo();
    video.join.and.resolveTo(session);
    video.checkAccess.and.resolveTo();
    call = jasmine.createSpyObj('DailyCall', ['join', 'destroy', 'on', 'off', 'participants', 'sendAppMessage']);
    call.participants.and.returnValue({} as never);
    call.join.and.resolveTo({} as never);
    call.destroy.and.resolveTo();
    TestBed.configureTestingModule({ imports: [VideoConsultationComponent], providers: [
      { provide: VideoConsultationService, useValue: video },
      { provide: VIDEO_FRAME_FACTORY, useValue: async () => call },
    ] });
  });

  function fixture() {
    const fixture = TestBed.createComponent(VideoConsultationComponent);
    fixture.componentRef.setInput('appointmentId', 'appointment-1');
    fixture.componentRef.setInput('bookingRef', 'BK-ABCDEFGH');
    fixture.componentRef.setInput('phone', '9999999999');
    fixture.detectChanges(); return fixture;
  }

  it('shows role-specific presence and resets the wait when a peer leaves', fakeAsync(() => {
    const view = TestBed.createComponent(CallPresenceComponent);
    view.componentRef.setInput('staff', false);
    view.componentRef.setInput('peer', false);
    view.detectChanges();
    tick(61000);
    view.detectChanges();
    expect(view.nativeElement.textContent).toContain('Dentist: Offline');
    expect(view.nativeElement.textContent).toContain('Waiting 1:01');
    view.componentRef.setInput('peer', true);
    view.detectChanges();
    expect(view.nativeElement.textContent).toContain('Dentist: Online');
    expect(view.nativeElement.querySelector('[role="timer"]')).toBeNull();
    view.componentRef.setInput('peer', false);
    view.componentRef.setInput('staff', true);
    view.detectChanges();
    view.detectChanges();
    expect(view.nativeElement.textContent).toContain('Patient: Offline');
    expect(view.nativeElement.textContent).toContain('Waiting 0:00');
    view.componentRef.setInput('reconnecting', true);
    view.detectChanges();
    expect(view.nativeElement.textContent).not.toContain('Offline');
    view.destroy();
  }));

  it('joins with the patient credentials and destroys media on close', async () => {
    const view = fixture();
    await view.componentInstance.join();
    expect(video.join).toHaveBeenCalledWith('appointment-1', false, 'BK-ABCDEFGH', '9999999999', false);
    expect(call.join).toHaveBeenCalledWith({ url: session.url, token: session.token });
    view.componentInstance.close();
    expect(call.destroy).toHaveBeenCalled();
    expect(view.nativeElement.querySelector('dialog').open).toBeFalse();
  });

  it('only notifies after native connection and clears when answered', async () => {
    video.join.and.resolveTo({ ...session, provider: 'livekit' });
    const view = fixture();
    await view.componentInstance.join();
    view.detectChanges();
    const room: NativeVideoRoomComponent = view.debugElement.query(By.directive(NativeVideoRoomComponent)).componentInstance;
    expect(video.reportWaiting).not.toHaveBeenCalled();
    room.connected.set(true);
    view.detectChanges();
    await Promise.resolve();
    expect(video.reportWaiting).toHaveBeenCalledWith('appointment-1', jasmine.any(String), true);
    const connection = video.reportWaiting.calls.first().args[1];
    room.remotePresent.set(true);
    view.detectChanges();
    expect(video.reportWaiting).toHaveBeenCalledWith('appointment-1', connection, false);
    view.componentInstance.close();
  });

  it('clears a Daily waiting alert when the patient leaves', async () => {
    const view = fixture();
    await view.componentInstance.join();
    view.detectChanges();
    await Promise.resolve();
    expect(video.reportWaiting).toHaveBeenCalledWith('appointment-1', jasmine.any(String), true);
    view.componentInstance.close();
    view.detectChanges();
    expect(video.reportWaiting.calls.mostRecent().args[2]).toBeFalse();
  });

  it('shows actionable server errors without creating a call', async () => {
    video.join.and.rejectWith(new VideoAccessError('Your video room opens 10 minutes before the appointment.'));
    const view = fixture(); await view.componentInstance.join(); view.detectChanges();
    expect(view.nativeElement.textContent).toContain('opens 10 minutes');
    expect(call.join).not.toHaveBeenCalled();
    view.componentInstance.close();
  });

  it('keeps an active native call open when the dialog receives a cancel request', async () => {
    video.join.and.resolveTo({ ...session, provider: 'livekit' });
    const view = fixture();
    await view.componentInstance.join(); view.detectChanges();
    const native = view.debugElement.query(By.directive(NativeVideoRoomComponent)).componentInstance as NativeVideoRoomComponent;
    native.connected.set(true);
    const dialog: HTMLDialogElement = view.nativeElement.querySelector('dialog');
    const cancel = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBeTrue();
    expect(dialog.open).toBeTrue();
    expect(native.confirmingLeave()).toBeTrue();
    view.componentInstance.close();
  });

  it('does not open a call after the dialog has been dismissed during loading', async () => {
    let resolve!: (value: typeof session) => void;
    video.join.and.returnValue(new Promise(done => { resolve = done; }));
    const view = fixture(); const pending = view.componentInstance.join();
    await Promise.resolve(); view.componentInstance.close(); resolve(session); await pending;
    expect(call.join).not.toHaveBeenCalled();
  });
});
