const REMOTE_ACCESS_ENGINES = ["mysql", "mariadb", "postgresql"];

// MongoDB has no remote access setting, so its null is not an unknown.
export function remoteAccessStates(engines = []) {
  return engines
    .filter((engine) => engine.running && REMOTE_ACCESS_ENGINES.includes(engine.engine))
    .map(({ engine, remote_access: state }) =>
      typeof state?.listening_remotely === "boolean" ? state : { engine, unknown: true },
    );
}

// The panel can only close remote access it opened itself.
export function remoteAccessNote(state) {
  if (!state) return null;
  if (state.unknown) return "unknown";
  if (state.can_close) return "close";
  if (state.listening_remotely === true && state.opened_by_panel === false && !state.remote_users) {
    return "server";
  }
  return null;
}
