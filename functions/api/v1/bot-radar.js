/**
 * Cloudflare Pages Function: GET /api/v1/bot-radar?handle=<handle_or_did>&limit=30
 * Public zero-LLM deterministic Bluesky bot & spam forensics scanner.
 */

import { jsonResponse } from "../../_lib/control_plane.js";
import {
  BotRadarFetchError,
  analyzeActor,
  fetchBlueskyActor,
  isValidBlueskyActor,
  normalizeHandle,
} from "../../_lib/bot_radar_engine.js";

const DEFAULT_LIMIT = 30;
const MIN_LIMIT = 10;
const MAX_LIMIT = 40;
const DEFAULT_TIMEOUT_MS = 9000;

function parseLimit(raw) {
  if (raw === null || raw === undefined || String(raw).trim() === "") {
    return DEFAULT_LIMIT;
  }
  const n = Number.parseInt(String(raw).trim(), 10);
  if (!Number.isFinite(n)) return DEFAULT_LIMIT;
  return Math.max(MIN_LIMIT, Math.min(MAX_LIMIT, n));
}

export async function handleBotRadarRequest(request, options = {}) {
  const fetchFn = typeof options.fetchFn === "function" ? options.fetchFn : fetch;
  const timeoutMs =
    typeof options.timeoutMs === "number" && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_TIMEOUT_MS;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return jsonResponse({ ok: false, error: "Malformed request URL" }, 400);
  }

  const rawHandle = url.searchParams.get("handle") || url.searchParams.get("actor") || "";
  const handle = normalizeHandle(rawHandle);
  if (!handle || !isValidBlueskyActor(handle)) {
    return jsonResponse(
      {
        ok: false,
        handle: handle || null,
        error: "Invalid Bluesky handle or DID. Use e.g. b0rk.jvns.ca, name.bsky.social, or did:plc:...",
      },
      400
    );
  }

  const limit = parseLimit(url.searchParams.get("limit"));

  try {
    const actor = await fetchBlueskyActor(handle, { limit, timeoutMs, fetchFn });
    const result = analyzeActor(actor);
    return jsonResponse(
      {
        ok: true,
        ...result,
      },
      200,
      {
        "Cache-Control": "public, max-age=300",
        "X-Bot-Radar-Engine": "zero-llm-deterministic-v1",
      }
    );
  } catch (err) {
    if (err instanceof BotRadarFetchError) {
      if (err.code === "INVALID_HANDLE") {
        return jsonResponse({ ok: false, handle, error: "Invalid Bluesky handle or DID" }, 400);
      }
      if (err.code === "NOT_FOUND") {
        return jsonResponse({ ok: false, handle, error: "Bluesky actor not found" }, 404);
      }
      if (err.code === "TIMEOUT") {
        return jsonResponse({ ok: false, handle, error: "Upstream Bluesky API timed out" }, 504);
      }
      return jsonResponse({ ok: false, handle, error: "Upstream Bluesky API error" }, 502);
    }
    return jsonResponse({ ok: false, handle, error: "Upstream Bluesky API error" }, 502);
  }
}

export async function onRequestGet(context) {
  const env = context?.env || {};
  const fetchFn = typeof env.__fetch === "function" ? env.__fetch : fetch;
  return handleBotRadarRequest(context.request, {
    fetchFn,
    timeoutMs: DEFAULT_TIMEOUT_MS,
  });
}
