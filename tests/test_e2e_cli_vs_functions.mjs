import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { hmacSha256Hex } from "../functions/_lib/control_plane.js";
import { onRequestPost as creemWebhook } from "../functions/api/creem-webhook.js";
import { onRequestGet as healthGet } from "../functions/api/v1/health.js";
import {
  onRequestGet as ksGet,
  onRequestPost as ksPost,
} from "../functions/api/v1/killswitch/state.js";
import { onRequestPost as licenseClaim } from "../functions/api/v1/license/claim.js";
import {
  onRequestGet as witnessGet,
  onRequestPost as witnessPost,
} from "../functions/api/v1/witness/notarize.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, "..", "clients", "integrity_cloud_cli.py");

class MemoryKV {
  constructor() {
    this.map = new Map();
  }
  async put(key, value) {
    this.map.set(key, String(value));
  }
  async get(key, opts = {}) {
    if (!this.map.has(key)) return null;
    const raw = this.map.get(key);
    return opts && opts.type === "json" ? JSON.parse(raw) : raw;
  }
}

function findPython() {
  const candidates = [process.env.PYTHON, "python3", "python"].filter(Boolean);
  for (const bin of candidates) {
    const probe = spawnSync(bin, ["--version"], { encoding: "utf-8" });
    if (probe.status === 0) return bin;
  }
  throw new Error("Python 3 interpreter not found in PATH");
}

function runCli(pythonBin, args, extraEnv = {}) {
  const cleanEnv = { ...process.env };
  delete cleanEnv.INTEGRITY_BASE_URL;
  delete cleanEnv.INTEGRITY_LICENSE_KEY;
  delete cleanEnv.INTEGRITY_OWNER_ADMIN_TOKEN;
  delete cleanEnv.INTEGRITY_HOST_ID;
  delete cleanEnv.INTEGRITY_AGENT_ID;
  return new Promise((resolve, reject) => {
    const child = spawn(pythonBin, [CLI_PATH, ...args], {
      env: { ...cleanEnv, ...extraEnv },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf-8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf-8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      let parsed = null;
      if (stdout.trim()) {
        try {
          parsed = JSON.parse(stdout);
        } catch {
          parsed = null;
        }
      }
      resolve({ status: code, stdout, stderr, json: parsed });
    });
  });
}

async function readNodeBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

function createControlPlaneServer(env, capturedWirePayloads) {
  return http.createServer(async (req, res) => {
    try {
      const host = req.headers.host || "127.0.0.1";
      const fullUrl = `http://${host}${req.url || "/"}`;
      const urlObj = new URL(fullUrl);
      const method = (req.method || "GET").toUpperCase();
      const rawBuf = method === "GET" || method === "HEAD" ? null : await readNodeBody(req);

      if (urlObj.pathname === "/api/v1/witness/notarize" && rawBuf) {
        capturedWirePayloads.push(rawBuf.toString("utf-8"));
      }

      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) headers.set(k, v.join(", "));
        else if (typeof v === "string") headers.set(k, v);
      }

      const webReq = new Request(fullUrl, {
        method,
        headers,
        body: rawBuf && rawBuf.length > 0 ? rawBuf : undefined,
      });

      let webRes;
      if (urlObj.pathname === "/api/v1/health" && method === "GET") {
        webRes = await healthGet({ request: webReq, env });
      } else if (urlObj.pathname === "/api/creem-webhook" && method === "POST") {
        webRes = await creemWebhook({ request: webReq, env });
      } else if (urlObj.pathname === "/api/v1/license/claim" && method === "POST") {
        webRes = await licenseClaim({ request: webReq, env });
      } else if (urlObj.pathname === "/api/v1/witness/notarize" && method === "GET") {
        webRes = await witnessGet({ request: webReq, env });
      } else if (urlObj.pathname === "/api/v1/witness/notarize" && method === "POST") {
        webRes = await witnessPost({ request: webReq, env });
      } else if (urlObj.pathname === "/api/v1/killswitch/state" && method === "GET") {
        webRes = await ksGet({ request: webReq, env });
      } else if (urlObj.pathname === "/api/v1/killswitch/state" && method === "POST") {
        webRes = await ksPost({ request: webReq, env });
      } else {
        webRes = new Response(JSON.stringify({ ok: false, error: "Not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }

      const respHeaders = {};
      webRes.headers.forEach((value, key) => {
        respHeaders[key] = value;
      });
      const respBuf = Buffer.from(await webRes.arrayBuffer());
      res.writeHead(webRes.status, respHeaders);
      res.end(respBuf);
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: String(err) }));
    }
  });
}

test("Full cross-language E2E: real Python CLI vs live Cloudflare Pages Functions", async (t) => {
  const pythonBin = findPython();
  const capturedWirePayloads = [];
  const env = {
    WAITLIST_KV: new MemoryKV(),
    LICENSES_KV: new MemoryKV(),
    WITNESS_KV: new MemoryKV(),
    KILLSWITCH_KV: new MemoryKV(),
    CREEM_WEBHOOK_SECRET: "whsec_e2e_secret_001",
    WITNESS_SIGNING_SECRET: "witness_e2e_secret_002",
    OWNER_ADMIN_SECRET: "owner_e2e_admin_secret_003",
  };

  const server = createControlPlaneServer(env, capturedWirePayloads);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ih-e2e-"));

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // 1. health -> 200
  const healthRes = await runCli(pythonBin, ["--base-url", baseUrl, "health"]);
  assert.equal(healthRes.status, 0, healthRes.stderr || healthRes.stdout);
  assert.equal(healthRes.json?.ok, true);
  assert.equal(healthRes.json?.version, "1.3.0");
  assert.ok(
    healthRes.json?.endpoints?.includes("POST /api/v1/license/claim"),
    "health endpoints must advertise POST /api/v1/license/claim"
  );

  // 2. Unauthenticated witness-notarize -> HTTP 401 (server) + fail-closed CLI exits
  const unauthHttp = await fetch(`${baseUrl}/api/v1/witness/notarize`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      host_id: "e2e-host",
      agent_id: "claude-code",
      turn_id: "turn-unauth",
      event_sha256: "a".repeat(64),
    }),
  });
  assert.equal(unauthHttp.status, 401);

  const missingKeyCli = await runCli(pythonBin, [
    "--base-url",
    baseUrl,
    "witness-notarize",
    "--sha256",
    "a".repeat(64),
  ]);
  assert.equal(missingKeyCli.status, 2);

  const badKeyCli = await runCli(pythonBin, [
    "--base-url",
    baseUrl,
    "--license-key",
    "IH-BOGUS-INVALID-KEY",
    "witness-notarize",
    "--sha256",
    "a".repeat(64),
  ]);
  assert.equal(badKeyCli.status, 3);
  assert.equal(badKeyCli.json?.ok, false);

  // 3. Signed POST /api/creem-webhook (checkout.completed) -> 200
  const orderId = "ord_e2e_98765";
  const checkoutBody = JSON.stringify({
    eventType: "checkout.completed",
    object: {
      order_id: orderId,
      product_id: "prod_team_49",
      plan: "team-49",
      customer: { email: "Buyer.MixedCase@Example.COM" },
    },
  });
  const checkoutSig = await hmacSha256Hex(checkoutBody, env.CREEM_WEBHOOK_SECRET);
  const webhookResp = await fetch(`${baseUrl}/api/creem-webhook`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "creem-signature": checkoutSig,
    },
    body: checkoutBody,
  });
  assert.equal(webhookResp.status, 200);

  // 4. POST /api/v1/license/claim: wrong email -> 403; right order_id + email -> 200 & real IH-... key
  const wrongEmailClaim = await fetch(`${baseUrl}/api/v1/license/claim`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ order_id: orderId, email: "attacker@example.com" }),
  });
  assert.equal(wrongEmailClaim.status, 403);

  const rightClaim = await fetch(`${baseUrl}/api/v1/license/claim`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ order_id: orderId, email: "buyer.mixedcase@example.com" }),
  });
  assert.equal(rightClaim.status, 200);
  const claimData = await rightClaim.json();
  assert.equal(claimData.ok, true);
  assert.equal(claimData.status, "active");
  assert.equal(claimData.product_id, "prod_team_49");
  assert.equal(claimData.order_id, orderId);
  assert.match(claimData.license_key, /^IH-[0-9A-F]{4}(?:-[0-9A-F]{4}){7}$/);
  const licenseKey = claimData.license_key;

  // Verify CLI license-claim returns the exact same key
  const cliClaim = await runCli(pythonBin, [
    "--base-url",
    baseUrl,
    "license-claim",
    "--order-id",
    orderId,
    "--email",
    "BUYER.MIXEDCASE@EXAMPLE.COM",
  ]);
  assert.equal(cliClaim.status, 0, cliClaim.stderr || cliClaim.stdout);
  assert.equal(cliClaim.json?.license_key, licenseKey);

  // 5. witness-notarize --file <temp_secret_file> -> exit 0, seq=1, HMAC non-null, secret NEVER sent
  const secretMarker = "TOP_SECRET_PROPRIETARY_CODE_DO_NOT_UPLOAD_991122";
  const secretFile = path.join(tmpDir, "secret_payload.py");
  fs.writeFileSync(secretFile, `API_SECRET = "${secretMarker}"\n`, "utf-8");
  const expectedFileSha = crypto.createHash("sha256").update(fs.readFileSync(secretFile)).digest("hex");

  const w1 = await runCli(pythonBin, [
    "--base-url",
    baseUrl,
    "--license-key",
    licenseKey,
    "witness-notarize",
    "--host-id",
    "e2e-workstation-1",
    "--agent-id",
    "claude-code",
    "--turn-id",
    "turn-e2e-001",
    "--file",
    secretFile,
    "--tool-count",
    "3",
    "--tokens-total",
    "4200",
  ]);
  assert.equal(w1.status, 0, w1.stderr || w1.stdout);
  assert.equal(w1.json?.ok, true);
  assert.equal(w1.json?.receipt?.seq, 1);
  assert.equal(w1.json?.receipt?.event_sha256, expectedFileSha);
  assert.equal(w1.json?.receipt?.signature?.algorithm, "hmac-sha256");
  assert.ok(
    typeof w1.json?.receipt?.signature?.value === "string" && w1.json.receipt.signature.value.length === 64
  );
  assert.ok(capturedWirePayloads.length >= 1);
  for (const rawWire of capturedWirePayloads) {
    assert.ok(!rawWire.includes(secretMarker), "Secret file contents must NEVER be uploaded over the wire!");
  }

  // 6. Second witness-notarize -> seq=2, prev_receipt_sha256 equals receipt #1's receipt_sha256
  const w2 = await runCli(pythonBin, [
    "--base-url",
    baseUrl,
    "--license-key",
    licenseKey,
    "witness-notarize",
    "--host-id",
    "e2e-workstation-1",
    "--agent-id",
    "codex-cli",
    "--sha256",
    "b".repeat(64),
  ]);
  assert.equal(w2.status, 0, w2.stderr || w2.stdout);
  assert.equal(w2.json?.receipt?.seq, 2);
  assert.equal(w2.json?.receipt?.prev_receipt_sha256, w1.json.receipt.receipt_sha256);

  // 7. witness-list -> seq=2
  const wl = await runCli(pythonBin, [
    "--base-url",
    baseUrl,
    "--license-key",
    licenseKey,
    "witness-list",
    "--host-id",
    "e2e-workstation-1",
  ]);
  assert.equal(wl.status, 0, wl.stderr || wl.stdout);
  assert.equal(wl.json?.head?.seq, 2);
  assert.equal(wl.json?.head?.receipt_sha256, w2.json.receipt.receipt_sha256);

  // 8. killswitch-panic, killswitch-off --target claude, killswitch-scope-off --target deploy, killswitch-get
  const kp = await runCli(pythonBin, [
    "--base-url",
    baseUrl,
    "--license-key",
    licenseKey,
    "killswitch-panic",
    "--reason",
    "runaway e2e loop",
    "--actor",
    "e2e-watcher",
  ]);
  assert.equal(kp.status, 0, kp.stderr || kp.stdout);
  assert.equal(kp.json?.state?.master_panic, true);

  const ko = await runCli(pythonBin, [
    "--base-url",
    baseUrl,
    "--license-key",
    licenseKey,
    "killswitch-off",
    "--target",
    "claude",
    "--reason",
    "vendor pause",
  ]);
  assert.equal(ko.status, 0, ko.stderr || ko.stdout);
  assert.deepEqual(ko.json?.state?.disabled_vendors, ["claude"]);

  const kso = await runCli(pythonBin, [
    "--base-url",
    baseUrl,
    "--license-key",
    licenseKey,
    "killswitch-scope-off",
    "--target",
    "deploy",
    "--reason",
    "freeze deploys",
  ]);
  assert.equal(kso.status, 0, kso.stderr || kso.stdout);
  assert.deepEqual(kso.json?.state?.disabled_scopes, ["deploy"]);

  const kg = await runCli(pythonBin, [
    "--base-url",
    baseUrl,
    "--license-key",
    licenseKey,
    "killswitch-get",
  ]);
  assert.equal(kg.status, 0, kg.stderr || kg.stdout);
  assert.equal(kg.json?.state?.master_panic, true);
  assert.deepEqual(kg.json?.state?.disabled_vendors, ["claude"]);
  assert.deepEqual(kg.json?.state?.disabled_scopes, ["deploy"]);

  // 9. killswitch-resume WITHOUT admin token -> exit 2 refused; WITH wrong token -> exit 3 (403); WITH valid -> exit 0
  const resumeNoToken = await runCli(pythonBin, [
    "--base-url",
    baseUrl,
    "--license-key",
    licenseKey,
    "killswitch-resume",
  ]);
  assert.equal(resumeNoToken.status, 2);

  const resumeWrongToken = await runCli(pythonBin, [
    "--base-url",
    baseUrl,
    "--license-key",
    licenseKey,
    "--admin-token",
    "wrong_admin_secret",
    "killswitch-resume",
  ]);
  assert.equal(resumeWrongToken.status, 3);
  assert.equal(resumeWrongToken.json?.ok, false);

  const resumeValid = await runCli(pythonBin, [
    "--base-url",
    baseUrl,
    "--license-key",
    licenseKey,
    "--admin-token",
    env.OWNER_ADMIN_SECRET,
    "killswitch-resume",
    "--reason",
    "incident resolved",
  ]);
  assert.equal(resumeValid.status, 0, resumeValid.stderr || resumeValid.stdout);
  assert.equal(resumeValid.json?.state?.master_panic, false);

  // Also verify killswitch-on and killswitch-scope-on restore cleanly with valid admin token
  const kon = await runCli(pythonBin, [
    "--base-url",
    baseUrl,
    "--license-key",
    licenseKey,
    "--admin-token",
    env.OWNER_ADMIN_SECRET,
    "killswitch-on",
    "--target",
    "claude",
  ]);
  assert.equal(kon.status, 0, kon.stderr || kon.stdout);
  assert.deepEqual(kon.json?.state?.disabled_vendors, []);

  const kson = await runCli(pythonBin, [
    "--base-url",
    baseUrl,
    "--license-key",
    licenseKey,
    "--admin-token",
    env.OWNER_ADMIN_SECRET,
    "killswitch-scope-on",
    "--target",
    "deploy",
  ]);
  assert.equal(kson.status, 0, kson.stderr || kson.stdout);
  assert.deepEqual(kson.json?.state?.disabled_scopes, []);

  // 10. Signed POST /api/creem-webhook (refund.created) -> revokes license -> subsequent witness-notarize returns 403
  const refundBody = JSON.stringify({
    eventType: "refund.created",
    object: { order_id: orderId },
  });
  const refundSig = await hmacSha256Hex(refundBody, env.CREEM_WEBHOOK_SECRET);
  const refundResp = await fetch(`${baseUrl}/api/creem-webhook`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "creem-signature": refundSig,
    },
    body: refundBody,
  });
  assert.equal(refundResp.status, 200);

  const postRefundWitness = await runCli(pythonBin, [
    "--base-url",
    baseUrl,
    "--license-key",
    licenseKey,
    "witness-notarize",
    "--sha256",
    "c".repeat(64),
  ]);
  assert.equal(postRefundWitness.status, 3);
  assert.equal(postRefundWitness.json?.ok, false);
  assert.match(String(postRefundWitness.json?.error || ""), /not active/i);

  // Revoked license cannot be claimed either (403)
  const postRefundClaim = await fetch(`${baseUrl}/api/v1/license/claim`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ order_id: orderId, email: "buyer.mixedcase@example.com" }),
  });
  assert.equal(postRefundClaim.status, 403);
});
