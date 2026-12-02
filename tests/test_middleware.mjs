import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../functions/_middleware.js";

test("301 redirects HTML pages on integrity.subnet.zp.ua and www.integrityharness.dev preserving path & query", async () => {
  let nextCalled = false;
  const res = await onRequest({
    request: new Request("https://integrity.subnet.zp.ua/activate.html?utm_source=linkedin&ref=old", {
      method: "GET",
    }),
    next: async () => {
      nextCalled = true;
      return new Response("ok");
    },
  });
  assert.equal(nextCalled, false);
  assert.equal(res.status, 301);
  assert.equal(
    res.headers.get("location"),
    "https://integrityharness.dev/activate.html?utm_source=linkedin&ref=old"
  );

  const wwwRes = await onRequest({
    request: new Request("https://www.integrityharness.dev/", { method: "HEAD" }),
    next: async () => new Response("ok"),
  });
  assert.equal(wwwRes.status, 301);
  assert.equal(wwwRes.headers.get("location"), "https://integrityharness.dev/");
});

test("Passes through /api/* on integrity.subnet.zp.ua without redirect (Creem webhook & CLI safe)", async () => {
  for (const [url, method] of [
    ["https://integrity.subnet.zp.ua/api/v1/health", "GET"],
    ["https://integrity.subnet.zp.ua/api/creem-webhook", "POST"],
    ["https://integrity.subnet.zp.ua/api/v1/killswitch/state", "GET"],
  ]) {
    let nextCalled = false;
    const res = await onRequest({
      request: new Request(url, { method }),
      next: async () => {
        nextCalled = true;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });
    assert.equal(nextCalled, true, `expected next() for ${method} ${url}`);
    assert.equal(res.status, 200);
  }
});

test("Passes through canonical integrityharness.dev without redirect loop", async () => {
  let nextCalled = false;
  const res = await onRequest({
    request: new Request("https://integrityharness.dev/", { method: "GET" }),
    next: async () => {
      nextCalled = true;
      return new Response("canonical", { status: 200 });
    },
  });
  assert.equal(nextCalled, true);
  assert.equal(res.status, 200);
});

test("301 redirects /pricing and /pricing/ to canonical /#pricing anchor", async () => {
  for (const path of ["/pricing", "/pricing/"]) {
    let nextCalled = false;
    const res = await onRequest({
      request: new Request(`https://integrityharness.dev${path}`, { method: "GET" }),
      next: async () => {
        nextCalled = true;
        return new Response("404", { status: 404 });
      },
    });
    assert.equal(nextCalled, false);
    assert.equal(res.status, 301);
    assert.equal(res.headers.get("location"), "https://integrityharness.dev/#pricing");
  }
});
