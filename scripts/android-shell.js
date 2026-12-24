// Loaded only by the packaged application. Never retry a form submission on reconnect.
if (location.pathname === '/') history.replaceState(null, '', '/dentists');
const offline = document.createElement('div');
offline.setAttribute('role', 'status');
offline.style.cssText = 'position:sticky;top:0;z-index:1000;padding:8px;background:#102343;color:white;text-align:center';
offline.textContent = 'Offline. Reconnect to check availability or sign in.';
function updateConnection() {
  offline.hidden = navigator.onLine;
}
updateConnection();
document.body.prepend(offline);
window.addEventListener('online', updateConnection);
window.addEventListener('offline', updateConnection);

const app = window.Capacitor?.Plugins?.App;
app?.addListener('backButton', ({ canGoBack }) => {
  const dialog = Array.from(document.querySelectorAll('dialog[open]')).pop();
  if (dialog) {
    if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
  } else if (canGoBack) {
    history.back();
  } else {
    app.minimizeApp();
  }
});
