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
  "security.html",
  "privacy.html",
  "terms.html",
  "404.html",
];

test("ALL 10 HTML pages advertise Neon Studio v0.5 badges with zero stale v0.4/v0.3 nav/footer drift", () => {
  for (const page of ALL_PAGES) {
    const html = fs.readFileSync(path.join(ROOT, page), "utf8");
    assert.match(html, /Neon Studio[^<]*v0\.5/i, `${page} must advertise Neon Studio v0.5`);
    assert.doesNotMatch(
      html,
      /Neon Studio\s+v0\.[34]\b/i,
      `${page} must not contain stale Neon Studio v0.3/v0.4 references`
    );
  }

  const llmsTxt = fs.readFileSync(path.join(ROOT, "llms.txt"), "utf8");
  assert.doesNotMatch(
    llmsTxt,
    /\bpipx?\s+install\s+(?:neon-studio|evidence-gate)\b/i,
    "llms.txt must never suggest unscoped pipx install neon-studio or evidence-gate"
  );
});

test("index.html and README.md publish verified Dec 2026 OSS & 25W hook benchmarks with zero OPSEC leaks", () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");

  for (const token of [
    "v0.5.0",
    "4.25",
    "34.2",
    "108.7k/s",
    "11.19",
    "177.2",
    "85.1",
    "166/166",
    "437",
    "438",
    "daemon-go",
    "agent-governance-suite",
  ]) {
    assert.ok(indexHtml.includes(token), `index.html missing verified benchmark/release token: ${token}`);
  }

  for (const stale of ["7.37 ms", "1,567 req/s", "167.7 ms", "65,045/s", "5.66", "88.69", "28.9 ms"]) {
    assert.equal(indexHtml.includes(stale), false, `index.html must not contain stale benchmark token: ${stale}`);
  }

  assert.ok(fs.existsSync(path.join(ROOT, "sitemap.xml")), "sitemap.xml must exist");
  assert.ok(fs.existsSync(path.join(ROOT, "robots.txt")), "robots.txt must exist");
  assert.match(indexHtml, /role="tab"\s+aria-selected="true"/, "index.html .term-tab must include role=tab + aria-selected");

  assert.doesNotMatch(indexHtml, /\bEV\s*#?\d{4,6}\b/i, "index.html must not leak internal EV# ledger IDs");
  assert.doesNotMatch(readme, /\bEV\s*#?\d{4,6}\b/i, "README.md must not leak internal EV# ledger IDs");
});

test("Winter snow, desktop cursor, and mobile touch FX satisfy strict self-only CSP, a11y, and lifecycle hygiene", () => {
  const headers = fs.readFileSync(path.join(ROOT, "_headers"), "utf8");
  assert.match(headers, /default-src 'self'/, "_headers must enforce default-src 'self'");
  assert.match(headers, /connect-src 'self'/, "_headers must enforce connect-src 'self'");
  assert.match(headers, /frame-ancestors 'none'/, "_headers must enforce frame-ancestors 'none'");

  const js = fs.readFileSync(path.join(ROOT, "site-shell.js"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "site-shell.css"), "utf8");

  // Strict CSP & zero-leak guards
  assert.doesNotMatch(js, /\beval\s*\(|new\s+Function\s*\(/, "site-shell.js must not use eval or Function");
  assert.doesNotMatch(js, /\.innerHTML\s*=/, "site-shell.js must not assign innerHTML");
  assert.doesNotMatch(js, /fetch\(\s*["'`]https?:/i, "site-shell.js must not issue external fetch calls");
  assert.doesNotMatch(css, /cursor\s*:\s*none\b/i, "site-shell.css must preserve native OS cursor (no cursor: none)");

  // All 3 FX modules present + lifecycle throttling + cross-module toggle
  assert.ok(js.includes("ih-snow-canvas"), "site-shell.js missing winter snow canvas ID");
  assert.ok(js.includes("ih-mtfx-layer"), "site-shell.js missing mobile touch FX layer");
  assert.ok(js.includes("ih_winter_fx"), "site-shell.js missing ih_winter_fx toggle key");
  assert.ok(js.includes("ih:winter-fx-change"), "site-shell.js missing ih:winter-fx-change sync event");
  assert.ok(js.includes("ih:scroll-breeze"), "site-shell.js missing ih:scroll-breeze wiring");
  assert.ok(js.includes("visibilitychange"), "site-shell.js must pause FX on visibilitychange");
  assert.ok(js.includes("cancelAnimationFrame"), "site-shell.js must cancel animation frames on stop/pause");
  assert.ok(css.includes("pointer-events: none"), "site-shell.css must enforce pointer-events: none on FX overlays");
  assert.ok(css.includes("#94a3b8"), "site-shell.css must use WCAG AA/AAA --text-dim #94a3b8");
  assert.ok(css.includes("1080px"), "site-shell.css must collapse 7-link header nav at 1080px");
});

test("FX enforces prefers-reduced-motion and strict desktop/mobile media-query device isolation", () => {
  const js = fs.readFileSync(path.join(ROOT, "site-shell.js"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "site-shell.css"), "utf8");

  // Reduced-motion in BOTH CSS and JS
  assert.ok(
    css.includes("prefers-reduced-motion: reduce"),
    "site-shell.css must include @media (prefers-reduced-motion: reduce) guard"
  );
  assert.ok(
    js.includes("prefers-reduced-motion: reduce"),
    "site-shell.js must check prefers-reduced-motion: reduce via matchMedia"
  );

  // Desktop cursor strictly gated to fine pointer + hover
  assert.ok(
    css.includes("(hover: hover) and (pointer: fine)"),
    "site-shell.css must gate desktop cursor FX to (hover: hover) and (pointer: fine)"
  );
  assert.ok(
    js.includes("(hover: hover) and (pointer: fine)"),
    "site-shell.js must gate desktop cursor FX to (hover: hover) and (pointer: fine)"
  );

  // Mobile touch strictly gated to coarse/touch + passive listeners
  assert.ok(
    css.includes("pointer: coarse"),
    "site-shell.css must gate mobile touch FX to coarse pointer media query"
  );
  assert.ok(
    js.includes("pointer: coarse"),
    "site-shell.js must gate mobile touch FX to coarse pointer media query"
  );
  assert.ok(
    js.includes("passive: true"),
    "site-shell.js must register touch/scroll listeners with { passive: true }"
  );
});
