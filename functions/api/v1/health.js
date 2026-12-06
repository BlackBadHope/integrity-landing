/**
 * Cloudflare Pages Function: GET /api/v1/health
 * Public read-only status & capability discovery for Integrity Harness Cloud Control Plane.
 */

import { SERVICE_NAME, SERVICE_VERSION, jsonResponse, timingSafeEqualStr } from "../../_lib/control_plane.js";

export async function onRequestGet(context) {
  const env = context?.env || {};
  const request = context?.request;
  const ownerHeader = String(request?.headers?.get?.("X-Owner-Token") || "").trim();
  const isOwnerAuthed = Boolean(
    env.OWNER_ADMIN_SECRET && ownerHeader && timingSafeEqualStr(ownerHeader, String(env.OWNER_ADMIN_SECRET))
  );

  const payload = {
    ok: true,
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    timestamp_utc: new Date().toISOString(),
    endpoints: [
      "GET /api/v1/health",
      "POST /api/waitlist",
      "POST /api/creem-webhook",
      "POST /api/v1/license/claim",
      "GET|POST /api/v1/witness/notarize",
      "GET|POST /api/v1/killswitch/state",
      "GET /api/v1/dashboard/overview",
      "POST|DELETE /api/v1/hosts/heartbeat",
      "GET|POST|DELETE /api/v1/keys/manage",
      "GET|POST /api/v1/alerts/config",
      "GET /api/v1/bot-radar",
      "GET /.well-known/jwks.json",
      "GET|POST|PUT|DELETE /api/v2/*",
    ],
  };

  if (isOwnerAuthed) {
    payload.bindings = {
      waitlist_kv: Boolean(env.WAITLIST_KV),
      licenses_kv: Boolean(env.LICENSES_KV),
      witness_kv: Boolean(env.WITNESS_KV),
      killswitch_kv: Boolean(env.KILLSWITCH_KV),
      witness_signing_configured: Boolean(env.WITNESS_SIGNING_SECRET),
      owner_admin_configured: Boolean(env.OWNER_ADMIN_SECRET),
      creem_webhook_configured: Boolean(env.CREEM_WEBHOOK_SECRET),
      v2_control_plane_configured: Boolean(
        env.V2_CONTROL_PLANE || env.CONTROL_PLANE_ORIGIN || env.V2_CONTROL_PLANE_URL
      ),
    };
  }

  return jsonResponse(payload);
}
