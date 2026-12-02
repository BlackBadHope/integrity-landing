import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("index.html and README.md showcase integrity-web-gate v0.1.0 with verified highlights and zero leaks", () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");

  assert.ok(indexHtml.includes("integrity-web-gate"), "index.html missing integrity-web-gate");
  assert.ok(indexHtml.includes("v0.1.0"), "index.html missing v0.1.0");
  assert.ok(
    indexHtml.includes("Safe 3-Tier Web Driver &amp; Execution Firewall MCP for AI Agents"),
    "index.html missing integrity-web-gate tagline"
  );
  assert.ok(
    indexHtml.includes("https://github.com/BlackBadHope/integrity-web-gate"),
    "index.html missing GitHub repo link"
  );
  assert.ok(
    indexHtml.includes("https://github.com/BlackBadHope/integrity-web-gate/releases/tag/v0.1.0"),
    "index.html missing v0.1.0 release link"
  );
  assert.ok(indexHtml.includes("pip install integrity-web-gate"), "index.html missing pip install command");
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

  const privateLeakRe = /\b(SubnetOPS|NoDeny|Bkmz|EV\s*#?13728)\b/i;
  assert.doesNotMatch(indexHtml, privateLeakRe, "index.html must not contain private internal references");
  assert.doesNotMatch(readme, privateLeakRe, "README.md must not contain private internal references");
});
