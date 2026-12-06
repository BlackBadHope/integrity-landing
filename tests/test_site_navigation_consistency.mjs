import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const ALL_PAGES = [
  "index.html",
  "token-audit.html",
  "neon-studio.html",
  "bot-radar.html",
  "dashboard.html",
  "activate.html",
  "thank-you.html",
  "security.html",
  "privacy.html",
  "terms.html",
  "404.html",
];

const CANONICAL_PRIMARY_NAV_HREFS = [
  "/",
  "/token-audit",
  "/neon-studio",
  "/bot-radar",
  "/#pricing",
  "/dashboard",
  "/security",
];

const CANONICAL_FOOTER_HREFS = [
  "/",
  "mailto:support@integrityharness.dev",
  "/",
  "/#pricing",
  "/activate",
  "/dashboard",
  "/dashboard?demo=1",
  "/token-audit",
  "/neon-studio",
  "/bot-radar",
  "/clients/integrity_cloud_cli.py",
  "https://github.com/BlackBadHope",
  "https://www.agensi.io/r/BLACKHOPE",
  "/security",
  "/privacy",
  "/terms",
  "/.well-known/jwks.json",
  "/api/v1/health",
  "https://www.creem.io/my-orders/login",
];

function extractHrefs(htmlFragment) {
  const hrefs = [];
  const re = /<a\b[^>]*\bhref="([^"]+)"/gi;
  let m;
  while ((m = re.exec(htmlFragment)) !== null) {
    hrefs.push(m[1]);
  }
  return hrefs;
}

test("shared /site-shell.css and /site-shell.js exist and are strictly self-only CSP safe", () => {
  const cssPath = path.join(ROOT, "site-shell.css");
  const jsPath = path.join(ROOT, "site-shell.js");
  assert.ok(fs.existsSync(cssPath), "site-shell.css must exist");
  assert.ok(fs.existsSync(jsPath), "site-shell.js must exist");

  const css = fs.readFileSync(cssPath, "utf8");
  const js = fs.readFileSync(jsPath, "utf8");

  assert.doesNotMatch(css, /@import\s+url\(["']?https?:/i, "site-shell.css must not import external fonts/CDNs");
  assert.doesNotMatch(css, /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i);
  assert.doesNotMatch(js, /\beval\s*\(|new\s+Function\s*\(/, "site-shell.js must not use eval/Function");
  assert.doesNotMatch(js, /fetch\(\s*["'`]https?:/i, "site-shell.js must not make external fetch calls");
  assert.doesNotMatch(js, /\b(10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)\b/);
  assert.doesNotMatch(js, /C:\\Users\\|ghp_|sk-[a-zA-Z0-9]{16,}/);
});

test("ALL 11 HTML pages (including thank-you.html, token-audit.html and 404.html) include /site-shell.css, /site-shell.js, and identical canonical header nav + footer links", () => {
  for (const page of ALL_PAGES) {
    const filePath = path.join(ROOT, page);
    assert.ok(fs.existsSync(filePath), `${page} must exist`);
    const html = fs.readFileSync(filePath, "utf8");

    assert.match(html, /<link\s+rel="stylesheet"\s+href="\/site-shell\.css\?v=[A-Za-z0-9._-]+"\s*\/?>/, `${page} missing versioned /site-shell.css?v=...`);
    assert.match(html, /<script\s+src="\/site-shell\.js\?v=[A-Za-z0-9._-]+"\s+defer><\/script>/, `${page} missing versioned /site-shell.js?v=...`);

    const primaryNavMatch = html.match(/<nav\s+class="site-nav"[^>]*>([\s\S]*?)<\/nav>/i);
    assert.ok(primaryNavMatch, `${page} missing <nav class="site-nav">`);
    const primaryHrefs = extractHrefs(primaryNavMatch[1]);
    assert.deepEqual(primaryHrefs, CANONICAL_PRIMARY_NAV_HREFS, `${page} primary nav hrefs must match canonical spec`);

    const mobileNavMatch = html.match(/<nav\s+class="site-mobile-nav"[^>]*>([\s\S]*?)<\/nav>/i);
    assert.ok(mobileNavMatch, `${page} missing <nav class="site-mobile-nav">`);
    const mobileHrefs = extractHrefs(mobileNavMatch[1]);
    assert.deepEqual(
      mobileHrefs.slice(0, CANONICAL_PRIMARY_NAV_HREFS.length),
      CANONICAL_PRIMARY_NAV_HREFS,
      `${page} mobile nav hrefs must match canonical spec`
    );

    const footerMatch = html.match(/<footer\s+class="site-footer"[^>]*>([\s\S]*?)<\/footer>/i);
    assert.ok(footerMatch, `${page} missing <footer class="site-footer">`);
    const footerHrefs = extractHrefs(footerMatch[1]);
    assert.deepEqual(footerHrefs, CANONICAL_FOOTER_HREFS, `${page} footer hrefs must match canonical spec`);
  }
});

test("ALL 11 HTML pages satisfy strict self-only CSP, zero inline handlers, and zero secret/IP leaks", () => {
  for (const page of ALL_PAGES) {
    const html = fs.readFileSync(path.join(ROOT, page), "utf8");
    assert.doesNotMatch(html, /<script[^>]+src="https?:/i, `${page} must not load external scripts`);
    assert.doesNotMatch(html, /<link[^>]+href="https?:\/\/[^"]*(fonts\.googleapis|fonts\.gstatic|cdn\.jsdelivr|unpkg|cdnjs)/i, `${page} must not load external CDN/fonts`);
    assert.doesNotMatch(html, /<iframe\b/i, `${page} must not embed iframes`);
    assert.doesNotMatch(html, /\bon(click|submit|change|input|load)\s*=/i, `${page} must not use inline event handlers`);
    assert.doesNotMatch(html, /\beval\s*\(|new\s+Function\s*\(/, `${page} must not use eval/Function`);
    assert.doesNotMatch(html, /C:\\Users\\|ghp_[a-zA-Z0-9]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/, `${page} must not leak local paths/secrets`);
    assert.doesNotMatch(html, /\b(10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)\b/, `${page} must not leak private IPs`);
  }
});

test("index.html fixes Step 03 CSS grid overflow and surfaces Bot Radar >=2 times", () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, "index.html"), "utf8") + "\n" +
    fs.readFileSync(path.join(ROOT, "assets", "js", "index.js"), "utf8");

  assert.match(indexHtml, /\.steps-3\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/s, "steps-3 must use repeat(3, minmax(0, 1fr))");
  assert.match(indexHtml, /\.step-card\s*\{[^}]*min-width:\s*0/s, "step-card must set min-width: 0");
  assert.match(indexHtml, /\.step-cmd\s*\{[^}]*overflow-x:\s*auto/s, "step-cmd must allow overflow-x: auto");
  assert.match(indexHtml, /\.step-cmd\s*\{[^}]*max-width:\s*100%/s, "step-cmd must cap max-width: 100%");

  const botRadarLinks = indexHtml.match(/href="\/bot-radar"/g) || [];
  assert.ok(botRadarLinks.length >= 2, `expected >=2 links to /bot-radar in index.html, found ${botRadarLinks.length}`);

  const tokenAuditLinks = indexHtml.match(/href="\/token-audit"/g) || [];
  assert.ok(tokenAuditLinks.length >= 4, `expected >=4 links to /token-audit in index.html, found ${tokenAuditLinks.length}`);
});

test("ALL 11 HTML pages ship og:image + summary_large_image and all 4 OG PNG cards are valid 1200x630 PNGs", () => {
  for (const img of ["og-home.png", "og-token-audit.png", "og-neon-studio.png", "og-bot-radar.png"]) {
    const imgPath = path.join(ROOT, img);
    assert.ok(fs.existsSync(imgPath), `${img} must exist`);
    const buf = fs.readFileSync(imgPath);
    assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${img} must be a valid PNG`);
    assert.equal(buf.readUInt32BE(16), 1200, `${img} width must be 1200`);
    assert.equal(buf.readUInt32BE(20), 630, `${img} height must be 630`);
  }

  for (const page of ALL_PAGES) {
    const html = fs.readFileSync(path.join(ROOT, page), "utf8");
    assert.match(html, /<meta\s+property="og:image"\s+content="https:\/\/integrityharness\.dev\/og-[a-z-]+\.png"\s*\/?>/, `${page} missing og:image`);
    assert.match(html, /<meta\s+name="twitter:card"\s+content="summary_large_image"\s*\/?>/, `${page} missing summary_large_image`);
    assert.match(html, /<meta\s+name="twitter:image"\s+content="https:\/\/integrityharness\.dev\/og-[a-z-]+\.png"\s*\/?>/, `${page} missing twitter:image`);
  }

  const indexHtml = fs.readFileSync(path.join(ROOT, "index.html"), "utf8") + "\n" +
    fs.readFileSync(path.join(ROOT, "assets", "js", "index.js"), "utf8");
  assert.ok(indexHtml.includes("https://github.com/BlackBadHope/agent-token-forensics"), "index.html missing agent-token-forensics repo link");
  assert.ok(indexHtml.includes("https://github.com/BlackBadHope/agent-killswitch"), "index.html missing agent-killswitch repo link");
  assert.ok(indexHtml.includes("https://www.creem.io/product/prod_5bmtq9jfGJRYYdafSPO0N3"), "index.html missing Pro Creem link");
  assert.ok(indexHtml.includes("https://www.creem.io/product/prod_4Wxomxb6RNjMzwblxKPkNe"), "index.html missing Team Creem link");
  assert.ok(indexHtml.includes("https://www.creem.io/product/prod_22iLsWuuHUdHmTNwYABzs5"), "index.html missing Enterprise/Audit Creem link");
  assert.ok(indexHtml.includes("https://www.creem.io/my-orders/login"), "index.html missing Manage Billing link");
  assert.ok(indexHtml.includes("https://www.agensi.io/r/BLACKHOPE"), "index.html missing Agensi link");
  assert.ok(indexHtml.includes("support@integrityharness.dev"), "index.html missing support email");
});

test("thank-you.html exists, uses site-shell.css/js, has zero inline scripts, noindex/canonical, and links to /activate, /dashboard, /#install", () => {
  const filePath = path.join(ROOT, "thank-you.html");
  assert.ok(fs.existsSync(filePath), "thank-you.html must exist");
  const html = fs.readFileSync(filePath, "utf8");

  assert.match(html, /<meta\s+name="robots"\s+content="noindex,\s*nofollow"\s*\/?>/i, "thank-you.html must set noindex, nofollow");
  assert.match(html, /<link\s+rel="canonical"\s+href="https:\/\/integrityharness\.dev\/thank-you"\s*\/?>/i, "thank-you.html must set canonical URL");
  assert.match(html, /<meta\s+property="og:url"\s+content="https:\/\/integrityharness\.dev\/thank-you"\s*\/?>/i, "thank-you.html must set og:url");
  assert.match(html, /<link\s+rel="stylesheet"\s+href="\/site-shell\.css\?v=[A-Za-z0-9._-]+"\s*\/?>/, "thank-you.html must include versioned /site-shell.css?v=...");
  assert.match(html, /<script\s+src="\/site-shell\.js\?v=[A-Za-z0-9._-]+"\s+defer><\/script>/, "thank-you.html must include versioned /site-shell.js?v=...");
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, "thank-you.html must have zero inline <script> tags");
  assert.doesNotMatch(html, /\bon[a-z]+\s*=/i, "thank-you.html must have zero inline event handlers");
  assert.ok(html.includes('href="/activate"'), "thank-you.html must link to /activate");
  assert.ok(html.includes('href="/dashboard"'), "thank-you.html must link to /dashboard");
  assert.ok(html.includes('href="/#install"'), "thank-you.html must link to /#install");
});
