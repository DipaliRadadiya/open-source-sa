export async function cookies() {
  return {
    toString: () => document.cookie,
    get(name) {
      const entry = document.cookie.split("; ").find((part) => part.startsWith(`${name}=`));
      return entry && { value: decodeURIComponent(entry.slice(name.length + 1)) };
    },
  };
}

export const fetchWithRetry = (run) => run();
export const useBranding = () => ({ name: "Panel", logo: "/logo.svg" });
export const useServerIdentity = () => ({ hostname: "server.example" });
export const getRebootRequired = async () => false;
export const AppHeader = () => null;
export const ServerRestartProvider = ({ children }) => children;
export const ReloadPendingProvider = ({ children }) => children;
export const useServerRestart = () => null;
