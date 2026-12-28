// One JSON line per event, easy to search in Vercel, Railway, Docker or any log tool.
// Never log names, messages, codes of private rooms, tokens or IP addresses.
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { config } from './config.js';
import { asking } from './visitors.js';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 };
const min = LEVELS[config.logLevel] ?? 20;

function write(level, event, data) {
  if (LEVELS[level] < min) return;
  const ref = asking.getStore()?.ref; // which request or message this belongs to
  const line = JSON.stringify({ t: new Date().toISOString(), level, event, ...(ref ? { ref } : {}), ...data });
  (level === 'error' || level === 'warn' ? console.error : console.log)(line);
}
export const log = {
  debug: (e, d) => write('debug', e, d),
  info: (e, d) => write('info', e, d),
  warn: (e, d) => write('warn', e, d),
  error: (e, err, d) => write('error', e, { message: err?.message || String(err || ''), stack: String(err?.stack || '').split('\n').slice(1, 4).join(' | '), ...d }),
};

/** For work that no browser asked for (timers, news from other copies). A mistake in one room is noted, and doesn't end the
 *  server for everyone else. */
export const safely = (event, fn) => async (...args) => { try { await fn(...args); } catch (e) { count('timer_errors'); log.error(event, e); } };

// ---------- metrics (Prometheus text format, see /metrics) ----------
const counters = new Map(); // name -> its values: labels as text ('' without any) -> number
const gauges = new Map();
const timings = new Map();
/** `labels` come from our own code, never from a visitor: every new value is another line that's kept. */
export function count(name, n = 1, labels = null) {
  const values = counters.get(name) || new Map(), which = labels ? `{${Object.entries(labels).map(([k, v]) => `${k}="${v}"`).join()}}` : '';
  values.set(which, (values.get(which) || 0) + n);
  counters.set(name, values);
}
export function gauge(name, fn) { gauges.set(name, fn); }
export function timing(name, ms) {
  const t = timings.get(name) || { count: 0, sum: 0, recent: [] };
  t.count++; t.sum += ms; t.recent.push(ms);
  if (t.recent.length > 500) t.recent.shift();
  timings.set(name, t);
}
const quantile = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0);
/** How late this server gets to things. While it's busy with one, everyone else waits, and phones compare their clocks with it less exactly. */
const late = config.metricsToken ? monitorEventLoopDelay({ resolution: 20 }) : null;
late?.enable();
export function metricsText() {
  const out = [`# TYPE jam_info gauge`, `jam_info{version="${config.version}"} 1`];
  const add = (name, type, value) => out.push(`# TYPE ${name} ${type}`, `${name} ${value}`);
  for (const [k, values] of [...counters].sort(([a], [b]) => (a < b ? -1 : 1))) out.push(`# TYPE jam_${k}_total counter`, ...[...values].sort().map(([which, v]) => `jam_${k}_total${which} ${v}`));
  for (const [k, fn] of gauges) add(`jam_${k}`, 'gauge', fn());
  for (const [k, t] of timings) {
    const s = [...t.recent].sort((a, b) => a - b);
    out.push(`# TYPE jam_${k}_ms summary`, ...[0.5, 0.95, 0.99].map(q => `jam_${k}_ms{quantile="${q}"} ${quantile(s, q).toFixed(2)}`), `jam_${k}_ms_sum ${t.sum.toFixed(2)}`, `jam_${k}_ms_count ${t.count}`);
  }
  // Under the names other Node programs use, so that ready-made dashboards understand them.
  const memory = process.memoryUsage(), cpu = process.cpuUsage();
  add('process_resident_memory_bytes', 'gauge', memory.rss);
  add('nodejs_heap_size_used_bytes', 'gauge', memory.heapUsed);
  add('process_cpu_seconds_total', 'counter', ((cpu.user + cpu.system) / 1e6).toFixed(2));
  add('process_start_time_seconds', 'gauge', Math.round(performance.timeOrigin / 1000));
  if (late) {
    for (const p of [50, 99]) add(`nodejs_eventloop_lag_p${p}_seconds`, 'gauge', Math.max(0, late.percentile(p) / 1e9 - 0.02).toFixed(4)); // since the last time somebody asked
    late.reset();
  }
  return `${out.join('\n')}\n`;
}
