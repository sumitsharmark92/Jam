export const looksLikeLink = s => /^\s*(https?:\/\/\S+|(www\.|m\.|music\.)?(youtube\.com|youtu\.be|audius\.co|open\.spotify\.com)\/\S+)\s*$/i.test(s);
export const roomCodeIn = s => {
  const m = String(s).match(/(?:[?&]room=|\/r\/)([A-Za-z0-9]{6})\b/);
  return m ? m[1].toUpperCase() : null;
};
export const isAndroid = /Android/i.test(navigator.userAgent);
export const isPhone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
