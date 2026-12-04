/**
 * bot_radar_engine.js — Zero-LLM, Zero-Dependency Multi-Platform Bot Detection Engine.
 *
 * Exact synchronous ESM port of `bot_radar.py` compatible with both Node 20+ and
 * Cloudflare Workers / Pages Functions (no node:* imports, Web Fetch only).
 *
 * Combines 5 orthogonal deterministic signal families + platform adapters:
 *   S1 Temporal Cadence & Circadian Entropy
 *   S2 Protocol Structural Forensics (ATProto reply.root invariants, langs, cards)
 *   S3 Interaction Graph & Fanout Topology (external fanout, drive-by, thread depth)
 *   S4 Stylometric & LLM-Template Homogeneity (char CV, sentence lock, DM-funnel spam)
 *   S5 Account Velocity & Graph Skew (posts/day, follow-farm ratio, bio/handle cues)
 */

export const VERSION = "1.0.0";
export const USER_AGENT = "IntegrityHarness-BotRadar/1.0 (+https://integrityharness.dev)";
export const BSKY_PUBLIC_API = "https://public.api.bsky.app/xrpc";

export const PLATFORM_ALIASES = Object.freeze({
  bsky: "bluesky",
  bluesky: "bluesky",
  atproto: "bluesky",
  x: "x",
  twitter: "x",
  linkedin: "linkedin",
  li: "linkedin",
  github: "github",
  gh: "github",
  devto: "devto",
  "dev.to": "devto",
  openai: "openai_community",
  openai_community: "openai_community",
  cursor: "cursor_forum",
  cursor_forum: "cursor_forum",
  google_ai: "google_ai_forum",
  google_ai_forum: "google_ai_forum",
  habr: "habr",
});

export const CANONICAL_CRON_PERIODS_SEC = Object.freeze([60, 120, 180, 300, 600, 900, 1800, 3600]);

// Verdict thresholds (bot_score in 0..100)
export const VERDICT_LIKELY_BOT_MIN = 60.0;
export const VERDICT_SUSPICIOUS_MIN = 35.0;

// Signal family max point budgets
export const S1_MAX = 28.0;
export const S2_MAX = 24.0;
export const S3_MAX = 20.0;
export const S4_MAX = 24.0;
export const S5_MAX = 14.0;

// Strict Bluesky handle / DID validation regexes
const BSKY_HANDLE_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const BSKY_DID_PLC_RE = /^did:plc:[a-z0-9]{16,64}$/;
const BSKY_DID_WEB_RE = /^did:web:(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?::[a-z0-9._-]+)*$/;

// Regexes for stylometry, DM-funnel spam, LLM slop, and builder specificity
const URL_RE = /https?:\/\/[^\s<>"']+/gi;
const MENTION_RE = /(?<!\w)@[A-Za-z0-9_.-]{2,64}/g;
const WORD_RE = /[A-Za-z0-9']+/g;
// Exact Python Unicode \s (excludes U+FEFF BOM which JS \s matches)
const SENTENCE_SPLIT_RE = /(?<=[.!?])[ \t\r\n\f\v\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+|\n+/;
const MICROSEC_OFFSET_TS_RE = /\.\d{6}(?:\+00:00|Z)$/;

const DM_FUNNEL_PATTERNS = Object.freeze([
  ["boardyai_intro_bot", /@boardyai\b/i],
  ["dm_me_funnel", /\b(?:shoot|drop|send)\s+me\s+a\s+dm\b|\bdm\s+me\b/i],
  ["check_your_dms", /\b(?:check|sent\s+you|slid\s+into)\s+(?:your\s+)?dms?\b/i],
  ["warm_intro_spam", /\b(?:happy\s+to\s+(?:make\s+an?\s+)?intro|warm\s+intro|connect\s+you\s+with\s+my\s+network)\b/i],
  ["connect_in_dms", /\blet['’]?s\s+connect\s+in\s+(?:the\s+)?dms?\b/i],
  ["book_call_funnel", /\b(?:book\s+a\s+(?:quick|free)\s+(?:call|demo|audit)|grab\s+a\s+slot\s+on\s+my\s+calendly)\b/i],
  ["link_in_bio_cta", /\b(?:link\s+in\s+(?:my\s+)?bio|check\s+(?:out\s+)?my\s+bio)\b/i],
]);

const LLM_SLOP_PATTERNS = Object.freeze([
  ["great_point", /\b(?:great|solid|valid|fair)\s+point\b/i],
  ["spot_on", /\bspot\s+on\b/i],
  ["couldnt_agree_more", /\bcouldn['’]?t\s+agree\s+more\b/i],
  ["love_this_take", /\b(?:love|appreciate)\s+this\s+(?:take|perspective|framing|insight)\b/i],
  ["really_resonates", /\b(?:really|deeply)\s+resonates\b/i],
  ["delve_into", /\bdelve\s+into\b/i],
  ["game_changer", /\bgame[- ]changer\b/i],
  ["at_end_of_day", /\bat\s+the\s+end\s+of\s+the\s+day\b/i],
  ["real_challenge", /\bthe\s+real\s+(?:challenge|trick|unlock|bottleneck)\s+is\b/i],
  ["smart_move", /\bis\s+the\s+(?:smart|right)\s+move\b/i],
  ["as_an_ai", /\bas\s+an\s+ai\b/i],
]);

const SPECIFICITY_PATTERNS = Object.freeze([
  /`[^`]{2,}`/,
  /https?:\/\//i,
  /\b(?:github\.com|gitlab\.com|arxiv\.org|docs\.|localhost|127\.0\.0\.1)\b/i,
  /\b(?:v?\d+\.\d+(?:\.\d+)?|PR\s*#?\d+|issue\s*#?\d+|commit|stderr|stdout|regex|sqlite|postgres|docker|kubernetes|k8s|nginx|pytest|unittest|cpython|rust|golang)\b/i,
  /\b(?:I\s+(?:built|shipped|wrote|deployed|fixed|merged|tested|debugged|released)|my\s+(?:repo|blog|tool|app|server|homelab|PR)|we\s+(?:shipped|deployed|migrated|hit))\b/i,
  /--[a-z][a-z0-9-]{2,}/,
]);

const BIO_SPAM_PATTERNS = Object.freeze([
  ["dm_for_collab", /\b(?:dm\s+(?:me\s+)?for\s+(?:collab|promo|growth|leads)|10x\s+your\s+(?:growth|leads|revenue))\b/i],
  ["ai_growth_agency", /\b(?:ai\s+automation\s+agency|helping\s+founders\s+scale\s+to\s+\$\d+k|crypto\s+signals|forex\s+signals)\b/i],
  ["follow_back_farm", /\b(?:follow\s+for\s+follow|f4f|ifb|i\s+follow\s+back\s+100%)\b/i],
]);

const SELF_DECLARED_BOT_BIO_RE =
  /\b(?:i['’]?m\s+a\s+bot|automated\s+(?:account|bot)|mostly\s+automated|reply\s+bot|bot\s+run\s+by|@bluebotsdonequick|i['’]?m\s+an?\s+[\w,\s-]{0,20}\bai\b)\b/i;

const HANDLE_RANDOM_DIGITS_RE = /[a-z]{3,}[0-9]{6,}/i;
const HANDLE_BOT_SUFFIX_RE = /(?:^|[-_.])bot$|replybot$|newsbot$/i;

// ---------------------------------------------------------------------------
// Pure-JS Synchronous SHA-256 (FIPS 180-4) for Deterministic Fingerprints
// ---------------------------------------------------------------------------

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256HexSync(input) {
  const bytes = new TextEncoder().encode(String(input));
  const bitLen = bytes.length * 8;
  const paddedLen = (((bytes.length + 9 + 63) >> 6) << 6);
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(off + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((x) => x.toString(16).padStart(8, "0"))
    .join("");
}

// ---------------------------------------------------------------------------
// Helpers & Math Utilities (Python-Parity)
// ---------------------------------------------------------------------------

export function pyRound(value, digits = 0) {
  if (!Number.isFinite(value)) return 0;
  const factor = Math.pow(10, digits);
  const scaled = value * factor;
  const floorVal = Math.floor(scaled);
  const diff = scaled - floorVal;
  const eps = 1e-12;
  let rounded;
  if (Math.abs(diff - 0.5) <= eps) {
    rounded = floorVal % 2 === 0 ? floorVal : floorVal + 1;
  } else {
    rounded = Math.round(scaled);
  }
  const out = rounded / factor;
  return Object.is(out, -0) ? 0 : out;
}

function mean(vals) {
  if (!vals.length) return 0;
  let s = 0;
  for (let i = 0; i < vals.length; i++) s += vals[i];
  return s / vals.length;
}

function stdev(vals) {
  const n = vals.length;
  if (n < 2) return 0;
  const m = mean(vals);
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const d = vals[i] - m;
    sumSq += d * d;
  }
  return Math.sqrt(sumSq / (n - 1));
}

function medianSorted(sortedVals) {
  const n = sortedVals.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  if (n % 2 === 1) return sortedVals[mid];
  return (sortedVals[mid - 1] + sortedVals[mid]) / 2;
}

export function normalizePlatform(platform) {
  const key = String(platform || "").trim().toLowerCase();
  return PLATFORM_ALIASES[key] || key || "unknown";
}

export function normalizeHandle(raw) {
  return String(raw || "").trim().replace(/^@+/, "").toLowerCase();
}

export function isValidBlueskyActor(raw) {
  const clean = normalizeHandle(raw);
  if (!clean || clean.length > 253) return false;
  if (BSKY_DID_PLC_RE.test(clean) || BSKY_DID_WEB_RE.test(clean)) return true;
  return BSKY_HANDLE_RE.test(clean);
}

export function parseIsoTimestamp(raw) {
  if (!raw || typeof raw !== "string") return null;
  let s = raw.trim();
  if (!s) return null;
  // Treat timezone-naive ISO timestamps as UTC (matches Python datetime.replace(tzinfo=utc))
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    s += "Z";
  }
  // Preserve sub-millisecond fractional digits for microsecond parity with Python
  let extraSubMsSec = 0;
  const fracMatch = /\.(\d{4,})(?=(?:Z|[+-]\d{2}:?\d{2})$)/i.exec(s);
  if (fracMatch) {
    const digits = fracMatch[1];
    const subMsDigits = digits.slice(3, 9).padEnd(6, "0");
    extraSubMsSec = Number(subMsDigits) / 1e9;
    s = s.slice(0, fracMatch.index + 1) + digits.slice(0, 3) + s.slice(fracMatch.index + 1 + digits.length);
  }
  const ms = Date.parse(s);
  if (Number.isNaN(ms)) return null;
  return ms / 1000 + extraSubMsSec;
}

export function utcNowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function normalizedEntropy(counts, numBins = null) {
  const vals = Array.isArray(counts)
    ? counts
    : counts instanceof Map
      ? [...counts.values()]
      : Object.values(counts || {});
  let total = 0;
  let nonZero = 0;
  for (let i = 0; i < vals.length; i++) {
    if (vals[i] > 0) {
      total += vals[i];
      nonZero += 1;
    }
  }
  if (total <= 0) return 0.0;
  const bins = numBins && numBins > 1 ? numBins : nonZero;
  if (bins <= 1) return 0.0;
  let h = 0.0;
  for (let i = 0; i < vals.length; i++) {
    if (vals[i] > 0) {
      const p = vals[i] / total;
      h -= p * Math.log2(p);
    }
  }
  const maxH = Math.log2(bins);
  return maxH > 0 ? Math.min(1.0, Math.max(0.0, h / maxH)) : 0.0;
}

export function countSentences(text) {
  const clean = String(text || "").trim().replace(URL_RE, "URL");
  if (!clean) return 0;
  const parts = clean.split(SENTENCE_SPLIT_RE).map((p) => p.trim()).filter(Boolean);
  return Math.max(1, parts.length);
}

export function percentile(sortedVals, pct) {
  if (!sortedVals || sortedVals.length === 0) return 0.0;
  if (sortedVals.length === 1) return Number(sortedVals[0]);
  const idx = (sortedVals.length - 1) * (pct / 100.0);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return Number(sortedVals[lo]);
  const frac = idx - lo;
  return Number(sortedVals[lo] * (1.0 - frac) + sortedVals[hi] * frac);
}

function topCounterEntry(map) {
  let bestKey = null;
  let bestCount = 0;
  for (const [k, c] of map.entries()) {
    if (c > bestCount) {
      bestKey = k;
      bestCount = c;
    }
  }
  return [bestKey, bestCount];
}

function countMap(arr) {
  const m = new Map();
  for (let i = 0; i < arr.length; i++) {
    const k = arr[i];
    m.set(k, (m.get(k) || 0) + 1);
  }
  return m;
}

// ---------------------------------------------------------------------------
// S6: Platform-Agnostic Normalized Data Model
// ---------------------------------------------------------------------------

export function createPostSample(raw = {}) {
  const text = String(raw.text ?? raw.body ?? "");
  const createdAt = String(raw.created_at ?? raw.createdAt ?? "");
  const timestamp = raw.timestamp !== undefined && raw.timestamp !== null
    ? Number(raw.timestamp)
    : parseIsoTimestamp(createdAt);

  let urls = Array.isArray(raw.urls) ? raw.urls.map(String).filter(Boolean) : [];
  if (urls.length === 0 && text) {
    const foundUrls = text.match(URL_RE);
    if (foundUrls) urls = foundUrls;
  }

  let mentions = Array.isArray(raw.mentions) ? raw.mentions.map((m) => String(m).toLowerCase()).filter(Boolean) : [];
  if (mentions.length === 0 && text) {
    const foundMentions = text.match(MENTION_RE);
    if (foundMentions) mentions = foundMentions.map((m) => m.toLowerCase());
  }

  return {
    post_id: String(raw.post_id ?? raw.uri ?? raw.id ?? ""),
    created_at: createdAt,
    text,
    timestamp,
    is_reply: Boolean(raw.is_reply),
    is_repost: Boolean(raw.is_repost),
    reply_parent_id: raw.reply_parent_id ?? null,
    reply_parent_author: raw.reply_parent_author ?? null,
    reply_root_id: raw.reply_root_id ?? null,
    reply_root_author: raw.reply_root_author ?? null,
    reply_parent_cid: raw.reply_parent_cid ?? null,
    reply_root_cid: raw.reply_root_cid ?? null,
    parent_is_reply: raw.parent_is_reply === undefined ? null : raw.parent_is_reply,
    parent_root_id: raw.parent_root_id ?? null,
    langs: Array.isArray(raw.langs) ? raw.langs.map(String).filter(Boolean) : [],
    has_external_card: Boolean(raw.has_external_card),
    external_url: raw.external_url ?? null,
    has_media: Boolean(raw.has_media),
    mentions,
    urls,
    reply_count: Number.parseInt(raw.reply_count ?? 0, 10) || 0,
    repost_count: Number.parseInt(raw.repost_count ?? 0, 10) || 0,
    like_count: Number.parseInt(raw.like_count ?? 0, 10) || 0,
    raw_meta: raw.raw_meta && typeof raw.raw_meta === "object" ? { ...raw.raw_meta } : {},
  };
}

export function createActorSample(raw = {}) {
  const platform = normalizePlatform(raw.platform || "unknown");
  const rawHandle = String(raw.handle || raw.username || raw.actor_id || raw.did || "").trim().replace(/^@+/, "");
  const actorId = String(raw.actor_id || raw.did || raw.id || rawHandle || "").trim();
  const posts = Array.isArray(raw.posts)
    ? raw.posts.filter((p) => p && typeof p === "object").map((p) => createPostSample(p))
    : [];

  const toNullableInt = (val) => (val !== undefined && val !== null && val !== "" ? Number.parseInt(val, 10) : null);

  return {
    platform,
    actor_id: actorId || rawHandle,
    handle: rawHandle || actorId,
    display_name: String(raw.display_name ?? raw.displayName ?? ""),
    bio: String(raw.bio ?? raw.description ?? ""),
    created_at: raw.created_at ?? raw.createdAt ?? null,
    followers_count: toNullableInt(raw.followers_count !== undefined ? raw.followers_count : raw.followersCount),
    follows_count: toNullableInt(raw.follows_count !== undefined ? raw.follows_count : raw.followsCount),
    posts_count: toNullableInt(raw.posts_count !== undefined ? raw.posts_count : raw.postsCount),
    verified: Boolean(raw.verified),
    labels: Array.isArray(raw.labels) ? raw.labels.map(String).filter(Boolean) : [],
    posts,
    fetched_at: String(raw.fetched_at || utcNowIso()),
  };
}

export function actorFromGenericDict(data = {}) {
  return createActorSample(data);
}

function getAuthoredPosts(actor) {
  return (actor?.posts || []).filter((p) => !p.is_repost);
}

export function actorFromBlueskyApi(profile = {}, feedItems = []) {
  const p = profile && typeof profile === "object" ? profile : {};
  const did = String(p.did || "").trim();
  const handle = String(p.handle || did).trim();
  const labelsRaw = Array.isArray(p.labels) ? p.labels : [];
  const labelVals = labelsRaw
    .filter((lb) => lb && typeof lb === "object" && lb.val)
    .map((lb) => String(lb.val));

  const posts = [];
  const seenUris = new Set();

  for (const item of Array.isArray(feedItems) ? feedItems : []) {
    if (!item || typeof item !== "object") continue;
    const post = item.post && typeof item.post === "object" ? item.post : null;
    if (!post) continue;

    const uri = String(post.uri || "").trim();
    if (uri && seenUris.has(uri)) continue;
    if (uri) seenUris.add(uri);

    const author = post.author && typeof post.author === "object" ? post.author : {};
    const postAuthorDid = String(author.did || "").trim();
    const reason = item.reason && typeof item.reason === "object" ? item.reason : {};
    const isRepost =
      String(reason.$type || "").includes("reasonRepost") ||
      (Boolean(did) && Boolean(postAuthorDid) && postAuthorDid !== did);

    const rec = post.record && typeof post.record === "object" ? post.record : {};
    const createdAt = String(rec.createdAt || post.indexedAt || "");
    const text = String(rec.text || "");
    const langs = Array.isArray(rec.langs) ? rec.langs.filter(Boolean).map(String) : [];

    const recReply = rec.reply && typeof rec.reply === "object" ? rec.reply : null;
    const feedReply = item.reply && typeof item.reply === "object" ? item.reply : null;
    const isReply = Boolean(recReply);

    let replyParentId = null;
    let replyParentCid = null;
    let replyRootId = null;
    let replyRootCid = null;
    let replyParentAuthor = null;
    let replyRootAuthor = null;
    let parentIsReply = null;
    let parentRootId = null;

    if (recReply) {
      const pRef = recReply.parent && typeof recReply.parent === "object" ? recReply.parent : {};
      const rRef = recReply.root && typeof recReply.root === "object" ? recReply.root : {};
      replyParentId = String(pRef.uri || "") || null;
      replyParentCid = String(pRef.cid || "") || null;
      replyRootId = String(rRef.uri || "") || null;
      replyRootCid = String(rRef.cid || "") || null;
      if (replyParentId && replyParentId.startsWith("at://")) {
        replyParentAuthor = replyParentId.slice(5).split("/", 1)[0] || null;
      }
      if (replyRootId && replyRootId.startsWith("at://")) {
        replyRootAuthor = replyRootId.slice(5).split("/", 1)[0] || null;
      }
    }

    if (feedReply) {
      const pView = feedReply.parent;
      if (pView && typeof pView === "object") {
        const pAuthor = pView.author;
        if (pAuthor && typeof pAuthor === "object" && pAuthor.did) {
          replyParentAuthor = String(pAuthor.did);
        }
        const pRec = pView.record;
        if (pRec && typeof pRec === "object") {
          const pRecReply = pRec.reply;
          parentIsReply = Boolean(pRecReply && typeof pRecReply === "object" && Object.keys(pRecReply).length > 0);
          if (parentIsReply) {
            const prRoot = pRecReply.root && typeof pRecReply.root === "object" ? pRecReply.root : {};
            parentRootId = String(prRoot.uri || "") || null;
          }
        }
      }
      const rView = feedReply.root;
      if (rView && typeof rView === "object") {
        const rAuthor = rView.author;
        if (rAuthor && typeof rAuthor === "object" && rAuthor.did) {
          replyRootAuthor = String(rAuthor.did);
        }
      }
    }

    const embed = (post.embed && typeof post.embed === "object" ? post.embed : null) ||
      (rec.embed && typeof rec.embed === "object" ? rec.embed : null) || {};
    const embedType = String(embed.$type || "");
    const hasExternalCard = embedType.includes("external");
    let externalUrl = null;
    if (hasExternalCard && embed.external && typeof embed.external === "object") {
      externalUrl = String(embed.external.uri || "") || null;
    }
    const hasMedia = embedType.includes("images") || embedType.includes("video");

    const facetUrls = [];
    for (const facet of Array.isArray(rec.facets) ? rec.facets : []) {
      if (!facet || typeof facet !== "object") continue;
      for (const feat of Array.isArray(facet.features) ? facet.features : []) {
        if (feat && typeof feat === "object" && feat.uri) {
          facetUrls.push(String(feat.uri));
        }
      }
    }
    const textUrls = text.match(URL_RE) || [];
    const allUrls = [...new Set([...textUrls, ...facetUrls, ...(externalUrl ? [externalUrl] : [])])];

    posts.push(
      createPostSample({
        post_id: uri,
        created_at: createdAt,
        text,
        is_reply: isReply,
        is_repost: isRepost,
        reply_parent_id: replyParentId,
        reply_parent_author: replyParentAuthor,
        reply_root_id: replyRootId,
        reply_root_author: replyRootAuthor,
        reply_parent_cid: replyParentCid,
        reply_root_cid: replyRootCid,
        parent_is_reply: parentIsReply,
        parent_root_id: parentRootId,
        langs,
        has_external_card: hasExternalCard,
        external_url: externalUrl,
        has_media: hasMedia,
        urls: allUrls,
        reply_count: post.replyCount || 0,
        repost_count: post.repostCount || 0,
        like_count: post.likeCount || 0,
      })
    );
  }

  return createActorSample({
    platform: "bluesky",
    actor_id: did || handle,
    handle,
    display_name: String(p.displayName || ""),
    bio: String(p.description || ""),
    created_at: p.createdAt ?? null,
    followers_count: p.followersCount !== undefined && p.followersCount !== null ? Number.parseInt(p.followersCount, 10) : null,
    follows_count: p.followsCount !== undefined && p.followsCount !== null ? Number.parseInt(p.followsCount, 10) : null,
    posts_count: p.postsCount !== undefined && p.postsCount !== null ? Number.parseInt(p.postsCount, 10) : null,
    verified: Boolean(p.verification && p.verification.verifiedStatus === "valid"),
    labels: labelVals,
    posts,
    fetched_at: utcNowIso(),
  });
}

// ---------------------------------------------------------------------------
// S1: Temporal Cadence & Circadian Entropy
// ---------------------------------------------------------------------------

export function scoreS1Temporal(actor) {
  const authored = getAuthoredPosts(actor);
  const timestamps = authored
    .map((p) => p.timestamp)
    .filter((t) => typeof t === "number" && Number.isFinite(t))
    .sort((a, b) => a - b);
  const n = timestamps.length;
  const fired = [];
  let score = 0.0;

  if (n < 4) {
    return {
      score: 0.0,
      max_score: S1_MAX,
      raw_score: 0.0,
      confidence: pyRound(n / 10.0, 2),
      metrics: { post_count: n, insufficient_data: true },
      fired_rules: [],
    };
  }

  const deltas = [];
  for (let i = 0; i < n - 1; i++) {
    const d = timestamps[i + 1] - timestamps[i];
    if (d > 0) deltas.push(d);
  }

  if (deltas.length === 0) {
    return {
      score: 0.0,
      max_score: S1_MAX,
      raw_score: 0.0,
      confidence: 0.2,
      metrics: { post_count: n, delta_count: 0 },
      fired_rules: [],
    };
  }

  const sortedD = [...deltas].sort((a, b) => a - b);
  const medianD = medianSorted(sortedD);
  const p25D = percentile(sortedD, 25);
  const p75D = percentile(sortedD, 75);
  const meanD = mean(sortedD);
  const stdD = sortedD.length >= 2 ? stdev(sortedD) : 0.0;

  const cronWindowDeltas = deltas.filter((d) => d >= 45.0 && d <= 3700.0);
  const shortBurstDeltas = deltas.filter((d) => d >= 45.0 && d <= 600.0);
  let burstCv = null;
  let burstMedian = null;
  if (cronWindowDeltas.length >= 4) {
    const bMean = mean(cronWindowDeltas);
    const bStd = stdev(cronWindowDeltas);
    burstCv = bMean > 0 ? bStd / bMean : null;
    burstMedian = medianSorted([...cronWindowDeltas].sort((a, b) => a - b));
  }

  let bestPeriod = 0;
  let bestExactRatio = 0.0;
  let bestExactCount = 0;
  let bestMultRatio = 0.0;
  let bestEvalN = 0;
  const candidateSets = [];
  if (cronWindowDeltas.length >= 4) candidateSets.push(cronWindowDeltas);
  if (shortBurstDeltas.length >= 5 && shortBurstDeltas.length < cronWindowDeltas.length) {
    candidateSets.push(shortBurstDeltas);
  }
  if (candidateSets.length === 0) {
    const fallback = deltas.filter((d) => d >= 45.0);
    if (fallback.length >= 4) candidateSets.push(fallback);
  }

  for (const evalDeltas of candidateSets) {
    for (const period of CANONICAL_CRON_PERIODS_SEC) {
      const tol = Math.max(6.0, Math.min(60.0, period * 0.1));
      let exactHits = 0;
      let multHits = 0;
      for (let i = 0; i < evalDeltas.length; i++) {
        const d = evalDeltas[i];
        if (Math.abs(d - period) <= tol) exactHits += 1;
        const k = pyRound(d / period, 0);
        if (k >= 1 && k <= 5 && Math.abs(d - k * period) <= tol * Math.sqrt(k)) {
          multHits += 1;
        }
      }
      const exactRatio = exactHits / evalDeltas.length;
      const multRatio = multHits / evalDeltas.length;
      if (exactRatio > bestExactRatio || (exactRatio === bestExactRatio && multRatio > bestMultRatio)) {
        bestPeriod = period;
        bestExactRatio = exactRatio;
        bestExactCount = exactHits;
        bestMultRatio = multRatio;
        bestEvalN = evalDeltas.length;
      }
    }
  }

  const secBuckets = new Array(12).fill(0);
  for (let i = 0; i < timestamps.length; i++) {
    const secInMin = Math.floor(((timestamps[i] % 60) + 60) % 60);
    secBuckets[Math.floor(secInMin / 5)] += 1;
  }
  const secEntropy = normalizedEntropy(secBuckets, 12);

  const spanHours = (timestamps[n - 1] - timestamps[0]) / 3600.0;
  let maxDelta = deltas[0];
  for (let i = 1; i < deltas.length; i++) {
    if (deltas[i] > maxDelta) maxDelta = deltas[i];
  }
  const maxSleepGapHours = maxDelta / 3600.0;

  const hourBuckets = new Array(24).fill(0);
  for (let i = 0; i < timestamps.length; i++) {
    const hr = new Date(Math.floor(timestamps[i] * 1000)).getUTCHours();
    hourBuckets[hr] += 1;
  }
  const activeHours = hourBuckets.filter((c) => c > 0).length;
  const hourEntropy = normalizedEntropy(hourBuckets, 24);

  // Rule S1.1: Cron period lock
  if (bestExactCount >= 4 && bestExactRatio >= 0.55) {
    const pts = bestExactRatio >= 0.75 ? 20.0 : 16.0;
    score += pts;
    fired.push(`s1_cron_period_lock:${bestPeriod}s(${bestExactCount}/${bestEvalN})`);
  } else if (bestExactCount >= 4 && bestMultRatio >= 0.65) {
    score += 12.0;
    fired.push(`s1_cron_multiple_lock:${bestPeriod}s(${bestMultRatio.toFixed(2)})`);
  }

  // Rule S1.2: Low CV of active-window intervals
  if (burstCv !== null && cronWindowDeltas.length >= 5 && burstCv <= 0.22) {
    const pts = burstCv <= 0.12 ? 12.0 : 8.0;
    score += pts;
    fired.push(`s1_low_burst_cv:${burstCv.toFixed(3)}`);
  }

  // Rule S1.3: Second-of-minute phase lock
  if (n >= 10 && secEntropy < 0.52) {
    score += 8.0;
    fired.push(`s1_second_phase_lock:H=${secEntropy.toFixed(2)}`);
  }

  // Rule S1.4: Missing circadian sleep gap over >= 22h span
  if (spanHours >= 22.0 && n >= 15 && maxSleepGapHours < 3.5) {
    const pts = maxSleepGapHours < 2.0 ? 10.0 : 7.0;
    score += pts;
    fired.push(`s1_no_circadian_sleep:max_gap=${maxSleepGapHours.toFixed(1)}h`);
  }

  // Rule S1.5: 24/7 uniform hour distribution
  if (spanHours >= 24.0 && n >= 20 && activeHours >= 19 && hourEntropy >= 0.88) {
    score += 6.0;
    fired.push(`s1_24x7_uniform_hours:${activeHours}/24(H=${hourEntropy.toFixed(2)})`);
  }

  score = Math.min(S1_MAX, pyRound(score, 2));
  const confidence = Math.min(1.0, pyRound(n / 20.0, 2));
  return {
    score,
    max_score: S1_MAX,
    raw_score: pyRound(score / S1_MAX, 4),
    confidence,
    metrics: {
      post_count: n,
      delta_count: deltas.length,
      median_delta_sec: pyRound(medianD, 1),
      p25_delta_sec: pyRound(p25D, 1),
      p75_delta_sec: pyRound(p75D, 1),
      mean_delta_sec: pyRound(meanD, 1),
      std_delta_sec: pyRound(stdD, 1),
      burst_window_count: cronWindowDeltas.length,
      burst_median_sec: burstMedian !== null ? pyRound(burstMedian, 1) : null,
      burst_cv: burstCv !== null ? pyRound(burstCv, 4) : null,
      dominant_cron_period_sec: bestPeriod,
      exact_period_ratio: pyRound(bestExactRatio, 3),
      multiple_period_ratio: pyRound(bestMultRatio, 3),
      second_of_minute_entropy: pyRound(secEntropy, 3),
      span_hours: pyRound(spanHours, 2),
      max_sleep_gap_hours: pyRound(maxSleepGapHours, 2),
      active_utc_hours: activeHours,
      circadian_hour_entropy: pyRound(hourEntropy, 3),
    },
    fired_rules: fired,
  };
}

// ---------------------------------------------------------------------------
// S2: Protocol Structural Forensics
// ---------------------------------------------------------------------------

export function scoreS2Protocol(actor) {
  const authored = getAuthoredPosts(actor);
  const n = authored.length;
  const fired = [];
  let score = 0.0;

  if (n === 0) {
    return {
      score: 0.0,
      max_score: S2_MAX,
      raw_score: 0.0,
      confidence: 0.0,
      metrics: { post_count: 0 },
      fired_rules: [],
    };
  }

  const replies = authored.filter((p) => p.is_reply);
  let nestedRepliesChecked = 0;
  let malformedRootEqParent = 0;
  let malformedRootMismatch = 0;
  let cidMismatchCount = 0;

  for (const p of replies) {
    if (p.reply_parent_id && p.reply_root_id) {
      if (p.reply_root_id === p.reply_parent_id && p.reply_parent_cid && p.reply_root_cid) {
        if (p.reply_parent_cid !== p.reply_root_cid) {
          cidMismatchCount += 1;
        }
      }
      if (p.parent_is_reply === true) {
        nestedRepliesChecked += 1;
        if (p.reply_root_id === p.reply_parent_id) {
          malformedRootEqParent += 1;
        } else if (p.parent_root_id && p.reply_root_id !== p.parent_root_id) {
          malformedRootMismatch += 1;
        }
      }
    }
  }

  const malformedTotal = malformedRootEqParent + malformedRootMismatch;
  const malformedRatio = nestedRepliesChecked > 0 ? malformedTotal / nestedRepliesChecked : 0.0;

  const missingLangsCount = authored.filter((p) => !p.langs || p.langs.length === 0).length;
  const missingLangsRatio = missingLangsCount / n;

  const microsecTsCount = authored.filter((p) => MICROSEC_OFFSET_TS_RE.test(p.created_at || "")).length;
  const microsecTsRatio = microsecTsCount / n;

  const extUrls = authored.map((p) => p.external_url).filter(Boolean);
  const extCardRatio = authored.filter((p) => p.has_external_card).length / n;
  let repeatedExtUrlMax = 0;
  if (extUrls.length > 0) {
    repeatedExtUrlMax = topCounterEntry(countMap(extUrls))[1];
  }

  // Rule S2.1: ATProto malformed reply.root
  if (malformedTotal >= 2 && malformedRatio >= 0.35) {
    const pts = malformedTotal >= 3 || malformedRatio >= 0.7 ? 20.0 : 15.0;
    score += pts;
    fired.push(`s2_malformed_reply_root:${malformedTotal}/${nestedRepliesChecked}`);
  } else if (malformedTotal === 1 && nestedRepliesChecked === 1) {
    score += 10.0;
    fired.push("s2_malformed_reply_root:1/1");
  }

  // Rule S2.2: Parent/root CID mismatch on identical URI
  if (cidMismatchCount >= 1) {
    score += 12.0;
    fired.push(`s2_parent_root_cid_mismatch:${cidMismatchCount}`);
  }

  // Rule S2.3: Missing langs on Bluesky
  if (actor.platform === "bluesky" && n >= 8 && missingLangsRatio >= 0.9) {
    score += 5.0;
    fired.push(`s2_missing_langs:${missingLangsCount}/${n}`);
  }

  // Rule S2.4: Script-generated Python microsecond +00:00 timestamp uniformity
  if (actor.platform === "bluesky" && n >= 6 && microsecTsRatio >= 0.85) {
    score += 4.0;
    fired.push(`s2_script_microsec_timestamps:${microsecTsCount}/${n}`);
  }

  // Rule S2.5: Repeated identical external card URL in replies
  const replyExtUrls = replies.map((p) => p.external_url).filter(Boolean);
  if (replyExtUrls.length >= 3) {
    const topUrlCount = topCounterEntry(countMap(replyExtUrls))[1];
    if (topUrlCount >= 3) {
      score += 10.0;
      fired.push(`s2_repeated_reply_funnel_url:${topUrlCount}x`);
    }
  }

  score = Math.min(S2_MAX, pyRound(score, 2));
  const confidence = Math.min(1.0, pyRound((n + nestedRepliesChecked * 2) / 15.0, 2));
  return {
    score,
    max_score: S2_MAX,
    raw_score: pyRound(score / S2_MAX, 4),
    confidence,
    metrics: {
      post_count: n,
      reply_count: replies.length,
      nested_replies_checked: nestedRepliesChecked,
      malformed_root_eq_parent: malformedRootEqParent,
      malformed_root_mismatch: malformedRootMismatch,
      malformed_reply_root_ratio: pyRound(malformedRatio, 3),
      cid_mismatch_count: cidMismatchCount,
      missing_langs_ratio: pyRound(missingLangsRatio, 3),
      script_microsec_ts_ratio: pyRound(microsecTsRatio, 3),
      external_card_ratio: pyRound(extCardRatio, 3),
      repeated_external_url_max: repeatedExtUrlMax,
    },
    fired_rules: fired,
  };
}

// ---------------------------------------------------------------------------
// S3: Interaction Graph & Fanout Topology
// ---------------------------------------------------------------------------

export function scoreS3Graph(actor) {
  const authored = getAuthoredPosts(actor);
  const n = authored.length;
  const fired = [];
  let score = 0.0;

  if (n < 4) {
    return {
      score: 0.0,
      max_score: S3_MAX,
      raw_score: 0.0,
      confidence: pyRound(n / 10.0, 2),
      metrics: { post_count: n, insufficient_data: true },
      fired_rules: [],
    };
  }

  const actorKeys = new Set(
    [actor.actor_id, actor.handle].filter(Boolean).map((k) => String(k).toLowerCase())
  );
  const replies = authored.filter((p) => p.is_reply);
  const selfReplies = [];
  const externalReplies = [];

  for (const p of replies) {
    const parentAuth = String(p.reply_parent_author || "").toLowerCase();
    const rootAuth = String(p.reply_root_author || "").toLowerCase();
    if (parentAuth && actorKeys.has(parentAuth)) {
      selfReplies.push(p);
    } else if (!parentAuth && rootAuth && actorKeys.has(rootAuth)) {
      selfReplies.push(p);
    } else {
      externalReplies.push(p);
    }
  }

  const replyRatio = replies.length / n;
  const externalReplyRatio = externalReplies.length / n;
  const selfThreadRatio = selfReplies.length / n;

  const extTargets = externalReplies
    .map((p) => String(p.reply_parent_author || p.reply_parent_id || "").toLowerCase())
    .filter(Boolean);
  const targetCounts = countMap(extTargets);
  const uniqueTargets = targetCounts.size;
  const uniqueTargetFanout = extTargets.length > 0 ? uniqueTargets / extTargets.length : 0.0;
  let singleTouchTargets = 0;
  for (const c of targetCounts.values()) {
    if (c === 1) singleTouchTargets += 1;
  }
  const driveByRatio = uniqueTargets > 0 ? singleTouchTargets / uniqueTargets : 0.0;

  const extRoots = externalReplies.map((p) => p.reply_root_id || p.reply_parent_id || p.post_id);
  const rootCounts = countMap(extRoots);
  let singlePostThreads = 0;
  for (const c of rootCounts.values()) {
    if (c === 1) singlePostThreads += 1;
  }
  const zeroThreadDepthRatio = rootCounts.size > 0 ? singlePostThreads / rootCounts.size : 0.0;

  // Rule S3.1: Almost-pure external reply stream
  if (n >= 8 && externalReplyRatio >= 0.85) {
    const pts = externalReplyRatio >= 0.95 ? 7.0 : 5.0;
    score += pts;
    fired.push(`s3_pure_external_reply_stream:${externalReplies.length}/${n}`);
  }

  // Rule S3.2: High stranger fanout + drive-by ratio
  if (extTargets.length >= 6 && uniqueTargetFanout >= 0.8 && driveByRatio >= 0.8) {
    const pts = uniqueTargetFanout >= 0.9 && extTargets.length >= 10 ? 8.0 : 6.0;
    score += pts;
    fired.push(`s3_stranger_drive_by_fanout:${uniqueTargetFanout.toFixed(2)}(drive_by=${driveByRatio.toFixed(2)})`);
  }

  // Rule S3.3: Zero thread depth
  if (externalReplies.length >= 8 && zeroThreadDepthRatio >= 0.92 && externalReplyRatio >= 0.7) {
    score += 5.0;
    fired.push(`s3_zero_thread_depth:${zeroThreadDepthRatio.toFixed(2)}`);
  }

  score = Math.min(S3_MAX, pyRound(score, 2));
  const confidence = Math.min(1.0, pyRound(n / 20.0, 2));
  return {
    score,
    max_score: S3_MAX,
    raw_score: pyRound(score / S3_MAX, 4),
    confidence,
    metrics: {
      post_count: n,
      reply_count: replies.length,
      self_reply_count: selfReplies.length,
      external_reply_count: externalReplies.length,
      reply_ratio: pyRound(replyRatio, 3),
      external_reply_ratio: pyRound(externalReplyRatio, 3),
      self_thread_ratio: pyRound(selfThreadRatio, 3),
      unique_external_targets: uniqueTargets,
      unique_target_fanout: pyRound(uniqueTargetFanout, 3),
      drive_by_ratio: pyRound(driveByRatio, 3),
      zero_thread_depth_ratio: pyRound(zeroThreadDepthRatio, 3),
    },
    fired_rules: fired,
  };
}

// ---------------------------------------------------------------------------
// S4: Stylometric & LLM-Template Homogeneity
// ---------------------------------------------------------------------------

export function scoreS4Stylometry(actor, inboundText = "") {
  const authored = getAuthoredPosts(actor);
  let texts = authored.map((p) => String(p.text || "").trim()).filter(Boolean);
  if (inboundText && String(inboundText).trim()) {
    const cleanIn = String(inboundText).trim();
    if (!texts.includes(cleanIn)) {
      texts = [cleanIn, ...texts];
    }
  }
  const n = texts.length;
  const fired = [];
  let score = 0.0;

  if (n === 0) {
    return {
      score: 0.0,
      max_score: S4_MAX,
      raw_score: 0.0,
      confidence: 0.0,
      metrics: { text_count: 0 },
      fired_rules: [],
    };
  }

  // DM-funnel / intro spam detection
  let dmHits = 0;
  const dmLabels = [];
  for (const t of texts) {
    let matchedThis = false;
    for (const [label, pat] of DM_FUNNEL_PATTERNS) {
      if (pat.test(t)) {
        if (!dmLabels.includes(label)) dmLabels.push(label);
        matchedThis = true;
      }
    }
    if (matchedThis) dmHits += 1;
  }
  const dmRate = dmHits / n;

  if (dmHits >= 1) {
    if (dmLabels.includes("boardyai_intro_bot")) {
      score += 22.0;
      fired.push(`s4_dm_funnel_spam:boardyai_intro_bot(${dmHits}/${n})`);
    } else if (dmHits >= 2 || (n <= 2 && dmHits === 1)) {
      const pts = dmHits >= 3 || dmRate >= 0.4 ? 18.0 : 14.0;
      score += pts;
      fired.push(`s4_dm_funnel_spam:${dmLabels.slice(0, 3).join(",")}(${dmHits}/${n})`);
    }
  }

  // LLM slop markers
  let slopHits = 0;
  for (const t of texts) {
    if (LLM_SLOP_PATTERNS.some(([, pat]) => pat.test(t))) slopHits += 1;
  }
  const slopRate = slopHits / n;

  // Builder / human specificity markers
  let specHits = 0;
  for (const t of texts) {
    if (SPECIFICITY_PATTERNS.some((pat) => pat.test(t))) specHits += 1;
  }
  const specificityRate = specHits / n;

  const lengths = texts.map((t) => t.length);
  const lenMean = mean(lengths);
  const lenStd = n >= 2 ? stdev(lengths) : 0.0;
  const lenCv = n >= 2 && lenMean > 0 ? lenStd / lenMean : 0.0;

  const sentCounts = texts.map((t) => countSentences(t));
  const sentMean = mean(sentCounts);
  const sentStd = n >= 2 ? stdev(sentCounts) : 0.0;
  const [sentModeVal, sentModeCnt] = topCounterEntry(countMap(sentCounts));
  const sentLockRatio = sentModeCnt / n;

  // Opening-clause entropy & duplicate 2-gram / 3-gram openers
  const openings2 = [];
  const openings3 = [];
  for (const t of texts) {
    const noUrls = t.replace(URL_RE, "");
    const words = (noUrls.match(WORD_RE) || []).map((w) => w.toLowerCase());
    if (words.length >= 2) openings2.push(`${words[0]} ${words[1]}`);
    if (words.length >= 3) openings3.push(`${words[0]} ${words[1]} ${words[2]}`);
  }
  const open2Counts = countMap(openings2);
  const open3Counts = countMap(openings3);
  const open2Entropy = normalizedEntropy(open2Counts, Math.max(2, openings2.length));
  let dupOpen3Sum = 0;
  for (const c of open3Counts.values()) {
    if (c > 1) dupOpen3Sum += c - 1;
  }
  const dupOpen3Rate = openings3.length > 0 ? dupOpen3Sum / openings3.length : 0.0;

  if (n >= 6) {
    // Rule S4.1: Tight character-length CV in LLM reply band (70..230 chars)
    if (lenMean >= 70.0 && lenMean <= 230.0 && lenCv <= 0.26) {
      const pts = lenCv <= 0.16 ? 10.0 : 7.0;
      score += pts;
      fired.push(`s4_tight_char_len_cv:${lenCv.toFixed(3)}(mean=${pyRound(lenMean, 0)})`);
    }

    // Rule S4.2: Rigid sentence-count lock
    if (sentLockRatio >= 0.8 && lenMean >= 65.0 && n >= 8) {
      const pts = sentLockRatio >= 0.9 ? 8.0 : 6.0;
      score += pts;
      fired.push(`s4_sentence_count_lock:${sentModeVal}s(${sentLockRatio.toFixed(2)})`);
    }

    // Rule S4.3: Extreme template repetition vs moderate repetitive openers
    if ((openings3.length >= 8 && dupOpen3Rate >= 0.5) || (openings2.length >= 8 && open2Entropy < 0.35)) {
      score += 14.0;
      fired.push(`s4_extreme_template_openers:H2=${open2Entropy.toFixed(2)},dup3=${dupOpen3Rate.toFixed(2)}`);
    } else if ((openings2.length >= 8 && open2Entropy < 0.72) || (openings3.length >= 8 && dupOpen3Rate >= 0.25)) {
      score += 6.0;
      fired.push(`s4_repetitive_openers:H2=${open2Entropy.toFixed(2)},dup3=${dupOpen3Rate.toFixed(2)}`);
    }

    // Rule S4.4: Elevated LLM slop rate
    if (slopHits >= 2 && slopRate >= 0.2) {
      score += 5.0;
      fired.push(`s4_llm_slop_rate:${slopHits}/${n}`);
    }

    // Rule S4.5: Zero concrete specificity across longish replies + tight variance
    if (n >= 10 && specificityRate <= 0.05 && lenMean >= 75.0 && lenCv <= 0.3) {
      score += 4.0;
      fired.push(`s4_zero_specificity:${specHits}/${n}`);
    }
  }

  score = Math.min(S4_MAX, pyRound(score, 2));
  const confidence = Math.min(1.0, pyRound(n / 15.0 + (dmHits >= 1 ? 0.4 : 0.0), 2));
  return {
    score,
    max_score: S4_MAX,
    raw_score: pyRound(score / S4_MAX, 4),
    confidence,
    metrics: {
      text_count: n,
      char_len_mean: pyRound(lenMean, 1),
      char_len_std: pyRound(lenStd, 1),
      char_len_cv: pyRound(lenCv, 4),
      sentence_count_mean: pyRound(sentMean, 2),
      sentence_count_std: pyRound(sentStd, 2),
      sentence_count_mode: sentModeVal,
      sentence_count_lock_ratio: pyRound(sentLockRatio, 3),
      opening_2gram_entropy: pyRound(open2Entropy, 3),
      duplicate_opening_3gram_rate: pyRound(dupOpen3Rate, 3),
      llm_slop_hits: slopHits,
      llm_slop_rate: pyRound(slopRate, 3),
      dm_funnel_hits: dmHits,
      dm_funnel_labels: dmLabels,
      specificity_rate: pyRound(specificityRate, 3),
    },
    fired_rules: fired,
  };
}

// ---------------------------------------------------------------------------
// S5: Account Velocity & Graph Skew
// ---------------------------------------------------------------------------

export function scoreS5Velocity(actor) {
  const fired = [];
  let score = 0.0;

  const fetchedTs = parseIsoTimestamp(actor.fetched_at) ?? Date.now() / 1000;
  const createdTs = parseIsoTimestamp(actor.created_at);
  let ageDays = null;
  if (createdTs !== null && fetchedTs >= createdTs) {
    ageDays = Math.max(0.25, (fetchedTs - createdTs) / 86400.0);
  }

  let postsPerDay = null;
  if (actor.posts_count !== null && actor.posts_count !== undefined && ageDays !== null) {
    postsPerDay = actor.posts_count / Math.max(ageDays, 1.0);
  }

  const authored = getAuthoredPosts(actor);
  const tsList = authored
    .map((p) => p.timestamp)
    .filter((t) => typeof t === "number" && Number.isFinite(t))
    .sort((a, b) => a - b);
  let recentPostsPerDay = null;
  if (tsList.length >= 8) {
    const spanDays = (tsList[tsList.length - 1] - tsList[0]) / 86400.0;
    if (spanDays >= 0.25) {
      recentPostsPerDay = tsList.length / spanDays;
    }
  }

  let followsToFollowers = null;
  if (
    actor.follows_count !== null &&
    actor.follows_count !== undefined &&
    actor.followers_count !== null &&
    actor.followers_count !== undefined
  ) {
    followsToFollowers = actor.follows_count / Math.max(actor.followers_count, 1);
  }

  const bioFlags = [];
  if (actor.bio) {
    for (const [label, pat] of BIO_SPAM_PATTERNS) {
      if (pat.test(actor.bio)) bioFlags.push(label);
    }
  }

  const handleBase = String(actor.handle || "").split(".", 1)[0];
  const handleRandomDigits = HANDLE_RANDOM_DIGITS_RE.test(handleBase);
  const handleBotSuffix = HANDLE_BOT_SUFFIX_RE.test(handleBase);
  const bioSelfDeclaredBot = SELF_DECLARED_BOT_BIO_RE.test(actor.bio || "");

  const ppdCandidates = [postsPerDay, recentPostsPerDay].filter((v) => v !== null);
  const effectivePpd = ppdCandidates.length > 0 ? Math.max(...ppdCandidates) : null;

  // Rule S5.1: Extreme posting velocity
  if (effectivePpd !== null && effectivePpd >= 80.0) {
    score += 7.0;
    fired.push(`s5_extreme_velocity:${effectivePpd.toFixed(1)}/day`);
  } else if (ageDays !== null && ageDays <= 14.0 && postsPerDay !== null && postsPerDay >= 40.0) {
    score += 6.0;
    fired.push(`s5_new_account_burst:${postsPerDay.toFixed(1)}/day(age=${ageDays.toFixed(1)}d)`);
  }

  // Rule S5.2: Mass follow-farm skew
  if (
    actor.follows_count !== null &&
    actor.follows_count !== undefined &&
    followsToFollowers !== null &&
    actor.follows_count >= 500 &&
    followsToFollowers >= 5.0
  ) {
    score += 5.0;
    fired.push(`s5_follow_farm_skew:${actor.follows_count}/${actor.followers_count}`);
  }

  // Rule S5.3: Spam-funnel bio cues
  if (bioFlags.length > 0) {
    score += 5.0;
    fired.push(`s5_bio_spam:${bioFlags.join(",")}`);
  }

  // Rule S5.4: Self-declared automated bot in bio and/or handle
  if (bioSelfDeclaredBot && handleBotSuffix) {
    score += 12.0;
    fired.push("s5_self_declared_bot:bio+handle");
  } else if (bioSelfDeclaredBot) {
    score += 10.0;
    fired.push("s5_self_declared_bot:bio");
  } else if (handleBotSuffix) {
    score += 6.0;
    fired.push("s5_bot_handle_suffix");
  }

  // Rule S5.5: Auto-generated numeric handle suffix + no bio + high velocity
  if (handleRandomDigits && !String(actor.bio || "").trim() && (effectivePpd || 0.0) >= 20.0) {
    score += 3.0;
    fired.push("s5_random_digit_handle_no_bio");
  }

  score = Math.min(S5_MAX, pyRound(score, 2));
  const hasMeta = [ageDays, actor.followers_count, actor.follows_count, actor.posts_count].filter(
    (x) => x !== null && x !== undefined
  ).length;
  const confidence = pyRound(hasMeta / 4.0, 2);

  return {
    score,
    max_score: S5_MAX,
    raw_score: pyRound(score / S5_MAX, 4),
    confidence,
    metrics: {
      account_age_days: ageDays !== null ? pyRound(ageDays, 2) : null,
      posts_count: actor.posts_count,
      posts_per_day: postsPerDay !== null ? pyRound(postsPerDay, 2) : null,
      recent_posts_per_day: recentPostsPerDay !== null ? pyRound(recentPostsPerDay, 2) : null,
      followers_count: actor.followers_count,
      follows_count: actor.follows_count,
      follows_to_followers_ratio: followsToFollowers !== null ? pyRound(followsToFollowers, 3) : null,
      bio_spam_flags: bioFlags,
      handle_random_digits: handleRandomDigits,
      handle_bot_suffix: handleBotSuffix,
      bio_self_declared_bot: bioSelfDeclaredBot,
    },
    fired_rules: fired,
  };
}

// ---------------------------------------------------------------------------
// Aggregation, Calibration, Archetype, Action Routing & Campaign Fingerprint
// ---------------------------------------------------------------------------

export function calibrateProbability(botScore) {
  let z = 0.11 * (Number(botScore) - 50.0);
  z = Math.max(-20.0, Math.min(20.0, z));
  const prob = 1.0 / (1.0 + Math.exp(-z));
  return pyRound(Math.min(0.999, Math.max(0.001, prob)), 4);
}

function determineArchetype(verdict, s1, s2, s3, s4, s5, sampleSize) {
  const s2m = s2.metrics;
  const s3m = s3.metrics;
  const s4m = s4.metrics;

  const dmHits = Number(s4m.dm_funnel_hits || 0);
  const dmLabels = s4m.dm_funnel_labels || [];
  const extReplyRatio = Number(s3m.external_reply_ratio || 0.0);
  const extCardRatio = Number(s2m.external_card_ratio || 0.0);
  const specRate = Number(s4m.specificity_rate || 0.0);
  const selfThreadRatio = Number(s3m.self_thread_ratio || 0.0);

  if (dmHits >= 1 && (verdict === "likely_bot" || verdict === "suspicious" || dmLabels.includes("boardyai_intro_bot"))) {
    return "dm_funnel_spammer";
  }

  if (verdict === "likely_bot" || verdict === "suspicious") {
    if (
      sampleSize >= 6 &&
      extReplyRatio <= 0.15 &&
      (extCardRatio >= 0.5 || s1.score >= 10.0) &&
      Number(s2m.malformed_root_eq_parent || 0) === 0
    ) {
      return "rss_broadcast_bot";
    }

    if (extReplyRatio >= 0.65 && (s1.score >= 8.0 || s2.score >= 10.0 || s4.score >= 8.0)) {
      return "cron_llm_reply_bot";
    }

    if (s5.score >= 5.0 || s3.score >= 10.0) {
      return "engagement_farm";
    }

    if (s1.score >= 12.0) {
      return extReplyRatio < 0.25 ? "rss_broadcast_bot" : "cron_llm_reply_bot";
    }

    return "unknown";
  }

  if (sampleSize === 0) return "unknown";
  if (
    specRate >= 0.15 ||
    selfThreadRatio >= 0.1 ||
    (sampleSize >= 5 && extReplyRatio < 0.85 && Number(s4m.char_len_cv || 0.0) >= 0.25)
  ) {
    return "human_builder";
  }
  return sampleSize >= 4 ? "human_builder" : "unknown";
}

function determineAction(verdict, archetype, botScore) {
  if (verdict === "likely_bot") {
    if (archetype === "cron_llm_reply_bot" || archetype === "dm_funnel_spammer" || archetype === "engagement_farm") {
      return "ignore_zero_tokens";
    }
    return "quarantine_log";
  }
  if (verdict === "suspicious") {
    if (archetype === "dm_funnel_spammer" || botScore >= 50.0) {
      return "quarantine_log";
    }
    return "flag_review";
  }
  return "allow_engage";
}

export function computeCampaignFingerprint(result) {
  const actor = result?.actor || {};
  const rulePrefixes = (result?.fired_rules || [])
    .map((r) => String(r).split(":", 1)[0])
    .sort();
  const ruleSig = rulePrefixes.join("|");
  return sha256HexSync(`${actor.platform}:${result?.archetype}:${ruleSig}`).slice(0, 12);
}

export function analyzeActor(rawActor, inboundText = "") {
  const actor = rawActor && Array.isArray(rawActor.posts) && rawActor.platform
    ? rawActor
    : createActorSample(rawActor || {});

  const s1 = scoreS1Temporal(actor);
  const s2 = scoreS2Protocol(actor);
  const s3 = scoreS3Graph(actor);
  const s4 = scoreS4Stylometry(actor, inboundText);
  const s5 = scoreS5Velocity(actor);

  const rawSum = s1.score + s2.score + s3.score + s4.score + s5.score;
  const firedAll = [
    ...s1.fired_rules,
    ...s2.fired_rules,
    ...s3.fired_rules,
    ...s4.fired_rules,
    ...s5.fired_rules,
  ];

  const sigs = [s1, s2, s3, s4, s5];
  const activeFamilies = sigs.filter((sig) => sig.score >= 5.0).length;
  const strongFamilies = sigs.filter((sig) => sig.score >= 18.0).length;
  let synergyBonus = 0.0;
  if (activeFamilies >= 4) {
    synergyBonus = 14.0;
  } else if (activeFamilies === 3) {
    synergyBonus = strongFamilies >= 1 ? 10.0 : 7.0;
  } else if (strongFamilies >= 2) {
    synergyBonus = 16.0;
  } else if (s1.score >= 24.0 && activeFamilies >= 2) {
    synergyBonus = 12.0;
  }

  // Explicit high-precision single-post DM-funnel floor (e.g. `@boardyai` spam)
  const dmLabels = s4.metrics.dm_funnel_labels || [];
  let floorScore = 0.0;
  if (dmLabels.includes("boardyai_intro_bot")) {
    floorScore = 72.0;
  } else if (Number(s4.metrics.dm_funnel_hits || 0) >= 2 || dmLabels.length >= 2) {
    floorScore = 62.0;
  }

  // Superhuman volume & X.com profile-only calibration floors
  const ppd = Number(s5.metrics.posts_per_day || 0);
  const fSkew = Number(s5.metrics.follows_to_followers_ratio || 0);
  const bioSpamCnt = (s5.metrics.bio_spam_flags || []).length;
  let forceArchetype = null;

  if (ppd >= 500) {
    if (!s5.fired_rules.some((r) => r.startsWith("s5_superhuman_velocity"))) {
      const rule = `s5_superhuman_velocity:${pyRound(ppd, 1)}/day`;
      s5.fired_rules.push(rule);
      firedAll.push(rule);
    }
    floorScore = Math.max(floorScore, 90.0);
    forceArchetype = "automated_platform_bot";
  } else if (actor.platform === "x" && ppd >= 150) {
    floorScore = Math.max(floorScore, 68.0);
    forceArchetype = "automated_high_volume_bot";
  }

  const sampleSize = getAuthoredPosts(actor).length;
  if (actor.platform === "x" && sampleSize === 0) {
    if (s5.metrics.bio_self_declared_bot) {
      floorScore = Math.max(floorScore, 72.0);
      forceArchetype = forceArchetype || "automated_platform_bot";
    } else if (bioSpamCnt > 0) {
      floorScore = Math.max(floorScore, 52.0);
      forceArchetype = forceArchetype || "x_bio_funnel_suspect";
    } else if (fSkew >= 5.0 && (actor.follows_count || 0) >= 200) {
      floorScore = Math.max(floorScore, 44.0);
      forceArchetype = forceArchetype || "x_follow_skew_profile";
    } else if (ppd >= 50) {
      floorScore = Math.max(floorScore, 42.0);
      forceArchetype = forceArchetype || "x_high_velocity_profile";
    }
  }

  // Human-builder dampening
  let dampening = 0.0;
  const specRate = Number(s4.metrics.specificity_rate || 0.0);
  const charCv = Number(s4.metrics.char_len_cv || 0.0);
  const hasCronLock = s1.fired_rules.some((r) => r.startsWith("s1_cron_period_lock"));
  const hasMalformedRoot = s2.fired_rules.some((r) => r.startsWith("s2_malformed_reply_root"));

  if (
    !hasCronLock &&
    !hasMalformedRoot &&
    dmLabels.length === 0 &&
    specRate >= 0.25 &&
    charCv >= 0.35 &&
    sampleSize >= 5
  ) {
    dampening = Math.min(10.0, rawSum * 0.25);
  }

  const botScore = pyRound(Math.min(100.0, Math.max(0.0, Math.max(rawSum + synergyBonus - dampening, floorScore))), 1);
  const botProbability = calibrateProbability(botScore);

  let verdict;
  if (botScore >= VERDICT_LIKELY_BOT_MIN) {
    verdict = "likely_bot";
  } else if (botScore >= VERDICT_SUSPICIOUS_MIN) {
    verdict = "suspicious";
  } else if (actor.platform === "x" && sampleSize === 0) {
    verdict = "insufficient_data";
  } else {
    verdict = "likely_human";
  }

  const archetype = forceArchetype || (
    verdict === "insufficient_data"
      ? "x_profile_only_unverified"
      : determineArchetype(verdict, s1, s2, s3, s4, s5, sampleSize)
  );
  const recommendedAction =
    verdict === "insufficient_data"
      ? "flag_review"
      : (forceArchetype === "automated_platform_bot" || forceArchetype === "automated_high_volume_bot")
        ? "ignore_zero_tokens"
        : determineAction(verdict, archetype, botScore);

  const result = {
    version: VERSION,
    scanned_at: utcNowIso(),
    actor: {
      platform: actor.platform,
      actor_id: actor.actor_id,
      handle: actor.handle,
      display_name: actor.display_name,
      followers_count: actor.followers_count,
      follows_count: actor.follows_count,
      posts_count: actor.posts_count,
    },
    sample_size: sampleSize,
    bot_score: botScore,
    bot_probability: botProbability,
    verdict,
    archetype,
    recommended_action: recommendedAction,
    active_signal_families: activeFamilies,
    synergy_bonus: synergyBonus,
    human_dampening: pyRound(dampening, 2),
    fired_rules: firedAll,
    campaign_fingerprint: "",
    signals: {
      S1_temporal: s1,
      S2_protocol: s2,
      S3_graph: s3,
      S4_stylometry: s4,
      S5_velocity: s5,
    },
  };
  result.campaign_fingerprint = computeCampaignFingerprint(result);
  return result;
}

// ---------------------------------------------------------------------------
// Live Bluesky Public AppView API Client (Zero Auth, Web Fetch)
// ---------------------------------------------------------------------------

export class BotRadarFetchError extends Error {
  constructor(code, message, status = 502) {
    super(message);
    this.name = "BotRadarFetchError";
    this.code = code;
    this.status = status;
  }
}

async function fetchJsonWithTimeout(url, { timeoutMs = 9000, fetchFn = fetch } = {}) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let resp;
  try {
    resp = await fetchFn(url, {
      method: "GET",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
      },
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (timedOut || err?.name === "AbortError" || err?.name === "TimeoutError") {
      throw new BotRadarFetchError("TIMEOUT", "Upstream Bluesky API timed out", 504);
    }
    throw new BotRadarFetchError("UPSTREAM_ERROR", "Upstream Bluesky API request failed", 502);
  }

  let data = null;
  try {
    const text = await resp.text();
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
  } catch (err) {
    clearTimeout(timer);
    if (timedOut || err?.name === "AbortError" || err?.name === "TimeoutError") {
      throw new BotRadarFetchError("TIMEOUT", "Upstream Bluesky API timed out", 504);
    }
    throw new BotRadarFetchError("UPSTREAM_ERROR", "Upstream Bluesky API response read failed", 502);
  }
  clearTimeout(timer);

  if (resp.status === 400 || resp.status === 404) {
    throw new BotRadarFetchError("NOT_FOUND", "Bluesky actor not found", 404);
  }
  if (!resp.ok) {
    throw new BotRadarFetchError("UPSTREAM_ERROR", `Upstream Bluesky API returned HTTP ${resp.status}`, 502);
  }
  if (!data || typeof data !== "object") {
    throw new BotRadarFetchError("UPSTREAM_ERROR", "Invalid JSON from upstream Bluesky API", 502);
  }
  return data;
}

export async function fetchBlueskyActor(handle, { limit = 30, timeoutMs = 9000, fetchFn = fetch } = {}) {
  const cleanActor = normalizeHandle(handle);
  if (!isValidBlueskyActor(cleanActor)) {
    throw new BotRadarFetchError("INVALID_HANDLE", "Invalid Bluesky handle or DID", 400);
  }
  const clampedLimit = Math.max(1, Math.min(100, Number.parseInt(limit, 10) || 30));
  const qActor = encodeURIComponent(cleanActor);

  const profileUrl = `${BSKY_PUBLIC_API}/app.bsky.actor.getProfile?actor=${qActor}`;
  const feedUrl = `${BSKY_PUBLIC_API}/app.bsky.feed.getAuthorFeed?actor=${qActor}&limit=${clampedLimit}`;

  const [profile, feedResp] = await Promise.all([
    fetchJsonWithTimeout(profileUrl, { timeoutMs, fetchFn }),
    fetchJsonWithTimeout(feedUrl, { timeoutMs, fetchFn }),
  ]);

  const feedItems = Array.isArray(feedResp?.feed) ? feedResp.feed : [];
  return actorFromBlueskyApi(profile, feedItems);
}

// ---------------------------------------------------------------------------
// Live X (x.com / Twitter) Public Profile & Best-Effort Timeline Adapter
// ---------------------------------------------------------------------------

export const X_FX_API = "https://api.fxtwitter.com";
export const X_SYNDICATION_API = "https://syndication.twitter.com/srv/timeline-profile/screen-name";
const X_HANDLE_RE = /^[a-zA-Z0-9_]{1,15}$/;

export function normalizeXHandle(raw) {
  let s = String(raw ?? "").trim();
  s = s.replace(/^https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com)\//i, "");
  s = s.replace(/^(?:www\.|mobile\.)?(?:x\.com|twitter\.com)\//i, "");
  s = s.split(/[?#]/, 1)[0];
  s = s.replace(/^@+/, "");
  if (s.includes("/")) {
    s = s.split("/", 1)[0];
  }
  return s.trim();
}

export function isValidXHandle(handle) {
  return X_HANDLE_RE.test(String(handle || "").trim());
}

export function detectPlatformAndHandle(rawInput, explicitPlatform = "") {
  const raw = String(rawInput ?? "").trim();
  const normPlat = normalizePlatform(explicitPlatform || "");
  if (normPlat === "x") return { platform: "x", handle: normalizeXHandle(raw) };
  if (normPlat === "github") return { platform: "github", handle: normalizeSimpleHandle(raw, "github.com") };
  if (normPlat === "openai_community") return { platform: "openai_community", handle: normalizeDiscourseHandle(raw, "community.openai.com") };
  if (normPlat === "cursor_forum") return { platform: "cursor_forum", handle: normalizeDiscourseHandle(raw, "forum.cursor.com") };
  if (normPlat === "google_ai_forum") return { platform: "google_ai_forum", handle: normalizeDiscourseHandle(raw, "discuss.ai.google.dev") };
  if (normPlat === "habr") return { platform: "habr", handle: normalizeHabrHandle(raw) };

  if (/^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x\.com|twitter\.com)\//i.test(raw)) {
    return { platform: "x", handle: normalizeXHandle(raw) };
  }
  if (/^(?:https?:\/\/)?(?:www\.)?github\.com\//i.test(raw)) {
    return { platform: "github", handle: normalizeSimpleHandle(raw, "github.com") };
  }
  if (/^(?:https?:\/\/)?community\.openai\.com\//i.test(raw)) {
    return { platform: "openai_community", handle: normalizeDiscourseHandle(raw, "community.openai.com") };
  }
  if (/^(?:https?:\/\/)?forum\.cursor\.com\//i.test(raw)) {
    return { platform: "cursor_forum", handle: normalizeDiscourseHandle(raw, "forum.cursor.com") };
  }
  if (/^(?:https?:\/\/)?discuss\.ai\.google\.dev\//i.test(raw)) {
    return { platform: "google_ai_forum", handle: normalizeDiscourseHandle(raw, "discuss.ai.google.dev") };
  }
  if (/^(?:https?:\/\/)?(?:www\.)?habr\.com\//i.test(raw)) {
    return { platform: "habr", handle: normalizeHabrHandle(raw) };
  }
  if (/^(?:https?:\/\/)?bsky\.app\/profile\//i.test(raw)) {
    const cleaned = raw.replace(/^https?:\/\/bsky\.app\/profile\//i, "").split(/[/?#]/, 1)[0];
    return { platform: "bluesky", handle: normalizeHandle(cleaned) };
  }
  return { platform: "bluesky", handle: normalizeHandle(raw) };
}

export const DISCOURSE_PLATFORMS = Object.freeze({
  openai_community: "https://community.openai.com",
  cursor_forum: "https://forum.cursor.com",
  google_ai_forum: "https://discuss.ai.google.dev",
});

const GITHUB_HANDLE_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;
const DISCOURSE_HANDLE_RE = /^[a-zA-Z0-9._-]{1,60}$/;
const HABR_HANDLE_RE = /^[a-zA-Z0-9._-]{1,60}$/;

function normalizeSimpleHandle(raw, host) {
  let s = String(raw ?? "").trim();
  s = s.replace(new RegExp(`^https?:\\/\\/(?:www\\.)?${host.replace(/\./g, "\\.")}\\/`, "i"), "");
  s = s.replace(new RegExp(`^(?:www\\.)?${host.replace(/\./g, "\\.")}\\/`, "i"), "");
  s = s.split(/[?#]/, 1)[0].replace(/^@+/, "");
  if (s.includes("/")) s = s.split("/", 1)[0];
  return s.trim();
}

function normalizeDiscourseHandle(raw, host) {
  let s = String(raw ?? "").trim();
  s = s.replace(new RegExp(`^https?:\\/\\/${host.replace(/\./g, "\\.")}\\/(?:u|users)\\/`, "i"), "");
  s = s.replace(new RegExp(`^${host.replace(/\./g, "\\.")}\\/(?:u|users)\\/`, "i"), "");
  s = s.split(/[?#]/, 1)[0].replace(/^@+/, "");
  if (s.includes("/")) s = s.split("/", 1)[0];
  return s.replace(/\.json$/i, "").trim();
}

function normalizeHabrHandle(raw) {
  let s = String(raw ?? "").trim();
  s = s.replace(/^https?:\/\/(?:www\.)?habr\.com\/(?:[a-z]{2}\/)?users\//i, "");
  s = s.replace(/^(?:www\.)?habr\.com\/(?:[a-z]{2}\/)?users\//i, "");
  s = s.split(/[?#]/, 1)[0].replace(/^@+/, "");
  if (s.includes("/")) s = s.split("/", 1)[0];
  return s.trim();
}

export function isValidGitHubHandle(handle) {
  return GITHUB_HANDLE_RE.test(String(handle || "").trim());
}

export function isValidDiscourseHandle(handle) {
  return DISCOURSE_HANDLE_RE.test(String(handle || "").trim());
}

export function isValidHabrHandle(handle) {
  return HABR_HANDLE_RE.test(String(handle || "").trim());
}

function stripHtmlSimple(html) {
  return String(html || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseAtomEntries(xmlText, limit = 30) {
  const items = [];
  const entryRe = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let m;
  while ((m = entryRe.exec(String(xmlText || ""))) !== null) {
    const block = m[1];
    const tag = (name) => {
      const tm = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)<\\/${name}>`, "i"));
      return tm ? tm[1].trim() : "";
    };
    const title = stripHtmlSimple(tag("title"));
    const content = stripHtmlSimple(tag("content"));
    const updated = stripHtmlSimple(tag("updated")) || stripHtmlSimple(tag("published"));
    const id = stripHtmlSimple(tag("id"));
    const text = content && content.length > title.length ? `${title}. ${content}` : (title || content);
    if (!text) continue;
    const isReply = /commented on|reviewed/i.test(title);
    items.push(
      createPostSample({
        post_id: id || `gh-atom-${items.length}`,
        created_at: updated,
        text: text.slice(0, 1200),
        is_reply: isReply,
      })
    );
    if (items.length >= limit) break;
  }
  return items;
}

export async function fetchGitHubActor(username, { limit = 30, timeoutMs = 9000, fetchFn = fetch } = {}) {
  const clean = normalizeSimpleHandle(username, "github.com");
  if (!isValidGitHubHandle(clean)) {
    throw new BotRadarFetchError("INVALID_HANDLE", "Invalid GitHub username.", 400);
  }
  const q = encodeURIComponent(clean);
  const clampedLimit = Math.max(1, Math.min(40, Number.parseInt(limit, 10) || 30));

  let profile = null;
  let events = [];
  try {
    profile = await fetchJsonWithTimeout(`https://api.github.com/users/${q}`, { timeoutMs, fetchFn });
    events = await fetchJsonWithTimeout(`https://api.github.com/users/${q}/events/public?per_page=${clampedLimit}`, { timeoutMs, fetchFn }).catch(() => []);
  } catch (err) {
    if (err instanceof BotRadarFetchError && err.code === "NOT_FOUND") {
      throw err;
    }
    // Shared Cloudflare Workers egress IP often hits GitHub 60/hr unauth REST limit -> fallback to unthrottled Atom feed
    profile = null;
  }

  const posts = [];
  if (profile) {
    for (const ev of Array.isArray(events) ? events : []) {
      if (!ev || typeof ev !== "object") continue;
      const etype = String(ev.type || "");
      const payload = ev.payload || {};
      const repo = String(ev?.repo?.name || "");
      const createdAt = String(ev.created_at || "");
      let text = "";
      let isReply = false;
      let rootId = repo || null;

      if (etype === "IssueCommentEvent") {
        text = String(payload?.comment?.body || "");
        isReply = true;
        rootId = `${repo}#${payload?.issue?.number || ""}`;
      } else if (etype === "PullRequestReviewCommentEvent") {
        text = String(payload?.comment?.body || "");
        isReply = true;
        rootId = `${repo}#pr${payload?.pull_request?.number || ""}`;
      } else if (etype === "IssuesEvent") {
        text = `${payload?.issue?.title || ""} ${payload?.issue?.body || ""}`.trim();
        rootId = `${repo}#${payload?.issue?.number || ""}`;
      } else if (etype === "PullRequestEvent") {
        text = `${payload?.pull_request?.title || ""} ${payload?.pull_request?.body || ""}`.trim();
        rootId = `${repo}#pr${payload?.pull_request?.number || ""}`;
      } else if (etype === "PushEvent" && Array.isArray(payload?.commits)) {
        text = payload.commits.map((c) => String(c?.message || "")).filter(Boolean).join(" | ");
      }
      if (!text.trim()) continue;
      posts.push(
        createPostSample({
          post_id: String(ev.id || `${etype}-${posts.length}`),
          created_at: createdAt,
          text: text.slice(0, 1200),
          is_reply: isReply,
          reply_parent_author: isReply ? repo.split("/", 1)[0] || null : null,
          reply_root_id: rootId,
        })
      );
      if (posts.length >= clampedLimit) break;
    }
    const actor = createActorSample({
      platform: "github",
      actor_id: String(profile.id || clean),
      handle: String(profile.login || clean),
      display_name: String(profile.name || ""),
      bio: String(profile.bio || ""),
      created_at: profile.created_at || null,
      followers_count: profile.followers ?? null,
      follows_count: profile.following ?? null,
      posts_count: (profile.public_repos || 0) + (profile.public_gists || 0),
      posts,
    });
    return { actor, scan_coverage: posts.length > 0 ? "full_github_public_events" : "github_profile_only" };
  }

  // Atom feed fallback (unthrottled on Cloudflare Edge)
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let atomResp;
  try {
    atomResp = await fetchFn(`https://github.com/${q}.atom`, {
      method: "GET",
      headers: { "User-Agent": USER_AGENT, Accept: "application/atom+xml, application/xml, text/xml" },
      signal: ctrl.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err?.name === "AbortError" || err?.name === "TimeoutError") {
      throw new BotRadarFetchError("TIMEOUT", "Upstream GitHub feed timed out", 504);
    }
    throw new BotRadarFetchError("UPSTREAM_ERROR", "Upstream GitHub feed request failed", 502);
  }
  clearTimeout(timer);

  if (atomResp.status === 404) {
    throw new BotRadarFetchError("NOT_FOUND", "GitHub user not found", 404);
  }
  if (!atomResp.ok) {
    throw new BotRadarFetchError("UPSTREAM_ERROR", `Upstream GitHub returned HTTP ${atomResp.status}`, 502);
  }
  const atomXml = await atomResp.text();
  const atomPosts = parseAtomEntries(atomXml, clampedLimit);
  const actor = createActorSample({
    platform: "github",
    actor_id: clean,
    handle: clean,
    posts_count: atomPosts.length,
    posts: atomPosts,
  });
  return { actor, scan_coverage: atomPosts.length > 0 ? "full_github_public_atom" : "github_atom_empty" };
}

export async function fetchDiscourseActor(platform, username, { limit = 30, timeoutMs = 9000, fetchFn = fetch } = {}) {
  const baseUrl = DISCOURSE_PLATFORMS[platform];
  if (!baseUrl) {
    throw new BotRadarFetchError("INVALID_HANDLE", `Unsupported Discourse platform: ${platform}`, 400);
  }
  const clean = normalizeDiscourseHandle(username, baseUrl.replace(/^https?:\/\//, ""));
  if (!isValidDiscourseHandle(clean)) {
    throw new BotRadarFetchError("INVALID_HANDLE", `Invalid ${platform} username.`, 400);
  }
  const q = encodeURIComponent(clean);
  const clampedLimit = Math.max(1, Math.min(40, Number.parseInt(limit, 10) || 30));

  let profileResp = null;
  try {
    profileResp = await fetchJsonWithTimeout(`${baseUrl}/u/${q}.json`, { timeoutMs, fetchFn });
  } catch (err) {
    if (err instanceof BotRadarFetchError && err.code === "NOT_FOUND") {
      throw err;
    }
    // Try Discourse public RSS feed fallback when JSON endpoint blocks cloud WAF/edge IPs
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(4500, timeoutMs));
    try {
      const rssResp = await fetchFn(`${baseUrl}/u/${q}/activity.rss`, {
        method: "GET",
        headers: { "User-Agent": "Mozilla/5.0 (compatible; IntegrityHarness-BotRadar/2.3)", Accept: "application/rss+xml, application/xml" },
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (rssResp.ok) {
        const xml = await rssResp.text();
        const rssPosts = parseRssItems(xml, true, clampedLimit);
        const actor = createActorSample({
          platform,
          actor_id: clean,
          handle: clean,
          posts_count: rssPosts.length,
          posts: rssPosts,
        });
        return { actor, scan_coverage: rssPosts.length > 0 ? "full_discourse_public_rss" : "discourse_rss_empty" };
      }
    } catch {
      clearTimeout(timer);
    }
    throw new BotRadarFetchError(
      "UPSTREAM_ERROR",
      `${platform} blocked cloud edge requests (WAF/403). Run local CLI 'bot_radar.py scan-discourse' or use Deep Paste Scan above.`,
      502
    );
  }

  const u = profileResp?.user || profileResp || {};
  let actions = [];
  let hiddenProfile = false;
  try {
    const actResp = await fetchJsonWithTimeout(`${baseUrl}/user_actions.json?username=${q}&filter=4,5`, { timeoutMs, fetchFn });
    actions = Array.isArray(actResp?.user_actions) ? actResp.user_actions : [];
  } catch (err) {
    if (err instanceof BotRadarFetchError && (err.code === "NOT_FOUND" || err.status === 403 || err.status === 404)) {
      hiddenProfile = true;
      actions = [];
    }
  }

  const posts = [];
  for (const act of actions.slice(0, clampedLimit)) {
    const excerpt = stripHtmlSimple(act?.excerpt || act?.cooked || "");
    const title = String(act?.title || "").trim();
    const isReply = Number(act?.action_type) === 5;
    const text = isReply ? (excerpt || title) : `${title}. ${excerpt}`.replace(/^\.\s*|\s*\.$/g, "");
    if (!text) continue;
    posts.push(
      createPostSample({
        post_id: String(act?.post_id || `${act?.topic_id || "t"}-${posts.length}`),
        created_at: String(act?.created_at || ""),
        text: text.slice(0, 1200),
        is_reply: isReply,
        reply_root_id: act?.topic_id ? String(act.topic_id) : null,
        reply_parent_author: act?.target_username ? String(act.target_username).toLowerCase() : null,
      })
    );
  }

  const actor = createActorSample({
    platform,
    actor_id: String(u.id || clean),
    handle: String(u.username || clean),
    display_name: String(u.name || ""),
    bio: stripHtmlSimple(u.bio_cooked || u.bio_raw || ""),
    created_at: u.created_at || null,
    posts_count: u.post_count ?? posts.length,
    posts,
  });
  return {
    actor,
    scan_coverage: posts.length > 0
      ? "full_discourse_public_actions"
      : (hiddenProfile ? "discourse_profile_hidden_404" : "discourse_profile_sparse"),
  };
}

function parseRssItems(xmlText, isReply, limit = 20) {
  const items = [];
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = itemRe.exec(String(xmlText || ""))) !== null) {
    const block = m[1];
    const tag = (name) => {
      const tm = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)<\\/${name}>`, "i"));
      return tm ? tm[1].trim() : "";
    };
    const title = stripHtmlSimple(tag("title"));
    const desc = stripHtmlSimple(tag("description"));
    const link = stripHtmlSimple(tag("link"));
    const guid = stripHtmlSimple(tag("guid")) || link;
    const pubIso = parseXDateToIso(stripHtmlSimple(tag("pubDate"))) || "";
    const text = isReply ? (desc || title) : (title && desc ? `${title}. ${desc}` : title || desc);
    if (!text) continue;
    items.push(
      createPostSample({
        post_id: guid || `habr-${items.length}`,
        created_at: pubIso,
        text: text.slice(0, 1200),
        is_reply: isReply,
        reply_root_id: link ? link.split("#", 1)[0] : null,
        has_external_card: Boolean(link),
        external_url: link || null,
      })
    );
    if (items.length >= limit) break;
  }
  return items;
}

export async function fetchHabrActor(alias, { limit = 30, timeoutMs = 9000, fetchFn = fetch } = {}) {
  const clean = normalizeHabrHandle(alias);
  if (!isValidHabrHandle(clean)) {
    throw new BotRadarFetchError("INVALID_HANDLE", "Invalid Habr username.", 400);
  }
  const q = encodeURIComponent(clean);
  const clampedLimit = Math.max(1, Math.min(40, Number.parseInt(limit, 10) || 30));

  async function fetchTextSafe(url) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetchFn(url, {
        method: "GET",
        headers: { "User-Agent": USER_AGENT, Accept: "application/rss+xml, application/xml, text/xml" },
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (resp.status === 404) return { status: 404, text: "" };
      if (!resp.ok) return { status: resp.status, text: "" };
      return { status: resp.status, text: await resp.text() };
    } catch (err) {
      clearTimeout(timer);
      if (err?.name === "AbortError" || err?.name === "TimeoutError") {
        throw new BotRadarFetchError("TIMEOUT", "Upstream Habr RSS timed out", 504);
      }
      return { status: 502, text: "" };
    }
  }

  const [artResp, cmtResp] = await Promise.all([
    fetchTextSafe(`https://habr.com/ru/rss/users/${q}/publications/articles/?fl=ru,en`),
    fetchTextSafe(`https://habr.com/ru/rss/users/${q}/comments/?fl=ru,en`),
  ]);

  if (artResp.status === 404 && cmtResp.status === 404) {
    throw new BotRadarFetchError("NOT_FOUND", "Habr user not found", 404);
  }

  const posts = [
    ...parseRssItems(artResp.text, false, Math.ceil(clampedLimit / 2)),
    ...parseRssItems(cmtResp.text, true, clampedLimit),
  ]
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    .slice(0, clampedLimit);

  const actor = createActorSample({
    platform: "habr",
    actor_id: clean,
    handle: clean,
    posts_count: posts.length,
    posts,
  });
  return { actor, scan_coverage: posts.length > 0 ? "full_habr_public_rss" : "habr_rss_empty" };
}

function parseXDateToIso(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function extractSyndicationData(htmlText, limit = 30) {
  const m = String(htmlText || "").match(/<script\s+id="__NEXT_DATA__"\s+type="application\/json">([\s\S]*?)<\/script>/i);
  if (!m) return { posts: [], user: null };
  let parsed = null;
  try {
    parsed = JSON.parse(m[1]);
  } catch {
    return { posts: [], user: null };
  }
  const entries = parsed?.props?.pageProps?.timeline?.entries;
  if (!Array.isArray(entries)) return { posts: [], user: null };
  const out = [];
  let userObj = null;
  for (const entry of entries) {
    const tw = entry?.content?.tweet;
    if (!tw || typeof tw !== "object") continue;
    if (!userObj && tw.user && typeof tw.user === "object") {
      userObj = {
        id: tw.user.id_str || tw.user.id,
        screen_name: tw.user.screen_name,
        name: tw.user.name,
        description: tw.user.description,
        followers: tw.user.followers_count,
        following: tw.user.friends_count,
        tweets: tw.user.statuses_count,
        joined: tw.user.created_at,
        verified: Boolean(tw.user.verified || tw.user.is_blue_verified),
      };
    }
    const isRepost = Boolean(tw.retweeted_status || String(tw.full_text || tw.text || "").startsWith("RT @"));
    const createdIso = parseXDateToIso(tw.created_at) || "";
    const text = String(tw.full_text ?? tw.text ?? "");
    const replyTo = tw.in_reply_to_screen_name ? String(tw.in_reply_to_screen_name).toLowerCase() : null;
    const urls = Array.isArray(tw?.entities?.urls)
      ? tw.entities.urls.map((u) => String(u?.expanded_url || u?.url || "")).filter(Boolean)
      : [];
    out.push(
      createPostSample({
        post_id: String(tw.id_str || tw.id || ""),
        created_at: createdIso,
        text,
        is_reply: Boolean(replyTo || tw.in_reply_to_status_id_str),
        is_repost: isRepost,
        reply_parent_id: tw.in_reply_to_status_id_str || null,
        reply_parent_author: replyTo,
        reply_root_id: tw.conversation_id_str || null,
        langs: tw.lang && tw.lang !== "und" ? [String(tw.lang)] : [],
        has_external_card: urls.length > 0,
        external_url: urls[0] || null,
        has_media: Boolean(Array.isArray(tw?.extended_entities?.media) && tw.extended_entities.media.length > 0),
        urls,
        reply_count: tw.reply_count || 0,
        repost_count: tw.retweet_count || 0,
        like_count: tw.favorite_count || 0,
      })
    );
    if (out.length >= limit) break;
  }
  return { posts: out, user: userObj };
}

export function actorFromXData(userObj = {}, posts = []) {
  const u = userObj && typeof userObj === "object" ? userObj : {};
  const screenName = String(u.screen_name || u.handle || "").trim().replace(/^@+/, "");
  const verified = Boolean(
    u.verified ||
      (u.verification && (u.verification.verified || u.verification.type))
  );
  return createActorSample({
    platform: "x",
    actor_id: String(u.id || screenName),
    handle: screenName,
    display_name: String(u.name || ""),
    bio: String(u.description || ""),
    created_at: parseXDateToIso(u.joined || u.created_at),
    followers_count: u.followers ?? u.followers_count ?? null,
    follows_count: u.following ?? u.follows_count ?? null,
    posts_count: u.tweets ?? u.posts_count ?? null,
    verified,
    labels: u.protected ? ["protected"] : [],
    posts,
  });
}

export async function fetchXActor(handle, { limit = 30, timeoutMs = 9000, fetchFn = fetch } = {}) {
  const cleanHandle = normalizeXHandle(handle);
  if (!isValidXHandle(cleanHandle)) {
    throw new BotRadarFetchError("INVALID_HANDLE", "Invalid X (x.com) handle. Use 1-15 letters, numbers, or underscores.", 400);
  }
  const clampedLimit = Math.max(1, Math.min(40, Number.parseInt(limit, 10) || 30));
  const qHandle = encodeURIComponent(cleanHandle);

  async function tryFxOnce(attemptTimeoutMs) {
    const ctrl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, attemptTimeoutMs);
    try {
      const resp = await fetchFn(`${X_FX_API}/${qHandle}`, {
        method: "GET",
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: ctrl.signal,
      });
      const txt = await resp.text();
      clearTimeout(timer);
      let parsed = null;
      try {
        parsed = txt ? JSON.parse(txt) : null;
      } catch {
        parsed = null;
      }
      return { ok: resp.ok && Boolean(parsed?.user), status: resp.status, user: parsed?.user || null, timedOut: false };
    } catch (err) {
      clearTimeout(timer);
      return { ok: false, status: 0, user: null, timedOut: timedOut || err?.name === "AbortError" || err?.name === "TimeoutError" };
    }
  }

  async function trySyndication() {
    const synCtrl = new AbortController();
    const synTimer = setTimeout(() => synCtrl.abort(), Math.min(4200, timeoutMs));
    try {
      const synResp = await fetchFn(`${X_SYNDICATION_API}/${qHandle}`, {
        method: "GET",
        headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
        signal: synCtrl.signal,
      });
      if (synResp.ok) {
        const html = await synResp.text();
        clearTimeout(synTimer);
        return extractSyndicationData(html, clampedLimit);
      }
    } catch {
      // Non-fatal
    } finally {
      clearTimeout(synTimer);
    }
    return { posts: [], user: null };
  }

  // Run fxtwitter + syndication in parallel; retry fxtwitter once if transient 404/5xx
  const perAttemptMs = Math.min(4500, timeoutMs);
  let [fxRes, synRes] = await Promise.all([tryFxOnce(perAttemptMs), trySyndication()]);
  if (!fxRes.ok && !synRes.user) {
    fxRes = await tryFxOnce(perAttemptMs);
  }

  const userObj = fxRes.user || synRes.user;
  const timelinePosts = synRes.posts || [];

  if (userObj) {
    const actor = actorFromXData(userObj, timelinePosts);
    const scanCoverage = timelinePosts.length > 0 ? "full_x_public_timeline" : "profile_only_x_rate_limited";
    return { actor, scan_coverage: scanCoverage };
  }

  // Final fallback: official X oEmbed so valid accounts never falsely 404 on fxtwitter transient errors
  try {
    const oeCtrl = new AbortController();
    const oeTimer = setTimeout(() => oeCtrl.abort(), Math.min(3500, timeoutMs));
    const oeResp = await fetchFn(
      `https://publish.twitter.com/oembed?url=${encodeURIComponent(`https://x.com/${cleanHandle}`)}&omit_script=true`,
      { method: "GET", headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, signal: oeCtrl.signal }
    );
    clearTimeout(oeTimer);
    if (oeResp.ok) {
      const oeJson = await oeResp.json().catch(() => null);
      if (oeJson && (oeJson.author_name || oeJson.html)) {
        const fallbackActor = actorFromXData(
          { screen_name: cleanHandle, name: String(oeJson.author_name || cleanHandle) },
          timelinePosts
        );
        return { actor: fallbackActor, scan_coverage: "x_oembed_minimal_paste_recommended" };
      }
    }
  } catch {
    // Fall through
  }

  if (fxRes.timedOut) {
    throw new BotRadarFetchError("TIMEOUT", "Upstream X profile API timed out", 504);
  }
  if (fxRes.status === 404) {
    throw new BotRadarFetchError("NOT_FOUND", "X account not found", 404);
  }
  throw new BotRadarFetchError("UPSTREAM_ERROR", "Upstream X profile API temporarily unavailable — please retry", 502);
}
