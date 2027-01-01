export const looksLikeLink = s => /^\s*(https?:\/\/\S+|(www\.|m\.|music\.)?(youtube\.com|youtu\.be|audius\.co|open\.spotify\.com|instagram\.com)\/\S+)\s*$/i.test(s);
/** A video, or a list of them, from YouTube: it needs the screen on. */
export const fromYouTube = s => /^\s*(https?:\/\/)?(www\.|m\.|music\.)?(youtube(-nocookie)?\.com|youtu\.be)\//i.test(s);
/** A link that opens as a reel, somewhere in these words: from Instagram, or a Short. Null when there's none. */
export const reelLink = s => String(s).match(/(?:https?:\/\/)?(?:www\.|m\.)?(?:instagram\.com\/(?:[\w.]+\/)?(?:share\/)?(?:reels?|p|tv)\/[\w-]+|youtube\.com\/shorts\/[\w-]{11})\S*/i)?.[0] || null;
export const roomCodeIn = s => {
  const m = String(s).match(/(?:[?&]room=|\/r\/)([A-Za-z0-9]{6})\b/);
  return m ? m[1].toUpperCase() : null;
};
export const isAndroid = /Android/i.test(navigator.userAgent);
export const isPhone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
