export { CircleHelp as DynamicIcon } from "lucide-react";
export { useRouter } from "./next-navigation-stub.js";

export const usePathname = () => window.location.pathname;
export const useSearchParams = () => new URLSearchParams(window.location.search);
export const useParams = () => ({ application: window.location.pathname.match(/^\/applications\/(\d+)/)?.[1] });
export const useLinkStatus = () => ({ pending: false });
export const useServerIdentity = () => null;

export function redirect(href) {
  throw new Error(`Redirect: ${href}`);
}
