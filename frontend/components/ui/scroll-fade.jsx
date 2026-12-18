"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export function ScrollFade({ className, children, ...props }) {
  const ref = useRef(null);
  const [edges, setEdges] = useState({ start: false, end: false });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setEdges({ start: el.scrollLeft > 1, end: max - el.scrollLeft > 1 });
  }, []);

  // A tab row opened on a later tab (?tab=backups on a phone) starts scrolled so the active tab
  // shows; it used to sit off-screen with nothing marked (Krishna, 17 Dec). Only this box scrolls,
  // never the page.
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const reveal = () => {
      const active = el.querySelector('[data-state="active"][role="tab"], [aria-current="page"]');
      if (!active) return;
      const box = el.getBoundingClientRect();
      const tab = active.getBoundingClientRect();
      if (tab.right > box.right || tab.left < box.left) el.scrollLeft += tab.left - box.left - (box.width - tab.width) / 2;
    };
    reveal();
    // Again only when another tab becomes the active one, so a manual scroll is left alone.
    const observer = new MutationObserver(reveal);
    observer.observe(el, { subtree: true, attributes: true, attributeFilter: ["data-state", "aria-current"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    measure();
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    for (const child of el.children) observer.observe(child);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [measure]);

  const mask =
    edges.start && edges.end
      ? "[mask-image:linear-gradient(to_right,transparent,black_6%,black_94%,transparent)]"
      : edges.end
        ? "[mask-image:linear-gradient(to_right,black_88%,transparent)]"
        : edges.start
          ? "[mask-image:linear-gradient(to_right,transparent,black_12%)]"
          : null;

  return (
    <div
      ref={ref}
      onScroll={measure}
      className={cn("overflow-x-auto", mask, className)}
      {...props}
    >
      {children}
    </div>
  );
}
