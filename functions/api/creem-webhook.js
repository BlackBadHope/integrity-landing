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
  resolvePlanLimits,
  sha256Hex,
  timingSafeEqualStr,
} from "../_lib/control_plane.js";

function sanitizeTenantId(raw) {
  const cleaned = String(raw || "")
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "-")
    .slice(0, 64);
  return cleaned.length >= 2 ? cleaned : "tenant-default";
}

/**
 * Optional Strangler v2 Billing Bridge: syncs plan tier / max_hosts / suspension
 * into Platform 2.0 `TenantDO` (`POST /api/v2/billing/provision`) whenever
 * `V2_CONTROL_PLANE_URL` (or `V2_CONTROL_PLANE` Service Binding) + `V2_BILLING_BRIDGE_SECRET`
 * are configured. Pure no-op when unconfigured (zero v1.3 regression).
 */
const WEBHOOK_RPC_DEADLINE_MS = 8000;

async function readBoundedBytes(request, maxBytes) {
  const declaredLen = Number.parseInt(request.headers.get("content-length") || "", 10);
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    return { tooLarge: true, bytes: null };
  }
  if (!request.body) {
    return { tooLarge: false, bytes: new Uint8Array(0) };
  }
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
    total += chunk.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return { tooLarge: true, bytes: null };
    }
    chunks.push(chunk);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { tooLarge: false, bytes: out };
}

async function syncV2BillingPlan(env, { tenantId, planTier, maxHosts, subscriptionId, reason, deadlineMs }) {
  const bridgeSecret = String(env?.V2_BILLING_BRIDGE_SECRET || "").trim();
  const baseUrl = String(env?.V2_CONTROL_PLANE_URL || "").trim().replace(/\/+$/, "");
  const hasBinding = Boolean(env?.V2_CONTROL_PLANE && typeof env.V2_CONTROL_PLANE.fetch === "function");
  if (!bridgeSecret || (!baseUrl && !hasBinding)) {
    return { synced: false, skipped: true };
  }
  const remainingMs = typeof deadlineMs === "number" ? Math.max(0, deadlineMs - Date.now()) : 4000;
  if (remainingMs < 250) {
    return { synced: false, status: 504, reason: "rpc_deadline_exhausted" };
  }

  const targetUrl = hasBinding
    ? "https://v2.internal/api/v2/billing/provision"
    : `${baseUrl}/api/v2/billing/provision`;
  const req = new Request(targetUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Integrity-Tenant": sanitizeTenantId(tenantId),
      "X-Billing-Bridge-Secret": bridgeSecret,
    },
    redirect: "error",
    signal: AbortSignal.timeout(Math.min(4000, remainingMs)),
    body: JSON.stringify({
      plan_tier: planTier,
      max_hosts: maxHosts,
      subscription_id: subscriptionId || null,
      reason: reason || "creem_webhook_sync",
    }),
  });

  try {
    const resp = hasBinding ? await env.V2_CONTROL_PLANE.fetch(req) : await fetch(req);
    return { synced: resp.ok, status: resp.status };
  } catch {
    return { synced: false, status: 0 };
  }
}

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

async function recordSubKeyHash(kv, subId, keyHash) {
  if (!kv || !subId || !keyHash) return;
  const raw = await kv.get(`sub_keys:${subId}`, { type: "json" });
  const list = Array.isArray(raw) ? raw.map((x) => String(x || "").trim()).filter(Boolean) : [];
  if (!list.includes(keyHash)) {
    list.push(keyHash);
    await kv.put(`sub_keys:${subId}`, JSON.stringify(list));
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const webhookDeadlineMs = Date.now() + WEBHOOK_RPC_DEADLINE_MS;

  // CRITICAL: bounded streaming read of raw bytes BEFORE JSON.parse (Creem signs exact raw text)
  const rawRead = await readBoundedBytes(request, MAX_WEBHOOK_BYTES);
  if (rawRead.tooLarge) {
    return jsonResponse({ ok: false, error: "Payload too large" }, 413);
  }
  const rawBody = new TextDecoder().decode(rawRead.bytes);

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

  if (!event || typeof event !== "object" || Array.isArray(event)) {
    return jsonResponse({ ok: false, error: "Missing order_id and subscription_id" }, 400);
  }
  const obj = event.object;
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return jsonResponse({ ok: false, error: "Missing order_id and subscription_id" }, 400);
  }

  const eventType = String(event.eventType || "unknown").trim();
  const eventId = String(event.id || "").trim();
  const rawObjId = String(obj.id || "").trim();
  const orderId = String(
    obj.order_id || obj.order?.id || (rawObjId.startsWith("ord_") ? rawObjId : "")
  ).trim();
  const subscriptionId = String(
    obj.subscription_id || obj.subscription?.id || (rawObjId.startsWith("sub_") ? rawObjId : "")
  ).trim();
  if (!orderId && !subscriptionId) {
    return jsonResponse({ ok: false, error: "Missing order_id and subscription_id" }, 400);
  }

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

      // 2. Check sub:<subscriptionId> FIRST (handles out-of-order subscription.active before checkout.completed)
      let existingBySub = null;
      if (subscriptionId) {
        if (mappedOrderId) {
          existingBySub = await env.LICENSES_KV.get(`lic:${mappedOrderId}`, { type: "json" });
        }
        if (!existingBySub && mappedOrderId !== subscriptionId) {
          existingBySub = await env.LICENSES_KV.get(`lic:${subscriptionId}`, { type: "json" });
        }
      }
      const existingByOrder =
        orderId && orderId !== mappedOrderId
          ? await env.LICENSES_KV.get(`lic:${orderId}`, { type: "json" })
          : orderId && orderId === mappedOrderId
            ? existingBySub
            : null;

      if (existingBySub?.status === "revoked" || existingByOrder?.status === "revoked") {
        return jsonResponse({ ok: true, ignored: "revoked" }, 200);
      }

      for (const cand of [existingBySub, existingByOrder]) {
        if (cand?.subscription_id && cand.subscription_id !== subscriptionId) {
          const revPrevSub = await env.LICENSES_KV.get(`revoked_sub:${cand.subscription_id}`, { type: "json" });
          if (revPrevSub) {
            return jsonResponse({ ok: true, ignored: "revoked" }, 200);
          }
        }
      }

      // Reuse active license already minted under sub:<subscriptionId> if present
      const existing =
        existingBySub?.license_key && existingBySub.status === "active"
          ? existingBySub
          : existingByOrder || existingBySub || null;
      const effectiveOrderId = orderId || mappedOrderId || subscriptionId;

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
      const claimedRecord = existingBySub?.owner_token_claimed_utc
        ? existingBySub
        : existingByOrder?.owner_token_claimed_utc
          ? existingByOrder
          : null;
      const ownerTokenClaimedUtc = claimedRecord?.owner_token_claimed_utc || null;
      if (ownerTokenClaimedUtc && (claimedRecord?.owner_token_hash || existing?.owner_token_hash)) {
        ownerTokenHash = String(claimedRecord?.owner_token_hash || existing?.owner_token_hash).trim();
      } else if (existing?.owner_token && existing.status === "active") {
        ownerToken = String(existing.owner_token).trim();
        ownerTokenHash = existing.owner_token_hash
          ? String(existing.owner_token_hash).trim()
          : await sha256Hex(ownerToken);
      } else if (existing?.owner_token_hash && existing.status === "active") {
        ownerTokenHash = String(existing.owner_token_hash).trim();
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

      // Keep any prior out-of-order alias (e.g. `lic:sub_...`) synced to the same license
      if (mappedOrderId && mappedOrderId !== effectiveOrderId && existingBySub) {
        await env.LICENSES_KV.put(`lic:${mappedOrderId}`, JSON.stringify(licRecord));
      }

      // `key:<keyHash>` NEVER stores plaintext license_key or plaintext owner_token
      await env.LICENSES_KV.put(`key:${keyHash}`, JSON.stringify(baseRecord));

      // Store subscription -> order mapping & append all associated key hashes to `sub_keys:<subId>`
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
        await recordSubKeyHash(env.LICENSES_KV, resolvedSubId, keyHash);
        for (const prevHash of [subMapped?.key_hash, existingBySub?.key_hash, existingByOrder?.key_hash]) {
          const cleanPrev = String(prevHash || "").trim();
          if (cleanPrev && cleanPrev !== keyHash) {
            await recordSubKeyHash(env.LICENSES_KV, resolvedSubId, cleanPrev);
          }
        }
      }

      // Strangler v2 bridge: provision tenant plan_tier & max_hosts in Platform 2.0 TenantDO
      const planLimits = resolvePlanLimits(resolvedProductId, resolvedPlan);
      await syncV2BillingPlan(env, {
        tenantId: `tenant-${resolvedSubId || effectiveOrderId}`,
        planTier: planLimits.tier || "pro",
        maxHosts: Number.isInteger(planLimits.max_hosts) ? planLimits.max_hosts : 3,
        subscriptionId: resolvedSubId,
        reason: `creem:${eventType}`,
        deadlineMs: webhookDeadlineMs,
      });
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
      if (!existing && subscriptionId) {
        existing = await env.LICENSES_KV.get(`lic:${subscriptionId}`, { type: "json" });
      }

      const targetOrderId = String(existing?.order_id || subMapped?.order_id || orderId || "").trim();
      const targetSubId = String(subscriptionId || existing?.subscription_id || "").trim();

      const orderIdsToRevoke = new Set(
        [orderId, targetOrderId, subMapped?.order_id, existing?.order_id, targetSubId]
          .map((x) => String(x || "").trim())
          .filter(Boolean)
      );

      const keyHashesToRevoke = new Set(
        [existing?.key_hash, subMapped?.key_hash]
          .map((x) => String(x || "").trim())
          .filter(Boolean)
      );
      if (targetSubId) {
        const subKeys = await env.LICENSES_KV.get(`sub_keys:${targetSubId}`, { type: "json" });
        if (Array.isArray(subKeys)) {
          for (const kh of subKeys) {
            const clean = String(kh || "").trim();
            if (clean) keyHashesToRevoke.add(clean);
          }
        }
      }

      for (const oid of orderIdsToRevoke) {
        const licRec = await env.LICENSES_KV.get(`lic:${oid}`, { type: "json" });
        if (licRec && typeof licRec === "object") {
          if (licRec.key_hash) keyHashesToRevoke.add(String(licRec.key_hash).trim());
          licRec.status = "revoked";
          licRec.revoked_reason = eventType;
          licRec.revoked_utc = now;
          licRec.updated_utc = now;
          delete licRec.owner_token;
          await env.LICENSES_KV.put(`lic:${oid}`, JSON.stringify(licRec));
        }
        await env.LICENSES_KV.put(
          `revoked_ord:${oid}`,
          JSON.stringify({
            revoked: true,
            reason: eventType,
            event_id: eventId || null,
            subscription_id: targetSubId || null,
            revoked_utc: now,
          })
        );
      }

      const primaryKeyHash = String(existing?.key_hash || subMapped?.key_hash || [...keyHashesToRevoke][0] || "").trim();
      for (const kh of keyHashesToRevoke) {
        const prevKeyRec =
          (await env.LICENSES_KV.get(`key:${kh}`, { type: "json" })) ||
          (existing ? { ...existing } : { key_hash: kh, order_id: targetOrderId || targetSubId });
        const safeKeyRec = {
          ...prevKeyRec,
          key_hash: kh,
          status: "revoked",
          revoked_reason: eventType,
          revoked_utc: now,
          updated_utc: now,
        };
        delete safeKeyRec.owner_token;
        delete safeKeyRec.license_key;
        await env.LICENSES_KV.put(`key:${kh}`, JSON.stringify(safeKeyRec));
      }

      if (targetSubId) {
        await env.LICENSES_KV.put(
          `sub:${targetSubId}`,
          JSON.stringify({
            order_id: targetOrderId || null,
            key_hash: primaryKeyHash || null,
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

      // Strangler v2 bridge: suspend tenant in Platform 2.0 TenantDO on revocation
      if (targetSubId || targetOrderId) {
        await syncV2BillingPlan(env, {
          tenantId: `tenant-${targetSubId || targetOrderId}`,
          planTier: "suspended",
          maxHosts: 0,
          subscriptionId: targetSubId || null,
          reason: `creem:${eventType}`,
          deadlineMs: webhookDeadlineMs,
        });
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
