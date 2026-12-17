/**
 * Cloudflare Pages Function: GET|POST /api/v1/killswitch/state
 * Central Fleet Killswitch API (Tighten-Only for Agents, Owner-Only Restore).
 *
 * Security invariant:
 *   - Any active license or scoped agent sub-key can read state or TIGHTEN (`panic`, `off`, `scope-off`).
 *   - Restoring access (`resume`, `on`, `scope-on`) REQUIRES a valid `X-Owner-Admin-Token`
 *     matching the tenant's `IHO-...` unlock token (when authenticated with primary license key)
 *     or platform `OWNER_ADMIN_SECRET`. Scoped `IHA-...` agent sub-keys can NEVER restore.
 *   - Dedicated `ks_panic:<tenantId>` KV key prevents concurrent `off`/`scope-off` or stale
 *     PoP reads from clobbering `master_panic: true` back to `false`.
 *   - Every change writes an immutable audit log entry and dispatches tenant Telegram/Slack alerts.
 */

import {
  MAX_BODY_BYTES,
  appendAuditEvent,
  authenticateLicense,
  enforceBoundHost,
  jsonResponse,
  readJsonBody,
  resolveActor,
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

export async function readEffectiveKillswitchState(env, tenantId) {
  if (!env?.KILLSWITCH_KV || !tenantId) return defaultKillswitchState();
  const [stored, panicRec] = await Promise.all([
    env.KILLSWITCH_KV.get(`ks:${tenantId}`, { type: "json" }),
    env.KILLSWITCH_KV.get(`ks_panic:${tenantId}`, { type: "json" }),
  ]);
  const state =
    stored && typeof stored === "object"
      ? { ...defaultKillswitchState(), ...stored }
      : defaultKillswitchState();
  const panicActive = Boolean(state.master_panic || panicRec?.active);
  state.master_panic = panicActive;
  if (panicRec?.active && !stored?.master_panic) {
    if (panicRec.reason) state.reason = panicRec.reason;
    if (panicRec.updated_utc && (!state.updated_utc || panicRec.updated_utc > state.updated_utc)) {
      state.updated_utc = panicRec.updated_utc;
      if (panicRec.updated_by) state.updated_by = panicRec.updated_by;
    }
  }
  return state;
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await authenticateLicense(request, env);
  if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);
  if (!env.KILLSWITCH_KV) {
    return jsonResponse({ ok: false, error: "KILLSWITCH_KV binding is not configured." }, 503);
  }

  const state = await readEffectiveKillswitchState(env, auth.tenantId);
  return jsonResponse({
    ok: true,
    tenant_id: auth.tenantId,
    state,
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await authenticateLicense(request, env);
  if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);
  if (!env.KILLSWITCH_KV) {
    return jsonResponse({ ok: false, error: "KILLSWITCH_KV binding is not configured." }, 503);
  }

  const parsed = await readJsonBody(request, MAX_BODY_BYTES);
  if (!parsed.ok) return jsonResponse({ ok: false, error: parsed.error }, parsed.status);
  const body = parsed.body;

  const action = String(body?.action || "").trim().toLowerCase();
  const target = String(body?.target || "").trim().toLowerCase();
  const reason = String(body?.reason || "").trim().slice(0, 240);
  const actor = resolveActor(auth, body?.actor, "licensed-client");

  const bound = enforceBoundHost(auth, body?.host_id);
  if (!bound.ok) return jsonResponse({ ok: false, error: bound.error }, bound.status);
  const hostId = bound.hostId ? bound.hostId.slice(0, 64) : null;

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
  const panicKey = `ks_panic:${auth.tenantId}`;
  const [stored, panicRec] = await Promise.all([
    env.KILLSWITCH_KV.get(key, { type: "json" }),
    env.KILLSWITCH_KV.get(panicKey, { type: "json" }),
  ]);
  const state =
    stored && typeof stored === "object"
      ? { ...defaultKillswitchState(), ...stored }
      : defaultKillswitchState();
  const vendors = new Set(Array.isArray(state.disabled_vendors) ? state.disabled_vendors : []);
  const scopes = new Set(Array.isArray(state.disabled_scopes) ? state.disabled_scopes : []);
  const now = new Date().toISOString();
  const updatedBy = RESTORE_ACTIONS.has(action) ? `owner:${actor}` : actor;

  // Always preserve active panic from dedicated ks_panic key unless owner-verified resume
  state.master_panic = Boolean(state.master_panic || panicRec?.active);

  if (action === "panic") {
    state.master_panic = true;
    state.reason = reason || "Fleet panic triggered";
    await env.KILLSWITCH_KV.put(
      panicKey,
      JSON.stringify({
        active: true,
        reason: state.reason,
        updated_utc: now,
        updated_by: updatedBy,
      })
    );
  } else if (action === "resume") {
    state.master_panic = false;
    state.reason = reason || "Cleared by owner";
    await env.KILLSWITCH_KV.put(
      panicKey,
      JSON.stringify({
        active: false,
        reason: state.reason,
        updated_utc: now,
        updated_by: updatedBy,
      })
    );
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
  state.updated_utc = now;
  state.updated_by = updatedBy;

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
