/**
 * Strangler Proxy for Platform 2.0 Control Plane (`/api/v2/*`).
 *
 * Routes `/api/v2/*` requests arriving on `https://integrityharness.dev` to the
 * Platform 2.0 Durable Objects Worker via `env.V2_CONTROL_PLANE` Service Binding
 * when bound, or via explicit `env.CONTROL_PLANE_ORIGIN` (or legacy
 * `env.V2_CONTROL_PLANE_URL`). Fails closed with 503 JSON when unconfigured.
 */

const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "DELETE", "OPTIONS"]);
const FORWARDED_HEADERS = [
  "authorization",
  "content-type",
  "accept",
  "x-integrity-tenant",
  "x-bootstrap-secret",
  "x-billing-bridge-secret",
  "origin",
  "cf-connecting-ip",
];

const MAX_PROXY_BODY_BYTES = 2 * 1024 * 1024; // 2 MiB hard cap on forwarded request body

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

function jsonError(status, error, message, extraHeaders = {}) {
  return new Response(JSON.stringify({ error, message }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  const method = String(request.method || "GET").toUpperCase();

  if (!ALLOWED_METHODS.has(method)) {
    return jsonError(405, "METHOD_NOT_ALLOWED", `Method ${method} is not allowed on /api/v2/*`, {
      Allow: "GET, POST, PUT, DELETE, OPTIONS",
    });
  }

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

  const incomingUrl = new URL(request.url);
  const baseUrl = configuredOrigin || "https://v2-control-plane.internal";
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
    const read = await readBoundedBytes(request, MAX_PROXY_BODY_BYTES);
    if (read.tooLarge) {
      return jsonError(413, "PAYLOAD_TOO_LARGE", `Request body exceeds ${MAX_PROXY_BODY_BYTES} bytes limit.`);
    }
    if (read.bytes.byteLength > 0) {
      body = read.bytes;
    }
  }

  const upstreamReq = new Request(targetUrl, {
    method,
    headers,
    body,
  });

  let upstreamRes;
  try {
    upstreamRes = hasBinding
      ? await env.V2_CONTROL_PLANE.fetch(upstreamReq)
      : await fetch(upstreamReq);
  } catch {
    return jsonError(502, "UPSTREAM_UNREACHABLE", "Platform 2.0 control plane upstream request failed.");
  }

  const responseHeaders = new Headers(upstreamRes.headers);
  responseHeaders.set("X-Content-Type-Options", "nosniff");
  if (!responseHeaders.has("Strict-Transport-Security")) {
    responseHeaders.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }

  return new Response(upstreamRes.body, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers: responseHeaders,
  });
}
