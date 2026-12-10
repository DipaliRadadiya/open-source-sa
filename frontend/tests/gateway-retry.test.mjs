// A PHP restart during Ubuntu's automatic updates (nginx answers 502 for about a second) is waited
// out on reads, in the browser (axios) and on the server (fetch); writes are never repeated.
import assert from "node:assert/strict";
import test from "node:test";

const { api } = await import("../lib/api/client.js");
const { fetchWithRetry, readWithRetry } = await import("../lib/api/retry.js");
const { isGatewayBlip, GATEWAY_BACKOFFS_MS } = await import("../lib/api/restart-blip.js");

function scripted(statuses, bodies = {}) {
  const calls = [];
  const adapter = async (config) => {
    calls.push(config.method);
    const status = statuses[Math.min(calls.length - 1, statuses.length - 1)];
    const response = { status, statusText: "", headers: {}, config, data: bodies[status] ?? {} };
    if (status >= 400) {
      const error = new Error(`status ${status}`);
      error.response = response;
      error.config = config;
      throw error;
    }
    return response;
  };
  return { adapter, calls };
}

test("the backoff is 1 s, 2 s, 3 s and covers 502, 504 and a bare 503 only", () => {
  assert.deepEqual(GATEWAY_BACKOFFS_MS, [1000, 2000, 3000]);
  assert.equal(isGatewayBlip({ response: { status: 502 } }), true);
  assert.equal(isGatewayBlip({ response: { status: 504 } }), true);
  assert.equal(isGatewayBlip({ response: { status: 503, data: {} } }), true);
  assert.equal(isGatewayBlip({ response: { status: 503, data: { message: "Updates are running." } } }), false);
  assert.equal(isGatewayBlip({ response: { status: 500 } }), false);
});

test("a GET that meets 502, 502 then 200 succeeds without an error", async () => {
  const { adapter, calls } = scripted([502, 502, 200]);
  const res = await api.get("/x", { adapter });
  assert.equal(res.status, 200);
  assert.equal(calls.length, 3);
});

test("a GET still failing after three retries shows the error", { timeout: 15000 }, async () => {
  const { adapter, calls } = scripted([502, 502, 502, 502, 200]);
  await assert.rejects(api.get("/x", { adapter }), (error) => error.response.status === 502);
  assert.equal(calls.length, 4);
});

test("a POST that meets 502 is not repeated", async () => {
  const { adapter, calls } = scripted([502, 200]);
  await assert.rejects(api.post("/x", {}, { adapter }), (error) => error.response.status === 502);
  assert.equal(calls.length, 1);
});

test("a POST that opted in still gets its one retry on a bare 503", { timeout: 10000 }, async () => {
  const { adapter, calls } = scripted([503, 200]);
  const res = await api.post("/x", {}, { adapter, retryRestart: true });
  assert.equal(res.status, 200);
  assert.equal(calls.length, 2);
});

const fetchScript = (statuses) => {
  let n = 0;
  return {
    run: async () => new Response("{}", { status: statuses[Math.min(n++, statuses.length - 1)] }),
    count: () => n,
  };
};

test("server-side page loads wait out a 502 the same way", { timeout: 15000 }, async () => {
  const ok = fetchScript([502, 504, 200]);
  assert.equal((await fetchWithRetry(ok.run)).status, 200);
  assert.equal(ok.count(), 3);

  const list = fetchScript([502, 200]);
  assert.equal((await readWithRetry(list.run)).status, 200);

  const down = fetchScript([502, 502, 502, 502, 200]);
  assert.equal((await readWithRetry(down.run)).status, 502);
  assert.equal(down.count(), 4);
});

test("a 503 with the panel's own message and a plain 500 are not waited out", async () => {
  let n = 0;
  const busy = async () => { n++; return new Response(JSON.stringify({ message: "Updates are running." }), { status: 503 }); };
  assert.equal((await readWithRetry(busy)).status, 503);
  assert.equal(n, 1);
});
