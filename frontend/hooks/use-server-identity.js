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

// After a rename the cached name would show for up to 10 minutes, reloads included.
export function forgetServerIdentity() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // storage blocked; nothing cached
  }
  window.dispatchEvent(new Event(CHANGED));
}

// /server/facts runs commands on the server, so ask once per tab every 10 minutes.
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
            // storage blocked; ignore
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
