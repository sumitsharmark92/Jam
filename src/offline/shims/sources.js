// No internet, so no music services: songs come from people's own phones.
export const KNOWN_SOURCES = [];
export const status = () => ({ songs: false, radio: false, youtube: false, jamendo: false });
export const search = async () => ({ songs: [], radio: [], videos: [], down: ['songs', 'radio', 'videos'] });
export const browse = async () => [], similar = async () => [], gamePool = async () => [], playlist = async () => [], audiusLink = async () => [];
export const track = async () => null, nameFromLink = async () => '';
export const readLink = () => ({ error: 'Links need the internet. Add songs from your phone instead.' });
export const reportPlay = () => {};
