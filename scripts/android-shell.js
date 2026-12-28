// Loaded only by the packaged application. Never retry a form submission on reconnect.
if (location.pathname === '/') history.replaceState(null, '', '/dentists');
document.documentElement.dataset.mdpAndroid = 'true';
const offline = document.createElement('div');
offline.setAttribute('role', 'status');
offline.id = 'app-offline';
offline.textContent = 'Offline. Reconnect to use live services.';
function updateConnection() {
  offline.hidden = navigator.onLine;
}
updateConnection();
document.body.prepend(offline);
window.addEventListener('online', updateConnection);
window.addEventListener('offline', updateConnection);
window.addEventListener('pageshow', updateConnection);
document.addEventListener('visibilitychange', updateConnection);

// Multiple disclosures can be compared. Back should close the last one opened.
let visitSequence = 0;
document.addEventListener('toggle', event => {
  const panel = event.target;
  if (!panel.matches('.patient-visit-card details')) return;
  if (!panel.open) return;
  panel.dataset.visitSequence = String(++visitSequence);
  panel.scrollIntoView({block:'nearest', behavior:'instant'});
}, true);
function dismissVisitPanel() {
  const keep = document.querySelector('.patient-visit-card [data-visit-keep]');
  if (!keep) return false;
  keep.click(); // Disabled while a request is pending. Never submit from Back.
  return true;
}
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]') &&
      event.target.closest?.('.patient-visit-card') && dismissVisitPanel()) event.preventDefault();
});

const app = window.Capacitor?.Plugins?.App;
app?.addListener('backButton', ({ canGoBack }) => {
  if (document.querySelector(".staff-exit")) { app.minimizeApp(); return; }
  const video = document.querySelector('app-native-video-room');
  if (video) {
    video.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', cancelable: true}));
    return;
  }
  const dialog = Array.from(document.querySelectorAll('dialog[open]')).pop();
  if (dialog) {
    if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
    return;
  }
  const menu = document.querySelector('details[open] > summary[aria-haspopup="menu"], .patient-visits-heading details[open] > summary, .professional-account[open] > summary, .app-alert-options[open] > summary');
  if (menu) {
    menu.parentElement.open = false;
    menu.focus();
    return;
  }
  const changePhone = document.querySelector('app-phone-login [data-phone-change]');
  if (changePhone?.getClientRects().length) {
    if (!changePhone.disabled) changePhone.click();
    return;
  }
  const help = document.querySelector('app-account-recovery details[data-recovery-help][open] > summary');
  if (help) {
    help.parentElement.open = false;
    help.focus();
    return;
  }
  const keep = document.querySelector('.professional-visit-card [data-keep-visit]');
  if (keep) {
    // A typed reason should only be discarded by an explicit choice.
    if (keep.closest('article').querySelector('textarea')?.value) keep.focus();
    else keep.click();
    return;
  }
  const filters = document.querySelector('.clinic-dashboard [aria-controls="appointment-filters"][aria-expanded="true"]');
  if (filters) {
    filters.click();
    filters.focus();
    return;
  }
  if (dismissVisitPanel()) return;
  const review = document.activeElement?.closest(".review-entry[open]") || document.querySelector(".review-entry[open]");
  if (review) { review.open=false; review.querySelector("summary").focus(); return; }
  const visit = document.activeElement?.closest('.patient-visit-card details[open]')?.querySelector('summary') ||
    Array.from(document.querySelectorAll('.patient-visit-card details[open]'))
      .sort((a,b) => Number(b.dataset.visitSequence) - Number(a.dataset.visitSequence))[0]?.querySelector('summary') ||
    document.querySelector('.patient-visit-card details[open] > summary, .professional-visit-card details[open] > summary, .clinic-inbox details[open] > summary');
  if (visit) {
    visit.parentElement.open = false;
    visit.focus();
    return;
  }
  // Reuse the checkout controls so Back observes the same busy and availability rules.
  const checkout = document.querySelector('app-marketplace-booking.booking-checkout');
  const keepTime = checkout?.querySelector('button[aria-controls="booking-time-picker"][aria-expanded="true"]');
  if (keepTime) {
    keepTime.click();
    return;
  }
  const optional = checkout?.querySelector('#appointment-booking-fields details[open] > summary');
  if (optional?.getClientRects().length) {
    optional.parentElement.open = false;
    optional.focus();
    return;
  }
  const reviewClose = document.querySelector('[data-review-close]');
  if (reviewClose) {
    if (!reviewClose.disabled) reviewClose.click();
    return;
  }
  const setupBack = document.querySelector('app-signup [data-setup-back]');
  if (setupBack) {
    // A disabled fieldset still owns Back during submission and recovery.
    if (!setupBack.matches(':disabled')) setupBack.click();
    return;
  }
  const careBack = document.querySelector("#mili-panel:not([hidden]) [data-care-back]");
  if (careBack) { if (!careBack.disabled) careBack.click(); return; }
  const screenBack = document.querySelector('[data-screen-back]');
  if (screenBack?.getClientRects().length) { screenBack.click(); return; }
  if (canGoBack) {
    history.back();
  } else {
    app.minimizeApp();
  }
});

// Android WebView can move keyboard focus without scrolling past the fixed tabs.
document.addEventListener('focusin', event => {
  const control = event.target;
  if (!control.closest('.patient-visit-card') || control.closest('dialog')) return;
  requestAnimationFrame(() => {
    if (control !== document.activeElement) return;
    const tabs = document.querySelector('.patient-tab-bar')?.getBoundingClientRect();
    const bottom = tabs?.height ? Math.min(innerHeight,tabs.top) : innerHeight;
    const rect = control.getBoundingClientRect();
    if ((control.matches(':focus-visible') || rect.bottom <= 0 || rect.top >= bottom) && (rect.top < 4 || rect.bottom > bottom - 4)) {
      window.scrollBy({top:rect.top - Math.max(4,(bottom-rect.height)/2),behavior:'instant'});
    }
  });
});

// A page restored from history must recheck the session and any unfinished exit.
window.addEventListener('pagehide', event => {
  if (event.persisted) document.documentElement.style.visibility = 'hidden';
});
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});

document.addEventListener('click', event => {
  const menu = document.querySelector('.patient-visits-heading details[open]');
  if (menu && !menu.contains(event.target)) menu.open = false;
});
