export const log = { info() {}, warn(event, x) { console.info('offline jam:', event, x?.message || ''); }, error(event, e) { console.warn('offline jam:', event, e); } };
export const safely = (event, fn) => async (...args) => { try { await fn(...args); } catch (e) { log.error(event, e); } };
export const count = () => {}, gauge = () => {}, timing = () => {}, metricsText = () => '';
