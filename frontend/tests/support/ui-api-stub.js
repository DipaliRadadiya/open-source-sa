function unexpectedRequest(path) {
  throw new Error(`Unexpected request to ${path}`);
}

export const api = { get: unexpectedRequest, post: unexpectedRequest, delete: unexpectedRequest };
