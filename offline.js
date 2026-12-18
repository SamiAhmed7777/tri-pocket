// Only the web build loads this script. Never cache user data or remote responses.
const status = document.getElementById('offline');
if ('serviceWorker' in navigator && isSecureContext) {
    navigator.serviceWorker.register('./sw.js')
        .then(() => navigator.serviceWorker.ready)
        .then(() => { status.textContent = 'Available offline'; })
        .catch(() => { status.textContent = 'Offline setup failed'; });
} else {
    status.textContent = 'Offline setup unavailable';
}
