import { readFileSync } from "node:fs";
import { locales } from "../../i18n/routing.js";

export { locales };
export const dictionaries = Object.fromEntries(
  locales.map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))]),
);
export const messages = dictionaries.en;

export const stubs = {
  "@/components/ui/app-link": "tests/support/app-link-stub.jsx",
  "@/hooks/use-refresh": "tests/support/use-refresh-stub.js",
  "next/navigation": "tests/support/next-navigation-stub.js",
  sonner: "tests/support/sonner-stub.js",
};
