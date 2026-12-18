"use client";

import { useEffect, useRef } from "react";
import { useIsTablet } from "@/hooks/use-mobile";
import { useSidebar } from "@/components/ui/sidebar";

export function SidebarAutoCollapse() {
  const isTablet = useIsTablet();
  const { open, setOpen } = useSidebar();
  const previous = useRef(false);
  const desktopOpen = useRef(open);

  useEffect(() => {
    if (previous.current === isTablet) return;
    previous.current = isTablet;
    if (isTablet) desktopOpen.current = open;
    setOpen(isTablet ? false : desktopOpen.current, { persist: false });
  }, [isTablet, open, setOpen]);

  return null;
}
