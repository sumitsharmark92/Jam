// One JSON line per event, easy to search in Vercel, Railway, Docker or any log tool.
// Never log names, messages, codes of private rooms, tokens or IP addresses.
import { config } from './config.js';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 };
const min = LEVELS[config.logLevel] ?? 20;

function write(level, event, data) {
  if (LEVELS[level] < min) return;
  const line = JSON.stringify({ t: new Date().toISOString(), level, event, ...data });
  (level === 'error' || level === 'warn' ? console.error : console.log)(line);
}
export const log = {
  debug: (e, d) => write('debug', e, d),
  info: (e, d) => write('info', e, d),
  warn: (e, d) => write('warn', e, d),
  error: (e, err, d) => write('error', e, { message: err?.message || String(err || ''), stack: String(err?.stack || '').split('\n').slice(1, 4).join(' | '), ...d }),
};

// ---------- metrics (Prometheus text format, see /metrics) ----------
const counters = new Map();
const gauges = new Map();
const timings = new Map();
export function count(name, n = 1) { counters.set(name, (counters.get(name) || 0) + n); }
export function gauge(name, fn) { gauges.set(name, fn); }
export function timing(name, ms) {
  const t = timings.get(name) || { count: 0, sum: 0, recent: [] };
  t.count++; t.sum += ms; t.recent.push(ms);
  if (t.recent.length > 500) t.recent.shift();
  timings.set(name, t);
}
const quantile = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0);
export function metricsText() {
  const out = [];
  for (const [k, v] of [...counters].sort()) out.push(`# TYPE jam_${k}_total counter`, `jam_${k}_total ${v}`);
  for (const [k, fn] of gauges) out.push(`# TYPE jam_${k} gauge`, `jam_${k} ${fn()}`);
  for (const [k, t] of timings) {
    const s = [...t.recent].sort((a, b) => a - b);
    out.push(`# TYPE jam_${k}_ms summary`, `jam_${k}_ms{quantile="0.5"} ${quantile(s, 0.5).toFixed(2)}`, `jam_${k}_ms{quantile="0.95"} ${quantile(s, 0.95).toFixed(2)}`, `jam_${k}_ms_sum ${t.sum.toFixed(2)}`, `jam_${k}_ms_count ${t.count}`);
  }
  const m = process.memoryUsage();
  out.push('# TYPE process_resident_memory_bytes gauge', `process_resident_memory_bytes ${m.rss}`, '# TYPE process_uptime_seconds gauge', `process_uptime_seconds ${Math.round(process.uptime())}`);
  return `${out.join('\n')}\n`;
}
