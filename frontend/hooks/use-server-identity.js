"use client";

import { useEffect, useState } from "react";
import { getServerIdentity } from "@/lib/api/server-metrics";

const KEY = "panel.server-identity";
const TTL_MS = 10 * 60 * 1000;
const CHANGED = "panel:server-identity-changed";

function cached() {
  try {
    const entry = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    return entry && Date.now() - entry.at < TTL_MS ? entry.value : null;
  } catch {
    return null;
  }
}

// Invalidate on rename because the cached name survives reloads.
export function forgetServerIdentity() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Blocked storage leaves nothing to clear.
  }
  window.dispatchEvent(new Event(CHANGED));
}

// Cache per tab because each facts request runs system commands.
export function useServerIdentity() {
  const [identity, setIdentity] = useState(null);

  useEffect(() => {
    let live = true;
    function load() {
      const hit = cached();
      (hit ? Promise.resolve(hit) : getServerIdentity())
        .then((value) => {
          if (!live || !value?.hostname) return;
          setIdentity(value);
          if (hit) return;
          try {
            sessionStorage.setItem(KEY, JSON.stringify({ at: Date.now(), value }));
          } catch {
            // The current tab can still use the result without storage.
          }
        })
        .catch(() => {});
    }
    load();
    window.addEventListener(CHANGED, load);
    return () => {
      live = false;
      window.removeEventListener(CHANGED, load);
    };
  }, []);

  return identity;
}
