import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { onRequest } from "../functions/_middleware.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const neonPath = path.join(ROOT, "neon-studio.html");
const indexPath = path.join(ROOT, "index.html");
const ogPngPath = path.join(ROOT, "og-neon-studio.png");

test("neon-studio.html exists and satisfies strict self-only CSP (zero external CDNs/fonts/scripts/eval)", () => {
  assert.ok(fs.existsSync(neonPath), "neon-studio.html must exist");
  const html = fs.readFileSync(neonPath, "utf8");

  assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i);
  assert.doesNotMatch(html, /<script[^>]+src\s*=\s*["']https?:/i, "external <script src> violates CSP");
  assert.doesNotMatch(html, /<link[^>]+rel\s*=\s*["']stylesheet["'][^>]+href\s*=\s*["']https?:/i, "external stylesheet violates CSP");
  assert.doesNotMatch(html, /<iframe\b/i, "iframes are forbidden");
  assert.doesNotMatch(html, /\beval\s*\(/, "eval() is forbidden");
});

test("neon-studio.html has canonical URL, OpenGraph, and X/Twitter summary_large_image tags", () => {
  const html = fs.readFileSync(neonPath, "utf8");
  assert.match(html, /<link\s+rel="canonical"\s+href="https:\/\/integrityharness\.dev\/neon-studio"\s*\/?>/);
  assert.match(html, /<meta\s+property="og:url"\s+content="https:\/\/integrityharness\.dev\/neon-studio"\s*\/?>/);
  assert.match(html, /<meta\s+property="og:image"\s+content="https:\/\/integrityharness\.dev\/og-neon-studio\.png"\s*\/?>/);
  assert.match(html, /<meta\s+name="twitter:card"\s+content="summary_large_image"\s*\/?>/);
  assert.match(html, /<meta\s+name="twitter:image"\s+content="https:\/\/integrityharness\.dev\/og-neon-studio\.png"\s*\/?>/);
});

test("og-neon-studio.png exists and is a valid 1200x630 PNG", () => {
  assert.ok(fs.existsSync(ogPngPath), "og-neon-studio.png must exist");
  const buf = fs.readFileSync(ogPngPath);
  assert.ok(buf.length > 5000, "og-neon-studio.png should not be empty/trivial");
  const magic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(buf.subarray(0, 8).equals(magic), true, "valid PNG signature");
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  assert.equal(width, 1200, `expected width 1200, got ${width}`);
  assert.equal(height, 630, `expected height 630, got ${height}`);
});

test("neon-studio.html wires /api/waitlist, Creem Pro/Team checkouts, and GitHub repo", () => {
  const html = fs.readFileSync(neonPath, "utf8");
  const js = fs.readFileSync(path.join(ROOT, "assets", "js", "neon-studio.js"), "utf8");
  const combined = html + "\n" + js;
  assert.ok(combined.includes("/api/waitlist"), "must wire /api/waitlist");
  assert.ok(html.includes('value="neon-studio-updates"'), "must tag plan=neon-studio-updates");
  assert.ok(html.includes('name="website_hp"'), "must include honeypot website_hp");
  assert.ok(html.includes("https://www.creem.io/product/prod_5bmtq9jfGJRYYdafSPO0N3"), "must link Integrity Pro Creem checkout");
  assert.ok(html.includes("https://www.creem.io/product/prod_4Wxomxb6RNjMzwblxKPkNe"), "must link Integrity Team Creem checkout");
  assert.ok(html.includes("https://github.com/BlackBadHope/neon-studio"), "must link GitHub repo");
  assert.ok(html.includes("v0.5.0"), "must advertise Neon Studio v0.5.0");
  assert.ok(
    combined.includes("irm https://raw.githubusercontent.com/BlackBadHope/neon-studio/main/install.ps1 | iex"),
    "must include Windows 1-click install.ps1 command"
  );
  assert.ok(
    combined.includes("curl -fsSL https://raw.githubusercontent.com/BlackBadHope/neon-studio/main/install.sh | sh"),
    "must include macOS/Linux 1-click install.sh command"
  );
  assert.ok(html.includes("UNIFIED GEMINI HARNESS PACK"), "must highlight Unified Gemini Harness Pack in hero");
  assert.ok(html.includes("100% ToS-Compliant"), "must highlight 100% ToS-compliant posture");
  assert.ok(html.includes("releases/tag/v0.5.0"), "must link v0.5.0 GitHub release notes");
  assert.ok(html.includes("SQLite WAL") && html.includes("/api/rewind"), "must document v0.5.0 Unified SQLite WAL & CAS rewind");
  assert.ok(html.includes("Kahn") && html.includes("98/98"), "must document Kahn Swarm & 98/98 pytest proof");
  assert.ok(html.includes("gemini-2.5-pro"), "must reference official Gemini API model IDs");
  assert.ok(html.includes("15m TTL") && html.includes("path_prefix"), "must document 15m TTL and path_prefix GO-gates");
  assert.ok(combined.includes("85% auto-brake") && combined.includes(">=85%"), "must document TokenHealth 85% auto-brake");
  assert.ok(html.includes("Human-in-the-Loop Copy-Paste Web Bridge"), "must document ToS-compliant HITL Copy-Paste Web Bridge");
  assert.ok(html.includes("neon-studio mcp"), "must document built-in stdio MCP server");
  assert.doesNotMatch(
    html,
    /Ghost-Mode|Ghost Chrome|Playwright|pipx?\s+install\s+neon-studio|\bSW_[A-Z]+\b|UltraWeb[A-Za-z]+|Gemini 4 Neon|Gemini 4 Carbon|existing Web subscription|releases\/tag\/v0\.4\.0/i,
    "must not contain consumer browser automation, legacy v0.4.0 tags, internal codenames, or PyPI squatting claims"
  );
});

test("index.html links to /neon-studio in nav and Local Data Plane", () => {
  const indexHtml = fs.readFileSync(indexPath, "utf8");
  const matches = indexHtml.match(/href="\/neon-studio"/g) || [];
  assert.ok(matches.length >= 2, `expected >=2 links to /neon-studio in index.html, found ${matches.length}`);
});

test("zero private infrastructure or secret leaks in neon-studio.html and index.html", () => {
  const leakRe = /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b|[A-Z]:\\Users\\|BEGIN\s+[A-Z ]*PRIVATE\s+KEY|ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}/;
  for (const filePath of [neonPath, indexPath]) {
    const content = fs.readFileSync(filePath, "utf8");
    assert.doesNotMatch(content, leakRe, `sensitive host/path/secret leak detected in ${path.basename(filePath)}`);
  }
});

test("middleware 301-redirects www.integrityharness.dev/neon-studio preserving UTM query", async () => {
  const res = await onRequest({
    request: new Request("https://www.integrityharness.dev/neon-studio?utm_source=x&utm_campaign=launch", {
      method: "GET",
    }),
    next: async () => new Response("unexpected"),
  });
  assert.equal(res.status, 301);
  assert.equal(
    res.headers.get("location"),
    "https://integrityharness.dev/neon-studio?utm_source=x&utm_campaign=launch"
  );
});
