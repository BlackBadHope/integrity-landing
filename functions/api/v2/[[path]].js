/**
 * Strangler Proxy for Platform 2.0 Control Plane (`/api/v2/*`).
 *
 * Routes `/api/v2/*` requests arriving on Cloudflare Pages custom domains
 * (e.g. `integrity.subnet.zp.ua`, `integrityharness.dev`) to the Platform 2.0
 * Durable Objects Worker via `env.V2_CONTROL_PLANE` Service Binding when bound,
 * or falls back to HTTPS `fetch` against `env.V2_CONTROL_PLANE_URL` (defaulting
 * to the live Platform 2.0 staging Worker).
 */

const DEFAULT_V2_CONTROL_PLANE_URL = "https://integrity-control-plane-v2-staging.dirl2030.workers.dev";
const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "DELETE", "OPTIONS"]);
const FORWARDED_HEADERS = [
  "authorization",
  "content-type",
  "accept",
  "x-integrity-tenant",
  "x-bootstrap-secret",
  "origin",
  "cf-connecting-ip",
];

export async function onRequest(context) {
  const { request, env } = context;
  const method = String(request.method || "GET").toUpperCase();

  if (!ALLOWED_METHODS.has(method)) {
    return new Response(
      JSON.stringify({ error: "METHOD_NOT_ALLOWED", message: `Method ${method} is not allowed on /api/v2/*` }),
      {
        status: 405,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          Allow: "GET, POST, PUT, DELETE, OPTIONS",
        },
      },
    );
  }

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

  let body;
  if (method !== "GET" && method !== "OPTIONS") {
    const buf = await request.arrayBuffer();
    if (buf.byteLength > 0) {
      body = buf;
    }
  }

  const upstreamReq = new Request(targetUrl, {
    method,
    headers,
    body,
  });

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
