"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

const MIN_GAP_MS = 60_000;

// A tab left open re-checks the branding when the user comes back to it, at most once a minute,
// and re-renders quietly when it changed.
export function BrandingWatcher({ stamp }) {
  const router = useRouter();
  const current = useRef(stamp);
  const lastCheck = useRef(0);
  const busy = useRef(false);

  useEffect(() => {
    current.current = stamp;
  }, [stamp]);

  useEffect(() => {
    lastCheck.current = Date.now();
    const check = async () => {
      if (document.visibilityState !== "visible" || busy.current) return;
      if (Date.now() - lastCheck.current < MIN_GAP_MS) return;
      busy.current = true;
      lastCheck.current = Date.now();
      try {
        const res = await fetch("/api/branding-stamp", { cache: "no-store" });
        if (!res.ok) return;
        const { stamp: latest } = await res.json();
        if (latest && latest !== current.current) {
          current.current = latest;
          router.refresh();
        }
      } catch {
        // Offline or the panel is restarting: try again on the next visit.
      } finally {
        busy.current = false;
      }
    };

    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, [router]);

  return null;
}
