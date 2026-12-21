// A null list, or no answer at all, means the engine could not be read, not that it has none.
export function untrackedList(byEngine, engines = []) {
  if (!byEngine) {
    return {
      untracked: [],
      unreadable: engines.filter((engine) => engine.running).map((engine) => engine.engine),
    };
  }

  const entries = Object.entries(byEngine);
  return {
    untracked: entries.flatMap(([engine, names]) => (names ?? []).map((name) => ({ name, engine }))),
    unreadable: entries.filter(([, names]) => names === null).map(([engine]) => engine),
  };
}
