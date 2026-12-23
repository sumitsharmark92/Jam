// Loaded into a server by a test (node --import): a clock that ticks only ten times a second. Things that normally
// share a millisecond once in a while now nearly always share a tick, so what depends on their order shows every time.
const real = Date.now;
Date.now = () => Math.floor(real() / 100) * 100;
