const CANONICAL_ORIGIN = "https://integrityharness.dev";
const DEFAULT_REDIRECT_HOSTS = new Set([
  "www.integrityharness.dev",
]);

function isRedirectHost(host, env) {
  if (DEFAULT_REDIRECT_HOSTS.has(host)) return true;
  const extra = String(env?.EXTRA_REDIRECT_HOSTS || "").trim();
  if (!extra) return false;
  return extra
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
    .includes(host);
}

export async function onRequest(context) {
  const { request, next, env } = context;
  const method = (request.method || "GET").toUpperCase();
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();

  // Preserve all /api/* and /.well-known/* endpoints (Creem webhooks, CLI health/sync,
  // and Ed25519 JWKS discovery) on alias hosts without redirecting so zero integrations break.
  if (
    isRedirectHost(host, env) &&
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

  const retiredRoutes = new Set([
    "/pricing",
    "/pricing/",
    "/activate",
    "/activate/",
    "/activate.html",
    "/thank-you",
    "/thank-you/",
    "/thank-you.html",
  ]);

  if ((method === "GET" || method === "HEAD") && retiredRoutes.has(url.pathname)) {
    return new Response(null, {
      status: 301,
      headers: {
        Location: `${CANONICAL_ORIGIN}/#s3-contracts-packages`,
        "Cache-Control": "public, max-age=3600",
      },
    });
  }

  return next();
}
