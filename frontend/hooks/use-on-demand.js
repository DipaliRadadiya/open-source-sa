import { useRef, useState } from "react";

const FRESH_MS = 60_000;

// Data a menu or dialog needs, requested when it first opens instead of with the page.
// A new `version` (for example a refreshed list) makes the previous answer unusable.
export function useOnDemand(request, version = null) {
  const [state, setState] = useState({ data: null, failed: false, version: null, at: 0 });
  const flight = useRef(null);
  const current = state.data !== null && state.version === version;

  function load() {
    if (flight.current) return flight.current;
    if (current && Date.now() - state.at < FRESH_MS) return Promise.resolve(state.data);
    if (state.failed) setState((previous) => ({ ...previous, failed: false }));
    flight.current = request()
      .then((data) => {
        setState({ data, failed: false, version, at: Date.now() });
        return data;
      })
      .catch(() => {
        setState({ data: null, failed: true, version, at: 0 });
        return null;
      })
      .finally(() => {
        flight.current = null;
      });
    return flight.current;
  }

  return { data: current ? state.data : null, failed: state.failed, pending: !current && !state.failed, load };
}
