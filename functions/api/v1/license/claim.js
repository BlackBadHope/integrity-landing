/**
 * Cloudflare Pages Function: POST /api/v1/license/claim
 * Self-serve license key & one-time owner unlock token retrieval for paying Creem.io customers.
 */

import { createIpRateLimiter, jsonResponse, resolvePlanLimits, timingSafeEqualStr } from "../../../_lib/control_plane.js";

const MAX_CLAIM_BYTES = 4096;
const ORDER_ID_RE = /^[A-Za-z0-9._:-]{3,128}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CLAIM_DENIED_ERROR = "Order not found or email does not match checkout receipt.";
const claimLimiter = createIpRateLimiter({ windowMs: 60_000, maxRequests: 10 });

export function resetClaimRateLimitState() {
  claimLimiter.reset();
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const rl = claimLimiter.check(request);
  if (!rl.allowed) {
    return jsonResponse(
      { ok: false, error: "Too many license claim attempts. Please wait and retry." },
      429,
      { "Retry-After": String(rl.retryAfterSec) }
    );
  }

  if (!env || !env.LICENSES_KV) {
    return jsonResponse({ ok: false, error: "LICENSES_KV binding is not configured." }, 503);
  }

  const rawText = await request.text();
  if (new TextEncoder().encode(rawText).length > MAX_CLAIM_BYTES) {
    return jsonResponse({ ok: false, error: "Request payload too large." }, 413);
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    return jsonResponse({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  const orderId = String(body?.order_id || "").trim();
  const email = String(body?.email || "").trim().toLowerCase();

  if (!ORDER_ID_RE.test(orderId)) {
    return jsonResponse({ ok: false, error: "Invalid order_id format." }, 400);
  }
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return jsonResponse({ ok: false, error: "Invalid email format." }, 400);
  }

  const record = await env.LICENSES_KV.get(`lic:${orderId}`, { type: "json" });
  const storedEmail = String(record?.email || "").trim().toLowerCase();

  if (
    !record ||
    typeof record !== "object" ||
    !storedEmail ||
    storedEmail === "unknown" ||
    !timingSafeEqualStr(email, storedEmail) ||
    record.status !== "active" ||
    !record.license_key
  ) {
    return jsonResponse({ ok: false, error: CLAIM_DENIED_ERROR }, 403);
  }

  // Burn owner_token on first successful claim so IHO-... can NEVER be re-harvested
  let ownerToken = null;
  let ownerTokenAlreadyClaimed = true;
  if (record.owner_token) {
    ownerToken = String(record.owner_token).trim();
    ownerTokenAlreadyClaimed = false;
    const updated = { ...record, owner_token_claimed_utc: new Date().toISOString() };
    delete updated.owner_token;
    await env.LICENSES_KV.put(`lic:${orderId}`, JSON.stringify(updated));
  }

  return jsonResponse(
    {
      ok: true,
      license_key: record.license_key,
      owner_token: ownerToken,
      owner_token_already_claimed: ownerTokenAlreadyClaimed,
      status: record.status,
      product_id: record.product_id || "unknown",
      plan: record.plan || record.product_id || "unknown",
      limits: resolvePlanLimits(record.product_id, record.plan),
      order_id: record.order_id || orderId,
      dashboard_url: "/activate#quickstart",
    },
    200
  );
}
