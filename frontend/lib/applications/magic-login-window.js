import { postInNewTab } from "@/lib/browser/new-tab";

// POST keeps the login token out of URLs and browser history.
export function openMagicLogin(session) {
  return postInNewTab(session.url, { sv_magic_login: session.token });
}
