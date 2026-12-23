import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ClinicConfigService } from '../../core/services/clinic-config.service';
import { GalleryComponent } from './gallery.component';

describe('Clinic gallery', () => {
  it('opens both the featured and grid images in a modal and restores focus on dismissal', () => {
    const clinicImages = ['Reception', 'Treatment room'].map(alt => ({
      alt, src: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg"><title>${alt}</title></svg>`)}`,
    }));
    TestBed.configureTestingModule({
      imports: [GalleryComponent],
      providers: [provideRouter([]), {
        provide: ClinicConfigService, useValue: { config: { customization: { media: { clinicImages } } } },
      }],
    });
    const fixture = TestBed.createComponent(GalleryComponent);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    for (const image of clinicImages) {
      const button = root.querySelector<HTMLButtonElement>(`button[aria-label="Enlarge ${image.alt}"]`)!;
      button.focus();
      button.click();
      fixture.detectChanges();
      const dialog = root.querySelector<HTMLDialogElement>('dialog')!;
      expect(dialog.open).toBeTrue();
      expect(dialog.querySelector('img')?.alt).toBe(image.alt);
      expect(dialog.contains(document.activeElement)).toBeTrue();
      dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
      fixture.detectChanges();
      expect(root.querySelector('dialog')).toBeNull();
      expect(document.activeElement).toBe(button);
    }
  });
});
