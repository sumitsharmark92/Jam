// An invite link (/r/CODE) brings this same page, with the room already in it (server/invite.js). From here on it has the address
// that everything else knows, and that a refresh can use: /?room=CODE, with whatever else the link says.
const link = /^\/r\/([^/]{1,60})\/?$/.exec(location.pathname);
if (link) {
  const code = link[1].toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  history.replaceState(history.state, '', code.length === 6 ? `/?room=${code}${location.search.replace('?', '&')}` : '/');
}
