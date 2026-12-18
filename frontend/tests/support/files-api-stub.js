async function unexpected(url) {
  throw new Error(`Unexpected file request: ${url}`);
}

export const api = {
  async get(url) {
    if (url.endsWith("/archive-jobs")) return { data: { data: [] } };
    return unexpected(url);
  },
  post: unexpected,
  put: unexpected,
  delete: unexpected,
};
