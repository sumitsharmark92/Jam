// Tests only: stands in for YouTube's player script. It keeps time the way the real one does
// (starting takes a moment, seeking takes a moment), so staying in step can be measured offline.
(() => {
  class Player {
    constructor(id, { events }) {
      this.events = events; this.s = -1; this.at = 0; this.from = 0; this.rate = 1; this.vol = 100; this.muted_ = false; this.log = [];
      const f = document.createElement('div');
      f.id = id; f.className = 'fake-youtube'; f.style.cssText = 'width:100%;height:100%;background:#223;display:grid;place-items:center;color:#fff;font-size:20px';
      document.getElementById(id).replaceWith(f);
      this.el = f;
      f.addEventListener('click', () => { this.log.push('click'); if (this.s === 1) this.pauseVideo(); else this.playVideo(); });
      window.__yt = this;
      setTimeout(() => events.onReady?.({ target: this }), 60);
    }
    set_(s) { if (s !== this.s) { this.s = s; this.events.onStateChange?.({ data: s, target: this }); } }
    now_() { return this.s === 1 ? this.from + ((performance.now() - this.at) / 1000) * this.rate : this.from; }
    start_(delay = 180) { clearTimeout(this.t); this.set_(3); this.t = setTimeout(() => { this.at = performance.now(); this.set_(1); }, delay); }
    loadVideoById({ videoId, startSeconds }) { this.id = videoId; this.from = startSeconds || 0; this.el.textContent = videoId; this.start_(300); }
    cueVideoById({ videoId, startSeconds }) { this.id = videoId; this.from = startSeconds || 0; this.el.textContent = videoId; this.set_(5); }
    playVideo() { if (this.s !== 1 && this.s !== 3) this.start_(); }
    pauseVideo() { clearTimeout(this.t); this.from = this.now_(); this.set_(2); }
    stopVideo() { clearTimeout(this.t); this.from = 0; this.set_(5); }
    seekTo(t) { const playing = this.s === 1 || this.s === 3; this.from = t; this.log.push('seek'); if (playing) { this.s = 0; this.start_(150); } }
    getCurrentTime() { return this.now_(); }
    getDuration() { return this.id ? 25.4 : 0; }
    getPlayerState() { return this.s; }
    setPlaybackRate(r) { this.from = this.now_(); this.at = performance.now(); this.rate = r; this.log.push(`rate ${r}`); }
    setVolume(v) { this.vol = v; } mute() { this.muted_ = true; } unMute() { this.muted_ = false; }
    getIframe() { return this.el; }
  }
  window.YT = { Player, PlayerState: { PLAYING: 1 } };
  setTimeout(() => window.onYouTubeIframeAPIReady?.(), 20);
})();
