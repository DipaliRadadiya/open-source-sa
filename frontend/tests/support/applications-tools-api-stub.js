async function unexpected(url) {
  throw new Error(`Unexpected application request: ${url}`);
}

export const api = { get: unexpected, post: unexpected, put: unexpected, delete: unexpected };
