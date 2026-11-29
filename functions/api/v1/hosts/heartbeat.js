/**
 * Cloudflare Pages Function: POST|DELETE /api/v1/hosts/heartbeat
 * Reports host liveness, active agent vendors, and optional local block events to the Cloud Dashboard.
 * Enforces plan host limits (Pro 3 / Team 15 / Enterprise unlimited) and owner-only host removal.
 */

import {
  MAX_BODY_BYTES,
  appendAuditEvent,
  authenticateLicense,
  enforceBoundHost,
  jsonResponse,
  readJsonBody,
  recordHostActivity,
  resolveActor,
  sendTenantAlert,
  verifyTenantOwnerToken,
} from "../../../_lib/control_plane.js";
import { readEffectiveKillswitchState } from "../killswitch/state.js";

const SAFE_ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;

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

  const bound = enforceBoundHost(auth, body?.host_id);
  if (!bound.ok) return jsonResponse({ ok: false, error: bound.error }, bound.status);
  const hostId = String(bound.hostId || "").trim();
  if (!SAFE_ID_RE.test(hostId)) {
    return jsonResponse({ ok: false, error: "Invalid or missing host_id." }, 400);
  }

  const eventType = String(body?.event_type || "heartbeat").trim().toLowerCase();
  const osName = String(body?.os || "unknown").trim().slice(0, 48);
  const agents = Array.isArray(body?.agents)
    ? body.agents.map((a) => String(a).trim().slice(0, 32)).filter(Boolean).slice(0, 12)
    : [];
  const cliVersion = body?.cli_version ? String(body.cli_version).trim().slice(0, 24) : null;

  const reg = await recordHostActivity(
    env,
    auth.tenantId,
    { host_id: hostId, os: osName, agents, cli_version: cliVersion, last_event: eventType },
    auth.limits?.max_hosts || 3
  );
  if (!reg.ok) {
    return jsonResponse({ ok: false, error: reg.error }, reg.status || 400);
  }

  let alertResult = null;
  if (eventType === "block") {
    const actor = resolveActor(auth, body?.actor || agents[0], "agent");
    const action = String(body?.action || "tool").trim().slice(0, 64);
    const reason = String(body?.reason || "Blocked by Integrity Killswitch").trim().slice(0, 240);
    await appendAuditEvent(env, auth.tenantId, {
      type: "block",
      actor,
      host_id: hostId,
      target: action,
      detail: reason,
    });
    alertResult = await sendTenantAlert(
      env,
      auth.tenantId,
      "block",
      `🛑 INTEGRITY HARNESS — AGENT ACTION BLOCKED (${hostId})`,
      [`Agent: ${actor}`, `Action: ${action}`, `Reason: ${reason}`]
    );
  }

  const ksState = await readEffectiveKillswitchState(env, auth.tenantId);
  return jsonResponse({
    ok: true,
    tenant_id: auth.tenantId,
    host: reg.host,
    host_count: reg.host_count,
    max_hosts: auth.limits?.max_hosts || 3,
    killswitch: ksState,
    alerts: alertResult,
  });
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  const auth = await authenticateLicense(request, env);
  if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);
  if (!env.KILLSWITCH_KV) {
    return jsonResponse({ ok: false, error: "KILLSWITCH_KV binding is not configured." }, 503);
  }

  const isOwner = await verifyTenantOwnerToken(request, env, auth);
  if (!isOwner) {
    return jsonResponse(
      { ok: false, error: "REFUSED: Removing a connected host requires a valid X-Owner-Admin-Token." },
      403
    );
  }

  const url = new URL(request.url);
  let hostId = String(url.searchParams.get("host_id") || "").trim();
  if (!hostId) {
    const parsed = await readJsonBody(request, MAX_BODY_BYTES);
    if (!parsed.ok && parsed.status === 413) {
      return jsonResponse({ ok: false, error: parsed.error }, 413);
    }
    if (parsed.ok) {
      hostId = String(parsed.body?.host_id || "").trim();
    }
  }
  if (!SAFE_ID_RE.test(hostId)) {
    return jsonResponse({ ok: false, error: "Invalid or missing host_id." }, 400);
  }

  const key = `hosts:${auth.tenantId}`;
  const raw = (await env.KILLSWITCH_KV.get(key, { type: "json" })) || {};
  const map = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  if (!map[hostId]) {
    return jsonResponse({ ok: false, error: "Host not found." }, 404);
  }

  delete map[hostId];
  await env.KILLSWITCH_KV.put(key, JSON.stringify(map));

  await appendAuditEvent(env, auth.tenantId, {
    type: "host_removed",
    actor: "owner:dashboard",
    host_id: hostId,
    target: hostId,
    detail: `Removed host '${hostId}' from connected fleet`,
  });

  return jsonResponse({
    ok: true,
    tenant_id: auth.tenantId,
    host_id: hostId,
    status: "removed",
    host_count: Object.keys(map).length,
    max_hosts: auth.limits?.max_hosts || 3,
  });
}
