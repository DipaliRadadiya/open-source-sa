// Tests render components outside the App Router tree.
const router = { push() {}, replace: (...args) => globalThis.__routerReplace?.(...args), refresh() {}, prefetch() {}, back() {}, forward() {} };

export const useRouter = () => router;
export const usePathname = () => "/";
export const useSearchParams = () => new URLSearchParams();
