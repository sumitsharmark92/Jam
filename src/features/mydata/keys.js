// What each thing in this browser's storage is, in plain words. The list on the page is made from the storage itself, so a thing
// that's missing here still shows up there, under its own name.
//   [group, name, why it's kept, how to say it (optional), 'secret' (works like a key: shown only when asked)]
const onOff = v => (v === '1' || v === 'on' ? 'On' : 'Off'), off0 = v => (v === '0' ? 'Off' : 'On');
const many = (one, more) => v => { const n = Array.isArray(v) ? v.length : Object.keys(v || {}).length; return n === 1 ? `1 ${one}` : `${n} ${more}`; };
export const GROUPS = ['You', 'Music', 'Friends and rooms', 'Settings', 'Small reminders', 'Only until you close this tab'];
export const KEYS = {
  'jam:name': ['You', 'Your name', 'So that nobody asks you again. Friends in a room see it.'],
  'jam:face': ['You', 'Your colour and figure', 'How friends see you in a room.'],
  'jam:cid': ['You', 'Your random number', 'Made up by this browser once. A room knows you by it after a lost signal, and a host stays the host. It works like a key, so don’t show it to anybody.', () => 'Hidden', 'secret'],
  'jam:session': ['You', 'Google sign-in', 'Keeps you signed in.', () => 'Hidden', 'secret'],
  'jam:profile': ['You', 'Google name and picture', 'What Google told us when you signed in.', v => v?.name || ''],
  'jam:library': ['Music', 'Your library', 'Liked songs, playlists and the last 200 songs you heard.', v => `${v?.liked?.length || 0} liked, ${v?.playlists?.length || 0} playlists, ${v?.history?.length || 0} heard lately`],
  'jam:searches': ['Music', 'Your last searches', 'Shown when you open the search.', v => (v || []).join(', ')],
  'jam:shelves': ['Music', 'Songs on Home', 'What the first shelves held last time, in case they don’t load.', many('shelf', 'shelves')],
  'jam:taste': ['Music', 'Your likes for group picks', 'Whether rooms may use them to find songs for everyone.', onOff],
  'jam:friends': ['Friends and rooms', 'Your friends', 'Each with a key that only the two of you have.', many('friend', 'friends')],
  'jam:hidden': ['Friends and rooms', 'People you’ve blocked', 'By a scrambled number, not by name. They aren’t told.', many('person', 'people')],
  'jam:recent': ['Friends and rooms', 'Rooms you’ve been in', 'The last six, to go back with one tap.', v => (v || []).map(r => r.name).join(', ')],
  'jam:parties': ['Friends and rooms', 'Planned parties', 'So that Home can count down to them.', many('party', 'parties')],
  'jam:known': ['Friends and rooms', 'Rooms this browser has looked at', 'So that ended ones disappear from Home.'],
  'jam:volume': ['Settings', 'Volume', 'On this device.', v => `${Math.round(Number(v) * 100)} percent`],
  'jam:delay': ['Settings', 'Timing of this device', 'For Bluetooth that sounds late.', v => `${v} thousandths of a second`],
  'jam:loudtrim': ['Settings', 'Timing in loud mode', 'So that several phones sound like one.'],
  'jam:remote': ['Settings', 'Use as a remote only', '', onOff], 'jam:calm': ['Settings', 'Less motion', '', onOff],
  'jam:away': ['Settings', 'Music while YouTube can’t play', '', off0], 'jam:listvideos': ['Settings', 'YouTube for missing songs of a playlist', '', onOff],
  'jam:pocket': ['Settings', 'Only music that plays in the background', 'For rooms you start.', onOff],
  'jam:notify': ['Settings', 'Tell me when I’m mentioned', '', onOff], 'jam:calls': ['Settings', 'Call me when they jam again', '', onOff],
  'jam:pushkey': ['Settings', 'Which server may send notifications', 'Its public key.'],
  'jam:callask': ['Small reminders', 'You were asked about calls', 'So that it’s asked only once.', () => 'Yes'],
  'jam:ythint': ['Small reminders', 'You’ve read the note about YouTube', 'So that it doesn’t come back.', () => 'Yes'],
  'jam:swipehint': ['Small reminders', 'You know how to swipe to the next song', 'So that the hint doesn’t come back.', () => 'Yes'],
  'jam:app': ['Small reminders', 'You use the Android app', 'So that the page can hand over to it.'],
  'jam:appversion': ['Small reminders', 'Which version of the Android app you use', 'So that the page offers only what it can do.'],
  'jam:dirty': ['Small reminders', 'Something in your library changed', 'Only used when it’s kept somewhere else too.', () => 'Yes'],
  'jam:owner': ['Small reminders', 'Whose library this was', 'From the time when there were accounts.'],
  'jam:accounts': ['Small reminders', 'Whether this site has accounts', ''], 'jam:account': ['You', 'Old sign-in', 'From the time when there were accounts.', () => 'Hidden', 'secret'],
  'jam:blocked': ['Friends and rooms', 'People blocked in your old account', '', many('person', 'people')],
  'jam:spotify': ['Small reminders', 'A sign-in at Spotify that you’ve begun', 'Gone as soon as you come back from there.', () => 'Hidden', 'secret'],
  'jam:in': ['Only until you close this tab', 'The room you’re in', 'So that a refresh brings you back.'],
  'jam:go': ['Only until you close this tab', 'You pressed Start on the first page', 'So that your room opens at once. Gone as soon as it has.', () => 'Yes'],
  'jam:window': ['Only until you close this tab', 'You took a video along in a small window', 'So that it closes when you’re back.', () => 'Yes'],
  'jam:screen': ['Only until you close this tab', 'The screen you share from your phone', 'So that this page knows it’s yours.'],
};
