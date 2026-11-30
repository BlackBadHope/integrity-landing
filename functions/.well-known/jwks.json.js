/**
 * Strangler Proxy for Platform 2.0 Public Ed25519 JWKS (`/.well-known/jwks.json`).
 *
 * Forwards `GET /.well-known/jwks.json` (and CORS `OPTIONS` preflight) to the
 * Platform 2.0 Worker via `env.V2_CONTROL_PLANE` Service Binding when bound, or
 * falls back to `env.V2_CONTROL_PLANE_URL` (defaulting to the live staging Worker).
 */

const DEFAULT_V2_CONTROL_PLANE_URL = "https://integrity-control-plane-v2-staging.dirl2030.workers.dev";
const FORWARDED_HEADERS = ["accept", "origin", "cf-connecting-ip"];

async function forwardJwks(context, method) {
  const { request, env } = context;
  const incomingUrl = new URL(request.url);
  const baseUrl = String(env?.V2_CONTROL_PLANE_URL || DEFAULT_V2_CONTROL_PLANE_URL).replace(/\/+$/, "");
  const targetUrl = `${baseUrl}${incomingUrl.pathname}${incomingUrl.search}`;

  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const val = request.headers.get(name);
    if (val !== null) {
      headers.set(name, val);
    }
  }

  const upstreamReq = new Request(targetUrl, { method, headers });
  const upstreamRes =
    env?.V2_CONTROL_PLANE && typeof env.V2_CONTROL_PLANE.fetch === "function"
      ? await env.V2_CONTROL_PLANE.fetch(upstreamReq)
      : await fetch(upstreamReq);

  return new Response(upstreamRes.body, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers: new Headers(upstreamRes.headers),
  });
}

export async function onRequestGet(context) {
  return forwardJwks(context, "GET");
}

export async function onRequestOptions(context) {
  return forwardJwks(context, "OPTIONS");
}
