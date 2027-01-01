import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const LIVE_HTML_PAGES = [
  "index.html",
  "telemetry.html",
  "evolution.html",
  "security.html",
  "privacy.html",
  "terms.html",
  "activate.html",
  "thank-you.html",
  "404.html",
  "sandbox/decision-cockpit.html",
];

// Opaque SHA-256 digests of forbidden internal identifiers (zero literal names in public tests)
const FORBIDDEN_TOKEN_SHA256 = new Set([
  "e23ccce5002e2d233fb99f24a94e5c2546ed1e19e57e5e5ebd1301a82ab8a874",
  "509a6fce4357a90f86697e275e46d6a892b1528f7993bd69544ad6fcf003fdb0",
  "b5824932c63fbc335d478c793954ebf5f010d1959f6706f73625e84536621c17",
  "a2898dc7791ed42886bb6ff150a7f712302efac28edf571ff00d8996eb323622",
]);

function canonicalize(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalize).join(",") + "]";
  return (
    "{" +
    Object.keys(value)
      .sort()
      .map((k) => JSON.stringify(k) + ":" + canonicalize(value[k]))
      .join(",") +
    "}"
  );
}

function assertZeroPrivateLeaks(content, label) {
  const words = content.toLowerCase().match(/[a-z0-9]+/g) || [];
  for (const w of words) {
    const digest = crypto.createHash("sha256").update(w).digest("hex");
    assert.equal(FORBIDDEN_TOKEN_SHA256.has(digest), false, `${label} must not contain private internal identifier`);
  }
  assert.doesNotMatch(
    content,
    /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/,
    `${label} must not contain RFC1918 private IPs`
  );
  assert.doesNotMatch(content, /\bEV\s*#?\d{4,6}\b/i, `${label} must not leak internal ledger numbers`);
  assert.doesNotMatch(content, /C:\\Users\\|ghp_|sk-[a-zA-Z0-9]{16,}/, `${label} must not contain local paths or tokens`);
}

test("All 7 live HTML pages satisfy strict self-only CSP, OG/Twitter tags, and zero leaks", () => {
  const ogPng = fs.readFileSync(path.join(ROOT, "og-home.png"));
  assert.equal(ogPng.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", "og-home.png must be a valid PNG");
  assert.equal(ogPng.readUInt32BE(16), 1200, "og-home.png width must be 1200");
  assert.equal(ogPng.readUInt32BE(20), 630, "og-home.png height must be 630");

  for (const page of LIVE_HTML_PAGES) {
    const html = fs.readFileSync(path.join(ROOT, page), "utf8");
    assert.ok(html.includes('property="og:image"'), `${page} missing og:image`);
    assert.ok(html.includes('name="twitter:card"'), `${page} missing twitter:card`);
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, `${page} must not contain inline <script> tags`);
    assert.doesNotMatch(html, /\son(?:click|load|input|change|submit)=/i, `${page} must not contain inline event handlers`);
    assert.doesNotMatch(html, /fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i, `${page} must not load external CDNs`);
    assertZeroPrivateLeaks(html, page);
  }
});

test("Public docs & specs never suggest third-party unscoped PyPI installs and stay in sync", () => {
  const files = ["index.html", "llms.txt", ".well-known/agent-spec.json", "README.md", "security.html", "activate.html"];
  for (const rel of files) {
    const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.doesNotMatch(
      text,
      /\b(?:pipx?|uvx)\s+(?:install\s+|--from\s+)?(?:evidence-gate|agent-killswitch|neon-studio)\b/i,
      `${rel} must never suggest third-party/unscoped PyPI install`
    );
    assertZeroPrivateLeaks(text, rel);
  }

  const indexHtml = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const llmsTxt = fs.readFileSync(path.join(ROOT, "llms.txt"), "utf8");
  const spec = JSON.parse(fs.readFileSync(path.join(ROOT, ".well-known/agent-spec.json"), "utf8"));

  for (const slug of [
    "integrity-harness",
    "causal-damper",
  ]) {
    assert.ok(indexHtml.includes(slug), `index.html missing ${slug}`);
    assert.ok(llmsTxt.includes(slug), `llms.txt missing ${slug}`);
    assert.ok(spec.packages.some((p) => p.name === slug), `agent-spec.json missing ${slug}`);
  }

  // Zero subscription / Creem / Agensi / paid-tier regressions across all public surfaces
  const publicSurfaces = [
    "index.html",
    "telemetry.html",
    "evolution.html",
    "terms.html",
    "privacy.html",
    "security.html",
    "activate.html",
    "thank-you.html",
    "404.html",
    "sandbox/decision-cockpit.html",
    "llms.txt",
    ".well-known/agent-spec.json",
  ];
  for (const rel of publicSurfaces) {
    const body = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.doesNotMatch(body, /creem\.io|agensi\.io|my-orders\/login/i, `${rel} must not contain retired Creem or Agensi links`);
    assert.doesNotMatch(body, /prod_5bmtq9jfGJRYYdafSPO0N3|prod_4Wxomxb6RNjMzwblxKPkNe|prod_22iLsWuuHUdHmTNwYABzs5/, `${rel} must not contain Creem product IDs`);
    assert.doesNotMatch(body, /\bsubscription\b|\bsubscribing\b|\bBuy Pro\b|\bGet Pro\b|\bManage Billing\b/i, `${rel} must not contain subscription or paid-billing wording`);
  }
  assert.equal(spec.plans, undefined, "agent-spec.json must not advertise paid plans");

  // Visible word budget (<650 words) on rebuilt cash-first landing page
  const visibleText = indexHtml
    .replace(/<head[\s\S]*?<\/head>/i, " ")
    .replace(/<textarea[\s\S]*?<\/textarea>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z0-9#]+;/gi, " ")
    .trim();
  const wordCount = visibleText.split(/\s+/).filter(Boolean).length;
  assert.ok(wordCount <= 650, `index.html visible word count ${wordCount} exceeds 650-word cap`);

  // Ensure legal pages are never mislabeled as live diagnostic tools
  assert.doesNotMatch(indexHtml, /powers the live <a href="\/terms">/i, "index.html must not mislabel /terms as token forensics engine");
  assert.doesNotMatch(indexHtml, /integrityharness\.dev\/paper\//i, "index.html BibTeX must not cite retired /paper/ 301 route");
});

test("Embedded drift_receipt.v1 canonical SHA-256 matches its signed payload", () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const match = indexHtml.match(/<textarea id="receipt-editor"[^>]*>([\s\S]*?)<\/textarea>/);
  assert.ok(match, "index.html missing #receipt-editor textarea");
  const receipt = JSON.parse(match[1]);
  const computed = crypto.createHash("sha256").update(canonicalize(receipt.payload), "utf8").digest("hex");
  assert.equal(computed, receipt.canonical_sha256, "embedded drift_receipt.v1 canonical_sha256 mismatch");
});

test("Security headers, redirects, sitemap, robots, and JS assets satisfy CSP A+ and lifecycle hygiene", () => {
  const headers = fs.readFileSync(path.join(ROOT, "_headers"), "utf8");
  assert.match(headers, /default-src 'self'/);
  assert.match(headers, /object-src 'none'/);
  assert.match(headers, /frame-ancestors 'none'/);
  assert.match(headers, /Cross-Origin-Opener-Policy:\s*same-origin/);

  const redirects = fs.readFileSync(path.join(ROOT, "_redirects"), "utf8");
  for (const retired of ["/paper/*", "/token-audit", "/bot-radar", "/neon-studio", "/dashboard"]) {
    assert.ok(redirects.includes(retired), `_redirects missing 301 rule for ${retired}`);
  }

  assert.ok(fs.existsSync(path.join(ROOT, "sitemap.xml")), "sitemap.xml must exist");
  assert.ok(fs.existsSync(path.join(ROOT, "robots.txt")), "robots.txt must exist");

  for (const jsRel of ["app.js", "site-shell.js", "assets/js/decision-cockpit.js"]) {
    const js = fs.readFileSync(path.join(ROOT, jsRel), "utf8");
    assert.doesNotMatch(js, /\beval\s*\(|new\s+Function\s*\(/, `${jsRel} must not use eval/Function`);
    assert.doesNotMatch(js, /fetch\(\s*["'`]https?:/i, `${jsRel} must not issue external fetch calls`);
    assertZeroPrivateLeaks(js, jsRel);
  }
});

test("Phase P0 invariants: agent-spec 1.0.2, security disclosure, merged CSS & dead reducer removal", () => {
  const spec = JSON.parse(fs.readFileSync(path.join(ROOT, ".well-known/agent-spec.json"), "utf8"));
  const ihPkg = spec.packages.find((p) => p.name === "integrity-harness");
  const ikPkg = spec.packages.find((p) => p.name === "integrity-killswitch");
  const cliPkg = spec.packages.find((p) => p.name === "integrity_cloud_cli.py");
  assert.equal(ihPkg?.version, "1.0.2");
  assert.equal(ikPkg?.version, "0.3.4");
  assert.equal(ikPkg?.url, "https://pypi.org/project/integrity-killswitch/0.3.4/");
  assert.equal(cliPkg?.sha256, "391a6d279dfb35ffc7023a5887a5bc0160fd1d60ee5c1ddc75acb20230eccc7d");

  const headers = fs.readFileSync(path.join(ROOT, "_headers"), "utf8");
  assert.match(headers, /\/activate[\s\S]*?Referrer-Policy:\s*no-referrer[\s\S]*?Cache-Control:\s*no-store/);
  assert.doesNotMatch(headers, /Access-Control-Allow-Origin:\s*\*/i);

  const securityHtml = fs.readFileSync(path.join(ROOT, "security.html"), "utf8");
  assert.ok(securityHtml.includes("Ilia Pikalov"));
  assert.ok(securityHtml.includes("OWNER_ADMIN_SECRET"));
  assert.ok(securityHtml.includes("WORM_ARCHIVE"));
  assert.ok(securityHtml.includes("KV HMAC") && securityHtml.includes("DO Ed25519"));

  assert.equal(fs.existsSync(path.join(ROOT, "site-shell.css")), false, "site-shell.css must be merged into styles.css");
  for (const page of LIVE_HTML_PAGES) {
    const html = fs.readFileSync(path.join(ROOT, page), "utf8");
    assert.ok(html.includes('/styles.css?v=20270101-nixie3'), `${page} must load merged /styles.css?v=20270101-nixie3`);
    assert.doesNotMatch(html, /site-shell\.css/i, `${page} must not reference site-shell.css`);
  }

  const appJs = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
  assert.doesNotMatch(appJs, /kpn-status-badge|var SCENARIOS =/, "dead KPN/Biba reducer must be removed from app.js");
});

test("Site-wide Concept B Nixie Rack UI parity across all 10 routes (zero legacy Obsidian/shell-page drift)", () => {
  const stylesCss = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");
  const cockpitCss = fs.readFileSync(path.join(ROOT, "assets/css/decision-cockpit.css"), "utf8");
  assert.doesNotMatch(stylesCss, /body\.shell-page/, "styles.css must not contain legacy shell-page CSS");
  assert.doesNotMatch(cockpitCss, /#060c18|#71f4d0|#6bc2ff|Canonical Obsidian/i, "decision-cockpit.css must not contain legacy Obsidian cyan tokens");

  for (const page of LIVE_HTML_PAGES) {
    const html = fs.readFileSync(path.join(ROOT, page), "utf8");
    assert.doesNotMatch(html, /class="shell-(?:html|page)"/, `${page} must not use legacy shell-html/shell-page`);
    assert.doesNotMatch(html, /<style\b/i, `${page} must not embed legacy inline <style> blocks`);
    assert.doesNotMatch(html, /#060c18|#71f4d0|#6bc2ff|#3b82f6/i, `${page} must not contain legacy Obsidian/blue hex overrides`);
    assert.ok(html.includes('href="/sandbox/decision-cockpit.html"'), `${page} missing Cockpit link in unified nav`);
    assert.ok(html.includes('href="/telemetry"') && html.includes('href="/evolution"') && html.includes('href="/security"'), `${page} missing unified primary nav routes`);
    assert.ok(html.includes('class="footer-grid"'), `${page} missing unified hardware footer`);
    assert.ok(html.includes('class="rack-screw tl"'), `${page} missing hardware rack corner screws`);
  }
});
