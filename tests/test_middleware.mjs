import test from "node:test";
import assert from "node:assert/strict";
import { onRequest } from "../functions/_middleware.js";

test("301 redirects HTML pages on www.integrityharness.dev and env EXTRA_REDIRECT_HOSTS preserving path & query", async () => {
  let nextCalled = false;
  const res = await onRequest({
    request: new Request("https://www.integrityharness.dev/activate.html?utm_source=linkedin&ref=old", {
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

  const aliasRes = await onRequest({
    request: new Request("https://alias.integrityharness.dev/", { method: "HEAD" }),
    env: { EXTRA_REDIRECT_HOSTS: "alias.integrityharness.dev" },
    next: async () => new Response("ok"),
  });
  assert.equal(aliasRes.status, 301);
  assert.equal(aliasRes.headers.get("location"), "https://integrityharness.dev/");
});

test("Passes through /api/* on www.integrityharness.dev without redirect (Creem webhook & CLI safe)", async () => {
  for (const [url, method] of [
    ["https://www.integrityharness.dev/api/v1/health", "GET"],
    ["https://www.integrityharness.dev/api/creem-webhook", "POST"],
    ["https://www.integrityharness.dev/api/v1/killswitch/state", "GET"],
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

test("301 redirects retired /pricing, /activate, and /thank-you routes to canonical /#s3-contracts-packages anchor", async () => {
  for (const path of ["/pricing", "/pricing/", "/activate", "/activate/", "/activate.html", "/thank-you", "/thank-you/", "/thank-you.html"]) {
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
    assert.equal(res.headers.get("location"), "https://integrityharness.dev/#s3-contracts-packages");
  }
});
