import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { beforeEach } from "node:test";
import { fileURLToPath } from "node:url";

import {
  hmacSha256Hex,
  resolvePlanLimits,
  sha256Hex,
  validateWebhookUrl,
} from "../functions/_lib/control_plane.js";
import { onRequestPost as creemWebhook } from "../functions/api/creem-webhook.js";
import {
  onRequestGet as alertsGet,
  onRequestPost as alertsPost,
} from "../functions/api/v1/alerts/config.js";
import { onRequestGet as dashboardOverview } from "../functions/api/v1/dashboard/overview.js";
import { onRequestGet as healthGet } from "../functions/api/v1/health.js";
import {
  onRequestDelete as hostDelete,
  onRequestPost as hostHeartbeat,
} from "../functions/api/v1/hosts/heartbeat.js";
import {
  onRequestDelete as keysDelete,
  onRequestGet as keysGet,
  onRequestPost as keysPost,
} from "../functions/api/v1/keys/manage.js";
import {
  onRequestGet as ksGet,
  onRequestPost as ksPost,
} from "../functions/api/v1/killswitch/state.js";
import {
  onRequestPost as licenseClaim,
  resetClaimRateLimitState,
} from "../functions/api/v1/license/claim.js";
import {
  onRequestGet as witnessGet,
  onRequestPost as witnessPost,
} from "../functions/api/v1/witness/notarize.js";
import {
  onRequestPost as waitlistPost,
  resetWaitlistRateLimitState,
} from "../functions/api/waitlist.js";
import { onRequest as v2ApiProxy } from "../functions/api/v2/[[path]].js";
import { onRequestGet as v2JwksProxy } from "../functions/.well-known/jwks.json.js";
import { onRequest as middlewareRedirect } from "../functions/_middleware.js";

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

beforeEach(() => {
  resetClaimRateLimitState();
  resetWaitlistRateLimitState();
});

test("GET /api/v1/health hides bindings publicly and reports them with owner admin token", async () => {
  const env = makeEnv();
  const pubRes = await healthGet({ request: new Request("https://example.pages.dev/api/v1/health"), env });
  assert.equal(pubRes.status, 200);
  const pubData = await pubRes.json();
  assert.equal(pubData.ok, true);
  assert.equal(pubData.version, "1.3.0");
  assert.ok(pubData.endpoints.includes("POST /api/v1/license/claim"));
  assert.equal(pubData.endpoints.includes("GET /api/v1/bot-radar"), false, "/api/v1/health must not advertise missing bot-radar route");
  assert.equal(pubData.bindings, undefined, "public /api/v1/health must not expose backend bindings");

  const authRes = await healthGet({
    request: new Request("https://example.pages.dev/api/v1/health", {
      headers: { "X-Owner-Token": env.OWNER_ADMIN_SECRET },
    }),
    env,
  });
  assert.equal(authRes.status, 200);
  const data = await authRes.json();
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
    body: JSON.stringify({ email: "bot@example.org", website_hp: "http://example.org" }),
  });
  const botRes = await waitlistPost({ request: botReq, env });
  assert.equal(botRes.status, 200);
  assert.equal(env.WAITLIST_KV.map.size, 1);
});

test("POST /api/creem-webhook prefers native license key, normalizes email, and is idempotent on retry", async () => {
  const env = makeEnv();

  // Native Creem license key preferred when provided
  const nativeKey = await issueActiveLicense(env, "ord_native", "  User@Example.ORG ", {
    license: { key: "CREEM-NATIVE-9999" },
  });
  assert.equal(nativeKey, "CREEM-NATIVE-9999");
  const storedNative = await env.LICENSES_KV.get("lic:ord_native", { type: "json" });
  assert.equal(storedNative.email, "user@example.org");
  assert.equal(storedNative.status, "active");

  // Generated IH-... key preserved across duplicate checkout.completed webhook retry
  const firstKey = await issueActiveLicense(env, "ord_idem", "Dev@Example.ORG");
  assert.ok(firstKey.startsWith("IH-"));
  const retryKey = await issueActiveLicense(env, "ord_idem", "dev@example.org");
  assert.equal(retryKey, firstKey);
});

test("POST /api/v1/license/claim verifies order + normalized email and fails closed on mismatch or revoke", async () => {
  const env = makeEnv();
  const key = await issueActiveLicense(env, "ord_claim_1", "Buyer@Example.COM");

  // Missing order -> 403
  const missingRes = await licenseClaim({
    request: new Request("https://example.pages.dev/api/v1/license/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ order_id: "ord_nope", email: "buyer@example.com" }),
    }),
    env,
  });
  assert.equal(missingRes.status, 403);

  // Wrong email -> 403
  const mismatchRes = await licenseClaim({
    request: new Request("https://example.pages.dev/api/v1/license/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ order_id: "ord_claim_1", email: "other@example.com" }),
    }),
    env,
  });
  assert.equal(mismatchRes.status, 403);

  // Valid claim (case-insensitive email) -> 200 with exact license key
  const okRes = await licenseClaim({
    request: new Request("https://example.pages.dev/api/v1/license/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ order_id: "ord_claim_1", email: "buyer@example.com" }),
    }),
    env,
  });
  assert.equal(okRes.status, 200);
  const okData = await okRes.json();
  assert.equal(okData.ok, true);
  assert.equal(okData.license_key, key);
  assert.equal(okData.status, "active");
  assert.equal(okData.order_id, "ord_claim_1");
  assert.equal(okData.dashboard_url, "/activate#quickstart");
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
      body: JSON.stringify({ order_id: "ord_claim_1", email: "buyer@example.com" }),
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
  const masterKey = await issueActiveLicense(env, "ord_dash_1", "lead@example.com", {
    product_id: "prod_5bmtq9jfGJRYYdafSPO0N3",
    plan: "Pro Solo",
  });
  const claimRes = await licenseClaim({
    request: new Request("https://example.pages.dev/api/v1/license/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ order_id: "ord_dash_1", email: "lead@example.com" }),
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

test("[P0-1] IHA- agent key cannot read order_id/email, owner_token burns after 1st claim, no status oracle, no plaintext key in key:<hash>", async () => {
  const env = makeEnv();
  const masterKey = await issueActiveLicense(env, "ord_p01_9876", "Lead.Owner@Example.COM", {
    product_id: "prod_4Wxomxb6RNjMzwblxKPkNe",
    plan: "Team",
  });

  // key:<hash> must NEVER store plaintext license_key or owner_token
  const keyHash = await sha256Hex(masterKey);
  const keyRec = await env.LICENSES_KV.get(`key:${keyHash}`, { type: "json" });
  assert.ok(keyRec);
  assert.equal("license_key" in keyRec, false);
  assert.equal("owner_token" in keyRec, false);

  // 1st claim returns owner_token and burns it from KV
  const c1 = await licenseClaim({
    request: new Request("https://example.pages.dev/api/v1/license/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ order_id: "ord_p01_9876", email: "lead.owner@example.com" }),
    }),
    env,
  });
  assert.equal(c1.status, 200);
  const d1 = await c1.json();
  assert.equal(d1.license_key, masterKey);
  assert.ok(d1.owner_token && d1.owner_token.startsWith("IHO-"));
  assert.equal(d1.owner_token_already_claimed, false);
  const ownerToken = d1.owner_token;

  // Verify burned in KV
  const licStored = await env.LICENSES_KV.get("lic:ord_p01_9876", { type: "json" });
  assert.equal("owner_token" in licStored, false);
  assert.ok(licStored.owner_token_claimed_utc);

  // 2nd claim still returns license_key, NEVER re-issues owner_token
  const c2 = await licenseClaim({
    request: new Request("https://example.pages.dev/api/v1/license/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ order_id: "ord_p01_9876", email: "lead.owner@example.com" }),
    }),
    env,
  });
  assert.equal(c2.status, 200);
  const d2 = await c2.json();
  assert.equal(d2.license_key, masterKey);
  assert.equal(d2.owner_token, null);
  assert.equal(d2.owner_token_already_claimed, true);

  // Mint scoped agent key
  const mkKey = await keysPost({
    request: new Request("https://example.pages.dev/api/v1/keys/manage", {
      method: "POST",
      headers: {
        authorization: `Bearer ${masterKey}`,
        "x-owner-admin-token": ownerToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({ label: "ci-box", host_id: "ci-box-1" }),
    }),
    env,
  });
  assert.equal(mkKey.status, 201);
  const { agent_key: agentKey } = await mkKey.json();

  // Overview for primary license: masked email + masked order_ref (...9876), NEVER raw order_id or raw email
  const ovLicRes = await dashboardOverview({
    request: new Request("https://example.pages.dev/api/v1/dashboard/overview", {
      headers: { authorization: `Bearer ${masterKey}` },
    }),
    env,
  });
  const ovLic = await ovLicRes.json();
  assert.equal(ovLic.license.email, "l***@example.com");
  assert.equal(ovLic.license.order_ref, "...9876");
  assert.equal("order_id" in ovLic.license, false);
  assert.equal(JSON.stringify(ovLic).includes("ord_p01_9876"), false);
  assert.equal(JSON.stringify(ovLic).includes("lead.owner@example.com"), false);

  // Overview for scoped agent key: masked email, order_ref OMITTED completely
  const ovAgentRes = await dashboardOverview({
    request: new Request("https://example.pages.dev/api/v1/dashboard/overview", {
      headers: { authorization: `Bearer ${agentKey}` },
    }),
    env,
  });
  const ovAgent = await ovAgentRes.json();
  assert.equal(ovAgent.license.email, "l***@example.com");
  assert.equal("order_ref" in ovAgent.license, false);
  assert.equal("order_id" in ovAgent.license, false);

  // No status oracle: identical 403 error message for missing order, wrong email, and revoked order
  const errMissing = await (
    await licenseClaim({
      request: new Request("https://example.pages.dev/api/v1/license/claim", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ order_id: "ord_missing_xyz", email: "lead.owner@example.com" }),
      }),
      env,
    })
  ).json();
  const errMismatch = await (
    await licenseClaim({
      request: new Request("https://example.pages.dev/api/v1/license/claim", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ order_id: "ord_p01_9876", email: "wrong@example.com" }),
      }),
      env,
    })
  ).json();

  const refBody = JSON.stringify({ eventType: "refund.created", object: { order_id: "ord_p01_9876" } });
  const refSig = await hmacSha256Hex(refBody, env.CREEM_WEBHOOK_SECRET);
  await creemWebhook({
    request: new Request("https://example.pages.dev/api/creem-webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "creem-signature": refSig },
      body: refBody,
    }),
    env,
  });

  const errRevokedRes = await licenseClaim({
    request: new Request("https://example.pages.dev/api/v1/license/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ order_id: "ord_p01_9876", email: "lead.owner@example.com" }),
    }),
    env,
  });
  assert.equal(errRevokedRes.status, 403);
  const errRevoked = await errRevokedRes.json();
  assert.equal(errMissing.error, errMismatch.error);
  assert.equal(errMismatch.error, errRevoked.error);
});

test("[P0-3] Creem sub_id cancel revokes license and replay after refund/cancel never resurrects", async () => {
  const env = makeEnv();

  // Oversized Creem webhook (>32 KB) -> 413
  const hugeRes = await creemWebhook({
    request: new Request("https://example.pages.dev/api/creem-webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "creem-signature": "abc" },
      body: "x".repeat(33 * 1024),
    }),
    env,
  });
  assert.equal(hugeRes.status, 413);

  // 1. checkout.completed with order_id + subscription_id
  const checkoutPayload = JSON.stringify({
    id: "evt_001",
    eventType: "checkout.completed",
    object: {
      order_id: "ord_sub_1",
      subscription_id: "sub_live_999",
      product_id: "prod_5bmtq9jfGJRYYdafSPO0N3",
      customer: { email: "ops@example.com" },
    },
  });
  const checkoutSig = await hmacSha256Hex(checkoutPayload, env.CREEM_WEBHOOK_SECRET);
  const rCheckout = await creemWebhook({
    request: new Request("https://example.pages.dev/api/creem-webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "creem-signature": checkoutSig },
      body: checkoutPayload,
    }),
    env,
  });
  assert.equal(rCheckout.status, 200);
  const lic1 = await env.LICENSES_KV.get("lic:ord_sub_1", { type: "json" });
  const key = lic1.license_key;

  // Claim once to burn owner_token
  const claimRes = await licenseClaim({
    request: new Request("https://example.pages.dev/api/v1/license/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ order_id: "ord_sub_1", email: "ops@example.com" }),
    }),
    env,
  });
  assert.equal(claimRes.status, 200);

  // 2. subscription.active carrying ONLY object.id = "sub_live_999" reuses existing license & keeps owner_token burned
  const activePayload = JSON.stringify({
    id: "evt_002",
    eventType: "subscription.active",
    object: { id: "sub_live_999", product_id: "prod_5bmtq9jfGJRYYdafSPO0N3" },
  });
  const activeSig = await hmacSha256Hex(activePayload, env.CREEM_WEBHOOK_SECRET);
  const rActive = await creemWebhook({
    request: new Request("https://example.pages.dev/api/creem-webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "creem-signature": activeSig },
      body: activePayload,
    }),
    env,
  });
  assert.equal(rActive.status, 200);
  const licAfterActive = await env.LICENSES_KV.get("lic:ord_sub_1", { type: "json" });
  assert.equal(licAfterActive.license_key, key);
  assert.equal("owner_token" in licAfterActive, false);
  assert.equal(await env.LICENSES_KV.get("lic:sub_live_999", { type: "json" }), null);

  // 3. subscription.canceled carrying ONLY object.id = "sub_live_999" (no order_id) revokes the license!
  const cancelPayload = JSON.stringify({
    id: "evt_003",
    eventType: "subscription.canceled",
    object: { id: "sub_live_999" },
  });
  const cancelSig = await hmacSha256Hex(cancelPayload, env.CREEM_WEBHOOK_SECRET);
  const rCancel = await creemWebhook({
    request: new Request("https://example.pages.dev/api/creem-webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "creem-signature": cancelSig },
      body: cancelPayload,
    }),
    env,
  });
  assert.equal(rCancel.status, 200);

  const authAfterCancel = await ksGet({
    request: new Request("https://example.pages.dev/api/v1/killswitch/state", {
      headers: { authorization: `Bearer ${key}` },
    }),
    env,
  });
  assert.equal(authAfterCancel.status, 403);

  // 4. Replay of old signed checkout.completed MUST NOT resurrect!
  const replayRes = await creemWebhook({
    request: new Request("https://example.pages.dev/api/creem-webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "creem-signature": checkoutSig },
      body: checkoutPayload,
    }),
    env,
  });
  assert.equal(replayRes.status, 200);
  assert.equal((await replayRes.json()).ignored, "revoked");

  const authAfterReplay = await ksGet({
    request: new Request("https://example.pages.dev/api/v1/killswitch/state", {
      headers: { authorization: `Bearer ${key}` },
    }),
    env,
  });
  assert.equal(authAfterReplay.status, 403);
});

test("[P0-5] DELETE /api/v1/hosts/heartbeat removes host (owner-only), frees quota slot, and writes audit", async () => {
  const env = makeEnv();
  const masterKey = await issueActiveLicense(env, "ord_host_del", "ops@example.com", {
    product_id: "prod_5bmtq9jfGJRYYdafSPO0N3",
    plan: "Pro Solo",
  });
  const claim = await (
    await licenseClaim({
      request: new Request("https://example.pages.dev/api/v1/license/claim", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ order_id: "ord_host_del", email: "ops@example.com" }),
      }),
      env,
    })
  ).json();
  const ownerToken = claim.owner_token;

  for (const h of ["h1", "h2", "h3"]) {
    const r = await hostHeartbeat({
      request: new Request("https://example.pages.dev/api/v1/hosts/heartbeat", {
        method: "POST",
        headers: { authorization: `Bearer ${masterKey}`, "content-type": "application/json" },
        body: JSON.stringify({ host_id: h, os: "Linux", agents: ["claude"] }),
      }),
      env,
    });
    assert.equal(r.status, 200);
  }

  // Delete without owner token -> 403
  const delNoOwner = await hostDelete({
    request: new Request("https://example.pages.dev/api/v1/hosts/heartbeat?host_id=h1", {
      method: "DELETE",
      headers: { authorization: `Bearer ${masterKey}` },
    }),
    env,
  });
  assert.equal(delNoOwner.status, 403);

  // Delete with owner token -> 200, frees slot for h4
  const delOk = await hostDelete({
    request: new Request("https://example.pages.dev/api/v1/hosts/heartbeat?host_id=h1", {
      method: "DELETE",
      headers: { authorization: `Bearer ${masterKey}`, "x-owner-admin-token": ownerToken },
    }),
    env,
  });
  assert.equal(delOk.status, 200);
  assert.equal((await delOk.json()).host_count, 2);

  const hb4 = await hostHeartbeat({
    request: new Request("https://example.pages.dev/api/v1/hosts/heartbeat", {
      method: "POST",
      headers: { authorization: `Bearer ${masterKey}`, "content-type": "application/json" },
      body: JSON.stringify({ host_id: "h4", os: "Linux", agents: ["codex"] }),
    }),
    env,
  });
  assert.equal(hb4.status, 200);

  // Audit contains host_removed
  const ov = await (
    await dashboardOverview({
      request: new Request("https://example.pages.dev/api/v1/dashboard/overview", {
        headers: { authorization: `Bearer ${masterKey}` },
      }),
      env,
    })
  ).json();
  assert.ok(ov.audit_logs.some((e) => e.type === "host_removed" && e.host_id === "h1"));
});

test("[P1-1] boundHostId and actor enforcement + recordHostActivity merges agents as union", async () => {
  const env = makeEnv();
  const masterKey = await issueActiveLicense(env, "ord_bound", "ops@example.com", {
    product_id: "prod_4Wxomxb6RNjMzwblxKPkNe",
  });
  const claim = await (
    await licenseClaim({
      request: new Request("https://example.pages.dev/api/v1/license/claim", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ order_id: "ord_bound", email: "ops@example.com" }),
      }),
      env,
    })
  ).json();
  const ownerToken = claim.owner_token;

  const mkKey = await keysPost({
    request: new Request("https://example.pages.dev/api/v1/keys/manage", {
      method: "POST",
      headers: {
        authorization: `Bearer ${masterKey}`,
        "x-owner-admin-token": ownerToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({ label: "runner-alpha", host_id: "host-alpha" }),
    }),
    env,
  });
  const { agent_key: agentKey } = await mkKey.json();

  // Mismatched host_id rejected with 403 across heartbeat, witness (GET & POST), and killswitch
  const badHb = await hostHeartbeat({
    request: new Request("https://example.pages.dev/api/v1/hosts/heartbeat", {
      method: "POST",
      headers: { authorization: `Bearer ${agentKey}`, "content-type": "application/json" },
      body: JSON.stringify({ host_id: "host-victim", os: "Linux", agents: ["claude"] }),
    }),
    env,
  });
  assert.equal(badHb.status, 403);

  const badWitPost = await witnessPost({
    request: new Request("https://example.pages.dev/api/v1/witness/notarize", {
      method: "POST",
      headers: { authorization: `Bearer ${agentKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        host_id: "host-victim",
        agent_id: "claude",
        turn_id: "t1",
        event_sha256: "a".repeat(64),
      }),
    }),
    env,
  });
  assert.equal(badWitPost.status, 403);

  const badWitGet = await witnessGet({
    request: new Request("https://example.pages.dev/api/v1/witness/notarize?host_id=host-victim", {
      headers: { authorization: `Bearer ${agentKey}` },
    }),
    env,
  });
  assert.equal(badWitGet.status, 403);

  const badKs = await ksPost({
    request: new Request("https://example.pages.dev/api/v1/killswitch/state", {
      method: "POST",
      headers: { authorization: `Bearer ${agentKey}`, "content-type": "application/json" },
      body: JSON.stringify({ action: "off", target: "claude", host_id: "host-victim", actor: "owner:spoof" }),
    }),
    env,
  });
  assert.equal(badKs.status, 403);

  // Omitted host_id forces auth.boundHostId; actor prefixed with agent:runner-alpha; agents merged as union
  const okHb = await hostHeartbeat({
    request: new Request("https://example.pages.dev/api/v1/hosts/heartbeat", {
      method: "POST",
      headers: { authorization: `Bearer ${agentKey}`, "content-type": "application/json" },
      body: JSON.stringify({ os: "Linux", agents: ["claude", "codex"] }),
    }),
    env,
  });
  assert.equal(okHb.status, 200);
  assert.equal((await okHb.json()).host.host_id, "host-alpha");

  const okWit = await witnessPost({
    request: new Request("https://example.pages.dev/api/v1/witness/notarize", {
      method: "POST",
      headers: { authorization: `Bearer ${agentKey}`, "content-type": "application/json" },
      body: JSON.stringify({ agent_id: "cursor", turn_id: "t2", event_sha256: "b".repeat(64) }),
    }),
    env,
  });
  assert.equal(okWit.status, 201);
  assert.equal((await okWit.json()).receipt.host_id, "host-alpha");

  const okKs = await ksPost({
    request: new Request("https://example.pages.dev/api/v1/killswitch/state", {
      method: "POST",
      headers: { authorization: `Bearer ${agentKey}`, "content-type": "application/json" },
      body: JSON.stringify({ action: "off", target: "grok", actor: "spoofed-owner" }),
    }),
    env,
  });
  assert.equal(okKs.status, 200);
  const ksData = await okKs.json();
  assert.ok(ksData.state.updated_by.startsWith("agent:runner-alpha"));

  const ov = await (
    await dashboardOverview({
      request: new Request("https://example.pages.dev/api/v1/dashboard/overview", {
        headers: { authorization: `Bearer ${masterKey}` },
      }),
      env,
    })
  ).json();
  const alphaHost = ov.hosts.find((h) => h.host_id === "host-alpha");
  assert.deepEqual([...alphaHost.agents].sort(), ["claude", "codex", "cursor"]);
});

test("[P0-7 + P1-4 + P2] ks_panic survives stale ks overwrite, anti-SSRF self-block, exact plan limits, body caps, HSTS + nosniff", async () => {
  const env = makeEnv();
  const key = await issueActiveLicense(env, "ord_panic_kv", "ops@example.com", {
    product_id: "prod_4Wxomxb6RNjMzwblxKPkNe",
  });
  const claim = await (
    await licenseClaim({
      request: new Request("https://example.pages.dev/api/v1/license/claim", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ order_id: "ord_panic_kv", email: "ops@example.com" }),
      }),
      env,
    })
  ).json();
  const ownerToken = claim.owner_token;

  // Trigger panic -> writes ks_panic:<tenantId>
  const pRes = await ksPost({
    request: new Request("https://example.pages.dev/api/v1/killswitch/state", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ action: "panic", reason: "emergency halt" }),
    }),
    env,
  });
  assert.equal(pRes.status, 200);
  // Verify HSTS & X-Content-Type-Options headers on API response
  assert.equal(pRes.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
  assert.equal(pRes.headers.get("x-content-type-options"), "nosniff");

  const { tenant_id: tenantId } = await pRes.json();

  // Simulate stale KV PoP overwriting ks:<tenantId> with master_panic: false
  const staleKs = await env.KILLSWITCH_KV.get(`ks:${tenantId}`, { type: "json" });
  staleKs.master_panic = false;
  await env.KILLSWITCH_KV.put(`ks:${tenantId}`, JSON.stringify(staleKs));

  // Concurrent `off` MUST NOT clear panic — merges ks_panic:<tenantId>
  const offRes = await ksPost({
    request: new Request("https://example.pages.dev/api/v1/killswitch/state", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ action: "off", target: "claude" }),
    }),
    env,
  });
  assert.equal(offRes.status, 200);
  assert.equal((await offRes.json()).state.master_panic, true);

  // GET also sees master_panic: true
  const getRes = await ksGet({
    request: new Request("https://example.pages.dev/api/v1/killswitch/state", {
      headers: { authorization: `Bearer ${key}` },
    }),
    env,
  });
  assert.equal((await getRes.json()).state.master_panic, true);

  // Owner-verified resume clears ks_panic:<tenantId>
  const resRes = await ksPost({
    request: new Request("https://example.pages.dev/api/v1/killswitch/state", {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "x-owner-admin-token": ownerToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({ action: "resume", reason: "all clear" }),
    }),
    env,
  });
  assert.equal(resRes.status, 200);
  assert.equal((await resRes.json()).state.master_panic, false);

  // Anti-SSRF blocks self-referential control plane domains
  assert.equal(validateWebhookUrl("https://integrityharness.dev/api/waitlist").ok, false);
  assert.equal(validateWebhookUrl("https://www.integrityharness.dev/api/waitlist").ok, false);
  assert.equal(validateWebhookUrl("https://integrity-harness.pages.dev/api/waitlist").ok, false);

  // Exact plan limits (no substring "49"/"149" traps)
  assert.equal(resolvePlanLimits("prod_abc49xyz", "").tier, "pro");
  assert.equal(resolvePlanLimits("prod_abc149xyz", "").tier, "pro");
  assert.equal(resolvePlanLimits("prod_steam_user", "steam").tier, "pro");
  assert.equal(resolvePlanLimits("prod_4Wxomxb6RNjMzwblxKPkNe", "").tier, "team");
  assert.equal(resolvePlanLimits("prod_22iLsWuuHUdHmTNwYABzs5", "").tier, "enterprise");
  assert.equal(resolvePlanLimits("", "Team Plan").tier, "team");
  assert.equal(resolvePlanLimits("", "Enterprise Plan").tier, "enterprise");

  // Body size caps (>16 KB -> 413)
  const bigBody = JSON.stringify({ pad: "a".repeat(17 * 1024) });
  const bigWl = await waitlistPost({
    request: new Request("https://example.pages.dev/api/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: bigBody,
    }),
    env,
  });
  assert.equal(bigWl.status, 413);
  assert.equal(bigWl.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");

  const bigKs = await ksPost({
    request: new Request("https://example.pages.dev/api/v1/killswitch/state", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: bigBody,
    }),
    env,
  });
  assert.equal(bigKs.status, 413);

  // Verify _headers file includes HSTS & nosniff
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const headersFile = fs.readFileSync(path.resolve(__dirname, "..", "_headers"), "utf-8");
  assert.match(headersFile, /Strict-Transport-Security:\s*max-age=31536000;\s*includeSubDomains/i);
  assert.match(headersFile, /X-Content-Type-Options:\s*nosniff/i);
});

test("[BUG 7] Creem webhook rejects missing IDs/null object with 400 and mints ZERO keys", async () => {
  const env = makeEnv();
  const badPayloads = [
    { eventType: "checkout.completed", object: null },
    { eventType: "checkout.completed" },
    { eventType: "checkout.completed", object: {} },
    { eventType: "subscription.active", object: { id: "weird_id_123", customer: { email: "x@example.com" } } },
    { eventType: "refund.created", object: {} },
  ];

  for (const payload of badPayloads) {
    const rawBody = JSON.stringify(payload);
    const sig = await hmacSha256Hex(rawBody, env.CREEM_WEBHOOK_SECRET);
    const res = await creemWebhook({
      request: new Request("https://example.pages.dev/api/creem-webhook", {
        method: "POST",
        headers: { "content-type": "application/json", "creem-signature": sig },
        body: rawBody,
      }),
      env,
    });
    assert.equal(res.status, 400, `Expected 400 for ${rawBody}`);
    const data = await res.json();
    assert.equal(data.ok, false);
    assert.equal(data.error, "Missing order_id and subscription_id");
  }

  // Zero KV entries and zero `lic:unknown` minted!
  assert.equal(env.LICENSES_KV.map.size, 0);
  assert.equal(await env.LICENSES_KV.get("lic:unknown", { type: "json" }), null);
});

test("[BUG 7] Out-of-order subscription.active BEFORE checkout.completed reuses key and cancel revokes 100% (0 zombie keys)", async () => {
  const env = makeEnv();

  // 1. Out-of-order: subscription.active arrives FIRST with only sub_id
  const subActiveBody = JSON.stringify({
    id: "evt_ooo_1",
    eventType: "subscription.active",
    object: {
      id: "sub_ooo_777",
      product_id: "prod_5bmtq9jfGJRYYdafSPO0N3",
      customer: { email: "ooo@example.com" },
    },
  });
  const subActiveSig = await hmacSha256Hex(subActiveBody, env.CREEM_WEBHOOK_SECRET);
  const r1 = await creemWebhook({
    request: new Request("https://example.pages.dev/api/creem-webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "creem-signature": subActiveSig },
      body: subActiveBody,
    }),
    env,
  });
  assert.equal(r1.status, 200);
  const licFromSub = await env.LICENSES_KV.get("lic:sub_ooo_777", { type: "json" });
  assert.ok(licFromSub && licFromSub.license_key);
  const firstKey = licFromSub.license_key;
  const firstKeyHash = licFromSub.key_hash;
  const firstOwnerHash = licFromSub.owner_token_hash;

  // 2. checkout.completed arrives SECOND with BOTH order_id + subscription_id
  const checkoutBody = JSON.stringify({
    id: "evt_ooo_2",
    eventType: "checkout.completed",
    object: {
      order_id: "ord_ooo_888",
      subscription_id: "sub_ooo_777",
      product_id: "prod_5bmtq9jfGJRYYdafSPO0N3",
      customer: { email: "ooo@example.com" },
    },
  });
  const checkoutSig = await hmacSha256Hex(checkoutBody, env.CREEM_WEBHOOK_SECRET);
  const r2 = await creemWebhook({
    request: new Request("https://example.pages.dev/api/creem-webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "creem-signature": checkoutSig },
      body: checkoutBody,
    }),
    env,
  });
  assert.equal(r2.status, 200);

  // Must REUSE exact license_key + key_hash + owner_token_hash (no second zombie key minted!)
  const licFromOrd = await env.LICENSES_KV.get("lic:ord_ooo_888", { type: "json" });
  assert.ok(licFromOrd);
  assert.equal(licFromOrd.license_key, firstKey);
  assert.equal(licFromOrd.key_hash, firstKeyHash);
  assert.equal(licFromOrd.owner_token_hash, firstOwnerHash);

  // Confirm sub_keys:<subId> tracked the key_hash and only 1 `key:*` entry exists
  const subKeys = await env.LICENSES_KV.get("sub_keys:sub_ooo_777", { type: "json" });
  assert.deepEqual(subKeys, [firstKeyHash]);
  const keyEntries = [...env.LICENSES_KV.map.keys()].filter((k) => k.startsWith("key:"));
  assert.equal(keyEntries.length, 1);

  // Claim via order_id works and returns the exact reused key
  const claimRes = await licenseClaim({
    request: new Request("https://example.pages.dev/api/v1/license/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ order_id: "ord_ooo_888", email: "ooo@example.com" }),
    }),
    env,
  });
  assert.equal(claimRes.status, 200);
  assert.equal((await claimRes.json()).license_key, firstKey);

  // 3. Even if an additional key_hash were ever associated in sub_keys (e.g. native key override),
  //    subscription.canceled MUST revoke 100% of key_hashes in sub_keys:<subId> + lic:<ord> + sub:<subId>!
  const extraNativeBody = JSON.stringify({
    id: "evt_ooo_2b",
    eventType: "checkout.completed",
    object: {
      order_id: "ord_ooo_888",
      subscription_id: "sub_ooo_777",
      product_id: "prod_5bmtq9jfGJRYYdafSPO0N3",
      license: { key: "CREEM-NATIVE-OOO-2" },
      customer: { email: "ooo@example.com" },
    },
  });
  const extraNativeSig = await hmacSha256Hex(extraNativeBody, env.CREEM_WEBHOOK_SECRET);
  const r2b = await creemWebhook({
    request: new Request("https://example.pages.dev/api/creem-webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "creem-signature": extraNativeSig },
      body: extraNativeBody,
    }),
    env,
  });
  assert.equal(r2b.status, 200);
  const subKeysAfterNative = await env.LICENSES_KV.get("sub_keys:sub_ooo_777", { type: "json" });
  assert.equal(subKeysAfterNative.length, 2);

  // 4. subscription.canceled revokes EVERY issued key (0 zombie keys!)
  const cancelBody = JSON.stringify({
    id: "evt_ooo_3",
    eventType: "subscription.canceled",
    object: { id: "sub_ooo_777" },
  });
  const cancelSig = await hmacSha256Hex(cancelBody, env.CREEM_WEBHOOK_SECRET);
  const r3 = await creemWebhook({
    request: new Request("https://example.pages.dev/api/creem-webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "creem-signature": cancelSig },
      body: cancelBody,
    }),
    env,
  });
  assert.equal(r3.status, 200);

  for (const issuedKey of [firstKey, "CREEM-NATIVE-OOO-2"]) {
    const authRes = await ksGet({
      request: new Request("https://example.pages.dev/api/v1/killswitch/state", {
        headers: { authorization: `Bearer ${issuedKey}` },
      }),
      env,
    });
    assert.equal(authRes.status, 403, `Zombie key survived cancellation: ${issuedKey}`);
  }
  const licOrdRev = await env.LICENSES_KV.get("lic:ord_ooo_888", { type: "json" });
  const licSubRev = await env.LICENSES_KV.get("lic:sub_ooo_777", { type: "json" });
  const subRev = await env.LICENSES_KV.get("sub:sub_ooo_777", { type: "json" });
  assert.equal(licOrdRev.status, "revoked");
  assert.equal(licSubRev.status, "revoked");
  assert.equal(subRev.status, "revoked");
});

test("[STRANGLER v2] Creem webhook syncs plan provisioning and suspension to Platform 2.0 V2_CONTROL_PLANE binding", async () => {
  const captured = [];
  const env = {
    ...makeEnv(),
    V2_BILLING_BRIDGE_SECRET: "bridge_secret_test_1234567890",
    V2_CONTROL_PLANE: {
      async fetch(req) {
        const body = await req.json();
        captured.push({
          url: req.url,
          tenant: req.headers.get("X-Integrity-Tenant"),
          secret: req.headers.get("X-Billing-Bridge-Secret"),
          body,
        });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    },
  };

  // 1. checkout.completed (Team plan -> max_hosts=15)
  const buyBody = JSON.stringify({
    id: "evt_strangler_1",
    eventType: "checkout.completed",
    object: {
      order_id: "ord_v2_bridge_1",
      subscription_id: "sub_v2_bridge_1",
      product_id: "prod_4Wxomxb6RNjMzwblxKPkNe",
      customer: { email: "ciso@example.org" },
    },
  });
  const buySig = await hmacSha256Hex(buyBody, env.CREEM_WEBHOOK_SECRET);
  const rBuy = await creemWebhook({
    request: new Request("https://integrityharness.dev/api/creem-webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "creem-signature": buySig },
      body: buyBody,
    }),
    env,
  });
  assert.equal(rBuy.status, 200);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].tenant, "tenant-sub_v2_bridge_1");
  assert.equal(captured[0].secret, "bridge_secret_test_1234567890");
  assert.equal(captured[0].body.plan_tier, "team");
  assert.equal(captured[0].body.max_hosts, 15);

  // 2. subscription.canceled -> suspends tenant (plan_tier="suspended", max_hosts=0)
  const cancelBody = JSON.stringify({
    id: "evt_strangler_2",
    eventType: "subscription.canceled",
    object: { id: "sub_v2_bridge_1" },
  });
  const cancelSig = await hmacSha256Hex(cancelBody, env.CREEM_WEBHOOK_SECRET);
  const rCancel = await creemWebhook({
    request: new Request("https://integrityharness.dev/api/creem-webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "creem-signature": cancelSig },
      body: cancelBody,
    }),
    env,
  });
  assert.equal(rCancel.status, 200);
  assert.equal(captured.length, 2);
  assert.equal(captured[1].tenant, "tenant-sub_v2_bridge_1");
  assert.equal(captured[1].body.plan_tier, "suspended");
  assert.equal(captured[1].body.max_hosts, 0);
});

test("[STRANGLER v2] Pages proxy handlers forward /api/v2/* and /.well-known/jwks.json via V2_CONTROL_PLANE binding", async () => {
  const seen = [];
  const env = {
    ...makeEnv(),
    V2_CONTROL_PLANE: {
      async fetch(req) {
        const u = new URL(req.url);
        const bodyText = req.method === "GET" || req.method === "OPTIONS" ? "" : await req.text();
        seen.push({
          method: req.method,
          pathname: u.pathname,
          search: u.search,
          auth: req.headers.get("Authorization"),
          contentType: req.headers.get("Content-Type"),
          tenant: req.headers.get("X-Integrity-Tenant"),
          bootstrap: req.headers.get("X-Bootstrap-Secret"),
          origin: req.headers.get("Origin"),
          ip: req.headers.get("CF-Connecting-IP"),
          bodyText,
        });
        if (u.pathname === "/.well-known/jwks.json") {
          return new Response(
            JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", kid: "witness-staging-2026-11-30", x: "pubX" }] }),
            { status: 200, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=300" } },
          );
        }
        return new Response(JSON.stringify({ ok: true, proxied: u.pathname }), {
          status: 201,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      },
    },
  };

  // 1. POST /api/v2/go/issue with auth + tenant + origin + IP + JSON body
  const postRes = await v2ApiProxy({
    request: new Request("https://integrityharness.dev/api/v2/go/issue?strict=1", {
      method: "POST",
      headers: {
        Authorization: "Bearer intg_v2_test_token_1234",
        "Content-Type": "application/json",
        "X-Integrity-Tenant": "tenant-acme-prod",
        "X-Bootstrap-Secret": "boot_test_secret",
        Origin: "https://integrityharness.dev",
        "CF-Connecting-IP": "203.0.113.42",
      },
      body: JSON.stringify({ category: "deploy", ttl_seconds: 300 }),
    }),
    env,
  });
  assert.equal(postRes.status, 201);
  assert.deepEqual(await postRes.json(), { ok: true, proxied: "/api/v2/go/issue" });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].method, "POST");
  assert.equal(seen[0].pathname, "/api/v2/go/issue");
  assert.equal(seen[0].search, "?strict=1");
  assert.equal(seen[0].auth, "Bearer intg_v2_test_token_1234");
  assert.equal(seen[0].contentType, "application/json");
  assert.equal(seen[0].tenant, "tenant-acme-prod");
  assert.equal(seen[0].bootstrap, "boot_test_secret");
  assert.equal(seen[0].origin, "https://integrityharness.dev");
  assert.equal(seen[0].ip, "203.0.113.42");
  assert.deepEqual(JSON.parse(seen[0].bodyText), { category: "deploy", ttl_seconds: 300 });

  // 2. GET /.well-known/jwks.json
  const jwksRes = await v2JwksProxy({
    request: new Request("https://integrityharness.dev/.well-known/jwks.json", {
      method: "GET",
      headers: { Origin: "https://integrityharness.dev", "CF-Connecting-IP": "203.0.113.42" },
    }),
    env,
  });
  assert.equal(jwksRes.status, 200);
  const jwksData = await jwksRes.json();
  assert.equal(jwksData.keys.length, 1);
  assert.equal(jwksData.keys[0].kid, "witness-staging-2026-11-30");
  assert.equal(seen.length, 2);
  assert.equal(seen[1].method, "GET");
  assert.equal(seen[1].pathname, "/.well-known/jwks.json");
  assert.equal(seen[1].origin, "https://integrityharness.dev");

  // 3. _middleware.js MUST exempt /.well-known/* (and /api/*) from 301 redirect on alias host
  let nextCalled = false;
  const jwksMwRes = await middlewareRedirect({
    request: new Request("https://www.integrityharness.dev/.well-known/jwks.json", { method: "GET" }),
    next: async () => {
      nextCalled = true;
      return new Response(JSON.stringify({ keys: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    },
  });
  assert.equal(nextCalled, true);
  assert.equal(jwksMwRes.status, 200);

  // While HTML pages on alias host STILL 301 redirect to https://integrityharness.dev
  const htmlMwRes = await middlewareRedirect({
    request: new Request("https://www.integrityharness.dev/security.html", { method: "GET" }),
    next: async () => new Response("unexpected", { status: 200 }),
  });
  assert.equal(htmlMwRes.status, 301);
  assert.equal(htmlMwRes.headers.get("Location"), "https://integrityharness.dev/security.html");
});

test("[SECURITY P1-6 & P1-19] v2 proxies fail-closed 503 when unconfigured & OWNER_ADMIN_SECRET cannot bypass agent role", async () => {
  // 1. Unconfigured v2 proxy MUST fail closed with 503 JSON (no hardcoded staging origin fallback)
  const unconfApi = await v2ApiProxy({
    request: new Request("https://integrityharness.dev/api/v2/health", { method: "GET" }),
    env: {},
  });
  assert.equal(unconfApi.status, 503);
  assert.equal((await unconfApi.json()).error, "CONTROL_PLANE_UNCONFIGURED");

  const unconfJwks = await v2JwksProxy({
    request: new Request("https://integrityharness.dev/.well-known/jwks.json", { method: "GET" }),
    env: {},
  });
  assert.equal(unconfJwks.status, 503);
  assert.equal((await unconfJwks.json()).error, "CONTROL_PLANE_UNCONFIGURED");

  // 2. Scoped agent sub-key (role === "agent") MUST NEVER unlock owner controls even with OWNER_ADMIN_SECRET
  const env = makeEnv();
  const masterKey = await issueActiveLicense(env, "ord_p119_1", "sec@example.com");
  const claimRes = await licenseClaim({
    request: new Request("https://integrityharness.dev/api/v1/license/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ order_id: "ord_p119_1", email: "sec@example.com" }),
    }),
    env,
  });
  const ownerToken = (await claimRes.json()).owner_token;
  assert.ok(ownerToken);

  // Create scoped agent sub-key
  const createKeyRes = await keysPost({
    request: new Request("https://integrityharness.dev/api/v1/keys/manage", {
      method: "POST",
      headers: {
        authorization: `Bearer ${masterKey}`,
        "x-owner-admin-token": ownerToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({ label: "ci-agent", host_id: "ci-01" }),
    }),
    env,
  });
  assert.equal(createKeyRes.status, 201);
  const agentKey = (await createKeyRes.json()).agent_key;
  assert.ok(agentKey.startsWith("IHA-"));

  // Agent triggers PANIC (allowed tighten)
  const panicRes = await ksPost({
    request: new Request("https://integrityharness.dev/api/v1/killswitch/state", {
      method: "POST",
      headers: { authorization: `Bearer ${agentKey}`, "content-type": "application/json" },
      body: JSON.stringify({ action: "panic", reason: "test_lock" }),
    }),
    env,
  });
  assert.equal(panicRes.status, 200);

  // Agent attempts RESUME while supplying global OWNER_ADMIN_SECRET -> MUST BE REJECTED (403)!
  const bypassAttempt = await ksPost({
    request: new Request("https://integrityharness.dev/api/v1/killswitch/state", {
      method: "POST",
      headers: {
        authorization: `Bearer ${agentKey}`,
        "x-owner-admin-token": env.OWNER_ADMIN_SECRET,
        "content-type": "application/json",
      },
      body: JSON.stringify({ action: "resume" }),
    }),
    env,
  });
  assert.equal(bypassAttempt.status, 403, "OWNER_ADMIN_SECRET must NEVER bypass role === 'agent' restriction");
});

test("[RT-W1..W4 SECURITY] strict CSP+COOP+CORP (with cross-origin public overrides), per-IP rate limits, v2+jwks proxy headers & 502/413", async () => {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const headersTxt = fs.readFileSync(path.join(rootDir, "_headers"), "utf8");
  assert.match(
    headersTxt,
    /script-src 'self' https:\/\/static\.cloudflareinsights\.com;/,
    "_headers must enforce exact script-src 'self' https://static.cloudflareinsights.com; without unsafe-inline, unsafe-eval, or arbitrary CDNs"
  );
  assert.match(
    headersTxt,
    /connect-src 'self' https:\/\/cloudflareinsights\.com;/,
    "_headers must enforce exact connect-src 'self' https://cloudflareinsights.com;"
  );
  const scriptSrcDirective = headersTxt.match(/script-src [^;\r\n]+/)?.[0] || "";
  assert.doesNotMatch(
    scriptSrcDirective,
    /'unsafe-inline'|'unsafe-eval'|https:\/\/(?!static\.cloudflareinsights\.com\b)/,
    "script-src must forbid unsafe-inline, unsafe-eval, and arbitrary CDNs"
  );
  assert.match(headersTxt, /object-src 'none'/, "_headers must enforce object-src 'none'");
  assert.match(headersTxt, /Cross-Origin-Opener-Policy:\s*same-origin/, "_headers must enforce COOP same-origin");
  assert.match(headersTxt, /Cross-Origin-Resource-Policy:\s*same-origin/, "_headers must enforce CORP same-origin");
  for (const pubPath of ["/og-home.png", "/docs/assets/*", "/favicon.ico", "/llms.txt", "/.well-known/*"]) {
    assert.ok(headersTxt.includes(pubPath), `_headers must override CORP to cross-origin for ${pubPath}`);
  }

  const env = makeEnv();
  let lastStatus = 200;
  for (let i = 0; i < 11; i++) {
    const res = await waitlistPost({
      request: new Request("https://example.pages.dev/api/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json", "CF-Connecting-IP": "198.51.100.42" },
        body: JSON.stringify({ email: `rl${i}@example.com`, plan: "pro" }),
      }),
      env,
    });
    lastStatus = res.status;
  }
  assert.equal(lastStatus, 429, "11th waitlist request from same IP must return 429");

  let spoofStatus = 200;
  for (let i = 0; i < 11; i++) {
    const res = await waitlistPost({
      request: new Request("https://example.pages.dev/api/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json", "X-Forwarded-For": `203.0.113.${i + 1}` },
        body: JSON.stringify({ email: `xff${i}@example.com`, plan: "pro" }),
      }),
      env,
    });
    spoofStatus = res.status;
  }
  assert.equal(spoofStatus, 429, "Spoofed X-Forwarded-For without CF-Connecting-IP must not bypass rate limit");

  let claimStatus = 403;
  for (let i = 0; i < 11; i++) {
    const res = await licenseClaim({
      request: new Request("https://example.pages.dev/api/v1/license/claim", {
        method: "POST",
        headers: { "content-type": "application/json", "CF-Connecting-IP": "198.51.100.77" },
        body: JSON.stringify({ order_id: `ord_missing_${i}`, email: "nope@example.com" }),
      }),
      env,
    });
    claimStatus = res.status;
  }
  assert.equal(claimStatus, 429, "11th license claim from same IP must return 429");

  const okRes = await v2ApiProxy({
    request: new Request("https://integrityharness.dev/api/v2/health", { method: "GET" }),
    env: { V2_CONTROL_PLANE: { fetch: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }) } },
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get("x-content-type-options"), "nosniff");
  assert.ok((okRes.headers.get("strict-transport-security") || "").includes("max-age="));

  const failRes = await v2ApiProxy({
    request: new Request("https://integrityharness.dev/api/v2/health", { method: "GET" }),
    env: { V2_CONTROL_PLANE: { fetch: async () => { throw new Error("ECONNREFUSED"); } } },
  });
  assert.equal(failRes.status, 502);
  assert.equal(failRes.headers.get("x-content-type-options"), "nosniff");
  assert.ok((failRes.headers.get("strict-transport-security") || "").includes("max-age="));

  const jwksOk = await v2JwksProxy({
    request: new Request("https://integrityharness.dev/.well-known/jwks.json", { method: "GET" }),
    env: { V2_CONTROL_PLANE: { fetch: async () => new Response(JSON.stringify({ keys: [] }), { status: 200 }) } },
  });
  assert.equal(jwksOk.status, 200);
  assert.equal(jwksOk.headers.get("x-content-type-options"), "nosniff");
  assert.equal(jwksOk.headers.get("cross-origin-resource-policy"), "cross-origin");
  assert.ok((jwksOk.headers.get("strict-transport-security") || "").includes("max-age="));

  const jwksFail = await v2JwksProxy({
    request: new Request("https://integrityharness.dev/.well-known/jwks.json", { method: "GET" }),
    env: { V2_CONTROL_PLANE: { fetch: async () => { throw new Error("ECONNREFUSED"); } } },
  });
  assert.equal(jwksFail.status, 502);
  assert.equal(jwksFail.headers.get("x-content-type-options"), "nosniff");
  assert.ok((jwksFail.headers.get("strict-transport-security") || "").includes("max-age="));

  const hstsUpstream = "max-age=63072000; includeSubDomains; preload";
  const hstsRes = await v2ApiProxy({
    request: new Request("https://integrityharness.dev/api/v2/health", { method: "GET" }),
    env: {
      V2_CONTROL_PLANE: {
        fetch: async () =>
          new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { "Strict-Transport-Security": hstsUpstream },
          }),
      },
    },
  });
  assert.equal(hstsRes.status, 200);
  assert.equal(hstsRes.headers.get("strict-transport-security"), hstsUpstream, "v2 proxy must preserve upstream HSTS preload header");

  // [P1-W1] [[path]].js forwards x-billing-bridge-secret and enforces <=2 MiB streaming cap without Content-Length
  let fwdBridge = null;
  const fwdRes = await v2ApiProxy({
    request: new Request("https://integrityharness.dev/api/v2/billing/provision", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Integrity-Tenant": "tenant-acme",
        "X-Billing-Bridge-Secret": "bridge_fwd_test_123",
      },
      body: JSON.stringify({ plan_tier: "pro", max_hosts: 3 }),
    }),
    env: {
      V2_CONTROL_PLANE: {
        fetch: async (req) => {
          fwdBridge = req.headers.get("x-billing-bridge-secret");
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        },
      },
    },
  });
  assert.equal(fwdRes.status, 200);
  assert.equal(fwdBridge, "bridge_fwd_test_123");

  const chunkedOver2M = new ReadableStream({
    start(controller) {
      const chunk = new Uint8Array(65536).fill(65);
      for (let i = 0; i < 33; i++) controller.enqueue(chunk); // 2,162,688 B > 2 MiB
      controller.close();
    },
  });
  const stream413 = await v2ApiProxy({
    request: new Request("https://integrityharness.dev/api/v2/witness/notarize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: chunkedOver2M,
      duplex: "half",
    }),
    env: { V2_CONTROL_PLANE: { fetch: async () => new Response("{}", { status: 200 }) } },
  });
  assert.equal(stream413.status, 413);

  // [P1-W1] creem-webhook.js enforces <=32 KiB streaming cap without Content-Length
  const chunkedOver32K = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(40 * 1024).fill(65));
      controller.close();
    },
  });
  const wh413 = await creemWebhook({
    request: new Request("https://integrityharness.dev/api/creem-webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: chunkedOver32K,
      duplex: "half",
    }),
    env: makeEnv(),
  });
  assert.equal(wh413.status, 413);
});
