// Component tests only: records calls and answers from globalThis.__envApi.
const call =
  (name) =>
  (...args) => {
    (globalThis.__envApiCalls ??= []).push({ name, args });
    const answer = globalThis.__envApi?.[name];
    return answer ? answer(...args) : Promise.resolve({ data: {} });
  };

export const saveEnvironment = call("saveEnvironment");
export const checkEnvironment = call("checkEnvironment");
export const getEnvironmentDiff = call("getEnvironmentDiff");
export const restoreEnvironment = call("restoreEnvironment");
export const getEnvironmentHistoryPage = call("getEnvironmentHistoryPage");
