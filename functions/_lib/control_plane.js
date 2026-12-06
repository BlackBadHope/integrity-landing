/**
 * Shared zero-dependency Control Plane helpers for Cloudflare Pages Functions.
 * Uses native Web Crypto API (works identically in Cloudflare Workers and Node 20+).
 */

export const SERVICE_NAME = "integrity-harness-control-plane";
export const SERVICE_VERSION = "1.3.0";
export const MAX_WITNESS_BYTES = 16 * 1024; // Never accept source code; metadata + hashes only.
export const MAX_BODY_BYTES = 16 * 1024;
export const MAX_WEBHOOK_BYTES = 32 * 1024;
export const MAX_AUDIT_ENTRIES = 100;
export const MAX_RECENT_WITNESS = 50;

const PLAN_LIMITS_BY_PRODUCT = {
  prod_5bmtq9jfGJRYYdafSPO0N3: { tier: "pro", label: "Pro Solo", max_hosts: 3, max_subkeys: 5 },
  prod_4Wxomxb6RNjMzwblxKPkNe: { tier: "team", label: "Team", max_hosts: 15, max_subkeys: 30 },
  prod_22iLsWuuHUdHmTNwYABzs5: { tier: "enterprise", label: "Enterprise", max_hosts: 9999, max_subkeys: 9999 },
};

export function resolvePlanLimits(productId = "", plan = "") {
  const pid = String(productId || "").trim();
  if (PLAN_LIMITS_BY_PRODUCT[pid]) return { ...PLAN_LIMITS_BY_PRODUCT[pid] };
  const combined = `${pid} ${plan}`.toLowerCase();
  if (/\benterprise\b/.test(combined)) {
    return { tier: "enterprise", label: "Enterprise", max_hosts: 9999, max_subkeys: 9999 };
  }
  if (/\bteam\b/.test(combined)) {
    return { tier: "team", label: "Team", max_hosts: 15, max_subkeys: 30 };
  }
  return { tier: "pro", label: "Pro Solo", max_hosts: 3, max_subkeys: 5 };
}

export function maskEmail(raw) {
  const val = String(raw || "").trim().toLowerCase();
  const at = val.indexOf("@");
  if (at <= 0 || at === val.length - 1) return "unknown";
  return `${val[0]}***@${val.slice(at + 1)}`;
}

export function maskOrderRef(raw) {
  const val = String(raw || "").trim();
  if (!val || val === "unknown") return null;
  return `...${val.slice(-4)}`;
}

export async function readJsonBody(request, maxBytes = MAX_BODY_BYTES) {
  const rawText = await request.text();
  const byteLen = new TextEncoder().encode(rawText).length;
  if (byteLen > maxBytes) {
    return { ok: false, status: 413, error: `Request payload exceeds ${maxBytes} bytes limit.` };
  }
  try {
    return { ok: true, body: JSON.parse(rawText), rawText };
  } catch {
    return { ok: false, status: 400, error: "Invalid JSON payload." };
  }
}

export function enforceBoundHost(auth, requestedHostId = "") {
  const req = String(requestedHostId || "").trim();
  if (auth?.role === "agent" && auth.boundHostId) {
    if (req && req !== auth.boundHostId) {
      return {
        ok: false,
        status: 403,
        error: `REFUSED: Agent sub-key is bound to host '${auth.boundHostId}' and cannot act as '${req}'.`,
      };
    }
    return { ok: true, hostId: auth.boundHostId };
  }
  return { ok: true, hostId: req || null };
}

export function resolveActor(auth, requestedActor = "", fallback = "licensed-client") {
  const req = String(requestedActor || "").trim();
  if (auth?.role === "agent") {
    const prefix = `agent:${auth.subkeyLabel || auth.subkeyId || "subkey"}`;
    if (!req || req === auth.subkeyLabel || req === auth.subkeyId) {
      return prefix.slice(0, 64);
    }
    return `${prefix}/${req}`.slice(0, 64);
  }
  return (req || fallback).slice(0, 64);
}

export function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

export function toHex(buffer) {
  return [...new Uint8Array(buffer)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function generatePrefixedKey(prefix = "IH") {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `${prefix}-` + toHex(bytes).toUpperCase().match(/.{1,4}/g).join("-");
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
 * Validate a tenant Bearer key (`IH-...` master license OR `IHA-...` scoped agent sub-key)
 * against LICENSES_KV. Fail-closed on missing KV, unknown key, revoked sub-key, or revoked parent.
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

  // 1. Check primary tenant license key (`key:<hash>`)
  const record = await env.LICENSES_KV.get(`key:${tokenHash}`, { type: "json" });
  if (record && typeof record === "object") {
    if (record.status !== "active") {
      return { ok: false, status: 403, error: `License is not active (status=${record.status || "unknown"}).` };
    }
    return {
      ok: true,
      tenantId: tokenHash.slice(0, 16),
      tokenHash,
      role: "license",
      subkeyId: null,
      subkeyLabel: null,
      license: record,
      limits: resolvePlanLimits(record.product_id, record.plan),
    };
  }

  // 2. Check scoped team/agent sub-key (`subkey:<hash>`)
  const sub = await env.LICENSES_KV.get(`subkey:${tokenHash}`, { type: "json" });
  if (sub && typeof sub === "object") {
    if (sub.status !== "active") {
      return { ok: false, status: 403, error: `Agent sub-key is revoked (status=${sub.status || "unknown"}).` };
    }
    const parent = sub.parent_key_hash
      ? await env.LICENSES_KV.get(`key:${sub.parent_key_hash}`, { type: "json" })
      : null;
    if (!parent || parent.status !== "active") {
      return { ok: false, status: 403, error: "Parent subscription license is not active." };
    }
    return {
      ok: true,
      tenantId: String(sub.tenant_id || sub.parent_key_hash.slice(0, 16)),
      tokenHash,
      role: "agent",
      subkeyId: String(sub.subkey_id || ""),
      subkeyLabel: String(sub.label || ""),
      boundHostId: sub.host_id ? String(sub.host_id) : null,
      license: parent,
      limits: resolvePlanLimits(parent.product_id, parent.plan),
    };
  }

  return { ok: false, status: 403, error: "Invalid license key." };
}

export function verifyOwnerAdminToken(request, env) {
  const expected = String(env?.OWNER_ADMIN_SECRET || "").trim();
  const provided = String(request.headers.get("x-owner-admin-token") || "").trim();
  if (!expected || !provided) return false;
  return timingSafeEqualStr(provided, expected);
}

/**
 * Verify owner authority for restore/admin actions:
 *   - Scoped agent sub-keys (`role === "agent"`) are ALWAYS denied — even if a platform
 *     `OWNER_ADMIN_SECRET` header is supplied (strict separation of agent vs owner/admin auth).
 *   - Primary tenant key holders unlock owner controls via their per-tenant `IHO-...` token
 *     (matched via SHA-256 against `license.owner_token_hash`) OR platform `OWNER_ADMIN_SECRET`.
 */
export async function verifyTenantOwnerToken(request, env, auth) {
  if (!auth || !auth.ok) return false;
  if (auth.role === "agent") return false;
  const provided = String(request.headers.get("x-owner-admin-token") || "").trim();
  if (!provided) return false;
  const expectedHash = String(auth.license?.owner_token_hash || "").trim().toLowerCase();
  if (expectedHash) {
    const providedHash = await sha256Hex(provided);
    if (timingSafeEqualStr(providedHash, expectedHash)) {
      return true;
    }
  }
  return verifyOwnerAdminToken(request, env);
}

export function validateWebhookUrl(raw) {
  const val = String(raw || "").trim();
  if (!val) return { ok: true, url: "" };
  if (val.length > 512) return { ok: false, error: "Webhook URL exceeds 512 chars." };
  let parsed;
  try {
    parsed = new URL(val);
  } catch {
    return { ok: false, error: "Malformed webhook URL." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Webhook URL must use https://." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Webhook URL must not embed credentials." };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "integrityharness.dev" ||
    host.endsWith(".integrityharness.dev") ||
    host === "integrity-harness.pages.dev" ||
    host.endsWith(".integrity-harness.pages.dev") ||
    host.startsWith("[") ||
    /^(\d{1,3}\.){3}\d{1,3}$/.test(host)
  ) {
    return { ok: false, error: "Webhook host must be a public HTTPS domain (IP/local/self hosts blocked)." };
  }
  return { ok: true, url: parsed.toString(), host };
}

export async function appendAuditEvent(env, tenantId, entry) {
  if (!env?.KILLSWITCH_KV || !tenantId) return null;
  const key = `audit:${tenantId}`;
  const existing = (await env.KILLSWITCH_KV.get(key, { type: "json" })) || [];
  const list = Array.isArray(existing) ? existing : [];
  const item = {
    id: `ev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    ts_utc: new Date().toISOString(),
    type: String(entry?.type || "event").slice(0, 32),
    actor: String(entry?.actor || "unknown").slice(0, 64),
    host_id: entry?.host_id ? String(entry.host_id).slice(0, 64) : null,
    target: entry?.target ? String(entry.target).slice(0, 64) : null,
    detail: String(entry?.detail || "").slice(0, 240),
  };
  list.unshift(item);
  if (list.length > MAX_AUDIT_ENTRIES) list.length = MAX_AUDIT_ENTRIES;
  await env.KILLSWITCH_KV.put(key, JSON.stringify(list));
  return item;
}

export async function recordHostActivity(env, tenantId, patch, maxHosts = 9999) {
  if (!env?.KILLSWITCH_KV || !tenantId || !patch?.host_id) {
    return { ok: false, error: "Missing host_id or KILLSWITCH_KV" };
  }
  const key = `hosts:${tenantId}`;
  const raw = (await env.KILLSWITCH_KV.get(key, { type: "json" })) || {};
  const map = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const hostId = String(patch.host_id).slice(0, 64);

  if (!map[hostId] && Object.keys(map).length >= maxHosts) {
    return {
      ok: false,
      status: 403,
      error: `Host limit reached (${maxHosts} hosts on your current plan). Revoke an unused host or upgrade your plan.`,
    };
  }

  const prev = map[hostId] || { host_id: hostId, first_seen_utc: new Date().toISOString() };
  const prevAgents = Array.isArray(prev.agents) ? prev.agents : [];
  const patchAgents = Array.isArray(patch.agents)
    ? patch.agents.map((a) => String(a).trim().slice(0, 32)).filter(Boolean)
    : [];
  const mergedAgents = [...new Set([...prevAgents, ...patchAgents])].slice(0, 12);
  const merged = {
    ...prev,
    host_id: hostId,
    os: patch.os ? String(patch.os).slice(0, 48) : prev.os || "unknown",
    agents: mergedAgents,
    cli_version: patch.cli_version ? String(patch.cli_version).slice(0, 24) : prev.cli_version || null,
    witness_seq: typeof patch.witness_seq === "number" ? patch.witness_seq : prev.witness_seq || 0,
    last_event: patch.last_event ? String(patch.last_event).slice(0, 64) : prev.last_event || "heartbeat",
    last_seen_utc: new Date().toISOString(),
  };
  map[hostId] = merged;
  await env.KILLSWITCH_KV.put(key, JSON.stringify(map));
  return { ok: true, host: merged, host_count: Object.keys(map).length };
}

export async function recordWitnessSummary(env, tenantId, receipt) {
  if (!env?.WITNESS_KV || !tenantId || !receipt) return;
  const key = `recent:${tenantId}`;
  const existing = (await env.WITNESS_KV.get(key, { type: "json" })) || [];
  const list = Array.isArray(existing) ? existing : [];
  list.unshift({
    seq: receipt.seq,
    host_id: receipt.host_id,
    agent_id: receipt.agent_id,
    turn_id: receipt.turn_id,
    event_sha256: receipt.event_sha256,
    receipt_sha256: receipt.receipt_sha256,
    signed: Boolean(receipt.signature && receipt.signature.value),
    coverage_debt: receipt.coverage_debt || 0,
    tool_count: receipt.tool_count || 0,
    tokens_total: receipt.tokens_total || 0,
    notarized_utc: receipt.notarized_utc,
  });
  if (list.length > MAX_RECENT_WITNESS) list.length = MAX_RECENT_WITNESS;
  await env.WITNESS_KV.put(key, JSON.stringify(list));
}

export async function sendTenantAlert(env, tenantId, eventKind, title, lines = []) {
  const results = { telegram: "skipped", slack: "skipped" };
  if (!env?.KILLSWITCH_KV || !tenantId) return results;
  const cfg = await env.KILLSWITCH_KV.get(`alerts:${tenantId}`, { type: "json" });
  if (!cfg || typeof cfg !== "object") return results;
  const allowedEvents = Array.isArray(cfg.events) ? cfg.events : ["panic", "resume", "block"];
  if (eventKind !== "test" && !allowedEvents.includes(eventKind)) return results;

  const text = [title, ...lines].filter(Boolean).join("\n");
  const fetcher = typeof env.__fetch === "function" ? env.__fetch : fetch;

  if (cfg.telegram_bot_token && cfg.telegram_chat_id) {
    try {
      const resp = await fetcher(`https://api.telegram.org/bot${cfg.telegram_bot_token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(4000),
        body: JSON.stringify({
          chat_id: cfg.telegram_chat_id,
          text,
          disable_web_page_preview: true,
        }),
      });
      results.telegram = resp && resp.ok ? "sent" : `http_${resp?.status || "err"}`;
    } catch {
      results.telegram = "error";
    }
  }

  if (cfg.slack_webhook_url) {
    const check = validateWebhookUrl(cfg.slack_webhook_url);
    if (check.ok && check.url) {
      try {
        const resp = await fetcher(check.url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          redirect: "error",
          signal: AbortSignal.timeout(4000),
          body: JSON.stringify({ text, content: text }),
        });
        results.slack = resp && resp.ok ? "sent" : `http_${resp?.status || "err"}`;
      } catch {
        results.slack = "error";
      }
    }
  }
  return results;
}

export function extractClientIp(request) {
  const cfIp = (request?.headers?.get?.("CF-Connecting-IP") || "").trim();
  if (cfIp) return cfIp;
  const xff = (request?.headers?.get?.("X-Forwarded-For") || "").split(",")[0].trim();
  return xff || "unknown";
}

export function createIpRateLimiter({ windowMs = 60_000, maxRequests = 15, maxTrackedIps = 2000 } = {}) {
  const buckets = new Map();
  return {
    check(request, overrides = {}) {
      const nowMs = typeof overrides.nowMs === "number" ? overrides.nowMs : Date.now();
      const limit = Number.isFinite(overrides.maxRequests) && overrides.maxRequests > 0 ? overrides.maxRequests : maxRequests;
      const win = Number.isFinite(overrides.windowMs) && overrides.windowMs > 0 ? overrides.windowMs : windowMs;
      const ip = extractClientIp(request);

      if (buckets.size > maxTrackedIps) {
        for (const [k, v] of buckets.entries()) {
          if (v.resetAt <= nowMs) buckets.delete(k);
        }
        if (buckets.size > maxTrackedIps) buckets.clear();
      }

      const existing = buckets.get(ip);
      if (!existing || existing.resetAt <= nowMs) {
        buckets.set(ip, { count: 1, resetAt: nowMs + win });
        return { allowed: true, retryAfterSec: 0, ip };
      }
      if (existing.count >= limit) {
        const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000));
        return { allowed: false, retryAfterSec, ip };
      }
      existing.count += 1;
      return { allowed: true, retryAfterSec: 0, ip };
    },
    reset() {
      buckets.clear();
    },
  };
}
