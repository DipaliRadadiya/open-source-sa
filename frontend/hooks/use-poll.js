
import { useCallback, useEffect, useRef, useTransition } from "react";
import { useRouter } from "next/navigation";

// Calls `tick` again only once the previous call has finished, then waits `every` ms, or twice as
// long as the server took when it was slower (up to `max`). setInterval kept firing while Docker
// was busy, and the stacked requests used up every PHP worker: the whole panel froze on each
// Docker app install (16 Dec). `tick` returning false stops the loop; a hidden tab skips a round.
// A new `resetKey` starts it over (a status that moved on while still in flight).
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
        // try again next round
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

// router.refresh() as a promise that settles once the new render is in (or after `capMs`, so a lost
// transition can't stop a poll). Its own transition: no Refresh button spins on an automatic round.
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
