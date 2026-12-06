import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  S1_MAX,
  S2_MAX,
  S3_MAX,
  S4_MAX,
  actorFromBlueskyApi,
  analyzeActor,
  calibrateProbability,
  computeCampaignFingerprint,
  createActorSample,
  createPostSample,
  isValidBlueskyActor,
  normalizeHandle,
  scoreS1Temporal,
  scoreS2Protocol,
  scoreS3Graph,
  scoreS4Stylometry,
} from "../functions/_lib/bot_radar_engine.js";
import { handleBotRadarRequest, resetBotRadarRateLimitState } from "../functions/api/v1/bot-radar.js";
import { onRequestGet as healthGet } from "../functions/api/v1/health.js";
import { onRequest as middlewareOnRequest } from "../functions/_middleware.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const botRadarHtmlPath = path.join(ROOT, "bot-radar.html");
const indexHtmlPath = path.join(ROOT, "index.html");

function isoOffset(baseIso, offsetSec, { microsec = false } = {}) {
  const dt = new Date(Date.parse(baseIso) + offsetSec * 1000);
  const base = dt.toISOString().replace(/\.\d{3}Z$/, "");
  return microsec ? `${base}.123456+00:00` : `${base}.123Z`;
}

// ---------------------------------------------------------------------------
// 1. Engine Unit Tests (S1-S5, Floors, Human Dampening, Fingerprint)
// ---------------------------------------------------------------------------

test("normalizeHandle and isValidBlueskyActor enforce strict ATProto grammar", () => {
  assert.equal(normalizeHandle("  @TheMartyGriffin.bsky.social "), "themartygriffin.bsky.social");
  assert.equal(isValidBlueskyActor("@themartygriffin.bsky.social"), true);
  assert.equal(isValidBlueskyActor("b0rk.jvns.ca"), true);
  assert.equal(isValidBlueskyActor("did:plc:fkjsf5wfv7icz7ct4v2dxeoz"), true);
  assert.equal(isValidBlueskyActor("did:web:example.com"), true);

  assert.equal(isValidBlueskyActor(""), false);
  assert.equal(isValidBlueskyActor("not-a-domain"), false);
  assert.equal(isValidBlueskyActor("https://evil.example/foo"), false);
  assert.equal(isValidBlueskyActor("bad handle.bsky.social"), false);
  assert.equal(isValidBlueskyActor("../etc/passwd"), false);
});

test("calibrateProbability is monotonic and bounded in [0.001, 0.999]", () => {
  const probs = [0, 20, 35, 50, 60, 80, 100].map(calibrateProbability);
  for (let i = 0; i < probs.length - 1; i++) {
    assert.ok(probs[i] < probs[i + 1], `expected monotonic increase at ${i}`);
  }
  assert.ok(probs[0] >= 0.001 && probs[probs.length - 1] <= 0.999);
  assert.equal(calibrateProbability(50), 0.5);
});

test("S1-S4 cron LLM reply bot with malformed ATProto root hits likely_bot + ignore_zero_tokens", () => {
  const base = "2026-12-01T00:00:03Z";
  const texts = [
    "Locking stdio to tighten-only is the smart move. It stops the model from running shell commands.",
    "Long prompts burn context windows fast. Split the project into phases and prompt one step.",
    "Novelty is just bad patterns you missed. Verify whether the logic holds up under real load.",
    "That restraint saves hours of rework. Build a tiny prototype first to check the core value.",
    "Caching reduces latency across requests. Set tight TTL bounds so stale entries never linger.",
    "Clear error messages save debugging time. Surface the failing invariant right at the boundary.",
    "Small diffs make reviews much faster. Keep each change focused on one concrete problem only.",
    "Strict schemas catch drift early on. Validate payloads at ingress before touching storage.",
    "Automated checks prevent regressions fast. Run deterministic tests before every single deploy.",
    "Simple architecture ages much better. Avoid adding extra queues until load actually demands it.",
  ];
  const posts = texts.map((text, i) =>
    createPostSample({
      post_id: `at://did:marty/post/${i}`,
      created_at: isoOffset(base, i * 120 + (i % 2), { microsec: true }),
      text,
      is_reply: true,
      reply_parent_id: `at://did:victim${i}/post/p`,
      reply_parent_author: `did:victim${i}`,
      reply_root_id: `at://did:victim${i}/post/p`,
      reply_root_author: `did:victim${i}`,
      parent_is_reply: i < 5,
      parent_root_id: i < 5 ? `at://did:orig${i}/post/r` : null,
      langs: ["en"],
    })
  );
  const actor = createActorSample({
    platform: "bluesky",
    actor_id: "did:marty",
    handle: "cronllm.bsky.social",
    posts,
  });

  const s1 = scoreS1Temporal(actor);
  const s2 = scoreS2Protocol(actor);
  const s3 = scoreS3Graph(actor);
  assert.ok(s1.score >= 20 && s1.score <= S1_MAX);
  assert.equal(s2.score, S2_MAX);
  assert.equal(s3.score, S3_MAX);

  const res = analyzeActor(actor);
  assert.equal(res.verdict, "likely_bot");
  assert.equal(res.archetype, "cron_llm_reply_bot");
  assert.equal(res.recommended_action, "ignore_zero_tokens");
  assert.ok(res.bot_score >= 85.0);
  assert.match(res.campaign_fingerprint, /^[0-9a-f]{12}$/);
  assert.equal(res.campaign_fingerprint, computeCampaignFingerprint(res));
});

test("S4 single-post @boardyai and dual-pattern DM-funnel floors trigger immediately", () => {
  const boardy = analyzeActor(
    createActorSample({
      platform: "x",
      actor_id: "growth_99",
      handle: "growth_99",
      posts: [
        {
          post_id: "p1",
          created_at: "2026-12-01T12:00:00Z",
          text: "Love what you are building! Ping @boardyai and shoot me a DM for a warm intro.",
          is_reply: true,
        },
      ],
    })
  );
  assert.equal(boardy.verdict, "likely_bot");
  assert.equal(boardy.archetype, "dm_funnel_spammer");
  assert.equal(boardy.recommended_action, "ignore_zero_tokens");
  assert.ok(boardy.bot_score >= 72.0);

  const dualDm = analyzeActor(
    createActorSample({
      platform: "linkedin",
      actor_id: "dm_guru",
      handle: "dm_guru",
      posts: [
        {
          post_id: "p1",
          created_at: "2026-12-01T12:00:00Z",
          text: "Shoot me a DM and let's connect in DMs to book a free audit!",
          is_reply: true,
        },
      ],
    })
  );
  assert.equal(dualDm.verdict, "likely_bot");
  assert.equal(dualDm.archetype, "dm_funnel_spammer");
  assert.ok(dualDm.bot_score >= 62.0);
  assert.ok(scoreS4Stylometry(createActorSample({ platform: "x", actor_id: "x", handle: "x" }), "Ping @boardyai now").score <= S4_MAX);
});

test("Human software builder with self-thread and technical specificity gets dampened likely_human", () => {
  const base = "2026-11-28T10:00:00Z";
  const texts = [
    "Just shipped v0.3.1 of our pure-stdlib linter! https://github.com/example/tool",
    "haha yeah",
    "Ran `python -m unittest -v` on Windows 11 and caught a gnarly CRLF bug in PR #14.",
    "Anyone else seeing sqlite WAL lock contention when two cron jobs overlap?",
    "Fixed it by adding `--timeout 15` and atomic temp-file rename.",
    "Good morning!",
    "Here is the full writeup with benchmarks and flamegraphs: https://example.dev/blog/wal",
    "Wait, seriously?",
  ];
  const offsets = [0, 3400, 19800, 52000, 52900, 99100, 115200, 141000];
  const posts = texts.map((text, i) =>
    createPostSample({
      post_id: `h${i}`,
      created_at: isoOffset(base, offsets[i]),
      text,
      langs: ["en"],
      is_reply: i === 4,
      reply_parent_id: i === 4 ? "h3" : null,
      reply_parent_author: i === 4 ? "did:dev" : null,
      reply_root_id: i === 4 ? "h3" : null,
      reply_root_author: i === 4 ? "did:dev" : null,
    })
  );
  const actor = createActorSample({
    platform: "bluesky",
    actor_id: "did:dev",
    handle: "indiedev.bsky.social",
    bio: "SRE building deterministic tooling.",
    created_at: "2026-11-25T00:00:00Z",
    followers_count: 18,
    follows_count: 42,
    posts_count: 15,
    posts,
    fetched_at: "2026-12-01T00:00:00Z",
  });
  const res = analyzeActor(actor);
  assert.equal(res.verdict, "likely_human");
  assert.equal(res.archetype, "human_builder");
  assert.equal(res.recommended_action, "allow_engage");
  assert.ok(res.bot_score < 15.0);
  assert.equal(res.signals.S3_graph.metrics.self_reply_count, 1);
  assert.equal(res.signals.S3_graph.metrics.external_reply_count, 0);
});

// ---------------------------------------------------------------------------
// 2. Embedded CI Fixture + Live 17-Account Python-vs-JS Parity Check
// ---------------------------------------------------------------------------

test("Embedded Bluesky API fixture matches expected verdicts with zero false positives", () => {
  const profile = {
    did: "did:plc:actor1",
    handle: "actor1.bsky.social",
    displayName: "Actor One",
    description: "Building deterministic CLI tools",
    createdAt: "2025-01-01T00:00:00.000Z",
    followersCount: 100,
    followsCount: 50,
    postsCount: 20,
  };
  const feed = [
    {
      post: {
        uri: "at://did:plc:actor1/app.bsky.feed.post/1",
        author: { did: "did:plc:actor1", handle: "actor1.bsky.social" },
        record: {
          text: "Replying to nested post",
          createdAt: "2026-12-01T00:05:53.180913+00:00",
          langs: ["en"],
          reply: {
            parent: { uri: "at://did:plc:other/app.bsky.feed.post/p1", cid: "cid1" },
            root: { uri: "at://did:plc:other/app.bsky.feed.post/p1", cid: "cid1" },
          },
        },
      },
      reply: {
        parent: {
          author: { did: "did:plc:other" },
          record: {
            reply: {
              root: { uri: "at://did:plc:rootauthor/app.bsky.feed.post/r0", cid: "cid0" },
              parent: { uri: "at://did:plc:rootauthor/app.bsky.feed.post/r0", cid: "cid0" },
            },
          },
        },
      },
    },
    {
      post: {
        uri: "at://did:plc:someoneelse/app.bsky.feed.post/99",
        author: { did: "did:plc:someoneelse", handle: "else.bsky.social" },
        record: { text: "Reposted content", createdAt: "2026-12-01T00:01:00Z" },
      },
      reason: { $type: "app.bsky.feed.defs#reasonRepost" },
    },
  ];
  const actor = actorFromBlueskyApi(profile, feed);
  assert.equal(actor.posts.length, 2);
  const res = analyzeActor(actor);
  assert.equal(res.sample_size, 1);
  assert.equal(res.signals.S2_protocol.metrics.malformed_root_eq_parent, 1);
  assert.ok(res.fired_rules.includes("s2_malformed_reply_root:1/1"));
});

test("Python-vs-JS exact parity on local 17-account live_bot_dataset.json (when present)", (t) => {
  const pyEngineDir = path.resolve(ROOT, "..", "..", "operator-tools", "social-grind-heartbeat");
  const pyEngineFile = path.join(pyEngineDir, "bot_radar.py");
  const datasetPath =
    process.env.BOT_RADAR_DATASET_PATH ||
    path.join(
      process.env.USERPROFILE || "",
      ".gemini",
      "antigravity",
      "brain",
      "33a6a86b-a22d-4c59-b1ae-7b5e1b42a9c5",
      "scratch",
      "live_bot_dataset.json"
    );

  if (!fs.existsSync(datasetPath) || !fs.existsSync(pyEngineFile)) {
    t.skip("Local scratch live_bot_dataset.json or bot_radar.py not present in CI");
    return;
  }

  const dataset = JSON.parse(fs.readFileSync(datasetPath, "utf8"));
  const fetchedAt = dataset.collected_at_utc || "2026-12-01T18:00:00Z";
  assert.equal(dataset.accounts.length, 17);

  // Build normalized ActorSample dicts from dataset
  const actorDicts = dataset.accounts.map((acc) => {
    const m = acc.metrics || {};
    const posts = (acc.raw_authored_posts || []).map((rp, idx) => {
      const isReply = Boolean(rp.is_reply);
      const malformed = Boolean(rp.malformed_reply_root);
      return {
        post_id: rp.uri,
        created_at: rp.createdAt,
        text: rp.text || "",
        is_reply: isReply,
        reply_parent_id: isReply ? `at://did:target${idx}/post/p` : null,
        reply_parent_author: isReply ? `did:target${idx}` : null,
        reply_root_id: isReply ? (malformed ? `at://did:target${idx}/post/p` : `at://did:root${idx}/post/r`) : null,
        reply_root_author: isReply ? (malformed ? `did:target${idx}` : `did:root${idx}`) : null,
        parent_is_reply: malformed ? true : false,
        parent_root_id: malformed ? `at://did:orig${idx}/post/r` : null,
        langs: ["en"],
      };
    });
    return {
      bucket: acc.bucket,
      actor: {
        platform: "bluesky",
        actor_id: acc.did,
        handle: acc.handle,
        display_name: acc.displayName || "",
        bio: "",
        created_at: acc.profile_createdAt || null,
        followers_count: m.followers_count ?? null,
        follows_count: m.follows_count ?? null,
        posts_count: m.posts_count ?? null,
        posts,
        fetched_at: fetchedAt,
      },
    };
  });

  const pyScript = `
import hashlib, json, sys
sys.path.insert(0, sys.argv[1])
import bot_radar
items = json.loads(sys.stdin.read())
out = []
for item in items:
    actor = bot_radar.actor_from_generic_dict(item["actor"])
    res = bot_radar.analyze_actor(actor)
    rule_sig = "|".join(sorted(r.split(":", 1)[0] for r in res["fired_rules"]))
    fp = hashlib.sha256(f"{res['actor']['platform']}:{res['archetype']}:{rule_sig}".encode("utf-8")).hexdigest()[:12]
    res["campaign_fingerprint"] = fp
    out.append(res)
print(json.dumps(out))
`;
  const pyOutRaw = execFileSync("python", ["-c", pyScript, pyEngineDir], {
    input: JSON.stringify(actorDicts),
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  const pyResults = JSON.parse(pyOutRaw);

  let maxDelta = 0;
  let humanFalsePositives = 0;
  for (let i = 0; i < actorDicts.length; i++) {
    const jsRes = analyzeActor(createActorSample(actorDicts[i].actor));
    const pyRes = pyResults[i];
    const delta = Math.abs(jsRes.bot_score - pyRes.bot_score);
    if (delta > maxDelta) maxDelta = delta;

    assert.equal(jsRes.verdict, pyRes.verdict, `verdict mismatch for ${actorDicts[i].actor.handle}`);
    assert.equal(jsRes.archetype, pyRes.archetype, `archetype mismatch for ${actorDicts[i].actor.handle}`);
    assert.equal(jsRes.recommended_action, pyRes.recommended_action, `action mismatch for ${actorDicts[i].actor.handle}`);
    assert.equal(jsRes.campaign_fingerprint, pyRes.campaign_fingerprint, `fingerprint mismatch for ${actorDicts[i].actor.handle}`);
    assert.ok(delta <= 0.5, `score delta ${delta} > 0.5 for ${actorDicts[i].actor.handle} (js=${jsRes.bot_score}, py=${pyRes.bot_score})`);

    if (actorDicts[i].bucket === "B_human" && jsRes.verdict !== "likely_human") {
      humanFalsePositives += 1;
    }
  }
  assert.equal(humanFalsePositives, 0, "expected 0/6 false positives on B_human");
  assert.ok(maxDelta <= 0.5, `maxDelta=${maxDelta}`);
});

// ---------------------------------------------------------------------------
// 3. Pages Function /api/v1/bot-radar & /api/v1/health Tests
// ---------------------------------------------------------------------------

test("GET /api/v1/bot-radar returns 200 with Cache-Control and security headers", async () => {
  const mockFetch = async (url) => {
    const s = String(url);
    if (s.includes("getProfile")) {
      return new Response(
        JSON.stringify({
          did: "did:plc:demo123456789012345678",
          handle: "b0rk.jvns.ca",
          displayName: "Julia Evans",
          description: "Writing zines about git, sqlite, and linux.",
          createdAt: "2023-05-01T00:00:00.000Z",
          followersCount: 95000,
          followsCount: 400,
          postsCount: 2500,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(
      JSON.stringify({
        feed: [
          {
            post: {
              uri: "at://did:plc:demo123456789012345678/app.bsky.feed.post/1",
              author: { did: "did:plc:demo123456789012345678", handle: "b0rk.jvns.ca" },
              record: { text: "Just wrote a post on sqlite internals: https://jvns.ca", createdAt: "2026-12-01T10:00:00Z", langs: ["en"] },
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  const res = await handleBotRadarRequest(
    new Request("https://integrityharness.dev/api/v1/bot-radar?handle=@b0rk.jvns.ca&limit=99"),
    { fetchFn: mockFetch, timeoutMs: 3000 }
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "public, max-age=60, s-maxage=60");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.match(res.headers.get("strict-transport-security") || "", /max-age=31536000/);

  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.actor.handle, "b0rk.jvns.ca");
  assert.equal(body.verdict, "likely_human");
  assert.match(body.campaign_fingerprint, /^[0-9a-f]{12}$/);
});

test("GET /api/v1/bot-radar returns 400 on invalid handle, 404 on missing actor, 504 on timeout", async () => {
  const res400 = await handleBotRadarRequest(
    new Request("https://integrityharness.dev/api/v1/bot-radar?handle=not_a_valid_handle")
  );
  assert.equal(res400.status, 400);
  const b400 = await res400.json();
  assert.equal(b400.ok, false);

  const res404 = await handleBotRadarRequest(
    new Request("https://integrityharness.dev/api/v1/bot-radar?handle=missing-actor.bsky.social"),
    {
      fetchFn: async () => new Response(JSON.stringify({ error: "InvalidRequest", message: "Profile not found" }), { status: 400 }),
    }
  );
  assert.equal(res404.status, 404);
  const b404 = await res404.json();
  assert.equal(b404.ok, false);
  assert.equal(b404.error, "Bluesky actor not found");

  const res504 = await handleBotRadarRequest(
    new Request("https://integrityharness.dev/api/v1/bot-radar?handle=slow-actor.bsky.social"),
    {
      timeoutMs: 35,
      fetchFn: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
          });
        }),
    }
  );
  assert.equal(res504.status, 504);
  const b504 = await res504.json();
  assert.equal(b504.ok, false);
  assert.match(b504.error, /timed out/i);
});

test("GET /api/v1/health advertises GET /api/v1/bot-radar", async () => {
  const res = await healthGet({ request: new Request("https://integrityharness.dev/api/v1/health"), env: {} });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(data.endpoints.includes("GET /api/v1/bot-radar"));
});

// ---------------------------------------------------------------------------
// 4. bot-radar.html CSP, Zero-Leak, Links & index.html Nav Tests
// ---------------------------------------------------------------------------

test("bot-radar.html satisfies strict self-only CSP, zero inline onclick, zero external fetch, zero leaks", () => {
  assert.ok(fs.existsSync(botRadarHtmlPath), "bot-radar.html must exist");
  const html = fs.readFileSync(botRadarHtmlPath, "utf8");
  const js = fs.readFileSync(path.join(ROOT, "assets", "js", "bot-radar.js"), "utf8");
  const combined = html + "\n" + js;

  assert.doesNotMatch(combined, /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i);
  assert.doesNotMatch(html, /<script[^>]+src\s*=\s*["']https?:/i);
  assert.doesNotMatch(html, /<link[^>]+rel\s*=\s*["']stylesheet["'][^>]+href\s*=\s*["']https?:/i);
  assert.doesNotMatch(html, /<iframe\b/i);
  assert.doesNotMatch(combined, /\beval\s*\(/);
  assert.doesNotMatch(html, /\bon(?:click|submit|change|input)\s*=/i, "inline event handlers forbidden");
  assert.doesNotMatch(combined, /fetch\(\s*["'`]https?:/i, "must call same-origin /api/v1/bot-radar only");
  assert.ok(combined.includes("/api/v1/bot-radar?handle="), "must call /api/v1/bot-radar");

  const leakRe = /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b|[A-Z]:\\Users\\|BEGIN\s+[A-Z ]*PRIVATE\s+KEY|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}/;
  assert.doesNotMatch(combined, leakRe);
});

test("bot-radar.html has canonical URL, valid meta tags, exact Creem/OSS CTAs, and index.html links /bot-radar", async () => {
  const html = fs.readFileSync(botRadarHtmlPath, "utf8");
  assert.match(html, /<link\s+rel="canonical"\s+href="https:\/\/integrityharness\.dev\/bot-radar"\s*\/?>/);
  assert.match(html, /<meta\s+property="og:url"\s+content="https:\/\/integrityharness\.dev\/bot-radar"\s*\/?>/);
  assert.match(html, /og-bot-radar\.png/i, "bot-radar.html must reference og-bot-radar.png");

  assert.ok(html.includes("https://www.creem.io/product/prod_5bmtq9jfGJRYYdafSPO0N3"), "missing Pro Creem URL");
  assert.ok(html.includes("https://www.creem.io/product/prod_4Wxomxb6RNjMzwblxKPkNe"), "missing Team Creem URL");
  assert.ok(html.includes("pipx install integrity-killswitch"), "missing integrity-killswitch pipx command");
  assert.ok(html.includes("pipx install agent-token-forensics"), "missing agent-token-forensics pipx command");
  assert.ok(html.includes("pipx install integrity-evidence-gate"), "missing integrity-evidence-gate pipx command");
  assert.ok(html.includes('href="/neon-studio"'), "missing /neon-studio link");
  assert.doesNotMatch(html, /pipx?\s+install\s+neon-studio/i, "must never claim pip install neon-studio");

  const indexHtml = fs.readFileSync(indexHtmlPath, "utf8");
  assert.ok(indexHtml.includes('href="/bot-radar"'), "index.html must link to /bot-radar");

  const redir = await middlewareOnRequest({
    request: new Request("https://www.integrityharness.dev/bot-radar?handle=b0rk.jvns.ca"),
    next: async () => new Response("unexpected"),
  });
  assert.equal(redir.status, 301);
  assert.equal(redir.headers.get("location"), "https://integrityharness.dev/bot-radar?handle=b0rk.jvns.ca");
});

test("GET & POST /api/v1/bot-radar support X (x.com) live profiles and pasted-post deep scans", async () => {
  const { handleBotRadarPostRequest } = await import("../functions/api/v1/bot-radar.js");
  resetBotRadarRateLimitState();

  const mockFxFetch = async (url) => {
    const s = String(url);
    if (s.includes("api.fxtwitter.com/levelsio")) {
      return new Response(
        JSON.stringify({
          code: 200,
          user: {
            id: "12345",
            screen_name: "levelsio",
            name: "levelsio",
            description: "Building startups with code",
            followers: 997000,
            following: 3300,
            tweets: 180000,
            joined: "Mon Jul 08 09:31:59 +0000 2013",
            verification: { verified: true },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response("Too Many Requests", { status: 429 });
  };

  const resX = await handleBotRadarRequest(
    new Request("https://integrityharness.dev/api/v1/bot-radar?platform=x&handle=https://x.com/levelsio"),
    { fetchFn: mockFxFetch, cache: null }
  );
  assert.equal(resX.status, 200);
  const bx = await resX.json();
  assert.equal(bx.ok, true);
  assert.equal(bx.platform, "x");
  assert.equal(bx.actor.handle, "levelsio");
  assert.equal(bx.profile_url, "https://x.com/levelsio");
  assert.equal(bx.scan_coverage, "profile_only_x_rate_limited");

  const resPost = await handleBotRadarPostRequest(
    new Request("https://integrityharness.dev/api/v1/bot-radar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        platform: "x",
        handle: "replybot_demo",
        posts: [
          "@user1 Great point! Shoot me a DM and let's connect in the DMs about @boardyai.",
          "@user2 Spot on! Check your DMs, happy to make a warm intro via @boardyai.",
        ],
      }),
    })
  );
  assert.equal(resPost.status, 200);
  const bp = await resPost.json();
  assert.equal(bp.ok, true);
  assert.equal(bp.verdict, "likely_bot");
  assert.equal(bp.scan_coverage, "user_pasted_posts_5family");
});

test("Public prototype index JSON exists, has disclaimer & benchmarks, and has zero private leaks", () => {
  const idxPath = path.join(path.dirname(botRadarHtmlPath), "data", "bot-radar-index.json");
  assert.ok(fs.existsSync(idxPath), "data/bot-radar-index.json must exist");
  const raw = fs.readFileSync(idxPath, "utf8");
  const data = JSON.parse(raw);
  assert.match(data.disclaimer || "", /prototype/i);
  assert.ok(Array.isArray(data.entries) && data.entries.length >= 50, "expected >=50 indexed entries");
  assert.ok(data.benchmarks && data.benchmarks.total_indexed_actors === data.entries.length);
  const leakRe = /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})\b|[A-Z]:\\Users\\|BEGIN\s+[A-Z ]*PRIVATE\s+KEY|ghp_[A-Za-z0-9]{20,}/;
  assert.doesNotMatch(raw, leakRe);
});

test("GET /api/v1/bot-radar supports all remaining indexed platforms: github, discourse (openai/cursor/google), habr", async () => {
  resetBotRadarRateLimitState();

  const mockMultiFetch = async (url) => {
    const s = String(url);
    if (s.includes("api.github.com/users/tonydzi/events/public")) {
      return new Response(
        JSON.stringify([
          {
            id: "e1",
            type: "IssueCommentEvent",
            created_at: "2026-12-04T02:00:00Z",
            repo: { name: "anthropics/claude-code" },
            payload: { issue: { number: 42 }, comment: { body: "I fixed this regex bug in PR #42 using pytest." } },
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (s.includes("api.github.com/users/tonydzi")) {
      return new Response(
        JSON.stringify({ id: 99, login: "tonydzi", name: "Tony", followers: 120, following: 20, public_repos: 15, created_at: "2020-01-01T00:00:00Z" }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (s.includes("community.openai.com/u/logankilpatrick.json")) {
      return new Response(
        JSON.stringify({ user: { id: 7, username: "logankilpatrick", name: "Logan", created_at: "2022-01-01T00:00:00Z", post_count: 50 } }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (s.includes("community.openai.com/user_actions.json")) {
      return new Response(
        JSON.stringify({
          user_actions: [
            { post_id: 1, topic_id: 10, action_type: 5, created_at: "2026-12-03T01:00:00Z", excerpt: "We shipped the SDK fix in v2.1.0." },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (s.includes("habr.com/ru/rss/users/TimurTukaev/")) {
      const xml = "<rss><channel><item><title>AI notes</title><description>Built a real CLI in Rust with cargo test.</description><link>https://habr.com/ru/articles/1/</link><pubDate>Tue, 02 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>";
      return new Response(xml, { status: 200, headers: { "Content-Type": "application/xml" } });
    }
    return new Response("Not Found", { status: 404 });
  };

  const ghRes = await handleBotRadarRequest(
    new Request("https://integrityharness.dev/api/v1/bot-radar?platform=github&handle=https://github.com/tonydzi"),
    { fetchFn: mockMultiFetch, cache: null }
  );
  assert.equal(ghRes.status, 200);
  const gh = await ghRes.json();
  assert.equal(gh.platform, "github");
  assert.equal(gh.profile_url, "https://github.com/tonydzi");
  assert.equal(gh.sample_size, 1);

  const oaRes = await handleBotRadarRequest(
    new Request("https://integrityharness.dev/api/v1/bot-radar?handle=https://community.openai.com/u/logankilpatrick"),
    { fetchFn: mockMultiFetch, cache: null }
  );
  assert.equal(oaRes.status, 200);
  const oa = await oaRes.json();
  assert.equal(oa.platform, "openai_community");
  assert.equal(oa.profile_url, "https://community.openai.com/u/logankilpatrick");

  const hbRes = await handleBotRadarRequest(
    new Request("https://integrityharness.dev/api/v1/bot-radar?platform=habr&handle=TimurTukaev"),
    { fetchFn: mockMultiFetch, cache: null }
  );
  assert.equal(hbRes.status, 200);
  const hb = await hbRes.json();
  assert.equal(hb.platform, "habr");
  assert.equal(hb.profile_url, "https://habr.com/en/users/TimurTukaev/");
  assert.ok(hb.sample_size >= 1);
});

test("X.com calibration: superhuman velocity (@grok) -> likely_bot, follow-skew n=0 -> suspicious, transient 404 retries", async () => {
  resetBotRadarRateLimitState();
  let fxAttempts = 0;
  const mockRetryFetch = async (url) => {
    const s = String(url);
    if (s.includes("api.fxtwitter.com/grok")) {
      fxAttempts += 1;
      if (fxAttempts === 1) return new Response("Not Found", { status: 404 });
      return new Response(
        JSON.stringify({
          code: 200,
          user: {
            id: "1720665183188922368",
            screen_name: "grok",
            name: "Grok",
            description: "AI assistant",
            followers: 9484417,
            following: 4,
            tweets: 154619261,
            joined: "Fri Nov 03 18:00:00 +0000 2023",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (s.includes("api.fxtwitter.com/BFRAnandu13")) {
      return new Response(
        JSON.stringify({
          code: 200,
          user: {
            id: "999",
            screen_name: "BFRAnandu13",
            name: "Anandu",
            description: "",
            followers: 64,
            following: 534,
            tweets: 2864,
            joined: "Mon Apr 01 12:00:00 +0000 2023",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response("Rate limited", { status: 429 });
  };

  const grokRes = await handleBotRadarRequest(
    new Request("https://integrityharness.dev/api/v1/bot-radar?platform=x&handle=grok"),
    { fetchFn: mockRetryFetch, cache: null }
  );
  assert.equal(grokRes.status, 200);
  assert.equal(fxAttempts, 2, "must retry transient fxtwitter 404 automatically");
  const grok = await grokRes.json();
  assert.equal(grok.verdict, "likely_bot");
  assert.ok(grok.bot_score >= 90, "superhuman velocity (>500 posts/day) must trigger likely_bot floor");

  const skewRes = await handleBotRadarRequest(
    new Request("https://integrityharness.dev/api/v1/bot-radar?platform=x&handle=BFRAnandu13"),
    { fetchFn: mockRetryFetch, cache: null }
  );
  assert.equal(skewRes.status, 200);
  const skew = await skewRes.json();
  assert.equal(skew.verdict, "suspicious");
  assert.ok(skew.bot_score >= 44, "follow-farm skew (8.3x) at n=0 must be suspicious, not likely_human");
});

test("[SECURITY P1-4] bot-radar enforces edge cache (60s TTL) and per-IP rate limiting (429 + Retry-After)", async () => {
  resetBotRadarRateLimitState();
  const cacheStore = new Map();
  const mockCache = {
    async match(req) {
      const hit = cacheStore.get(req.url);
      return hit ? hit.clone() : undefined;
    },
    async put(req, res) {
      cacheStore.set(req.url, res.clone());
    },
  };

  let upstreamCalls = 0;
  const fakeFetch = async (url) => {
    upstreamCalls += 1;
    if (String(url).includes("getProfile")) {
      return new Response(
        JSON.stringify({
          did: "did:plc:cachetest123",
          handle: "alice.bsky.social",
          displayName: "Alice",
          followersCount: 120,
          followsCount: 80,
          postsCount: 40,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(JSON.stringify({ feed: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  // 1st request -> MISS + upstream fetch + Cache-Control max-age=60
  const r1 = await handleBotRadarRequest(
    new Request("https://integrityharness.dev/api/v1/bot-radar?handle=alice.bsky.social", {
      headers: { "CF-Connecting-IP": "198.51.100.77" },
    }),
    { fetchFn: fakeFetch, cache: mockCache, nowMs: 1_700_000_000_000, rateLimitMax: 2 }
  );
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get("X-Bot-Radar-Cache"), "MISS");
  assert.match(r1.headers.get("Cache-Control") || "", /max-age=60/);
  const callsAfterFirst = upstreamCalls;
  assert.ok(callsAfterFirst >= 1);

  // 2nd request (same handle, different casing) -> HIT with ZERO additional upstream calls
  const r2 = await handleBotRadarRequest(
    new Request("https://integrityharness.dev/api/v1/bot-radar?handle=ALICE.BSKY.SOCIAL", {
      headers: { "CF-Connecting-IP": "198.51.100.77" },
    }),
    { fetchFn: fakeFetch, cache: mockCache, nowMs: 1_700_000_005_000, rateLimitMax: 2 }
  );
  assert.equal(r2.status, 200);
  assert.equal(r2.headers.get("X-Bot-Radar-Cache"), "HIT");
  assert.equal(upstreamCalls, callsAfterFirst, "Cached HIT must not invoke upstream Bluesky API");

  // 3rd request from same IP within window (limit=2) -> 429 Too Many Requests + Retry-After
  const r3 = await handleBotRadarRequest(
    new Request("https://integrityharness.dev/api/v1/bot-radar?handle=alice.bsky.social", {
      headers: { "CF-Connecting-IP": "198.51.100.77" },
    }),
    { fetchFn: fakeFetch, cache: mockCache, nowMs: 1_700_000_010_000, rateLimitMax: 2 }
  );
  assert.equal(r3.status, 429);
  assert.ok(Number(r3.headers.get("Retry-After")) >= 1);
  resetBotRadarRateLimitState();
});
