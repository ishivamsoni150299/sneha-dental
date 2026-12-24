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

const app = window.Capacitor?.Plugins?.App;
app?.addListener('backButton', ({ canGoBack }) => {
  const dialog = Array.from(document.querySelectorAll('dialog[open]')).pop();
  if (dialog) {
    if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
    return;
  }
  const menu = document.querySelector('details[open] > summary[aria-haspopup="menu"], .patient-visits-heading details[open] > summary');
  if (menu) {
    menu.parentElement.open = false;
    menu.focus();
  } else if (canGoBack) {
    history.back();
  } else {
    app.minimizeApp();
  }
});
