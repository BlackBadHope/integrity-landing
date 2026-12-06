import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_PRICING_PER_M,
  SAMPLE_SESSIONS,
  analyzeSession,
  estimateTurnCost,
  formatMarkdownReport,
  parseSessionJsonl,
  resolvePricing,
} from "../token-audit-engine.js";
import { onRequest as middlewareOnRequest } from "../functions/_middleware.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const tokenAuditHtmlPath = path.join(ROOT, "token-audit.html");
const enginePath = path.join(ROOT, "token-audit-engine.js");
const indexHtmlPath = path.join(ROOT, "index.html");

// ---------------------------------------------------------------------------
// 1. Parser Tests (Claude Code, Codex CLI, Gemini, Antigravity, Malformed)
// ---------------------------------------------------------------------------

test("parseSessionJsonl parses Claude Code, Codex token_count, OpenAI, and Gemini schemas safely", () => {
  const claudeLog = [
    "not-valid-json",
    "",
    "[]",
    JSON.stringify({
      type: "assistant",
      message: {
        id: "m1",
        model: "claude-sonnet-4-6",
        usage: {
          input_tokens: 1200,
          output_tokens: 350,
          cache_read_input_tokens: 45000,
          cache_creation_input_tokens: 800,
        },
        content: [{ type: "tool_use", name: "Bash" }],
      },
    }),
    JSON.stringify({
      type: "user",
      message: {
        content: [{ type: "tool_result", content: "x".repeat(32000) }],
      },
    }),
    JSON.stringify({
      type: "assistant",
      message: {
        id: "m2",
        model: "claude-sonnet-4-6",
        usage: {
          input_tokens: 1400,
          output_tokens: 420,
          cache_read_input_tokens: 46000,
          cache_creation_input_tokens: 9200,
        },
        content: [{ type: "tool_use", name: "Read" }],
      },
    }),
  ].join("\n");

  const claudeTurns = parseSessionJsonl(claudeLog, "claude.jsonl");
  assert.equal(claudeTurns.length, 2);
  assert.equal(claudeTurns[0].model, "claude-sonnet-4-6");
  assert.equal(claudeTurns[0].total_context, 47000);
  assert.deepEqual(claudeTurns[0].tools, ["Bash"]);
  assert.equal(claudeTurns[1].tool_output_chars, 32000);

  const codexLog = [
    JSON.stringify({ type: "turn_context", payload: { model: "gpt-5-codex" } }),
    JSON.stringify({ type: "response_item", payload: { type: "function_call", name: "shell" } }),
    JSON.stringify({
      type: "event_msg",
      payload: {
        type: "token_count",
        info: {
          last_token_usage: {
            input_tokens: 30000,
            cached_input_tokens: 24000,
            output_tokens: 500,
          },
        },
      },
    }),
  ].join("\n");

  const codexTurns = parseSessionJsonl(codexLog, "codex.jsonl");
  assert.equal(codexTurns.length, 1);
  assert.equal(codexTurns[0].model, "gpt-5-codex");
  assert.equal(codexTurns[0].input_tokens, 6000);
  assert.equal(codexTurns[0].cache_read_tokens, 24000);
  assert.equal(codexTurns[0].output_tokens, 500);
  assert.deepEqual(codexTurns[0].tools, ["shell"]);

  const geminiLog = JSON.stringify({
    modelVersion: "gemini-2.5-pro",
    usageMetadata: {
      promptTokenCount: 50000,
      candidatesTokenCount: 900,
      cachedContentTokenCount: 40000,
    },
  });
  const geminiTurns = parseSessionJsonl(geminiLog, "gemini.jsonl");
  assert.equal(geminiTurns.length, 1);
  assert.equal(geminiTurns[0].model, "gemini-2.5-pro");
  assert.equal(geminiTurns[0].input_tokens, 10000);
  assert.equal(geminiTurns[0].cache_read_tokens, 40000);
  assert.equal(geminiTurns[0].output_tokens, 900);

  // Never throws on null/garbage
  assert.deepEqual(parseSessionJsonl(null), []);
  assert.deepEqual(parseSessionJsonl("{{{broken"), []);
});

// ---------------------------------------------------------------------------
// 2. Pricing Parity & All 4 Waste Detectors
// ---------------------------------------------------------------------------

test("resolvePricing and estimateTurnCost match agent-token-forensics reference pricing", () => {
  assert.deepEqual(resolvePricing("claude-opus-4-6"), DEFAULT_PRICING_PER_M.opus);
  assert.deepEqual(resolvePricing("claude-sonnet-4-6"), DEFAULT_PRICING_PER_M.sonnet);
  assert.deepEqual(resolvePricing("gpt-5-codex"), DEFAULT_PRICING_PER_M.codex);
  assert.deepEqual(resolvePricing("gemini-2.5-pro"), DEFAULT_PRICING_PER_M.gemini);
  assert.deepEqual(resolvePricing("custom-unknown-model"), DEFAULT_PRICING_PER_M.default);

  const cost = estimateTurnCost({
    model: "claude-sonnet-4-6",
    input_tokens: 1_000_000,
    output_tokens: 0,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
  });
  assert.equal(cost, 3.0);
});

test("SAMPLE_SESSIONS.leaky triggers all 4 detectors with positive USD waste & cache mirage gap", () => {
  const turns = parseSessionJsonl(SAMPLE_SESSIONS.leaky.jsonl, SAMPLE_SESSIONS.leaky.filename);
  assert.equal(turns.length, 28);

  const report = analyzeSession(turns);
  assert.equal(report.files_analyzed, 1);
  assert.equal(report.turns, 28);
  assert.equal(report.verdict, "critical_leak");
  assert.ok(report.estimated_cost_usd > 1.0, `expected >$1 spend, got ${report.estimated_cost_usd}`);
  assert.ok(report.estimated_wasted_usd > 0.5, `expected >$0.50 waste, got ${report.estimated_wasted_usd}`);
  assert.ok(report.estimated_wasted_usd <= report.estimated_cost_usd, "waste must never exceed total spend");
  assert.ok(
    report.apparent_cache_hit_ratio > report.effective_cache_hit_ratio + 0.3,
    "expected sharp gap between apparent and effective cache hit rate"
  );

  // All 4 waste detectors must fire with exact turn numbers and dollar waste
  assert.equal(report.cache_bust_events.length, 1);
  assert.equal(report.cache_bust_events[0].turn, 6);
  assert.ok(report.detectors.cache_busts.wasted_usd > 0.05);

  assert.equal(report.retry_loops.length, 1);
  assert.equal(report.retry_loops[0].repeats, 4);
  assert.deepEqual(report.retry_loops[0].tools, ["Bash"]);
  assert.ok(report.detectors.retry_loops.wasted_usd > 0.05);

  assert.equal(report.compaction_recommendations.length, 1);
  assert.ok(report.detectors.compaction_tail.wasted_usd > 0.25);

  assert.equal(report.oversized_tool_outputs.length, 1);
  assert.equal(report.oversized_tool_outputs[0].turn, 12);
  assert.ok(report.detectors.oversized_tool_outputs.wasted_usd > 0.05);

  assert.ok(report.annualized_team_savings_usd > 2000);
  const md = formatMarkdownReport(report, SAMPLE_SESSIONS.leaky.label);
  assert.ok(md.includes("Token Forensics Audit"));
  assert.ok(md.includes("https://integrityharness.dev/token-audit"));
});

test("SAMPLE_SESSIONS.healthy reports zero waste and equal apparent/effective cache hit rate", () => {
  const turns = parseSessionJsonl(SAMPLE_SESSIONS.healthy.jsonl, SAMPLE_SESSIONS.healthy.filename);
  assert.equal(turns.length, 16);

  const report = analyzeSession(turns);
  assert.equal(report.verdict, "healthy");
  assert.equal(report.estimated_wasted_usd, 0);
  assert.equal(report.cache_bust_events.length, 0);
  assert.equal(report.retry_loops.length, 0);
  assert.equal(report.compaction_recommendations.length, 0);
  assert.equal(report.oversized_tool_outputs.length, 0);
  assert.equal(report.apparent_cache_hit_ratio, report.effective_cache_hit_ratio);
});

// ---------------------------------------------------------------------------
// 3. Static CSP, Zero-Network, SEO & Revenue CTA Verification
// ---------------------------------------------------------------------------

test("token-audit.html and token-audit-engine.js satisfy strict self-only CSP, ZERO fetch/network calls, and zero leaks", () => {
  assert.ok(fs.existsSync(tokenAuditHtmlPath), "token-audit.html must exist");
  assert.ok(fs.existsSync(enginePath), "token-audit-engine.js must exist");

  const html = fs.readFileSync(tokenAuditHtmlPath, "utf8");
  const engine = fs.readFileSync(enginePath, "utf8");

  for (const [name, content] of [
    ["token-audit.html", html],
    ["token-audit-engine.js", engine],
  ]) {
    assert.doesNotMatch(content, /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i, `${name} external CDN`);
    assert.doesNotMatch(content, /\beval\s*\(|new\s+Function\s*\(/, `${name} eval/Function forbidden`);
    assert.doesNotMatch(content, /\bfetch\s*\(|XMLHttpRequest|navigator\.sendBeacon|new\s+WebSocket\s*\(/i, `${name} must make ZERO network calls`);
    const leakRe = /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b|[A-Z]:\\Users\\|BEGIN\s+[A-Z ]*PRIVATE\s+KEY|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}/;
    assert.doesNotMatch(content, leakRe, `${name} secret/IP leak`);
  }

  assert.doesNotMatch(html, /<script[^>]+src\s*=\s*["']https?:/i);
  assert.doesNotMatch(html, /<link[^>]+rel\s*=\s*["']stylesheet["'][^>]+href\s*=\s*["']https?:/i);
  assert.doesNotMatch(html, /<iframe\b/i);
  assert.doesNotMatch(html, /\bon(?:click|submit|change|input|drop|dragover)\s*=/i, "inline event handlers forbidden");
});

test("token-audit.html has canonical URL, valid OG/Twitter summary_large_image tags, starrable repo/PyPI CTAs, exact Creem/CLI CTAs, and middleware redirects www", async () => {
  const html = fs.readFileSync(tokenAuditHtmlPath, "utf8");
  assert.match(html, /<link\s+rel="canonical"\s+href="https:\/\/integrityharness\.dev\/token-audit"\s*\/?>/);
  assert.match(html, /<meta\s+property="og:url"\s+content="https:\/\/integrityharness\.dev\/token-audit"\s*\/?>/);
  assert.match(html, /<meta\s+property="og:image"\s+content="https:\/\/integrityharness\.dev\/og-token-audit\.png"\s*\/?>/);
  assert.match(html, /<meta\s+property="og:image:width"\s+content="1200"\s*\/?>/);
  assert.match(html, /<meta\s+property="og:image:height"\s+content="630"\s*\/?>/);
  assert.match(html, /<meta\s+name="twitter:card"\s+content="summary_large_image"\s*\/?>/);
  assert.match(html, /<meta\s+name="twitter:image"\s+content="https:\/\/integrityharness\.dev\/og-token-audit\.png"\s*\/?>/);

  const tokenAuditJs = fs.readFileSync(path.join(ROOT, "assets", "js", "token-audit.js"), "utf8");
  assert.ok((html + "\n" + tokenAuditJs).includes('from "/token-audit-engine.js"'), "must import /token-audit-engine.js");
  assert.ok(html.includes("https://github.com/BlackBadHope/agent-token-forensics"), "missing starrable agent-token-forensics GitHub link");
  assert.ok(html.includes("https://pypi.org/project/agent-token-forensics/"), "missing agent-token-forensics PyPI link");
  assert.ok(html.includes("pipx install agent-token-forensics"), "missing agent-token-forensics pipx CTA");
  assert.ok(html.includes("uvx agent-token-forensics"), "missing agent-token-forensics uvx CTA");
  assert.ok(html.includes("pipx install integrity-killswitch"), "missing integrity-killswitch pipx CTA");
  assert.ok(html.includes('id="post-audit-oss"'), "missing post-audit GitHub/CLI funnel bar");
  assert.ok(html.includes("https://www.creem.io/product/prod_5bmtq9jfGJRYYdafSPO0N3"), "missing Pro Creem checkout");
  assert.ok(html.includes("https://www.creem.io/product/prod_4Wxomxb6RNjMzwblxKPkNe"), "missing Team Creem checkout");
  assert.ok(html.includes('id="lifetime-packs"'), "missing one-time lifetime Agensi packs CTA section");
  assert.ok(html.includes("https://www.agensi.io/bundles/production-agent-reliability-suite"), "missing Agensi $35 Reliability Suite checkout");
  assert.ok(html.includes("https://www.agensi.io/bundles/master-all-access-agent-governance-bundle"), "missing Agensi $79 Master Governance Bundle checkout");
  assert.ok(html.includes("https://www.agensi.io/r/BLACKHOPE"), "missing Agensi storefront referral link");
  assert.match(html, /\$35\s*<span>one-time<\/span>/, "missing $35 one-time label");
  assert.match(html, /\$79\s*<span>one-time<\/span>/, "missing $79 one-time label");
  assert.ok(html.includes("41 tests"), "token-audit.html must reflect v0.2.0 41 tests count");
  assert.ok(!html.includes("39 tests"), "stale v0.1.2 39 tests count must not remain");

  const indexHtml = fs.readFileSync(indexHtmlPath, "utf8");
  assert.ok(indexHtml.includes('href="/token-audit"'), "index.html must link /token-audit");

  const redir = await middlewareOnRequest({
    request: new Request("https://www.integrityharness.dev/token-audit?utm_source=hn"),
    next: async () => new Response("unexpected"),
  });
  assert.equal(redir.status, 301);
  assert.equal(redir.headers.get("location"), "https://integrityharness.dev/token-audit?utm_source=hn");
});
