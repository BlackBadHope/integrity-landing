import assert from "node:assert/strict";
import test from "node:test";

import { hmacSha256Hex } from "../functions/_lib/control_plane.js";
import { onRequestPost as creemWebhook } from "../functions/api/creem-webhook.js";
import {
  onRequestGet as alertsGet,
  onRequestPost as alertsPost,
} from "../functions/api/v1/alerts/config.js";
import { onRequestGet as dashboardOverview } from "../functions/api/v1/dashboard/overview.js";
import { onRequestGet as healthGet } from "../functions/api/v1/health.js";
import { onRequestPost as hostHeartbeat } from "../functions/api/v1/hosts/heartbeat.js";
import {
  onRequestDelete as keysDelete,
  onRequestGet as keysGet,
  onRequestPost as keysPost,
} from "../functions/api/v1/keys/manage.js";
import {
  onRequestGet as ksGet,
  onRequestPost as ksPost,
} from "../functions/api/v1/killswitch/state.js";
import { onRequestPost as licenseClaim } from "../functions/api/v1/license/claim.js";
import {
  onRequestGet as witnessGet,
  onRequestPost as witnessPost,
} from "../functions/api/v1/witness/notarize.js";
import { onRequestPost as waitlistPost } from "../functions/api/waitlist.js";

class MemoryKV {
  constructor() {
    this.map = new Map();
  }
  async put(key, value) {
    this.map.set(key, String(value));
  }
  async get(key, opts = {}) {
    if (!this.map.has(key)) return null;
    const raw = this.map.get(key);
    return opts && opts.type === "json" ? JSON.parse(raw) : raw;
  }
}

function makeEnv() {
  return {
    WAITLIST_KV: new MemoryKV(),
    LICENSES_KV: new MemoryKV(),
    WITNESS_KV: new MemoryKV(),
    KILLSWITCH_KV: new MemoryKV(),
    CREEM_WEBHOOK_SECRET: "whsec_test_secret_123",
    WITNESS_SIGNING_SECRET: "witness_sign_secret_456",
    OWNER_ADMIN_SECRET: "owner_admin_secret_789",
  };
}

async function issueActiveLicense(env, orderId = "ord_001", email = "CTO@Example.com", extraObj = {}) {
  const rawBody = JSON.stringify({
    eventType: "checkout.completed",
    object: {
      order_id: orderId,
      product_id: "prod_team_49",
      customer: { email },
      ...extraObj,
    },
  });
  const sig = await hmacSha256Hex(rawBody, env.CREEM_WEBHOOK_SECRET);
  const req = new Request("https://example.pages.dev/api/creem-webhook", {
    method: "POST",
    headers: { "content-type": "application/json", "creem-signature": sig },
    body: rawBody,
  });
  const res = await creemWebhook({ request: req, env });
  assert.equal(res.status, 200);
  const stored = await env.LICENSES_KV.get(`lic:${orderId}`, { type: "json" });
  assert.ok(stored && stored.license_key);
  return stored.license_key;
}

test("GET /api/v1/health reports active bindings and endpoints including license claim", async () => {
  const env = makeEnv();
  const res = await healthGet({ request: new Request("https://example.pages.dev/api/v1/health"), env });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.ok(data.endpoints.includes("POST /api/v1/license/claim"));
  assert.equal(data.bindings.waitlist_kv, true);
  assert.equal(data.bindings.licenses_kv, true);
  assert.equal(data.bindings.witness_kv, true);
  assert.equal(data.bindings.killswitch_kv, true);
  assert.equal(data.bindings.witness_signing_configured, true);
  assert.equal(data.bindings.owner_admin_configured, true);
  assert.equal(data.bindings.creem_webhook_configured, true);
});

test("POST /api/waitlist persists valid lead and traps honeypot bots", async () => {
  const env = makeEnv();
  const req = new Request("https://example.pages.dev/api/waitlist", {
    method: "POST",
    headers: { "content-type": "application/json", "CF-IPCountry": "US" },
    body: JSON.stringify({ email: "Dev@Example.com", plan: "team-49", pain: "quota", agents: ["claude-code"] }),
  });
  const res = await waitlistPost({ request: req, env });
  assert.equal(res.status, 200);
  assert.equal(env.WAITLIST_KV.map.size, 1);

  // Honeypot returns 200 without storing anything.
  const botReq = new Request("https://example.pages.dev/api/waitlist", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "bot@spam.tld", website_hp: "http://spam.tld" }),
  });
  const botRes = await waitlistPost({ request: botReq, env });
  assert.equal(botRes.status, 200);
  assert.equal(env.WAITLIST_KV.map.size, 1);
});

test("POST /api/creem-webhook prefers native license key, normalizes email, and is idempotent on retry", async () => {
  const env = makeEnv();

  // Native Creem license key preferred when provided
  const nativeKey = await issueActiveLicense(env, "ord_native", "  User@Corp.IO ", {
    license: { key: "CREEM-NATIVE-9999" },
  });
  assert.equal(nativeKey, "CREEM-NATIVE-9999");
  const storedNative = await env.LICENSES_KV.get("lic:ord_native", { type: "json" });
  assert.equal(storedNative.email, "user@corp.io");
  assert.equal(storedNative.status, "active");

  // Generated IH-... key preserved across duplicate checkout.completed webhook retry
  const firstKey = await issueActiveLicense(env, "ord_idem", "Dev@Corp.IO");
  assert.ok(firstKey.startsWith("IH-"));
  const retryKey = await issueActiveLicense(env, "ord_idem", "dev@corp.io");
  assert.equal(retryKey, firstKey);
});

test("POST /api/v1/license/claim verifies order + normalized email and fails closed on mismatch or revoke", async () => {
  const env = makeEnv();
  const key = await issueActiveLicense(env, "ord_claim_1", "Buyer@Acme.DEV");

  // Missing order -> 403
  const missingRes = await licenseClaim({
    request: new Request("https://example.pages.dev/api/v1/license/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ order_id: "ord_nope", email: "buyer@acme.dev" }),
    }),
    env,
  });
  assert.equal(missingRes.status, 403);

  // Wrong email -> 403
  const mismatchRes = await licenseClaim({
    request: new Request("https://example.pages.dev/api/v1/license/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ order_id: "ord_claim_1", email: "other@acme.dev" }),
    }),
    env,
  });
  assert.equal(mismatchRes.status, 403);

  // Valid claim (case-insensitive email) -> 200 with exact license key
  const okRes = await licenseClaim({
    request: new Request("https://example.pages.dev/api/v1/license/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ order_id: "ord_claim_1", email: "buyer@acme.dev" }),
    }),
    env,
  });
  assert.equal(okRes.status, 200);
  const okData = await okRes.json();
  assert.equal(okData.ok, true);
  assert.equal(okData.license_key, key);
  assert.equal(okData.status, "active");
  assert.equal(okData.order_id, "ord_claim_1");
  assert.equal(okData.product_id, "prod_team_49");

  // After refund revocation -> 403
  const refBody = JSON.stringify({ eventType: "refund.created", object: { order_id: "ord_claim_1" } });
  const refSig = await hmacSha256Hex(refBody, env.CREEM_WEBHOOK_SECRET);
  await creemWebhook({
    request: new Request("https://example.pages.dev/api/creem-webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "creem-signature": refSig },
      body: refBody,
    }),
    env,
  });

  const revokedClaim = await licenseClaim({
    request: new Request("https://example.pages.dev/api/v1/license/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ order_id: "ord_claim_1", email: "buyer@acme.dev" }),
    }),
    env,
  });
  assert.equal(revokedClaim.status, 403);
});

test("POST /api/creem-webhook rejects invalid signature and revokes on refund", async () => {
  const env = makeEnv();
  const badReq = new Request("https://example.pages.dev/api/creem-webhook", {
    method: "POST",
    headers: { "content-type": "application/json", "creem-signature": "deadbeef" },
    body: JSON.stringify({ eventType: "checkout.completed" }),
  });
  const badRes = await creemWebhook({ request: badReq, env });
  assert.equal(badRes.status, 401);

  const key = await issueActiveLicense(env, "ord_rev");
  const refBody = JSON.stringify({ eventType: "refund.created", object: { order_id: "ord_rev" } });
  const refSig = await hmacSha256Hex(refBody, env.CREEM_WEBHOOK_SECRET);
  const refRes = await creemWebhook({
    request: new Request("https://example.pages.dev/api/creem-webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "creem-signature": refSig },
      body: refBody,
    }),
    env,
  });
  assert.equal(refRes.status, 200);

  // Revoked key must fail closed on witness API.
  const wRes = await witnessGet({
    request: new Request("https://example.pages.dev/api/v1/witness/notarize", {
      headers: { authorization: `Bearer ${key}` },
    }),
    env,
  });
  assert.equal(wRes.status, 403);
});

test("Cloud Witness chains SHA-256 receipts, signs via HMAC, and rejects >16KB payloads", async () => {
  const env = makeEnv();
  const key = await issueActiveLicense(env, "ord_wit");

  // Missing bearer -> 401
  const unauth = await witnessGet({ request: new Request("https://example.pages.dev/api/v1/witness/notarize"), env });
  assert.equal(unauth.status, 401);

  // Oversized body (>16KB source code upload attempt) -> 413
  const big = await witnessPost({
    request: new Request("https://example.pages.dev/api/v1/witness/notarize", {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body: "x".repeat(17000),
    }),
    env,
  });
  assert.equal(big.status, 413);

  // Notarize seq 1
  const r1 = await witnessPost({
    request: new Request("https://example.pages.dev/api/v1/witness/notarize", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        host_id: "dev-mac-1",
        agent_id: "claude-code",
        turn_id: "turn-001",
        event_sha256: "a".repeat(64),
        coverage_debt: 0,
        tool_count: 4,
        tokens_total: 12500,
      }),
    }),
    env,
  });
  assert.equal(r1.status, 201);
  const d1 = await r1.json();
  assert.equal(d1.receipt.seq, 1);
  assert.equal(d1.receipt.prev_receipt_sha256, "0".repeat(64));
  assert.equal(d1.receipt.signature.algorithm, "hmac-sha256");

  // Notarize seq 2 chains to seq 1 receipt_sha256
  const r2 = await witnessPost({
    request: new Request("https://example.pages.dev/api/v1/witness/notarize", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        host_id: "dev-mac-1",
        agent_id: "codex-cli",
        turn_id: "turn-002",
        event_sha256: "b".repeat(64),
      }),
    }),
    env,
  });
  assert.equal(r2.status, 201);
  const d2 = await r2.json();
  assert.equal(d2.receipt.seq, 2);
  assert.equal(d2.receipt.prev_receipt_sha256, d1.receipt.receipt_sha256);

  // GET head confirms seq=2
  const headRes = await witnessGet({
    request: new Request("https://example.pages.dev/api/v1/witness/notarize?host_id=dev-mac-1", {
      headers: { authorization: `Bearer ${key}` },
    }),
    env,
  });
  assert.equal(headRes.status, 200);
  const headData = await headRes.json();
  assert.equal(headData.head.seq, 2);
  assert.equal(headData.head.receipt_sha256, d2.receipt.receipt_sha256);
});

test("Central Fleet Killswitch is tighten-only for agent tokens and owner-only for restore", async () => {
  const env = makeEnv();
  const key = await issueActiveLicense(env, "ord_ks");

  // Tighten: agent triggers panic + off claude + scope-off deploy
  const pRes = await ksPost({
    request: new Request("https://example.pages.dev/api/v1/killswitch/state", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ action: "panic", reason: "runaway deploy loop", actor: "claude-watcher" }),
    }),
    env,
  });
  assert.equal(pRes.status, 200);
  assert.equal((await pRes.json()).state.master_panic, true);

  await ksPost({
    request: new Request("https://example.pages.dev/api/v1/killswitch/state", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ action: "off", target: "claude" }),
    }),
    env,
  });
  await ksPost({
    request: new Request("https://example.pages.dev/api/v1/killswitch/state", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ action: "scope-off", target: "deploy" }),
    }),
    env,
  });

  // Restore WITHOUT owner admin token -> REFUSED (403)
  const denied = await ksPost({
    request: new Request("https://example.pages.dev/api/v1/killswitch/state", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ action: "resume" }),
    }),
    env,
  });
  assert.equal(denied.status, 403);

  // Restore WITH valid X-Owner-Admin-Token -> 200
  const okResume = await ksPost({
    request: new Request("https://example.pages.dev/api/v1/killswitch/state", {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "x-owner-admin-token": env.OWNER_ADMIN_SECRET,
        "content-type": "application/json",
      },
      body: JSON.stringify({ action: "resume", actor: "owner-web" }),
    }),
    env,
  });
  assert.equal(okResume.status, 200);
  const stateAfter = (await okResume.json()).state;
  assert.equal(stateAfter.master_panic, false);
  assert.deepEqual(stateAfter.disabled_vendors, ["claude"]);
  assert.deepEqual(stateAfter.disabled_scopes, ["deploy"]);

  // GET confirms persisted fleet state
  const gRes = await ksGet({
    request: new Request("https://example.pages.dev/api/v1/killswitch/state", {
      headers: { authorization: `Bearer ${key}` },
    }),
    env,
  });
  assert.equal(gRes.status, 200);
  assert.equal((await gRes.json()).state.version, 4);
});

test("Cloud Dashboard v1.2: per-tenant IHO owner token, scoped IHA team keys, host limits, Telegram/Slack alerts & overview", async () => {
  const alertCalls = [];
  const env = {
    ...makeEnv(),
    __fetch: async (url, init) => {
      alertCalls.push({ url: String(url), body: JSON.parse(init.body) });
      return { ok: true, status: 200 };
    },
  };

  // 1. Issue Pro license (3 hosts max) via Creem webhook & claim IH-... + IHO-...
  const masterKey = await issueActiveLicense(env, "ord_dash_1", "lead@acme.dev", {
    product_id: "prod_5bmtq9jfGJRYYdafSPO0N3",
    plan: "Pro Solo",
  });
  const claimRes = await licenseClaim({
    request: new Request("https://example.pages.dev/api/v1/license/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ order_id: "ord_dash_1", email: "lead@acme.dev" }),
    }),
    env,
  });
  assert.equal(claimRes.status, 200);
  const claim = await claimRes.json();
  assert.equal(claim.license_key, masterKey);
  assert.ok(claim.owner_token && claim.owner_token.startsWith("IHO-"));
  assert.equal(claim.limits.max_hosts, 3);
  const ownerToken = claim.owner_token;

  // 2. Configure Telegram + Slack alerts (SSRF localhost rejected, valid HTTPS accepted)
  const ssrfRes = await alertsPost({
    request: new Request("https://example.pages.dev/api/v1/alerts/config", {
      method: "POST",
      headers: {
        authorization: `Bearer ${masterKey}`,
        "x-owner-admin-token": ownerToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({ slack_webhook_url: "https://127.0.0.1/hook" }),
    }),
    env,
  });
  assert.equal(ssrfRes.status, 400);

  const alSave = await alertsPost({
    request: new Request("https://example.pages.dev/api/v1/alerts/config", {
      method: "POST",
      headers: {
        authorization: `Bearer ${masterKey}`,
        "x-owner-admin-token": ownerToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        telegram_bot_token: "123456789:AAH_test_bot_token_1234567890",
        telegram_chat_id: "-100123456789",
        slack_webhook_url: "https://hooks.slack.com/services/T00/B00/XXXX",
        events: ["panic", "resume", "block"],
      }),
    }),
    env,
  });
  assert.equal(alSave.status, 200);
  const alGet = await alertsGet({
    request: new Request("https://example.pages.dev/api/v1/alerts/config", {
      headers: { authorization: `Bearer ${masterKey}` },
    }),
    env,
  });
  const alData = await alGet.json();
  assert.equal(alData.alerts.telegram_configured, true);
  assert.equal(alData.alerts.slack_configured, true);
  assert.equal(alData.alerts.slack_host, "hooks.slack.com");
  assert.equal(JSON.stringify(alData).includes("AAH_test_bot_token"), false);
  assert.equal(JSON.stringify(alData).includes("/services/T00/"), false);

  // 3. Issue scoped agent sub-key IHA-... (denied without owner token, allowed with IHO-...)
  const noOwnKey = await keysPost({
    request: new Request("https://example.pages.dev/api/v1/keys/manage", {
      method: "POST",
      headers: { authorization: `Bearer ${masterKey}`, "content-type": "application/json" },
      body: JSON.stringify({ label: "ci-01", host_id: "ci-01" }),
    }),
    env,
  });
  assert.equal(noOwnKey.status, 403);

  const mkKey = await keysPost({
    request: new Request("https://example.pages.dev/api/v1/keys/manage", {
      method: "POST",
      headers: {
        authorization: `Bearer ${masterKey}`,
        "x-owner-admin-token": ownerToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({ label: "ci-01", host_id: "ci-01" }),
    }),
    env,
  });
  assert.equal(mkKey.status, 201);
  const subkeyInfo = await mkKey.json();
  assert.ok(subkeyInfo.agent_key.startsWith("IHA-"));
  const agentKey = subkeyInfo.agent_key;

  // 4. Scoped agent sub-key can send heartbeat, report block (fires alerts!), and panic,
  //    but CANNOT resume even if it somehow tries with tenant owner token!
  const hb1 = await hostHeartbeat({
    request: new Request("https://example.pages.dev/api/v1/hosts/heartbeat", {
      method: "POST",
      headers: { authorization: `Bearer ${agentKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        host_id: "ci-01",
        event_type: "block",
        os: "Ubuntu 24.04",
        agents: ["claude"],
        actor: "claude",
        action: "deploy",
        reason: "Blocked prod deploy",
      }),
    }),
    env,
  });
  assert.equal(hb1.status, 200);
  assert.equal(alertCalls.length, 2); // Telegram + Slack for block!

  // Pro plan 3-host cap: register 2nd and 3rd host -> OK; 4th distinct host -> 403
  for (const h of ["dev-02", "dev-03"]) {
    const r = await hostHeartbeat({
      request: new Request("https://example.pages.dev/api/v1/hosts/heartbeat", {
        method: "POST",
        headers: { authorization: `Bearer ${masterKey}`, "content-type": "application/json" },
        body: JSON.stringify({ host_id: h, os: "Windows 11", agents: ["antigravity"] }),
      }),
      env,
    });
    assert.equal(r.status, 200);
  }
  const hb4 = await hostHeartbeat({
    request: new Request("https://example.pages.dev/api/v1/hosts/heartbeat", {
      method: "POST",
      headers: { authorization: `Bearer ${masterKey}`, "content-type": "application/json" },
      body: JSON.stringify({ host_id: "extra-04", os: "macOS", agents: ["codex"] }),
    }),
    env,
  });
  assert.equal(hb4.status, 403);

  // Agent triggers panic -> 200 + fires Telegram & Slack alerts
  const pRes = await ksPost({
    request: new Request("https://example.pages.dev/api/v1/killswitch/state", {
      method: "POST",
      headers: { authorization: `Bearer ${agentKey}`, "content-type": "application/json" },
      body: JSON.stringify({ action: "panic", reason: "runaway loop" }),
    }),
    env,
  });
  assert.equal(pRes.status, 200);
  assert.equal(alertCalls.length, 4);

  // Scoped agent sub-key CANNOT resume even with tenant IHO-... token -> 403!
  const agentResume = await ksPost({
    request: new Request("https://example.pages.dev/api/v1/killswitch/state", {
      method: "POST",
      headers: {
        authorization: `Bearer ${agentKey}`,
        "x-owner-admin-token": ownerToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({ action: "resume" }),
    }),
    env,
  });
  assert.equal(agentResume.status, 403);

  // Master license + tenant IHO-... owner token CAN resume -> 200 + fires alerts!
  const ownerResume = await ksPost({
    request: new Request("https://example.pages.dev/api/v1/killswitch/state", {
      method: "POST",
      headers: {
        authorization: `Bearer ${masterKey}`,
        "x-owner-admin-token": ownerToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({ action: "resume", reason: "Verified safe by Team Lead" }),
    }),
    env,
  });
  assert.equal(ownerResume.status, 200);
  assert.equal(alertCalls.length, 6);

  // 5. Dashboard overview returns full aggregated snapshot with zero secret leaks
  const ovRes = await dashboardOverview({
    request: new Request("https://example.pages.dev/api/v1/dashboard/overview", {
      headers: { authorization: `Bearer ${masterKey}`, "x-owner-admin-token": ownerToken },
    }),
    env,
  });
  assert.equal(ovRes.status, 200);
  const ov = await ovRes.json();
  assert.equal(ov.owner_unlocked, true);
  assert.equal(ov.hosts.length, 3);
  assert.equal(ov.subkeys.length, 1);
  assert.ok(ov.audit_logs.length >= 4);
  assert.equal(JSON.stringify(ov).includes("AAH_test_bot_token"), false);

  // 6. Revoke scoped agent sub-key -> immediately rejected on next request (403)
  const delRes = await keysDelete({
    request: new Request(`https://example.pages.dev/api/v1/keys/manage?subkey_id=${subkeyInfo.subkey_id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${masterKey}`, "x-owner-admin-token": ownerToken },
    }),
    env,
  });
  assert.equal(delRes.status, 200);

  const revokedAgentTry = await keysGet({
    request: new Request("https://example.pages.dev/api/v1/keys/manage", {
      headers: { authorization: `Bearer ${agentKey}` },
    }),
    env,
  });
  assert.equal(revokedAgentTry.status, 403);
});
