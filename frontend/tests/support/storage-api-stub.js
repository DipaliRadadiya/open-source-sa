async function unexpected(url) {
  throw new Error(`Unexpected storage request: ${url}`);
}

export const api = { get: unexpected, post: unexpected, patch: unexpected, delete: unexpected };
