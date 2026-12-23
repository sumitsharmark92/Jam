export const log = { info() {}, warn(event, x) { console.info('offline jam:', event, x?.message || ''); }, error(event, e) { console.warn('offline jam:', event, e); } };
export const count = () => {}, gauge = () => {}, timing = () => {}, metricsText = () => '';
