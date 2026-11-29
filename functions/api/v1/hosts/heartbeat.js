/**
 * Cloudflare Pages Function: POST /api/v1/hosts/heartbeat
 * Reports host liveness, active agent vendors, and optional local block events to the Cloud Dashboard.
 * Enforces plan host limits (Pro 3 / Team 15 / Enterprise unlimited).
 */

import {
  appendAuditEvent,
  authenticateLicense,
  jsonResponse,
  recordHostActivity,
  sendTenantAlert,
} from "../../../_lib/control_plane.js";
import { defaultKillswitchState } from "../killswitch/state.js";

const SAFE_ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;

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

  const hostId = String(body?.host_id || auth.boundHostId || "").trim();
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
    const actor = String(body?.actor || agents[0] || "agent").trim().slice(0, 64);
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

  const ksState = (await env.KILLSWITCH_KV.get(`ks:${auth.tenantId}`, { type: "json" })) || defaultKillswitchState();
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
