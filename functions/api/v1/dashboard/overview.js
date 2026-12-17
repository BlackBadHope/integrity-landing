/**
 * Cloudflare Pages Function: GET /api/v1/dashboard/overview
 * Aggregated read-only Control Plane snapshot for the Cloud Fleet Dashboard (/dashboard.html).
 * Never exposes secret tokens, raw email addresses, or raw Creem order IDs.
 */

import {
  authenticateLicense,
  jsonResponse,
  maskEmail,
  maskOrderRef,
  validateWebhookUrl,
  verifyTenantOwnerToken,
} from "../../../_lib/control_plane.js";
import { readEffectiveKillswitchState } from "../killswitch/state.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await authenticateLicense(request, env);
  if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);

  const tenantId = auth.tenantId;
  const ownerUnlocked = await verifyTenantOwnerToken(request, env, auth);

  const [ksState, hostsRaw, auditRaw, witnessRaw, subkeysRaw, alertsRaw] = await Promise.all([
    readEffectiveKillswitchState(env, tenantId),
    env.KILLSWITCH_KV ? env.KILLSWITCH_KV.get(`hosts:${tenantId}`, { type: "json" }) : null,
    env.KILLSWITCH_KV ? env.KILLSWITCH_KV.get(`audit:${tenantId}`, { type: "json" }) : null,
    env.WITNESS_KV ? env.WITNESS_KV.get(`recent:${tenantId}`, { type: "json" }) : null,
    env.LICENSES_KV ? env.LICENSES_KV.get(`subkeys:${tenantId}`, { type: "json" }) : null,
    env.KILLSWITCH_KV ? env.KILLSWITCH_KV.get(`alerts:${tenantId}`, { type: "json" }) : null,
  ]);

  const hostsMap = hostsRaw && typeof hostsRaw === "object" && !Array.isArray(hostsRaw) ? hostsRaw : {};
  const hosts = Object.values(hostsMap).sort((a, b) =>
    String(b.last_seen_utc || "").localeCompare(String(a.last_seen_utc || ""))
  );

  const subkeys = Array.isArray(subkeysRaw) ? subkeysRaw : [];
  const alertsCfg = alertsRaw && typeof alertsRaw === "object" ? alertsRaw : {};
  const slackCheck = validateWebhookUrl(alertsCfg.slack_webhook_url || "");

  const licenseInfo = {
    plan: auth.license.plan || auth.limits.label,
    product_id: auth.license.product_id || "unknown",
    email: maskEmail(auth.license.email),
    status: auth.license.status,
    limits: auth.limits,
  };
  if (auth.role === "license") {
    licenseInfo.order_ref = maskOrderRef(auth.license.order_id);
  }

  return jsonResponse({
    ok: true,
    tenant_id: tenantId,
    role: auth.role,
    owner_unlocked: ownerUnlocked,
    license: licenseInfo,
    killswitch: ksState,
    hosts,
    recent_witness: Array.isArray(witnessRaw) ? witnessRaw : [],
    audit_logs: Array.isArray(auditRaw) ? auditRaw : [],
    subkeys: subkeys.map((k) => ({
      subkey_id: k.subkey_id,
      label: k.label,
      host_id: k.host_id || null,
      prefix: k.prefix || "IHA-****",
      status: k.status,
      created_utc: k.created_utc,
      revoked_utc: k.revoked_utc || null,
    })),
    alerts: {
      telegram_configured: Boolean(alertsCfg.telegram_bot_token && alertsCfg.telegram_chat_id),
      telegram_chat_id: alertsCfg.telegram_chat_id ? String(alertsCfg.telegram_chat_id) : "",
      slack_configured: Boolean(alertsCfg.slack_webhook_url),
      slack_host: alertsCfg.slack_webhook_url && slackCheck.ok ? slackCheck.host : "",
      events: Array.isArray(alertsCfg.events) ? alertsCfg.events : ["panic", "resume", "block"],
      updated_utc: alertsCfg.updated_utc || null,
    },
    server_utc: new Date().toISOString(),
  });
}
