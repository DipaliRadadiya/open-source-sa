// System user and container access tests share the same mock API.
const call =
  (name) =>
  (...args) => {
    const counts = globalThis.__dockerApiCalls;
    if (counts) counts[name] = (counts[name] ?? 0) + 1;
    const answer = globalThis.__dockerApi?.[name];
    return answer ? answer(...args) : Promise.reject(new Error(`no stub for ${name}`));
  };

export const findSystemUser = call("findUser");
export const setSystemUserSsh = call("setSsh");
