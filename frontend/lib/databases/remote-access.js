// The panel can only close remote access it opened itself.
export function remoteAccessNote(state) {
  if (!state) return null;
  if (state.can_close) return "close";
  if (state.listening_remotely === true && state.opened_by_panel === false && !state.remote_users) {
    return "server";
  }
  return null;
}
