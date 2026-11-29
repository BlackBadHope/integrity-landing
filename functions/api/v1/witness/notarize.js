/**
 * Cloudflare Pages Function: GET|POST /api/v1/witness/notarize
 * Cloud Witness SHA-256 Pin-Chain Notary (Local Data Plane -> Cloud Control Plane).
 *
 * Accepts ONLY hashes and compact metadata (<=16 KB; source code NEVER uploaded).
 * Chains every notarized event to the tenant+host previous receipt SHA-256, signs
 * via Web Crypto HMAC-SHA256 (`WITNESS_SIGNING_SECRET`), and updates the Dashboard's
 * connected host list and recent witness feed.
 */

import {
  MAX_WITNESS_BYTES,
  authenticateLicense,
  enforceBoundHost,
  hmacSha256Hex,
  jsonResponse,
  recordHostActivity,
  recordWitnessSummary,
  sha256Hex,
} from "../../../_lib/control_plane.js";

const GENESIS_HASH = "0".repeat(64);
const SAFE_ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;
const SHA256_RE = /^(?:sha256:)?[a-f0-9]{64}$/i;

function normalizeHost(raw) {
  const val = String(raw || "default-host").trim();
  return SAFE_ID_RE.test(val) ? val : null;
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await authenticateLicense(request, env);
  if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);
  if (!env.WITNESS_KV) return jsonResponse({ ok: false, error: "WITNESS_KV binding is not configured." }, 503);

  const url = new URL(request.url);
  const bound = enforceBoundHost(auth, url.searchParams.get("host_id"));
  if (!bound.ok) return jsonResponse({ ok: false, error: bound.error }, bound.status);
  const hostId = normalizeHost(bound.hostId || "default-host");
  if (!hostId) return jsonResponse({ ok: false, error: "Invalid host_id format." }, 400);

  const head = await env.WITNESS_KV.get(`chain:${auth.tenantId}:${hostId}`, { type: "json" });
  return jsonResponse({
    ok: true,
    tenant_id: auth.tenantId,
    host_id: hostId,
    head: head || { seq: 0, receipt_sha256: GENESIS_HASH, updated_utc: null },
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await authenticateLicense(request, env);
  if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);
  if (!env.WITNESS_KV) return jsonResponse({ ok: false, error: "WITNESS_KV binding is not configured." }, 503);

  const rawText = await request.text();
  if (new TextEncoder().encode(rawText).length > MAX_WITNESS_BYTES) {
    return jsonResponse(
      { ok: false, error: `Payload exceeds ${MAX_WITNESS_BYTES} bytes limit (hashes and metadata only).` },
      413
    );
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    return jsonResponse({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  const bound = enforceBoundHost(auth, body?.host_id);
  if (!bound.ok) return jsonResponse({ ok: false, error: bound.error }, bound.status);

  const hostId = normalizeHost(bound.hostId || "default-host");
  const agentId = String(body?.agent_id || "").trim();
  const turnId = String(body?.turn_id || "").trim();
  const eventSha = String(body?.event_sha256 || "").trim().toLowerCase();

  if (!hostId) return jsonResponse({ ok: false, error: "Invalid host_id." }, 400);
  if (!SAFE_ID_RE.test(agentId)) return jsonResponse({ ok: false, error: "Invalid agent_id." }, 400);
  if (!SAFE_ID_RE.test(turnId)) return jsonResponse({ ok: false, error: "Invalid turn_id." }, 400);
  if (!SHA256_RE.test(eventSha)) {
    return jsonResponse({ ok: false, error: "event_sha256 must be a valid 64-hex SHA-256 digest." }, 400);
  }

  const chainKey = `chain:${auth.tenantId}:${hostId}`;
  const prev = (await env.WITNESS_KV.get(chainKey, { type: "json" })) || {
    seq: 0,
    receipt_sha256: GENESIS_HASH,
  };

  const seq = Number(prev.seq || 0) + 1;
  const prevReceiptSha = String(prev.receipt_sha256 || GENESIS_HASH);
  const notarizedUtc = new Date().toISOString();
  const coverageDebt = Math.max(0, Number(body?.coverage_debt || 0) | 0);
  const toolCount = Math.max(0, Number(body?.tool_count || 0) | 0);
  const tokensTotal = Math.max(0, Number(body?.tokens_total || 0) | 0);

  const canonical = JSON.stringify({
    tenant_id: auth.tenantId,
    host_id: hostId,
    agent_id: agentId,
    turn_id: turnId,
    seq,
    prev_receipt_sha256: prevReceiptSha,
    event_sha256: eventSha.replace(/^sha256:/, ""),
    coverage_debt: coverageDebt,
    tool_count: toolCount,
    tokens_total: tokensTotal,
    notarized_utc: notarizedUtc,
  });

  const receiptSha = await sha256Hex(canonical);
  const signature = await hmacSha256Hex(receiptSha, env.WITNESS_SIGNING_SECRET || "");

  const receipt = {
    protocol: "integrity-cloud-witness/v1",
    tenant_id: auth.tenantId,
    host_id: hostId,
    agent_id: agentId,
    turn_id: turnId,
    seq,
    prev_receipt_sha256: prevReceiptSha,
    event_sha256: eventSha.replace(/^sha256:/, ""),
    coverage_debt: coverageDebt,
    tool_count: toolCount,
    tokens_total: tokensTotal,
    notarized_utc: notarizedUtc,
    receipt_sha256: receiptSha,
    signature: signature ? { algorithm: "hmac-sha256", value: signature } : null,
  };

  await env.WITNESS_KV.put(chainKey, JSON.stringify({ seq, receipt_sha256: receiptSha, updated_utc: notarizedUtc }));
  await env.WITNESS_KV.put(`receipt:${auth.tenantId}:${hostId}:${seq}`, JSON.stringify(receipt));
  await recordWitnessSummary(env, auth.tenantId, receipt);
  await recordHostActivity(
    env,
    auth.tenantId,
    { host_id: hostId, agents: [agentId], witness_seq: seq, last_event: "witness_notarize" },
    auth.limits?.max_hosts || 9999
  );

  return jsonResponse({ ok: true, receipt }, 201);
}
