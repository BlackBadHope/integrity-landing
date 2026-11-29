/**
 * Cloudflare Pages Function: POST /api/v1/license/claim
 * Self-serve license key retrieval for paying Creem.io customers.
 *
 * Accepts `{ order_id, email }`, verifies the normalized email in constant time
 * against `lic:<order_id>` in `LICENSES_KV`, and fails closed (403) on missing
 * orders, email mismatches, or revoked licenses.
 */

import { jsonResponse, timingSafeEqualStr } from "../../../_lib/control_plane.js";

const MAX_CLAIM_BYTES = 4096;
const ORDER_ID_RE = /^[A-Za-z0-9._:-]{3,128}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function onRequestPost(context) {
  const { request, env } = context;

  if (!env || !env.LICENSES_KV) {
    return jsonResponse({ ok: false, error: "LICENSES_KV binding is not configured." }, 503);
  }

  const rawText = await request.text();
  if (rawText.length > MAX_CLAIM_BYTES) {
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

  if (!record || typeof record !== "object" || !storedEmail || storedEmail === "unknown") {
    return jsonResponse(
      { ok: false, error: "Order not found or email does not match checkout receipt." },
      403
    );
  }

  if (!timingSafeEqualStr(email, storedEmail)) {
    return jsonResponse(
      { ok: false, error: "Order not found or email does not match checkout receipt." },
      403
    );
  }

  if (record.status !== "active" || !record.license_key) {
    return jsonResponse(
      { ok: false, error: `License is not active (status=${record.status || "unknown"}).` },
      403
    );
  }

  return jsonResponse(
    {
      ok: true,
      license_key: record.license_key,
      status: record.status,
      product_id: record.product_id || "unknown",
      plan: record.plan || record.product_id || "unknown",
      order_id: record.order_id || orderId,
    },
    200
  );
}
