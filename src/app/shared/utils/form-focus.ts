/** Bring validation failures into view without moving focus after a successful submit. */
export function focusFirstInvalidControl(form: HTMLFormElement): void {
  if (!form.isConnected) return;
  const controls = form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
    'input.ng-invalid, select.ng-invalid, textarea.ng-invalid, input:invalid, select:invalid, textarea:invalid',
  );
  for (const control of controls) {
    if (control.matches(':disabled, [readonly], [type="hidden"]') || control.closest('[hidden], [inert]')) continue;
    // An optional section can still block saving when it contains invalid values.
    const closed: HTMLDetailsElement[] = [];
    for (let section = control.closest('details'); section && form.contains(section); section = section.parentElement?.closest('details') ?? null) {
      if (!section.open) {
        closed.push(section);
        section.open = true;
      }
    }
    if (control.getClientRects().length) {
      control.focus({ preventScroll: true });
      if (control.ownerDocument.activeElement === control) {
        control.scrollIntoView({ block: 'center', behavior: 'instant' });
        return;
      }
    }
    for (const section of closed) section.open = false;
  }
}
