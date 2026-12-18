// This stub doesn't update props, so tests can detect reliance on a refresh to show saved state.
export function useRefresh() {
  const refreshAndWait = async () => {
    globalThis.__refreshes = (globalThis.__refreshes ?? 0) + 1;
  };
  return { pending: false, refresh() {
      globalThis.__plainRefreshes = (globalThis.__plainRefreshes ?? 0) + 1;
    }, refreshThen: (fn) => fn(), refreshAndWait };
}
