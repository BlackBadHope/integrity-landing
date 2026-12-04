/**
 * Cloudflare Pages Function: GET /api/v1/bot-radar?handle=<handle_or_did>&limit=30
 * Public zero-LLM deterministic Bluesky bot & spam forensics scanner.
 *
 * Hardened against open-relay abuse via:
 * - Cloudflare Edge `caches.default` caching (60s TTL, canonicalized cache key)
 * - Per-IP sliding-window rate limiting (429 + Retry-After)
 */

import { jsonResponse } from "../../_lib/control_plane.js";
import {
  BotRadarFetchError,
  DISCOURSE_PLATFORMS,
  analyzeActor,
  createActorSample,
  detectPlatformAndHandle,
  fetchBlueskyActor,
  fetchDiscourseActor,
  fetchGitHubActor,
  fetchHabrActor,
  fetchXActor,
  isValidBlueskyActor,
  isValidDiscourseHandle,
  isValidGitHubHandle,
  isValidHabrHandle,
  isValidXHandle,
  normalizeXHandle,
} from "../../_lib/bot_radar_engine.js";

const DEFAULT_LIMIT = 30;
const MIN_LIMIT = 10;
const MAX_LIMIT = 40;
const DEFAULT_TIMEOUT_MS = 9000;
const EDGE_CACHE_TTL_SEC = 60;
const DEFAULT_RL_WINDOW_MS = 60_000;
const DEFAULT_RL_MAX_REQUESTS = 20;
const MAX_RL_TRACKED_IPS = 2000;

// Isolate-local per-IP rate limit buckets: ip -> { count, resetAt }
const ipRateBuckets = new Map();

export function resetBotRadarRateLimitState() {
  ipRateBuckets.clear();
}

function parseLimit(raw) {
  if (raw === null || raw === undefined || String(raw).trim() === "") {
    return DEFAULT_LIMIT;
  }
  const n = Number.parseInt(String(raw).trim(), 10);
  if (!Number.isFinite(n)) return DEFAULT_LIMIT;
  return Math.max(MIN_LIMIT, Math.min(MAX_LIMIT, n));
}

function extractClientIp(request) {
  const cfIp = (request.headers.get("CF-Connecting-IP") || "").trim();
  if (cfIp) return cfIp;
  const xff = (request.headers.get("X-Forwarded-For") || "").split(",")[0].trim();
  return xff || "unknown";
}

function checkPerIpRateLimit(ip, { nowMs, maxRequests, windowMs }) {
  if (ip === "unknown") {
    return { allowed: true, retryAfterSec: 0 };
  }
  if (ipRateBuckets.size > MAX_RL_TRACKED_IPS) {
    for (const [k, v] of ipRateBuckets.entries()) {
      if (v.resetAt <= nowMs) {
        ipRateBuckets.delete(k);
      }
    }
    if (ipRateBuckets.size > MAX_RL_TRACKED_IPS) {
      ipRateBuckets.clear();
    }
  }
  const existing = ipRateBuckets.get(ip);
  if (!existing || existing.resetAt <= nowMs) {
    ipRateBuckets.set(ip, { count: 1, resetAt: nowMs + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (existing.count >= maxRequests) {
    const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000));
    return { allowed: false, retryAfterSec };
  }
  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function resolveDefaultEdgeCache(options) {
  if (options && "cache" in options) {
    return options.cache;
  }
  if (typeof caches !== "undefined" && caches && caches.default) {
    return caches.default;
  }
  return null;
}

export async function handleBotRadarRequest(request, options = {}) {
  const fetchFn = typeof options.fetchFn === "function" ? options.fetchFn : fetch;
  const timeoutMs =
    typeof options.timeoutMs === "number" && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_TIMEOUT_MS;
  const nowMs = typeof options.nowMs === "number" ? options.nowMs : Date.now();
  const rlMax =
    typeof options.rateLimitMax === "number" && options.rateLimitMax > 0
      ? options.rateLimitMax
      : DEFAULT_RL_MAX_REQUESTS;
  const rlWindowMs =
    typeof options.rateLimitWindowMs === "number" && options.rateLimitWindowMs > 0
      ? options.rateLimitWindowMs
      : DEFAULT_RL_WINDOW_MS;

  const clientIp = extractClientIp(request);
  const rl = checkPerIpRateLimit(clientIp, { nowMs, maxRequests: rlMax, windowMs: rlWindowMs });
  if (!rl.allowed) {
    return jsonResponse(
      {
        ok: false,
        error: "Rate limit exceeded for Bot Radar lookups. Please retry shortly.",
        retry_after_seconds: rl.retryAfterSec,
      },
      429,
      {
        "Retry-After": String(rl.retryAfterSec),
        "Cache-Control": "no-store",
      }
    );
  }

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return jsonResponse({ ok: false, error: "Malformed request URL" }, 400);
  }

  const rawHandle = url.searchParams.get("handle") || url.searchParams.get("actor") || "";
  const rawPlatform = url.searchParams.get("platform") || "";
  const { platform, handle } = detectPlatformAndHandle(rawHandle, rawPlatform);

  if (platform === "x") {
    if (!handle || !isValidXHandle(handle)) {
      return jsonResponse(
        {
          ok: false,
          platform: "x",
          handle: handle || null,
          error: "Invalid X (x.com) handle. Use e.g. levelsio, grok, or https://x.com/handle",
        },
        400
      );
    }
  } else if (platform === "github") {
    if (!handle || !isValidGitHubHandle(handle)) {
      return jsonResponse({ ok: false, platform: "github", handle: handle || null, error: "Invalid GitHub username." }, 400);
    }
  } else if (platform in DISCOURSE_PLATFORMS) {
    if (!handle || !isValidDiscourseHandle(handle)) {
      return jsonResponse({ ok: false, platform, handle: handle || null, error: `Invalid ${platform} username.` }, 400);
    }
  } else if (platform === "habr") {
    if (!handle || !isValidHabrHandle(handle)) {
      return jsonResponse({ ok: false, platform: "habr", handle: handle || null, error: "Invalid Habr username." }, 400);
    }
  } else if (!handle || !isValidBlueskyActor(handle)) {
    return jsonResponse(
      {
        ok: false,
        platform: "bluesky",
        handle: handle || null,
        error: "Invalid Bluesky handle or DID. Use e.g. b0rk.jvns.ca, name.bsky.social, or did:plc:... (or select another platform / paste profile URL)",
      },
      400
    );
  }

  const limit = parseLimit(url.searchParams.get("limit"));

  // Check Cloudflare Edge Cache (caches.default) using canonicalized key
  const edgeCache = resolveDefaultEdgeCache(options);
  const cacheKeyUrl = `https://integrityharness.dev/api/v1/bot-radar?platform=${encodeURIComponent(platform)}&handle=${encodeURIComponent(handle.toLowerCase())}&limit=${limit}`;
  const cacheKeyReq = new Request(cacheKeyUrl, { method: "GET" });

  if (edgeCache && typeof edgeCache.match === "function") {
    try {
      const cached = await edgeCache.match(cacheKeyReq);
      if (cached) {
        const hitHeaders = new Headers(cached.headers);
        hitHeaders.set("X-Bot-Radar-Cache", "HIT");
        return new Response(cached.body, {
          status: cached.status,
          statusText: cached.statusText,
          headers: hitHeaders,
        });
      }
    } catch {
      // Cache lookup failure is non-fatal; proceed to upstream fetch.
    }
  }

  try {
    let actor;
    let scanCoverage = "full_bluesky_public_feed";
    let profileUrl = `https://bsky.app/profile/${encodeURIComponent(handle)}`;
    if (platform === "x") {
      const xFetched = await fetchXActor(handle, { limit, timeoutMs, fetchFn });
      actor = xFetched.actor;
      scanCoverage = xFetched.scan_coverage;
      profileUrl = `https://x.com/${encodeURIComponent(actor.handle || handle)}`;
    } else if (platform === "github") {
      const ghFetched = await fetchGitHubActor(handle, { limit, timeoutMs, fetchFn });
      actor = ghFetched.actor;
      scanCoverage = ghFetched.scan_coverage;
      profileUrl = `https://github.com/${encodeURIComponent(actor.handle || handle)}`;
    } else if (platform in DISCOURSE_PLATFORMS) {
      const dFetched = await fetchDiscourseActor(platform, handle, { limit, timeoutMs, fetchFn });
      actor = dFetched.actor;
      scanCoverage = dFetched.scan_coverage;
      profileUrl = `${DISCOURSE_PLATFORMS[platform]}/u/${encodeURIComponent(actor.handle || handle)}`;
    } else if (platform === "habr") {
      const hFetched = await fetchHabrActor(handle, { limit, timeoutMs, fetchFn });
      actor = hFetched.actor;
      scanCoverage = hFetched.scan_coverage;
      profileUrl = `https://habr.com/en/users/${encodeURIComponent(actor.handle || handle)}/`;
    } else {
      actor = await fetchBlueskyActor(handle, { limit, timeoutMs, fetchFn });
    }
    const result = analyzeActor(actor);
    const resp = jsonResponse(
      {
        ok: true,
        platform,
        profile_url: profileUrl,
        scan_coverage: scanCoverage,
        prototype_notice:
          "Experimental zero-LLM prototype heuristics. Scores are preliminary telemetry and may contain inaccuracies.",
        ...result,
      },
      200,
      {
        "Cache-Control": `public, max-age=${EDGE_CACHE_TTL_SEC}, s-maxage=${EDGE_CACHE_TTL_SEC}`,
        "X-Bot-Radar-Engine": "zero-llm-deterministic-v2.3",
        "X-Bot-Radar-Cache": "MISS",
      }
    );

    if (edgeCache && typeof edgeCache.put === "function") {
      const putPromise = edgeCache.put(cacheKeyReq, resp.clone()).catch(() => {});
      if (typeof options.waitUntil === "function") {
        options.waitUntil(putPromise);
      } else {
        await putPromise;
      }
    }

    return resp;
  } catch (err) {
    const platLabel = platform === "bluesky" ? "Bluesky" : platform;
    if (err instanceof BotRadarFetchError) {
      if (err.code === "INVALID_HANDLE") {
        return jsonResponse({ ok: false, platform, handle, error: err.message }, 400);
      }
      if (err.code === "NOT_FOUND") {
        return jsonResponse(
          { ok: false, platform, handle, error: platform === "bluesky" ? "Bluesky actor not found" : `${platLabel} account not found` },
          404
        );
      }
      if (err.code === "TIMEOUT") {
        return jsonResponse(
          { ok: false, platform, handle, error: `Upstream ${platLabel} API timed out` },
          504
        );
      }
      return jsonResponse(
        { ok: false, platform, handle, error: err.message || `Upstream ${platLabel} API error` },
        502
      );
    }
    return jsonResponse(
      { ok: false, platform, handle, error: `Upstream ${platLabel} API error` },
      502
    );
  }
}

export async function handleBotRadarPostRequest(request, options = {}) {
  const nowMs = typeof options.nowMs === "number" ? options.nowMs : Date.now();
  const rlMax =
    typeof options.rateLimitMax === "number" && options.rateLimitMax > 0
      ? options.rateLimitMax
      : DEFAULT_RL_MAX_REQUESTS;
  const rlWindowMs =
    typeof options.rateLimitWindowMs === "number" && options.rateLimitWindowMs > 0
      ? options.rateLimitWindowMs
      : DEFAULT_RL_WINDOW_MS;

  const clientIp = extractClientIp(request);
  const rl = checkPerIpRateLimit(clientIp, { nowMs, maxRequests: rlMax, windowMs: rlWindowMs });
  if (!rl.allowed) {
    return jsonResponse(
      { ok: false, error: "Rate limit exceeded for Bot Radar lookups.", retry_after_seconds: rl.retryAfterSec },
      429,
      { "Retry-After": String(rl.retryAfterSec), "Cache-Control": "no-store" }
    );
  }

  let body;
  try {
    const rawText = await request.text();
    if (rawText.length > 48_000) {
      return jsonResponse({ ok: false, error: "Payload too large (max 48 KB)." }, 413);
    }
    body = JSON.parse(rawText);
  } catch {
    return jsonResponse({ ok: false, error: "Invalid JSON payload." }, 400);
  }

  const platform = String(body?.platform || "x").toLowerCase() === "bluesky" ? "bluesky" : "x";
  const handle = platform === "x" ? normalizeXHandle(body?.handle || "pasted_x_account") : String(body?.handle || "").trim().replace(/^@+/, "");
  const rawPosts = Array.isArray(body?.posts) ? body.posts.slice(0, MAX_LIMIT) : [];
  if (rawPosts.length === 0) {
    return jsonResponse({ ok: false, error: "Provide at least 1 post in `posts` array for pasted-post analysis." }, 400);
  }

  const posts = rawPosts
    .map((p, idx) => {
      if (typeof p === "string") {
        const txt = p.trim().slice(0, 1000);
        return txt ? { post_id: `paste-${idx}`, text: txt, is_reply: txt.startsWith("@") } : null;
      }
      if (p && typeof p === "object" && String(p.text || "").trim()) {
        return {
          post_id: String(p.post_id || `paste-${idx}`),
          text: String(p.text).trim().slice(0, 1000),
          created_at: String(p.created_at || ""),
          is_reply: Boolean(p.is_reply || String(p.text).trim().startsWith("@")),
          reply_parent_author: p.reply_parent_author ? String(p.reply_parent_author) : null,
        };
      }
      return null;
    })
    .filter(Boolean);

  if (posts.length === 0) {
    return jsonResponse({ ok: false, error: "No non-empty post texts found." }, 400);
  }

  const actor = createActorSample({
    platform,
    actor_id: handle || "pasted_account",
    handle: handle || "pasted_account",
    display_name: String(body?.display_name || ""),
    bio: String(body?.bio || "").slice(0, 500),
    followers_count: body?.followers_count ?? null,
    follows_count: body?.follows_count ?? null,
    posts_count: body?.posts_count ?? posts.length,
    posts,
  });

  const result = analyzeActor(actor);
  const profileUrl =
    platform === "x" && isValidXHandle(handle)
      ? `https://x.com/${encodeURIComponent(handle)}`
      : "";

  return jsonResponse(
    {
      ok: true,
      platform,
      profile_url: profileUrl,
      scan_coverage: "user_pasted_posts_5family",
      prototype_notice:
        "Experimental zero-LLM prototype heuristics over user-supplied sample posts. Preliminary telemetry only.",
      ...result,
    },
    200,
    { "Cache-Control": "no-store", "X-Bot-Radar-Engine": "zero-llm-deterministic-v2.2" }
  );
}

export async function onRequestGet(context) {
  const env = context?.env || {};
  const fetchFn = typeof env.__fetch === "function" ? env.__fetch : fetch;
  return handleBotRadarRequest(context.request, {
    fetchFn,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    waitUntil: typeof context?.waitUntil === "function" ? context.waitUntil.bind(context) : undefined,
  });
}

export async function onRequestPost(context) {
  return handleBotRadarPostRequest(context.request);
}
