import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

// Opaque SHA-256 digests of forbidden internal identifiers (zero literal names in public tests)
const FORBIDDEN_TOKEN_SHA256 = new Set([
  "e23ccce5002e2d233fb99f24a94e5c2546ed1e19e57e5e5ebd1301a82ab8a874",
  "509a6fce4357a90f86697e275e46d6a892b1528f7993bd69544ad6fcf003fdb0",
  "b5824932c63fbc335d478c793954ebf5f010d1959f6706f73625e84536621c17",
  "a2898dc7791ed42886bb6ff150a7f712302efac28edf571ff00d8996eb323622",
]);

function assertZeroPrivateTokens(content, label) {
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
  assert.doesNotMatch(
    content,
    /\bEV\s*#?\d{4,6}\b/i,
    `${label} must not contain internal event ledger numbers`
  );
}

test("index.html and README.md showcase integrity-web-gate v0.2.0 with git+https install and zero leaks", () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");

  assert.ok(indexHtml.includes("integrity-web-gate"), "index.html missing integrity-web-gate");
  assert.ok(indexHtml.includes("v0.2.0"), "index.html missing v0.2.0");
  assert.ok(
    indexHtml.includes("Safe 3-Tier Web Driver &amp; Execution Firewall MCP for AI Agents"),
    "index.html missing integrity-web-gate tagline"
  );
  assert.ok(
    indexHtml.includes("https://github.com/BlackBadHope/integrity-web-gate"),
    "index.html missing GitHub repo link"
  );
  assert.ok(
    indexHtml.includes("https://github.com/BlackBadHope/integrity-web-gate/releases/tag/v0.2.0"),
    "index.html missing v0.2.0 release link"
  );
  assert.doesNotMatch(
    indexHtml,
    /\bpipx?\s+install\s+integrity-web-gate\b/i,
    "index.html must never suggest unscoped PyPI pip install integrity-web-gate"
  );
  assert.doesNotMatch(
    indexHtml,
    /\bpipx?\s+install\s+neon-studio\b/i,
    "index.html must never suggest unscoped PyPI pip install neon-studio"
  );
  assert.ok(
    indexHtml.includes("git+https://github.com/BlackBadHope/integrity-web-gate.git"),
    "index.html missing git+https install command"
  );
  assert.ok(indexHtml.includes("7.37 ms") && indexHtml.includes("-81.9%"), "index.html missing Tier-1 benchmark");
  assert.ok(indexHtml.includes("1,567 req/s"), "index.html missing Async Fleet benchmark");
  assert.ok(indexHtml.includes("allow_writes=False"), "index.html missing default read-only MCP guard");
  assert.ok(indexHtml.includes("SecretScrubber"), "index.html missing SecretScrubber");

  assert.ok(readme.includes("integrity-web-gate"), "README.md missing integrity-web-gate");
  assert.ok(
    readme.includes("https://github.com/BlackBadHope/integrity-web-gate"),
    "README.md missing GitHub link"
  );

  assertZeroPrivateTokens(indexHtml, "index.html");
  assertZeroPrivateTokens(readme, "README.md");
});
