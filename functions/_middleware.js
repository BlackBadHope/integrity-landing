const CANONICAL_ORIGIN = "https://integrityharness.dev";
const REDIRECT_HOSTS = new Set([
  "integrity.subnet.zp.ua",
  "www.integrityharness.dev",
]);

export async function onRequest(context) {
  const { request, next } = context;
  const method = (request.method || "GET").toUpperCase();
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();

  // Preserve all /api/* and /.well-known/* endpoints (Creem webhooks, CLI health/sync,
  // and Ed25519 JWKS discovery) on legacy alias hosts without redirecting so zero integrations break.
  if (
    REDIRECT_HOSTS.has(host) &&
    (method === "GET" || method === "HEAD") &&
    !url.pathname.startsWith("/api/") &&
    !url.pathname.startsWith("/.well-known/")
  ) {
    const target = `${CANONICAL_ORIGIN}${url.pathname}${url.search}`;
    return new Response(null, {
      status: 301,
      headers: {
        Location: target,
        "Cache-Control": "public, max-age=3600",
      },
    });
  }

  if (
    (method === "GET" || method === "HEAD") &&
    (url.pathname === "/pricing" || url.pathname === "/pricing/")
  ) {
    return new Response(null, {
      status: 301,
      headers: {
        Location: `${CANONICAL_ORIGIN}/#pricing`,
        "Cache-Control": "public, max-age=3600",
      },
    });
  }

  return next();
}
