import { mock } from "node:test";

export const api = { get: mock.fn(), post: mock.fn(), delete: mock.fn() };
