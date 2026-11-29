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

function toHex(buffer) {
  return [...new Uint8Array(buffer)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function verifyCreemSignature(rawBody, headerSig, secret) {
  if (!headerSig || !secret) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(rawBody));
  const computed = toHex(sigBuf);
  return timingSafeEqualHex(computed, headerSig.trim().toLowerCase());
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
    env.CREEM_WEBHOOK_SECRET
  );
  if (!valid) {
    return new Response(JSON.stringify({ ok: false, error: "Invalid signature" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return new Response(JSON.stringify({ ok: false, error: "Malformed JSON" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const eventType = String(event?.eventType || "unknown");
  const obj = event?.object || {};
  const orderId = String(obj.order_id || obj.id || "unknown");
  const productId = String(obj.product_id || "unknown");
  const customerEmail = String(obj?.customer?.email || obj.customer_email || "unknown");

  let licenseKey = null;

  if (eventType === "checkout.completed" || eventType === "subscription.active") {
    licenseKey = generateLicenseKey();
    if (env.LICENSES_KV) {
      const record = {
        license_key: licenseKey,
        status: "active",
        event_type: eventType,
        order_id: orderId,
        product_id: productId,
        email: customerEmail,
        updated_utc: new Date().toISOString(),
      };
      const keyHashBuf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(licenseKey));
      const keyHash = toHex(keyHashBuf);
      record.key_hash = keyHash;
      await env.LICENSES_KV.put(`lic:${orderId}`, JSON.stringify(record));
      await env.LICENSES_KV.put(`key:${keyHash}`, JSON.stringify(record));
    }
  } else if (eventType === "subscription.canceled" || eventType === "refund.created") {
    if (env.LICENSES_KV) {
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
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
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

  return new Response(JSON.stringify({ ok: true, received: eventType }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
