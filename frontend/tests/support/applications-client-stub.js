async function emptyResponse() {
  return { data: {} };
}

export const api = {
  get: emptyResponse,
  post: emptyResponse,
  put: emptyResponse,
  delete: emptyResponse,
};
