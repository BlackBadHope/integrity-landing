/**
 * Cloudflare Pages Function: POST /api/creem-webhook
 * Official Creem.io webhook verification (HMAC-SHA256 hex in `creem-signature`
 * over raw unparsed request body) using native Web Crypto API (zero deps).
 */

import {
  MAX_WEBHOOK_BYTES,
  generatePrefixedKey,
  hmacSha256Hex,
  jsonResponse,
  sha256Hex,
  timingSafeEqualStr,
} from "../_lib/control_plane.js";

const REVOCATION_EVENTS = new Set([
  "subscription.canceled",
  "subscription.expired",
  "subscription.paused",
  "refund.created",
  "dispute.created",
]);

async function verifyCreemSignature(rawBody, headerSig, secret) {
  if (!headerSig || !secret) return false;
  const computed = await hmacSha256Hex(rawBody, secret);
  if (!computed) return false;
  return timingSafeEqualStr(computed, headerSig.trim().toLowerCase());
}

export async function onRequestPost(context) {
  const { request, env } = context;

  // CRITICAL: read raw body BEFORE JSON.parse (Creem signs exact raw text)
  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).length > MAX_WEBHOOK_BYTES) {
    return jsonResponse({ ok: false, error: "Payload too large" }, 413);
  }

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
  const eventId = String(event?.id || "").trim();
  const obj = event?.object || {};
  const rawObjId = String(obj.id || "").trim();
  const orderId = String(
    obj.order_id || obj.order?.id || (rawObjId.startsWith("ord_") ? rawObjId : "")
  ).trim();
  const subscriptionId = String(
    obj.subscription_id || obj.subscription?.id || (rawObjId.startsWith("sub_") ? rawObjId : "")
  ).trim();
  const productId = String(obj.product_id || obj.product?.id || "unknown").trim();
  const plan = String(obj.plan || obj.product?.name || productId).trim();
  const rawEmail = obj?.customer?.email || obj.customer_email || obj?.order?.customer?.email || "";
  const customerEmail = String(rawEmail).trim().toLowerCase() || "unknown";
  const now = new Date().toISOString();

  let licenseKey = null;

  if (eventType === "checkout.completed" || eventType === "subscription.active") {
    if (env?.LICENSES_KV) {
      // 1. Check immutable revocation tombstones (prevents replay resurrection)
      const [revokedOrd, revokedSub, subMapped] = await Promise.all([
        orderId ? env.LICENSES_KV.get(`revoked_ord:${orderId}`, { type: "json" }) : null,
        subscriptionId ? env.LICENSES_KV.get(`revoked_sub:${subscriptionId}`, { type: "json" }) : null,
        subscriptionId ? env.LICENSES_KV.get(`sub:${subscriptionId}`, { type: "json" }) : null,
      ]);

      const mappedOrderId = String(subMapped?.order_id || "").trim();
      const revokedMappedOrd =
        !revokedOrd && mappedOrderId && mappedOrderId !== orderId
          ? await env.LICENSES_KV.get(`revoked_ord:${mappedOrderId}`, { type: "json" })
          : null;

      if (revokedOrd || revokedSub || revokedMappedOrd || subMapped?.status === "revoked") {
        return jsonResponse({ ok: true, ignored: "revoked" }, 200);
      }

      // 2. Resolve existing license via lic:<orderId> or sub:<subscriptionId> -> lic:<mapped.order_id>
      const effectiveOrderId = orderId || mappedOrderId || subscriptionId || "unknown";
      const existing =
        effectiveOrderId && effectiveOrderId !== "unknown"
          ? await env.LICENSES_KV.get(`lic:${effectiveOrderId}`, { type: "json" })
          : null;

      if (existing?.status === "revoked") {
        return jsonResponse({ ok: true, ignored: "revoked" }, 200);
      }
      if (existing?.subscription_id && existing.subscription_id !== subscriptionId) {
        const revPrevSub = await env.LICENSES_KV.get(`revoked_sub:${existing.subscription_id}`, { type: "json" });
        if (revPrevSub) {
          return jsonResponse({ ok: true, ignored: "revoked" }, 200);
        }
      }

      const nativeKey = String(obj.license_key || obj.license?.key || "").trim();
      if (nativeKey) {
        licenseKey = nativeKey;
      } else if (existing?.license_key && existing.status === "active") {
        licenseKey = String(existing.license_key).trim();
      } else {
        licenseKey = generatePrefixedKey("IH");
      }

      // Never re-mint or restore owner_token once it has been claimed & burned
      let ownerToken = null;
      let ownerTokenHash = "";
      const ownerTokenClaimedUtc = existing?.owner_token_claimed_utc || null;
      if (ownerTokenClaimedUtc && existing?.owner_token_hash) {
        ownerTokenHash = String(existing.owner_token_hash).trim();
      } else if (existing?.owner_token && existing.status === "active") {
        ownerToken = String(existing.owner_token).trim();
        ownerTokenHash = existing.owner_token_hash
          ? String(existing.owner_token_hash).trim()
          : await sha256Hex(ownerToken);
      } else {
        ownerToken = generatePrefixedKey("IHO");
        ownerTokenHash = await sha256Hex(ownerToken);
      }

      const keyHash = await sha256Hex(licenseKey);
      const resolvedSubId = subscriptionId || existing?.subscription_id || null;
      const resolvedEmail = customerEmail !== "unknown" ? customerEmail : existing?.email || "unknown";
      const resolvedProductId = productId !== "unknown" ? productId : existing?.product_id || "unknown";
      const resolvedPlan = plan !== "unknown" ? plan : existing?.plan || resolvedProductId;

      const baseRecord = {
        key_hash: keyHash,
        owner_token_hash: ownerTokenHash,
        status: "active",
        event_type: eventType,
        last_event_id: eventId || existing?.last_event_id || null,
        order_id: effectiveOrderId,
        subscription_id: resolvedSubId,
        product_id: resolvedProductId,
        plan: resolvedPlan,
        email: resolvedEmail,
        updated_utc: now,
      };
      if (ownerTokenClaimedUtc) {
        baseRecord.owner_token_claimed_utc = ownerTokenClaimedUtc;
      }

      // `lic:<orderId>` stores plaintext license_key (and one-time owner_token until claimed)
      const licRecord = { ...baseRecord, license_key: licenseKey };
      if (ownerToken) licRecord.owner_token = ownerToken;
      await env.LICENSES_KV.put(`lic:${effectiveOrderId}`, JSON.stringify(licRecord));

      // `key:<keyHash>` NEVER stores plaintext license_key or plaintext owner_token
      await env.LICENSES_KV.put(`key:${keyHash}`, JSON.stringify(baseRecord));

      // Store subscription -> order mapping for sub_id-only webhook events
      if (resolvedSubId) {
        await env.LICENSES_KV.put(
          `sub:${resolvedSubId}`,
          JSON.stringify({
            order_id: effectiveOrderId,
            key_hash: keyHash,
            status: "active",
            updated_utc: now,
          })
        );
      }
    }
  } else if (REVOCATION_EVENTS.has(eventType)) {
    if (env?.LICENSES_KV) {
      const subMapped = subscriptionId
        ? await env.LICENSES_KV.get(`sub:${subscriptionId}`, { type: "json" })
        : null;
      let existing = orderId ? await env.LICENSES_KV.get(`lic:${orderId}`, { type: "json" }) : null;
      if (!existing && subMapped?.order_id) {
        existing = await env.LICENSES_KV.get(`lic:${subMapped.order_id}`, { type: "json" });
      }

      const targetOrderId = String(existing?.order_id || subMapped?.order_id || orderId || "").trim();
      const targetSubId = String(subscriptionId || existing?.subscription_id || "").trim();
      const targetKeyHash = String(existing?.key_hash || subMapped?.key_hash || "").trim();

      if (existing && targetOrderId) {
        existing.status = "revoked";
        existing.revoked_reason = eventType;
        existing.revoked_utc = now;
        existing.updated_utc = now;
        delete existing.owner_token;
        await env.LICENSES_KV.put(`lic:${targetOrderId}`, JSON.stringify(existing));
      }

      if (targetKeyHash) {
        const prevKeyRec =
          (await env.LICENSES_KV.get(`key:${targetKeyHash}`, { type: "json" })) ||
          (existing ? { ...existing } : { key_hash: targetKeyHash, order_id: targetOrderId || "unknown" });
        const safeKeyRec = {
          ...prevKeyRec,
          status: "revoked",
          revoked_reason: eventType,
          revoked_utc: now,
          updated_utc: now,
        };
        delete safeKeyRec.owner_token;
        delete safeKeyRec.license_key;
        await env.LICENSES_KV.put(`key:${targetKeyHash}`, JSON.stringify(safeKeyRec));
      }

      if (targetSubId) {
        await env.LICENSES_KV.put(
          `sub:${targetSubId}`,
          JSON.stringify({
            order_id: targetOrderId || null,
            key_hash: targetKeyHash || null,
            status: "revoked",
            revoked_reason: eventType,
            updated_utc: now,
          })
        );
        await env.LICENSES_KV.put(
          `revoked_sub:${targetSubId}`,
          JSON.stringify({
            revoked: true,
            reason: eventType,
            event_id: eventId || null,
            order_id: targetOrderId || null,
            revoked_utc: now,
          })
        );
      }

      if (targetOrderId) {
        await env.LICENSES_KV.put(
          `revoked_ord:${targetOrderId}`,
          JSON.stringify({
            revoked: true,
            reason: eventType,
            event_id: eventId || null,
            subscription_id: targetSubId || null,
            revoked_utc: now,
          })
        );
      }
    }
  }

  // Notify platform owner in Telegram (metadata only; never leak owner_token or license_key)
  if (env?.TELEGRAM_BOT_TOKEN && env?.TELEGRAM_CHAT_ID) {
    const lines = [
      `CREEM PAYMENT EVENT: ${eventType}`,
      `Order: ${orderId || "n/a"}`,
      subscriptionId ? `Subscription: ${subscriptionId}` : "",
      `Product: ${productId}`,
      `Customer: ${customerEmail}`,
    ].filter(Boolean);
    try {
      await fetch(
        `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          redirect: "error",
          signal: AbortSignal.timeout(4000),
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
