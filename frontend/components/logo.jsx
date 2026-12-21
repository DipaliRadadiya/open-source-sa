"use client";

import { useBranding } from "@/hooks/use-branding";
import { cn } from "@/lib/utils";

// Uploaded logos come in any shape: cap both sides, so a compact one gets extra height instead of tiny text.
const SIZES = {
  icon: "size-8 object-contain",
  bar: "h-10 w-[170px] max-w-full object-contain object-left",
  card: "h-11 w-48 max-w-full object-contain",
};

export function Logo({ size = "bar", className }) {
  const collapsed = size === "icon";
  const branding = useBranding();

  const light = collapsed ? branding.icon || branding.logo : branding.logo;
  const dark = collapsed
    ? branding.icon_dark || branding.icon || branding.logo_dark || branding.logo
    : branding.logo_dark || branding.logo;

  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={light} alt={branding.name} className={cn(SIZES[size], "dark:hidden", className)} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={dark} alt={branding.name} className={cn(SIZES[size], "hidden dark:block", className)} />
    </>
  );
}
