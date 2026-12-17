/**
 * Cloudflare Pages Function: GET|POST /api/v1/alerts/config
 * Per-tenant Telegram & Slack/Discord webhook alerting configuration (owner-only writes).
 * Never returns plaintext bot tokens or webhook secrets back to the browser.
 */

import {
  MAX_BODY_BYTES,
  appendAuditEvent,
  authenticateLicense,
  jsonResponse,
  readJsonBody,
  sendTenantAlert,
  validateWebhookUrl,
  verifyTenantOwnerToken,
} from "../../../_lib/control_plane.js";

const VALID_EVENTS = new Set(["panic", "resume", "block"]);

function maskAlerts(cfg) {
  const safe = cfg && typeof cfg === "object" ? cfg : {};
  const slackCheck = validateWebhookUrl(safe.slack_webhook_url || "");
  return {
    telegram_configured: Boolean(safe.telegram_bot_token && safe.telegram_chat_id),
    telegram_chat_id: safe.telegram_chat_id ? String(safe.telegram_chat_id) : "",
    slack_configured: Boolean(safe.slack_webhook_url),
    slack_host: safe.slack_webhook_url && slackCheck.ok ? slackCheck.host : "",
    events: Array.isArray(safe.events) ? safe.events : ["panic", "resume", "block"],
    updated_utc: safe.updated_utc || null,
  };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await authenticateLicense(request, env);
  if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);
  if (!env.KILLSWITCH_KV) {
    return jsonResponse({ ok: false, error: "KILLSWITCH_KV binding is not configured." }, 503);
  }
  const cfg = (await env.KILLSWITCH_KV.get(`alerts:${auth.tenantId}`, { type: "json" })) || {};
  return jsonResponse({ ok: true, tenant_id: auth.tenantId, alerts: maskAlerts(cfg) });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await authenticateLicense(request, env);
  if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);
  if (!env.KILLSWITCH_KV) {
    return jsonResponse({ ok: false, error: "KILLSWITCH_KV binding is not configured." }, 503);
  }

  const isOwner = await verifyTenantOwnerToken(request, env, auth);
  if (!isOwner) {
    return jsonResponse(
      { ok: false, error: "REFUSED: Updating or testing alert webhooks requires a valid X-Owner-Admin-Token." },
      403
    );
  }

  const parsed = await readJsonBody(request, MAX_BODY_BYTES);
  if (!parsed.ok) return jsonResponse({ ok: false, error: parsed.error }, parsed.status);
  const body = parsed.body;

  const key = `alerts:${auth.tenantId}`;
  const current = (await env.KILLSWITCH_KV.get(key, { type: "json" })) || {};

  if (body?.action === "test") {
    const res = await sendTenantAlert(
      env,
      auth.tenantId,
      "test",
      "🔔 INTEGRITY HARNESS — TEST ALERT",
      [
        `Tenant: ${auth.tenantId}`,
        `Plan: ${auth.license.plan || auth.limits?.label || "Pro"}`,
        "Your Telegram/Slack killswitch alert channel is connected and verified.",
      ]
    );
    return jsonResponse({ ok: true, test_result: res, alerts: maskAlerts(current) });
  }

  const next = { ...current };

  if ("telegram_bot_token" in body) {
    const tok = String(body.telegram_bot_token || "").trim();
    if (tok && !/^[0-9]{5,16}:[A-Za-z0-9_-]{20,80}$/.test(tok)) {
      return jsonResponse({ ok: false, error: "Invalid Telegram bot token format." }, 400);
    }
    next.telegram_bot_token = tok;
  }
  if ("telegram_chat_id" in body) {
    const cid = String(body.telegram_chat_id || "").trim();
    if (cid && !/^-?[0-9]{4,24}$/.test(cid)) {
      return jsonResponse({ ok: false, error: "Invalid Telegram chat_id (numeric ID expected)." }, 400);
    }
    next.telegram_chat_id = cid;
  }
  if ("slack_webhook_url" in body) {
    const check = validateWebhookUrl(body.slack_webhook_url);
    if (!check.ok) return jsonResponse({ ok: false, error: check.error }, 400);
    next.slack_webhook_url = check.url;
  }
  if (Array.isArray(body?.events)) {
    next.events = [...new Set(body.events.map((e) => String(e).toLowerCase()).filter((e) => VALID_EVENTS.has(e)))];
  } else if (!Array.isArray(next.events)) {
    next.events = ["panic", "resume", "block"];
  }
  next.updated_utc = new Date().toISOString();

  await env.KILLSWITCH_KV.put(key, JSON.stringify(next));
  await appendAuditEvent(env, auth.tenantId, {
    type: "alert_updated",
    actor: "owner:dashboard",
    detail: `Alerts updated (telegram=${Boolean(next.telegram_bot_token && next.telegram_chat_id)}, slack=${Boolean(next.slack_webhook_url)})`,
  });

  return jsonResponse({ ok: true, alerts: maskAlerts(next) });
}
