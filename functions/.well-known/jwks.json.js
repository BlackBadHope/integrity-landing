/**
 * Strangler Proxy for Platform 2.0 Public Ed25519 JWKS (`/.well-known/jwks.json`).
 *
 * Forwards `GET /.well-known/jwks.json` (and CORS `OPTIONS` preflight) to the
 * Platform 2.0 Worker via `env.V2_CONTROL_PLANE` Service Binding when bound, or
 * via explicit `env.CONTROL_PLANE_ORIGIN` (or legacy `env.V2_CONTROL_PLANE_URL`).
 * Fails closed with 503 JSON when neither binding nor origin is configured.
 */

const FORWARDED_HEADERS = ["accept", "origin", "cf-connecting-ip"];

function jsonError(status, error, message) {
  return new Response(JSON.stringify({ error, message }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "cross-origin",
    },
  });
}

async function forwardJwks(context, method) {
  const { request, env } = context;
  const incomingUrl = new URL(request.url);
  const hasBinding = Boolean(env?.V2_CONTROL_PLANE && typeof env.V2_CONTROL_PLANE.fetch === "function");
  const configuredOrigin = String(env?.CONTROL_PLANE_ORIGIN || env?.V2_CONTROL_PLANE_URL || "")
    .trim()
    .replace(/\/+$/, "");

  if (!hasBinding && !configuredOrigin) {
    return jsonError(
      503,
      "CONTROL_PLANE_UNCONFIGURED",
      "Platform 2.0 control plane origin is not configured (set V2_CONTROL_PLANE binding or CONTROL_PLANE_ORIGIN)"
    );
  }

  const baseUrl = configuredOrigin || "https://v2-control-plane.internal";
  const targetUrl = `${baseUrl}${incomingUrl.pathname}${incomingUrl.search}`;

  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const val = request.headers.get(name);
    if (val !== null) {
      headers.set(name, val);
    }
  }

  const upstreamReq = new Request(targetUrl, { method, headers });
  let upstreamRes;
  try {
    upstreamRes = hasBinding
      ? await env.V2_CONTROL_PLANE.fetch(upstreamReq)
      : await fetch(upstreamReq);
  } catch {
    return jsonError(502, "UPSTREAM_UNREACHABLE", "Platform 2.0 JWKS upstream request failed.");
  }

  const responseHeaders = new Headers(upstreamRes.headers);
  responseHeaders.set("X-Content-Type-Options", "nosniff");
  responseHeaders.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  responseHeaders.set("Cross-Origin-Resource-Policy", "cross-origin");

  return new Response(upstreamRes.body, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers: responseHeaders,
  });
}

export async function onRequestGet(context) {
  return forwardJwks(context, "GET");
}

export async function onRequestOptions(context) {
  return forwardJwks(context, "OPTIONS");
}
