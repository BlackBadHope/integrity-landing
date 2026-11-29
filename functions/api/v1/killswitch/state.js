/**
 * Cloudflare Pages Function: GET|POST /api/v1/killswitch/state
 * Central Fleet Killswitch API (Tighten-Only for Agents, Owner-Only Restore).
 *
 * Security invariant:
 *   - Any active license or scoped agent sub-key can read state or TIGHTEN (`panic`, `off`, `scope-off`).
 *   - Restoring access (`resume`, `on`, `scope-on`) REQUIRES a valid `X-Owner-Admin-Token`
 *     matching the tenant's `IHO-...` unlock token (when authenticated with primary license key)
 *     or platform `OWNER_ADMIN_SECRET`. Scoped `IHA-...` agent sub-keys can NEVER restore.
 *   - Every change writes an immutable audit log entry and dispatches tenant Telegram/Slack alerts.
 */

import {
  appendAuditEvent,
  authenticateLicense,
  jsonResponse,
  sendTenantAlert,
  verifyTenantOwnerToken,
} from "../../../_lib/control_plane.js";

const TIGHTEN_ACTIONS = new Set(["panic", "off", "scope-off"]);
const RESTORE_ACTIONS = new Set(["resume", "on", "scope-on"]);
const SAFE_NAME_RE = /^[a-z0-9_-]{1,32}$/;

export function defaultKillswitchState() {
  return {
    schema: "integrity-fleet-killswitch/v1",
    version: 0,
    master_panic: false,
    reason: "",
    disabled_vendors: [],
    disabled_scopes: [],
    updated_utc: null,
    updated_by: null,
  };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await authenticateLicense(request, env);
  if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);
  if (!env.KILLSWITCH_KV) {
    return jsonResponse({ ok: false, error: "KILLSWITCH_KV binding is not configured." }, 503);
  }

  const stored = await env.KILLSWITCH_KV.get(`ks:${auth.tenantId}`, { type: "json" });
  return jsonResponse({
    ok: true,
    tenant_id: auth.tenantId,
    state: stored || defaultKillswitchState(),
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await authenticateLicense(request, env);
  if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);
  if (!env.KILLSWITCH_KV) {
    return jsonResponse({ ok: false, error: "KILLSWITCH_KV binding is not configured." }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  const action = String(body?.action || "").trim().toLowerCase();
  const target = String(body?.target || "").trim().toLowerCase();
  const reason = String(body?.reason || "").trim().slice(0, 240);
  const actor = String(body?.actor || auth.subkeyLabel || "licensed-client").trim().slice(0, 64);
  const hostId = body?.host_id ? String(body.host_id).trim().slice(0, 64) : auth.boundHostId || null;

  if (!TIGHTEN_ACTIONS.has(action) && !RESTORE_ACTIONS.has(action)) {
    return jsonResponse(
      { ok: false, error: "Unsupported action. Use panic, off, scope-off, resume, on, or scope-on." },
      400
    );
  }

  if (RESTORE_ACTIONS.has(action)) {
    const isOwner = await verifyTenantOwnerToken(request, env, auth);
    if (!isOwner) {
      await appendAuditEvent(env, auth.tenantId, {
        type: "restore_denied",
        actor,
        host_id: hostId,
        target: target || action,
        detail: `Denied '${action}' without valid owner unlock token (role=${auth.role})`,
      });
      return jsonResponse(
        {
          ok: false,
          error: `REFUSED: '${action}' restores fleet access and requires a valid X-Owner-Admin-Token.`,
        },
        403
      );
    }
  }

  if (action !== "panic" && action !== "resume" && !SAFE_NAME_RE.test(target)) {
    return jsonResponse({ ok: false, error: "Invalid target vendor/scope name." }, 400);
  }

  const key = `ks:${auth.tenantId}`;
  const state = (await env.KILLSWITCH_KV.get(key, { type: "json" })) || defaultKillswitchState();
  const vendors = new Set(Array.isArray(state.disabled_vendors) ? state.disabled_vendors : []);
  const scopes = new Set(Array.isArray(state.disabled_scopes) ? state.disabled_scopes : []);

  if (action === "panic") {
    state.master_panic = true;
    state.reason = reason || "Fleet panic triggered";
  } else if (action === "resume") {
    state.master_panic = false;
    state.reason = reason || "Cleared by owner";
  } else if (action === "off") {
    vendors.add(target);
  } else if (action === "on") {
    vendors.delete(target);
  } else if (action === "scope-off") {
    scopes.add(target);
  } else if (action === "scope-on") {
    scopes.delete(target);
  }

  state.disabled_vendors = [...vendors].sort();
  state.disabled_scopes = [...scopes].sort();
  state.version = Number(state.version || 0) + 1;
  state.updated_utc = new Date().toISOString();
  state.updated_by = RESTORE_ACTIONS.has(action) ? `owner:${actor}` : actor;

  await env.KILLSWITCH_KV.put(key, JSON.stringify(state));

  await appendAuditEvent(env, auth.tenantId, {
    type: action === "off" ? "vendor_off" : action === "on" ? "vendor_on" : action,
    actor: state.updated_by,
    host_id: hostId,
    target: target || null,
    detail: reason || `Fleet killswitch ${action}${target ? ` (${target})` : ""}`,
  });

  const alertKind = action === "panic" || action === "off" || action === "scope-off" ? "panic" : "resume";
  const alertTitle =
    action === "panic"
      ? "🚨 INTEGRITY HARNESS — FLEET MASTER PANIC ACTIVE"
      : action === "resume"
        ? "✅ INTEGRITY HARNESS — FLEET PANIC CLEARED BY OWNER"
        : `🛡️ INTEGRITY HARNESS — KILLSWITCH ${action.toUpperCase()}${target ? ` (${target})` : ""}`;
  const alertStatus = await sendTenantAlert(env, auth.tenantId, alertKind, alertTitle, [
    `Actor: ${state.updated_by}`,
    hostId ? `Host: ${hostId}` : "",
    reason ? `Reason: ${reason}` : "",
    `Version: v${state.version} · Master Panic: ${state.master_panic ? "ON" : "OFF"}`,
  ]);

  return jsonResponse({ ok: true, tenant_id: auth.tenantId, state, alerts: alertStatus });
}
