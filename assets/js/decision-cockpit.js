/* Integrity Harness — Proof-First Executive Decision Cockpit JS
 * Zero backend, zero eval, zero external fetch, strict script-src 'self' CSP.
 * Uses native browser WebCrypto Ed25519 + SHA-256 with graceful fallback.
 */
(function () {
  "use strict";

  function canonicalize(value) {
    if (value === null || typeof value !== "object") {
      return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
      return "[" + value.map(canonicalize).join(",") + "]";
    }
    var keys = Object.keys(value).sort();
    var parts = [];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      parts.push(JSON.stringify(k) + ":" + canonicalize(value[k]));
    }
    return "{" + parts.join(",") + "}";
  }

  function bytesToHex(buf) {
    var bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    var out = "";
    for (var i = 0; i < bytes.length; i++) {
      out += bytes[i].toString(16).padStart(2, "0");
    }
    return out;
  }

  function hexToBytes(hex) {
    var clean = String(hex || "").trim();
    var out = new Uint8Array(Math.floor(clean.length / 2));
    for (var i = 0; i < out.length; i++) {
      out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }

  function bytesToB64(buf) {
    var bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    var bin = "";
    for (var i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return window.btoa(bin);
  }

  function b64ToBytes(b64) {
    var bin = window.atob(String(b64 || "").trim());
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function randomJti() {
    var arr = new Uint8Array(8);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(arr);
    } else {
      for (var i = 0; i < arr.length; i++) {
        arr[i] = Math.floor(Math.random() * 256);
      }
    }
    return "jti_" + bytesToHex(arr);
  }

  function initMobileNav() {
    var toggle = document.getElementById("nav-toggle");
    var nav = document.getElementById("nav-links");
    if (!toggle || !nav) return;

    function setOpen(open) {
      nav.classList.toggle("open", open);
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
    }

    toggle.addEventListener("click", function () {
      setOpen(!nav.classList.contains("open"));
    });

    var anchors = nav.querySelectorAll("a");
    for (var i = 0; i < anchors.length; i++) {
      anchors[i].addEventListener("click", function () {
        setOpen(false);
      });
    }

    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && nav.classList.contains("open")) {
        setOpen(false);
        toggle.focus();
      }
    });
  }

  function copyText(text, btn) {
    var orig = btn.textContent;
    function done(ok) {
      btn.textContent = ok ? "Copied!" : "Copy failed";
      window.setTimeout(function () {
        btn.textContent = orig;
      }, 1500);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        function () {
          done(true);
        },
        function () {
          done(false);
        }
      );
      return;
    }
    try {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(ta);
      done(ok);
    } catch (_e) {
      done(false);
    }
  }

  var state = {
    receipt: null,
    originalPayload: null,
    tampered: false,
    ed25519Supported: true,
    decisionCount: 0,
  };

  function buildDecisionPayload(mode) {
    state.decisionCount += 1;
    var actionMap = {
      approve: {
        decision: "APPROVE_APPLY",
        effect: "EXECUTE_ATOMIC_EDGE_SWAP",
        state_mutation_authorized: true,
      },
      dry_run: {
        decision: "DRY_RUN_RO",
        effect: "READ_ONLY_VERIFICATION_ONLY",
        state_mutation_authorized: false,
      },
      reject: {
        decision: "REJECT_PRESERVE",
        effect: "FAIL_CLOSED_REFUSAL_STATE_PRESERVED",
        state_mutation_authorized: false,
      },
    };
    var cfg = actionMap[mode] || actionMap.reject;

    return {
      schema: "go_receipt.v1",
      gate_id: "GO-2026-V241",
      jti: randomJti(),
      issued_at: new Date().toISOString(),
      fence_seq: 4108 + state.decisionCount,
      target_service: "checkout-worker",
      release: "v2.4.1",
      blast_radius: {
        edge_routes: 3,
        db_writes: 0,
      },
      rollback_plan: {
        strategy: "atomic_pointer_swap",
        target_release: "v2.4.0",
        max_seconds: 12,
      },
      readiness_score_pct: 94,
      prechecks: {
        ed25519_go_token: "PASS",
        sha256_artifact_digest_pinned: "PASS",
        biba_taint_level: "CLEAN",
        passed: 3,
        total: 3,
      },
      decision: cfg.decision,
      effect: cfg.effect,
      state_mutation_authorized: cfg.state_mutation_authorized,
    };
  }

  async function sha256Hex(bytes) {
    if (window.crypto && window.crypto.subtle) {
      var buf = await window.crypto.subtle.digest("SHA-256", bytes);
      return bytesToHex(buf);
    }
    return "unavailable-requires-secure-context";
  }

  async function signAndBuildReceipt(mode) {
    var payload = buildDecisionPayload(mode);
    var canonStr = canonicalize(payload);
    var msgBytes = new TextEncoder().encode(canonStr);
    var digestHex = await sha256Hex(msgBytes);

    var pubKeyHex = "";
    var sigB64 = "";
    var alg = "Ed25519";
    var engineNote = "Browser WebCrypto SubtleCrypto Ed25519 (ephemeral session key)";

    if (window.crypto && window.crypto.subtle) {
      try {
        var keyPair = await window.crypto.subtle.generateKey(
          { name: "Ed25519" },
          true,
          ["sign", "verify"]
        );
        var rawPub = await window.crypto.subtle.exportKey("raw", keyPair.publicKey);
        var sigBuf = await window.crypto.subtle.sign("Ed25519", keyPair.privateKey, msgBytes);
        pubKeyHex = bytesToHex(rawPub);
        sigB64 = bytesToB64(sigBuf);
        state.ed25519Supported = true;
      } catch (_edErr) {
        state.ed25519Supported = false;
        alg = "SHA-256-FALLBACK";
        pubKeyHex = "ed25519-unsupported-in-this-browser";
        sigB64 = "";
        engineNote =
          "Browser lacks WebCrypto Ed25519; running SHA-256 canonical digest integrity fallback (use Chromium 137+ / Firefox 129+ / Safari 17+ for native Ed25519).";
      }
    } else {
      state.ed25519Supported = false;
      alg = "SECURE-CONTEXT-REQUIRED";
      pubKeyHex = "requires-https-or-localhost";
      sigB64 = "";
      engineNote = "WebCrypto requires HTTPS or localhost context.";
    }

    var receipt = {
      payload: payload,
      canonical_sha256: digestHex,
      alg: alg,
      public_key_hex: pubKeyHex,
      signature_b64: sigB64,
    };

    state.receipt = receipt;
    state.originalPayload = JSON.parse(JSON.stringify(payload));
    state.tampered = false;

    await verifyAndRender(engineNote);
  }

  async function verifyAndRender(customEngineNote) {
    var gatePill = document.getElementById("gate-status-pill");
    var gatePillText = document.getElementById("gate-status-text");
    var receiptPill = document.getElementById("receipt-status-pill");
    var receiptPillText = document.getElementById("receipt-status-text");
    var actionEl = document.getElementById("kv-decision-action");
    var shaEl = document.getElementById("kv-canonical-sha");
    var pubEl = document.getElementById("kv-pubkey-hex");
    var engineEl = document.getElementById("kv-verify-engine");
    var noteEl = document.getElementById("verify-result-note");
    var preEl = document.getElementById("receipt-json-output");
    var tamperBtn = document.getElementById("btn-tamper-byte");
    var resetBtn = document.getElementById("btn-restore-receipt");
    var copyBtn = document.getElementById("btn-copy-receipt");

    if (!state.receipt) return;

    var canonStr = canonicalize(state.receipt.payload);
    var msgBytes = new TextEncoder().encode(canonStr);
    var computedSha = await sha256Hex(msgBytes);
    var shaMatch = computedSha === state.receipt.canonical_sha256;

    var sigValid = false;
    var engineStatus = customEngineNote || "WebCrypto SubtleCrypto Ed25519";

    if (
      state.ed25519Supported &&
      state.receipt.alg === "Ed25519" &&
      state.receipt.public_key_hex &&
      state.receipt.signature_b64 &&
      window.crypto &&
      window.crypto.subtle
    ) {
      try {
        var pubBytes = hexToBytes(state.receipt.public_key_hex);
        var sigBytes = b64ToBytes(state.receipt.signature_b64);
        var importedPub = await window.crypto.subtle.importKey(
          "raw",
          pubBytes,
          { name: "Ed25519" },
          false,
          ["verify"]
        );
        sigValid = await window.crypto.subtle.verify("Ed25519", importedPub, sigBytes, msgBytes);
        engineStatus = sigValid
          ? "WebCrypto Ed25519 verified over " + msgBytes.length + " canonical bytes"
          : "WebCrypto Ed25519 REJECTED signature over " + msgBytes.length + " canonical bytes";
      } catch (_verifyErr) {
        sigValid = false;
        engineStatus = "WebCrypto Ed25519 verification error (fail-closed)";
      }
    } else {
      sigValid = shaMatch;
      engineStatus = shaMatch
        ? "SHA-256 fallback digest match (Ed25519 unavailable in this browser)"
        : "SHA-256 fallback digest MISMATCH (tamper detected, fail-closed)";
    }

    var verified = shaMatch && sigValid;
    var decision = state.receipt.payload.decision;

    if (verified) {
      if (decision === "APPROVE_APPLY") {
        gatePill.setAttribute("data-state", "pass");
        gatePillText.textContent = "GO SIGNED · VERIFIED";
        receiptPill.setAttribute("data-state", "pass");
        receiptPillText.textContent = state.ed25519Supported
          ? "PASS · ED25519 VERIFIED"
          : "PASS · SHA-256 VERIFIED";
        noteEl.setAttribute("data-tone", "pass");
        noteEl.textContent =
          "Canonical go_receipt.v1 payload verified against ephemeral Ed25519 public key. Single-use JTI bound to Release v2.4.1.";
      } else if (decision === "DRY_RUN_RO") {
        gatePill.setAttribute("data-state", "warn");
        gatePillText.textContent = "DRY-RUN (RO) · NO MUTATION";
        receiptPill.setAttribute("data-state", "pass");
        receiptPillText.textContent = state.ed25519Supported
          ? "PASS · ED25519 VERIFIED (DRY-RUN RO)"
          : "PASS · SHA-256 VERIFIED (DRY-RUN RO)";
        noteEl.setAttribute("data-tone", "warn");
        noteEl.textContent =
          "Immutable read-only dry-run receipt signed and verified. Zero production state mutations authorized.";
      } else {
        gatePill.setAttribute("data-state", "fail");
        gatePillText.textContent = "REJECTED · STATE PRESERVED";
        receiptPill.setAttribute("data-state", "pass");
        receiptPillText.textContent = state.ed25519Supported
          ? "PASS · ED25519 VERIFIED (REFUSAL)"
          : "PASS · SHA-256 VERIFIED (REFUSAL)";
        noteEl.setAttribute("data-tone", "warn");
        noteEl.textContent =
          "Immutable fail-closed refusal receipt signed and verified. Release v2.4.1 blocked; live state preserved.";
      }
    } else {
      gatePill.setAttribute("data-state", "fail");
      gatePillText.textContent = "FAIL-CLOSED · TAMPER DETECTED";
      receiptPill.setAttribute("data-state", "fail");
      receiptPillText.textContent = "FAIL · SIGNATURE MISMATCH (FAIL-CLOSED)";
      noteEl.setAttribute("data-tone", "fail");
      noteEl.textContent =
        "1-byte payload mutation detected (release modified after signing). Ed25519 verification failed closed — execution blocked.";
    }

    actionEl.textContent =
      decision + " (" + state.receipt.payload.effect + ")";
    shaEl.textContent = computedSha;
    shaEl.className = verified ? "crypto-v crypto-v-accent" : "crypto-v crypto-v-fault";
    pubEl.textContent = state.receipt.public_key_hex;
    engineEl.textContent = engineStatus;
    engineEl.className = verified ? "crypto-v crypto-v-pass" : "crypto-v crypto-v-fault";

    preEl.textContent = JSON.stringify(state.receipt, null, 2);

    tamperBtn.disabled = false;
    resetBtn.disabled = !state.tampered;
    copyBtn.disabled = false;
  }

  async function tamperOneByte() {
    if (!state.receipt || !state.receipt.payload) return;
    var cur = String(state.receipt.payload.release || "v2.4.1");
    // Flip exactly 1 ASCII byte in the signed canonical payload
    state.receipt.payload.release = cur === "v2.4.1" ? "v2.4.9" : "v2.4.8";
    state.tampered = true;
    await verifyAndRender();
  }

  async function restoreOriginalPayload() {
    if (!state.receipt || !state.originalPayload) return;
    state.receipt.payload = JSON.parse(JSON.stringify(state.originalPayload));
    state.tampered = false;
    await verifyAndRender();
  }

  function initCockpit() {
    initMobileNav();

    var approveBtn = document.getElementById("btn-approve-sign");
    var dryRunBtn = document.getElementById("btn-dry-run");
    var rejectBtn = document.getElementById("btn-reject-preserve");
    var tamperBtn = document.getElementById("btn-tamper-byte");
    var restoreBtn = document.getElementById("btn-restore-receipt");
    var copyBtn = document.getElementById("btn-copy-receipt");
    var preEl = document.getElementById("receipt-json-output");

    if (approveBtn) {
      approveBtn.addEventListener("click", function () {
        signAndBuildReceipt("approve");
      });
    }
    if (dryRunBtn) {
      dryRunBtn.addEventListener("click", function () {
        signAndBuildReceipt("dry_run");
      });
    }
    if (rejectBtn) {
      rejectBtn.addEventListener("click", function () {
        signAndBuildReceipt("reject");
      });
    }
    if (tamperBtn) {
      tamperBtn.addEventListener("click", function () {
        tamperOneByte();
      });
    }
    if (restoreBtn) {
      restoreBtn.addEventListener("click", function () {
        restoreOriginalPayload();
      });
    }
    if (copyBtn && preEl) {
      copyBtn.addEventListener("click", function () {
        copyText(preEl.textContent || "", copyBtn);
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initCockpit);
  } else {
    initCockpit();
  }
})();
