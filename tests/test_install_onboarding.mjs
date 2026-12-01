import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const indexPath = path.resolve(__dirname, "..", "index.html");

test("index.html includes all 3 scoped PyPI packages and never suggests unscoped evidence-gate install", () => {
  const html = fs.readFileSync(indexPath, "utf8");
  assert.ok(html.includes("integrity-killswitch"), "missing integrity-killswitch");
  assert.ok(html.includes("agent-token-forensics"), "missing agent-token-forensics");
  assert.ok(html.includes("integrity-evidence-gate"), "missing integrity-evidence-gate");
  assert.doesNotMatch(
    html,
    /\b(?:pipx?|uvx)\s+(?:install\s+|--from\s+)?evidence-gate\b/,
    "must never suggest installing unscoped PyPI package evidence-gate"
  );
});

test("index.html install switcher has uvx, Windows/pip, and Linux/macOS pipx tabs without inline onclick", () => {
  const html = fs.readFileSync(indexPath, "utf8");
  assert.ok(html.includes('data-install-tab="uvx"'), "missing uvx tab");
  assert.ok(html.includes('data-install-tab="pip-win"'), "missing Windows/pip tab");
  assert.ok(html.includes('data-install-tab="pipx-unix"'), "missing Linux/macOS pipx tab");
  assert.doesNotMatch(html, /data-install-tab[^>]+onclick=/i, "must not use inline onclick handler");
});
