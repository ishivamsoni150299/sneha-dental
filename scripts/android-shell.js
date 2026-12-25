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
  const visit = document.querySelector('.patient-visit-card details[open] > summary, .professional-visit-card details[open] > summary, .clinic-inbox details[open] > summary');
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
  if (canGoBack) {
    history.back();
  } else {
    app.minimizeApp();
  }
});
