const navigate = (url) => window.history.replaceState(null, "", url);
export const useRouter = () => ({ push: navigate, replace: navigate, refresh() {} });
export const usePathname = () => window.location.pathname;
export const useSearchParams = () => new URLSearchParams(window.location.search);
