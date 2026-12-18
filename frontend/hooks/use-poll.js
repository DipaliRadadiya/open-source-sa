
import { useCallback, useEffect, useRef, useTransition } from "react";
import { useRouter } from "next/navigation";

// Overlapping polls can exhaust the PHP worker pool when requests slow down.
export function usePoll(tick, { enabled = true, every = 4000, max = 30000, limitMs = null, onLimit = null, resetKey = null } = {}) {
  const tickRef = useRef(tick);
  const onLimitRef = useRef(onLimit);
  useEffect(() => {
    tickRef.current = tick;
    onLimitRef.current = onLimit;
  });

  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    let timer = null;
    const started = Date.now();

    async function run() {
      if (!live) return;
      if (limitMs && Date.now() - started > limitMs) {
        onLimitRef.current?.();
        return;
      }
      if (document.hidden) {
        timer = window.setTimeout(run, every);
        return;
      }
      const before = Date.now();
      let stop = false;
      try {
        stop = (await tickRef.current()) === false;
      } catch {
        // Only an explicit false stops polling, not a transient error.
      }
      if (!live || stop) return;
      timer = window.setTimeout(run, Math.min(max, Math.max(every, (Date.now() - before) * 2)));
    }

    timer = window.setTimeout(run, every);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [enabled, every, max, limitMs, resetKey]);
}

// The timeout keeps polling alive if a refresh transition never completes.
export function useQuietRefresh(capMs = 30000) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const waiting = useRef([]);

  useEffect(() => {
    if (pending || waiting.current.length === 0) return;
    const done = waiting.current;
    waiting.current = [];
    done.forEach((resolve) => resolve());
  }, [pending]);

  return useCallback(
    () =>
      new Promise((resolve) => {
        waiting.current.push(resolve);
        window.setTimeout(resolve, capMs);
        startTransition(() => router.refresh());
      }),
    [router, capMs],
  );
}
