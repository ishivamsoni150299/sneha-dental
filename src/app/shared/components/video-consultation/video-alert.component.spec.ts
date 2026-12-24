import { fakeAsync, flushMicrotasks, TestBed, tick } from '@angular/core/testing';
import { VideoConsultationService } from '../../../core/services/video-consultation.service';
import { VideoAlertComponent } from './video-alert.component';

describe('Video waiting alerts', () => {
  it('only shows a generic desktop alert once per waiting connection after consent', fakeAsync(() => {
    const video = jasmine.createSpyObj<VideoConsultationService>('video', ['waitingCalls']);
    const call = { appointmentId: 'private-id', connectionId: 'private-key', time: '09:30' };
    video.waitingCalls.and.resolveTo([]);
    TestBed.configureTestingModule({ imports: [VideoAlertComponent], providers: [{ provide: VideoConsultationService, useValue: video }] });
    const fixture = TestBed.createComponent(VideoAlertComponent);
    spyOnProperty(document, 'hidden').and.returnValue(true);
    const notice = jasmine.createSpyObj<Notification>('notice', ['close']);
    const create = spyOn(window, 'Notification').and.returnValue(notice);
    window.Notification.requestPermission = async () => 'granted';
    fixture.detectChanges();
    flushMicrotasks();
    expect(create).not.toHaveBeenCalled();
    void fixture.componentInstance.toggleNotifications();
    flushMicrotasks();
    video.waitingCalls.and.resolveTo([call]);
    tick(10000);
    expect(create).toHaveBeenCalledOnceWith('Incoming video call', {
      body: 'Return to your workspace to join.', silent: true,
    });
    fixture.componentInstance.dismiss();
    expect(notice.close).toHaveBeenCalled();
    fixture.destroy();
  }));

  it('rings for a waiting patient, respects dismissal and preserves an open call', fakeAsync(() => {
    const video = jasmine.createSpyObj<VideoConsultationService>('video', ['waitingCalls']);
    const call = { appointmentId: 'one', connectionId: 'first', time: '09:30' };
    video.waitingCalls.and.resolveTo([call]);
    TestBed.configureTestingModule({ imports: [VideoAlertComponent], providers: [{ provide: VideoConsultationService, useValue: video }] });
    const fixture = TestBed.createComponent(VideoAlertComponent);
    fixture.componentRef.setInput('dentist', true);
    const alert = fixture.componentInstance;
    const tone = jasmine.createSpyObj<OscillatorNode>('tone', ['connect', 'start', 'stop'], {
      frequency: jasmine.createSpyObj<AudioParam>('frequency', ['setValueAtTime']),
    });
    const gain = jasmine.createSpyObj<GainNode>('gain', ['connect'], {
      gain: jasmine.createSpyObj('volume', ['setValueAtTime', 'linearRampToValueAtTime']),
    });
    const audio = jasmine.createSpyObj<AudioContext>('audio', ['resume', 'close', 'createOscillator', 'createGain'], { state: 'running', currentTime: 0 });
    audio.createOscillator.and.returnValue(tone);
    audio.createGain.and.returnValue(gain);
    spyOn(window, 'AudioContext').and.returnValue(audio);
    void alert.toggleSound();
    flushMicrotasks();
    tone.start.calls.reset();
    fixture.detectChanges(); flushMicrotasks(); fixture.detectChanges();
    expect(video.waitingCalls).toHaveBeenCalledWith(true);
    expect(fixture.nativeElement.textContent).toContain('Join video call');
    expect(tone.start).toHaveBeenCalledTimes(2);
    alert.dismiss();
    tick(5000);
    expect(alert.waiting()).toBeNull();
    expect(tone.start).toHaveBeenCalledTimes(2);
    video.waitingCalls.and.resolveTo([{ ...call, connectionId: 'second' }]);
    tick(5000);
    expect(tone.start).toHaveBeenCalledTimes(4);
    alert.setOpen(true);
    video.waitingCalls.and.resolveTo([]);
    tick(5000);
    expect(alert.waiting()?.connectionId).toBe('second');
    alert.setOpen(false);
    expect(alert.waiting()).toBeNull();
    fixture.destroy();
  }));
});
