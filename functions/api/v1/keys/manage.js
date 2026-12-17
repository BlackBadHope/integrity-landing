/**
 * Cloudflare Pages Function: GET|POST|DELETE /api/v1/keys/manage
 * Team Agent Sub-Key Management (`IHA-...` keys scoped to agent/host role).
 *
 * Security invariant:
 *   - Scoped `IHA-...` sub-keys can authenticate heartbeats, witness notarizations,
 *     and tighten-only killswitch calls, but can NEVER call `resume`, `keys/manage` write,
 *     or `alerts/config` write.
 *   - Creating or revoking sub-keys REQUIRES a valid `X-Owner-Admin-Token` (`IHO-...` or platform admin).
 *   - Plaintext `IHA-...` is returned ONCE at creation; only SHA-256 hash + masked prefix are stored.
 */

import {
  MAX_BODY_BYTES,
  appendAuditEvent,
  authenticateLicense,
  generatePrefixedKey,
  jsonResponse,
  readJsonBody,
  sha256Hex,
  verifyTenantOwnerToken,
} from "../../../_lib/control_plane.js";

const SAFE_ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await authenticateLicense(request, env);
  if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);
  if (!env.LICENSES_KV) return jsonResponse({ ok: false, error: "LICENSES_KV binding is not configured." }, 503);

  const list = (await env.LICENSES_KV.get(`subkeys:${auth.tenantId}`, { type: "json" })) || [];
  const items = (Array.isArray(list) ? list : []).map((k) => ({
    subkey_id: k.subkey_id,
    label: k.label,
    host_id: k.host_id || null,
    prefix: k.prefix,
    status: k.status,
    created_utc: k.created_utc,
    revoked_utc: k.revoked_utc || null,
  }));
  return jsonResponse({
    ok: true,
    tenant_id: auth.tenantId,
    max_subkeys: auth.limits?.max_subkeys || 5,
    subkeys: items,
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await authenticateLicense(request, env);
  if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);
  if (!env.LICENSES_KV) return jsonResponse({ ok: false, error: "LICENSES_KV binding is not configured." }, 503);

  const isOwner = await verifyTenantOwnerToken(request, env, auth);
  if (!isOwner) {
    return jsonResponse(
      { ok: false, error: "REFUSED: Creating team sub-keys requires a valid X-Owner-Admin-Token." },
      403
    );
  }

  const parsed = await readJsonBody(request, MAX_BODY_BYTES);
  if (!parsed.ok) return jsonResponse({ ok: false, error: parsed.error }, parsed.status);
  const body = parsed.body;

  const label = String(body?.label || "").trim().slice(0, 64);
  const hostId = body?.host_id ? String(body.host_id).trim() : null;
  if (!label) return jsonResponse({ ok: false, error: "Key label is required (e.g. 'ci-runner-linux')." }, 400);
  if (hostId && !SAFE_ID_RE.test(hostId)) {
    return jsonResponse({ ok: false, error: "Invalid host_id format." }, 400);
  }

  const listKey = `subkeys:${auth.tenantId}`;
  const raw = (await env.LICENSES_KV.get(listKey, { type: "json" })) || [];
  const list = Array.isArray(raw) ? raw : [];
  const activeCount = list.filter((k) => k.status === "active").length;
  const maxSubkeys = auth.limits?.max_subkeys || 5;
  if (activeCount >= maxSubkeys) {
    return jsonResponse(
      { ok: false, error: `Active sub-key limit reached (${maxSubkeys} on your current plan). Revoke an unused key first.` },
      403
    );
  }

  const subkeyPlain = generatePrefixedKey("IHA");
  const subkeyHash = await sha256Hex(subkeyPlain);
  const subkeyId = `sk_${subkeyHash.slice(0, 12)}`;
  const prefix = `${subkeyPlain.slice(0, 11)}...${subkeyPlain.slice(-4)}`;
  const now = new Date().toISOString();

  const meta = {
    subkey_id: subkeyId,
    key_hash: subkeyHash,
    parent_key_hash: auth.license.key_hash,
    tenant_id: auth.tenantId,
    label,
    host_id: hostId,
    prefix,
    role: "agent",
    status: "active",
    created_utc: now,
  };

  await env.LICENSES_KV.put(`subkey:${subkeyHash}`, JSON.stringify(meta));
  list.unshift(meta);
  await env.LICENSES_KV.put(listKey, JSON.stringify(list));

  await appendAuditEvent(env, auth.tenantId, {
    type: "key_created",
    actor: "owner:dashboard",
    host_id: hostId,
    target: subkeyId,
    detail: `Issued scoped agent sub-key '${label}' (${prefix})`,
  });

  return jsonResponse(
    {
      ok: true,
      subkey_id: subkeyId,
      agent_key: subkeyPlain,
      label,
      host_id: hostId,
      prefix,
      role: "agent",
      created_utc: now,
      note: "Copy this IHA-... key now — it is shown once and cannot be retrieved again.",
    },
    201
  );
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  const auth = await authenticateLicense(request, env);
  if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);
  if (!env.LICENSES_KV) return jsonResponse({ ok: false, error: "LICENSES_KV binding is not configured." }, 503);

  const isOwner = await verifyTenantOwnerToken(request, env, auth);
  if (!isOwner) {
    return jsonResponse(
      { ok: false, error: "REFUSED: Revoking team sub-keys requires a valid X-Owner-Admin-Token." },
      403
    );
  }

  const url = new URL(request.url);
  let subkeyId = String(url.searchParams.get("subkey_id") || "").trim();
  if (!subkeyId) {
    const parsed = await readJsonBody(request, MAX_BODY_BYTES);
    if (!parsed.ok && parsed.status === 413) {
      return jsonResponse({ ok: false, error: parsed.error }, 413);
    }
    if (parsed.ok) {
      subkeyId = String(parsed.body?.subkey_id || "").trim();
    }
  }
  if (!subkeyId) return jsonResponse({ ok: false, error: "Missing subkey_id." }, 400);

  const listKey = `subkeys:${auth.tenantId}`;
  const raw = (await env.LICENSES_KV.get(listKey, { type: "json" })) || [];
  const list = Array.isArray(raw) ? raw : [];
  const entry = list.find((k) => k.subkey_id === subkeyId);
  if (!entry) return jsonResponse({ ok: false, error: "Sub-key not found." }, 404);

  const now = new Date().toISOString();
  entry.status = "revoked";
  entry.revoked_utc = now;

  if (entry.key_hash) {
    await env.LICENSES_KV.put(`subkey:${entry.key_hash}`, JSON.stringify(entry));
  }
  await env.LICENSES_KV.put(listKey, JSON.stringify(list));

  await appendAuditEvent(env, auth.tenantId, {
    type: "key_revoked",
    actor: "owner:dashboard",
    host_id: entry.host_id || null,
    target: subkeyId,
    detail: `Revoked agent sub-key '${entry.label}' (${entry.prefix})`,
  });

  return jsonResponse({ ok: true, subkey_id: subkeyId, status: "revoked", revoked_utc: now });
}
