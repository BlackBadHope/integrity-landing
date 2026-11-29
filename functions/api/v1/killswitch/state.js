/**
 * Cloudflare Pages Function: GET|POST /api/v1/killswitch/state
 * Central Fleet Killswitch API (Tighten-Only for Agents, Owner-Only Restore).
 *
 * Security invariant:
 *   - Any licensed machine/agent (Authorization: Bearer <license_key>) can read state
 *     or TIGHTEN access (`panic`, `off`, `scope-off`).
 *   - Restoring access (`resume`, `on`, `scope-on`) REQUIRES `X-Owner-Admin-Token`
 *     matched timing-safely against `OWNER_ADMIN_SECRET`. A compromised agent key
 *     can NEVER un-trip the central fleet killswitch.
 */

import {
  authenticateLicense,
  jsonResponse,
  verifyOwnerAdminToken,
} from "../../../_lib/control_plane.js";

const TIGHTEN_ACTIONS = new Set(["panic", "off", "scope-off"]);
const RESTORE_ACTIONS = new Set(["resume", "on", "scope-on"]);
const SAFE_NAME_RE = /^[a-z0-9_-]{1,32}$/;

function defaultState() {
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
    state: stored || defaultState(),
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
  const actor = String(body?.actor || "licensed-client").trim().slice(0, 64);

  if (!TIGHTEN_ACTIONS.has(action) && !RESTORE_ACTIONS.has(action)) {
    return jsonResponse(
      { ok: false, error: "Unsupported action. Use panic, off, scope-off, resume, on, or scope-on." },
      400
    );
  }

  if (RESTORE_ACTIONS.has(action) && !verifyOwnerAdminToken(request, env)) {
    return jsonResponse(
      {
        ok: false,
        error: `REFUSED: '${action}' restores fleet access and requires a valid X-Owner-Admin-Token.`,
      },
      403
    );
  }

  if (action !== "panic" && action !== "resume" && !SAFE_NAME_RE.test(target)) {
    return jsonResponse({ ok: false, error: "Invalid target vendor/scope name." }, 400);
  }

  const key = `ks:${auth.tenantId}`;
  const state = (await env.KILLSWITCH_KV.get(key, { type: "json" })) || defaultState();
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
  return jsonResponse({ ok: true, tenant_id: auth.tenantId, state });
}
