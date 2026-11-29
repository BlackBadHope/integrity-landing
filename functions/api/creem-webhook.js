/**
 * Cloudflare Pages Function: POST /api/creem-webhook
 * Official Creem.io webhook verification (HMAC-SHA256 hex in `creem-signature`
 * over raw unparsed request body) using native Web Crypto API (zero deps).
 *
 * Required Cloudflare Pages Secrets:
 *   - CREEM_WEBHOOK_SECRET  (from Creem Dashboard -> Developers -> Webhooks)
 * Optional Bindings:
 *   - LICENSES_KV           (KV Namespace — stores active customer licenses)
 *   - TELEGRAM_BOT_TOKEN    (Encrypted secret — notifies owner on paid order)
 *   - TELEGRAM_CHAT_ID      (Encrypted secret — owner's Telegram chat id)
 */

import {
  hmacSha256Hex,
  jsonResponse,
  sha256Hex,
  timingSafeEqualStr,
  toHex,
} from "../_lib/control_plane.js";

async function verifyCreemSignature(rawBody, headerSig, secret) {
  if (!headerSig || !secret) return false;
  const computed = await hmacSha256Hex(rawBody, secret);
  if (!computed) return false;
  return timingSafeEqualStr(computed, headerSig.trim().toLowerCase());
}

function generateLicenseKey() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return "IH-" + toHex(bytes).toUpperCase().match(/.{1,4}/g).join("-");
}

export async function onRequestPost(context) {
  const { request, env } = context;

  // CRITICAL: read raw body BEFORE JSON.parse (Creem signs exact raw text)
  const rawBody = await request.text();
  const headerSig = request.headers.get("creem-signature") || "";

  const valid = await verifyCreemSignature(
    rawBody,
    headerSig,
    env?.CREEM_WEBHOOK_SECRET
  );
  if (!valid) {
    return jsonResponse({ ok: false, error: "Invalid signature" }, 401);
  }

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ ok: false, error: "Malformed JSON" }, 400);
  }

  const eventType = String(event?.eventType || "unknown").trim();
  const obj = event?.object || {};
  const orderId = String(obj.order_id || obj.order?.id || obj.id || "unknown").trim();
  const productId = String(obj.product_id || obj.product?.id || "unknown").trim();
  const plan = String(obj.plan || obj.product?.name || productId).trim();
  const rawEmail = obj?.customer?.email || obj.customer_email || obj?.order?.customer?.email || "";
  const customerEmail = String(rawEmail).trim().toLowerCase() || "unknown";

  let licenseKey = null;

  if (eventType === "checkout.completed" || eventType === "subscription.active") {
    const nativeKey = String(obj.license_key || obj.license?.key || "").trim();
    const existing = env?.LICENSES_KV
      ? await env.LICENSES_KV.get(`lic:${orderId}`, { type: "json" })
      : null;

    if (nativeKey) {
      licenseKey = nativeKey;
    } else if (existing?.license_key && existing.status === "active") {
      licenseKey = String(existing.license_key).trim();
    } else {
      licenseKey = generateLicenseKey();
    }

    if (env?.LICENSES_KV) {
      const keyHash = await sha256Hex(licenseKey);
      const record = {
        license_key: licenseKey,
        key_hash: keyHash,
        status: "active",
        event_type: eventType,
        order_id: orderId,
        product_id: productId,
        plan,
        email: customerEmail,
        updated_utc: new Date().toISOString(),
      };
      await env.LICENSES_KV.put(`lic:${orderId}`, JSON.stringify(record));
      await env.LICENSES_KV.put(`key:${keyHash}`, JSON.stringify(record));
    }
  } else if (eventType === "subscription.canceled" || eventType === "refund.created") {
    if (env?.LICENSES_KV) {
      const existing = await env.LICENSES_KV.get(`lic:${orderId}`, { type: "json" });
      if (existing) {
        existing.status = "revoked";
        existing.revoked_reason = eventType;
        existing.updated_utc = new Date().toISOString();
        await env.LICENSES_KV.put(`lic:${orderId}`, JSON.stringify(existing));
        if (existing.key_hash) {
          await env.LICENSES_KV.put(`key:${existing.key_hash}`, JSON.stringify(existing));
        }
      }
    }
  }

  // Notify owner in Telegram
  if (env?.TELEGRAM_BOT_TOKEN && env?.TELEGRAM_CHAT_ID) {
    const lines = [
      `CREEM PAYMENT EVENT: ${eventType}`,
      `Order: ${orderId}`,
      `Product: ${productId}`,
      `Customer: ${customerEmail}`,
    ];
    if (licenseKey) lines.push(`Issued Key: ${licenseKey}`);
    try {
      await fetch(
        `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: env.TELEGRAM_CHAT_ID,
            text: lines.join("\n"),
            disable_web_page_preview: true,
          }),
        }
      );
    } catch {
      // Non-blocking notification
    }
  }

  return jsonResponse({ ok: true, received: eventType }, 200);
}
