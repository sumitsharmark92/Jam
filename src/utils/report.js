// Sends browser errors to /api/report so they show up in the server logs.
let sent = 0;
export function report(message, source, stack) {
  if (sent++ > 5) return;
  const body = JSON.stringify({
    message: String(message).slice(0, 300), source: String(source || '').slice(0, 200),
    stack: String(stack || '').slice(0, 1500), page: location.pathname + location.search,
  });
  try {
    navigator.sendBeacon?.('/api/report', new Blob([body], { type: 'application/json' }))
      || fetch('/api/report', { method: 'POST', body, headers: { 'content-type': 'application/json' }, keepalive: true });
  } catch { /* ignore */ }
}
export function installErrorReporting() {
  window.addEventListener('error', e => report(e.message, `${e.filename}:${e.lineno}`, e.error?.stack));
  window.addEventListener('unhandledrejection', e => report(e.reason?.message || e.reason, 'promise', e.reason?.stack));
}
