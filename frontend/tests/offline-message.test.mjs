import assert from "node:assert/strict";
import test from "node:test";
import { apiMessage, mayStillBeRunning } from "../lib/api/error-message.js";

const dropped = (method) => ({ isAxiosError: true, config: { method }, code: "ERR_NETWORK" });

function withOnline(value, fn) {
  const had = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { onLine: value }, configurable: true });
  try {
    fn();
  } finally {
    if (had) Object.defineProperty(globalThis, "navigator", had);
    else delete globalThis.navigator;
  }
}

test("offline: a failed save says the server couldn't be reached, not that it may still be running", () => {
  withOnline(false, () => {
    assert.match(apiMessage(dropped("post"), "fallback"), /Could not reach the server/);
    assert.equal(mayStillBeRunning(dropped("post")), false);
  });
});

test("online with no reply: a write may still have worked", () => {
  withOnline(true, () => {
    assert.match(apiMessage(dropped("post"), "fallback"), /didn't reply in time/);
    assert.equal(mayStillBeRunning(dropped("post")), true);
  });
});
