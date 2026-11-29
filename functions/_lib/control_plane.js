/**
 * Shared zero-dependency Control Plane helpers for Cloudflare Pages Functions.
 * Uses native Web Crypto API (works identically in Cloudflare Workers and Node 20+).
 */

export const SERVICE_NAME = "integrity-harness-control-plane";
export const SERVICE_VERSION = "1.0.0";
export const MAX_WITNESS_BYTES = 16 * 1024; // Never accept source code; metadata + hashes only.

export function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

export function toHex(buffer) {
  return [...new Uint8Array(buffer)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text)));
  return toHex(buf);
}

export async function hmacSha256Hex(message, secret) {
  if (!secret) return null;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return toHex(sig);
}

export function timingSafeEqualStr(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length || a.length === 0) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function extractBearerToken(request) {
  const header = request.headers.get("authorization") || "";
  const match = /^Bearer\s+([^\s]+)$/i.exec(header.trim());
  return match ? match[1].trim() : "";
}

/**
 * Validate a tenant Bearer license key (`IH-...`) against LICENSES_KV.
 * Fail-closed: missing KV, missing key, unknown key, or revoked license -> denied.
 */
export async function authenticateLicense(request, env) {
  const token = extractBearerToken(request);
  if (!token) {
    return { ok: false, status: 401, error: "Missing Authorization: Bearer <license_key> header." };
  }
  if (!env || !env.LICENSES_KV) {
    return { ok: false, status: 503, error: "LICENSES_KV binding is not configured." };
  }
  const tokenHash = await sha256Hex(token);
  const record = await env.LICENSES_KV.get(`key:${tokenHash}`, { type: "json" });
  if (!record || typeof record !== "object") {
    return { ok: false, status: 403, error: "Invalid license key." };
  }
  if (record.status !== "active") {
    return { ok: false, status: 403, error: `License is not active (status=${record.status || "unknown"}).` };
  }
  return {
    ok: true,
    tenantId: tokenHash.slice(0, 16),
    tokenHash,
    license: record,
  };
}

export function verifyOwnerAdminToken(request, env) {
  const expected = String(env?.OWNER_ADMIN_SECRET || "").trim();
  const provided = String(request.headers.get("x-owner-admin-token") || "").trim();
  if (!expected || !provided) return false;
  return timingSafeEqualStr(provided, expected);
}
