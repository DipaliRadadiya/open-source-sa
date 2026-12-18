import axios from "axios";
import { GATEWAY_BACKOFFS_MS, isGatewayBlip, isRestartBlip, RESTART_RETRY_MS } from "./restart-blip.js";

export const api = axios.create({
  baseURL: `${process.env.NEXT_PUBLIC_API_URL}/api`,
  withCredentials: true,
  xsrfCookieName: "XSRF-TOKEN",
  xsrfHeaderName: "X-XSRF-TOKEN",
  // Cross-origin Sanctum writes fail with 419 without the XSRF header.
  withXSRFToken: true,
});

api.interceptors.request.use((config) => {
  if (typeof document !== "undefined") {
    const match = document.cookie.match(/(?:^|;\s*)NEXT_LOCALE=([^;]+)/);
    if (match) {
      config.headers["Accept-Language"] = decodeURIComponent(match[1]);
    }
  }
  return config;
});

// Sanctum's cookie endpoint sits outside the /api base URL.
function refreshCsrfCookie() {
  return axios.get(`${process.env.NEXT_PUBLIC_API_URL}/sanctum/csrf-cookie`, {
    withCredentials: true,
  });
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const status = error.response?.status;
    const config = error.config;

    // A 419 can mean the XSRF token expired.
    if (status === 419 && config && !config._csrfRetried && typeof window !== "undefined") {
      config._csrfRetried = true;
      try {
        await refreshCsrfCookie();
        return api(config);
      } catch {
        // Preserve the original request error.
      }
    }

    // A 502 can arrive after PHP has already applied a write.
    const read = ["get", "head"].includes((config?.method ?? "get").toLowerCase());
    const tries = config?._gatewayRetries ?? 0;
    if (config && read && tries < GATEWAY_BACKOFFS_MS.length && isGatewayBlip(error)) {
      config._gatewayRetries = tries + 1;
      await new Promise((resolve) => setTimeout(resolve, GATEWAY_BACKOFFS_MS[tries]));
      return api(config);
    }

    if (config?.retryRestart && !config._restartRetried && isRestartBlip(error)) {
      config._restartRetried = true;
      await new Promise((resolve) => setTimeout(resolve, RESTART_RETRY_MS));
      return api(config);
    }

    if (status === 401 && typeof window !== "undefined") {
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full page load so SSR reads the new session
      window.location.href = "/login";
    }
    return Promise.reject(error);
  }
);
