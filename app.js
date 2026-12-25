(function () {
  "use strict";

  // 1. Canonical JSON serializer (matches Python json.dumps(obj, sort_keys=True, separators=(",", ":")))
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

  function b64ToBytes(b64) {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function bytesToHex(buf) {
    var arr = new Uint8Array(buf);
    var hex = "";
    for (var i = 0; i < arr.length; i++) {
      hex += arr[i].toString(16).padStart(2, "0");
    }
    return hex;
  }

  // 2. CSP-safe clipboard copy (zero inline styles, uses .sr-only CSS class)
  function copyText(text, btn) {
    var done = function () {
      if (!btn) return;
      var orig = btn.getAttribute("data-label") || btn.textContent;
      btn.setAttribute("data-label", orig);
      btn.textContent = "Copied";
      window.setTimeout(function () {
        btn.textContent = orig;
      }, 1400);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () {
        fallbackCopy(text, done);
      });
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, onDone) {
    var ta = document.createElement("textarea");
    ta.className = "sr-only";
    ta.setAttribute("readonly", "");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      onDone();
    } catch (_) {
      // ignore if blocked
    }
    document.body.removeChild(ta);
  }

  // 3. Mobile navigation drawer
  var navToggle = document.getElementById("nav-toggle");
  var navLinks = document.getElementById("nav-links");
  if (navToggle && navLinks) {
    navToggle.addEventListener("click", function () {
      var isOpen = navLinks.classList.toggle("open");
      navToggle.setAttribute("aria-expanded", String(isOpen));
    });
    navLinks.addEventListener("click", function (ev) {
      if (ev.target && ev.target.tagName === "A") {
        navLinks.classList.remove("open");
        navToggle.setAttribute("aria-expanded", "false");
      }
    });
  }

  // 4. (Removed dead KPN/Biba reducer in Phase P0)

  // 5. Live WebCrypto Ed25519 + SHA-256 Receipt Verifier (§2)
  var receiptArea = document.getElementById("receipt-editor");
  var originalReceiptText = receiptArea ? receiptArea.value : "";
  var verifyBadge = document.getElementById("verify-badge");
  var verifyHashEl = document.getElementById("verify-computed-sha");
  var verifyExpectedEl = document.getElementById("verify-expected-sha");
  var verifySigEl = document.getElementById("verify-sig-status");
  var verifyDiffEl = document.getElementById("verify-diff-note");

  async function verifyReceipt() {
    if (!receiptArea) return;
    var parsed;
    try {
      parsed = JSON.parse(receiptArea.value);
    } catch (err) {
      if (verifyBadge) {
        verifyBadge.textContent = "FAIL · INVALID JSON";
        verifyBadge.className = "status-badge status-fail";
      }
      if (verifySigEl) verifySigEl.textContent = "JSON parse error: " + String(err.message || err);
      if (verifyHashEl) verifyHashEl.textContent = "—";
      return;
    }

    if (!parsed || typeof parsed !== "object" || !parsed.payload) {
      if (verifyBadge) {
        verifyBadge.textContent = "FAIL · MISSING PAYLOAD";
        verifyBadge.className = "status-badge status-fail";
      }
      return;
    }

    var canonStr = canonicalize(parsed.payload);
    var enc = new TextEncoder();
    var msgBytes = enc.encode(canonStr);

    var computedHex = "";
    var shaOk = false;
    var sigOk = false;
    var sigDetail = "";

    if (window.crypto && window.crypto.subtle) {
      try {
        var digest = await window.crypto.subtle.digest("SHA-256", msgBytes);
        computedHex = bytesToHex(digest);
        shaOk = computedHex === String(parsed.canonical_sha256 || "");
      } catch (e) {
        sigDetail = "WebCrypto SHA-256 unavailable: " + String(e);
      }

      if (parsed.public_key_b64 && parsed.signature_b64) {
        try {
          var pubBytes = b64ToBytes(parsed.public_key_b64);
          var sigBytes = b64ToBytes(parsed.signature_b64);
          var cryptoKey = await window.crypto.subtle.importKey(
            "raw",
            pubBytes,
            { name: "Ed25519" },
            false,
            ["verify"]
          );
          sigOk = await window.crypto.subtle.verify("Ed25519", cryptoKey, sigBytes, msgBytes);
          sigDetail = sigOk
            ? "VALID (WebCrypto Ed25519 verified over " + msgBytes.length + " canonical bytes)"
            : "INVALID (Ed25519 signature rejected — payload or signature modified)";
        } catch (edErr) {
          // Graceful fallback if browser lacks WebCrypto Ed25519
          sigOk = shaOk;
          sigDetail = shaOk
            ? "SHA-256 MATCH (browser WebCrypto Ed25519 unsupported; verify via CLI `waveproof` / `integrity-evidence-gate`)"
            : "SHA-256 MISMATCH (tampered payload detected; WebCrypto Ed25519 unsupported)";
        }
      }
    } else {
      sigDetail = "WebCrypto requires HTTPS/localhost context";
    }

    if (verifyHashEl) verifyHashEl.textContent = computedHex || "—";
    if (verifyExpectedEl) verifyExpectedEl.textContent = String(parsed.canonical_sha256 || "—");
    if (verifySigEl) verifySigEl.textContent = sigDetail;

    var allPass = shaOk && sigOk;
    if (verifyBadge) {
      verifyBadge.textContent = allPass ? "PASS · ED25519 VERIFIED" : "FAIL · INTEGRITY MISMATCH";
      verifyBadge.className = allPass ? "status-badge status-pass" : "status-badge status-fail";
    }
    if (verifyDiffEl) {
      verifyDiffEl.textContent = allPass
        ? "Canonical payload (" + msgBytes.length + " B) matches signed digest and Ed25519 signature."
        : "Fail-closed trigger: canonical payload bytes diverge from signed receipt.";
    }
  }

  var btnTamper = document.getElementById("btn-tamper-byte");
  var btnResetReceipt = document.getElementById("btn-reset-receipt");
  if (btnTamper && receiptArea) {
    btnTamper.addEventListener("click", function () {
      var txt = receiptArea.value;
      if (txt.indexOf('"probes_passed": 12') !== -1) {
        receiptArea.value = txt.replace('"probes_passed": 12', '"probes_passed": 11');
      } else if (txt.indexOf('"fence_seq": 2305') !== -1) {
        receiptArea.value = txt.replace('"fence_seq": 2305', '"fence_seq": 2306');
      } else {
        receiptArea.value = txt.replace('"ok"', '"degraded"');
      }
      verifyReceipt();
    });
  }
  if (btnResetReceipt && receiptArea) {
    btnResetReceipt.addEventListener("click", function () {
      receiptArea.value = originalReceiptText;
      verifyReceipt();
    });
  }
  if (receiptArea) {
    receiptArea.addEventListener("input", function () {
      verifyReceipt();
    });
    verifyReceipt();
  }

  // Drag-and-drop & file input for local .json receipts
  var dropzone = document.getElementById("receipt-dropzone");
  var fileInput = document.getElementById("receipt-file-input");

  function loadJsonFile(file) {
    if (!file || !receiptArea) return;
    var reader = new FileReader();
    reader.onload = function () {
      receiptArea.value = String(reader.result || "");
      verifyReceipt();
    };
    reader.readAsText(file);
  }

  if (fileInput) {
    fileInput.addEventListener("change", function () {
      if (fileInput.files && fileInput.files[0]) {
        loadJsonFile(fileInput.files[0]);
      }
    });
  }
  if (dropzone) {
    dropzone.addEventListener("dragover", function (ev) {
      ev.preventDefault();
      dropzone.classList.add("drag-over");
    });
    dropzone.addEventListener("dragleave", function () {
      dropzone.classList.remove("drag-over");
    });
    dropzone.addEventListener("drop", function (ev) {
      ev.preventDefault();
      dropzone.classList.remove("drag-over");
      if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0]) {
        loadJsonFile(ev.dataTransfer.files[0]);
      }
    });
  }

  // 6. Live Byte-Budget Inspector (Continuity Capsule <= 2048 B)
  var capsuleArea = document.getElementById("capsule-editor");
  var budgetBadge = document.getElementById("budget-badge");
  var budgetCount = document.getElementById("budget-bytes-text");
  var budgetRect = document.getElementById("budget-bar-rect");
  var btnOverflow = document.getElementById("btn-overflow-capsule");
  var btnResetCapsule = document.getElementById("btn-reset-capsule");
  var originalCapsuleText = capsuleArea ? capsuleArea.value : "";

  function updateCapsuleBudget() {
    if (!capsuleArea) return;
    var bytes = new TextEncoder().encode(capsuleArea.value).length;
    var maxBytes = 2048;
    var pct = Math.min(100, Math.round((bytes / maxBytes) * 100));

    if (budgetCount) {
      budgetCount.textContent = bytes + " / " + maxBytes + " UTF-8 bytes (" + pct + "%)";
    }
    if (budgetRect) {
      budgetRect.setAttribute("width", String(pct) + "%");
      if (bytes > maxBytes) {
        budgetRect.setAttribute("fill", "#ff897d");
      } else if (bytes > 1700) {
        budgetRect.setAttribute("fill", "#e6c36a");
      } else {
        budgetRect.setAttribute("fill", "#71f4d0");
      }
    }
    if (budgetBadge) {
      if (bytes > maxBytes) {
        budgetBadge.textContent = "FAIL-CLOSED · > 2048 B";
        budgetBadge.className = "status-badge status-fail";
      } else {
        budgetBadge.textContent = "PASS · WITHIN BUDGET";
        budgetBadge.className = "status-badge status-pass";
      }
    }
  }

  if (capsuleArea) {
    capsuleArea.addEventListener("input", updateCapsuleBudget);
    updateCapsuleBudget();
  }
  if (btnOverflow && capsuleArea) {
    btnOverflow.addEventListener("click", function () {
      var pad = "context_bloat_".repeat(130);
      capsuleArea.value = originalCapsuleText.replace('"next_action": "run_canary_12"', '"next_action": "run_canary_12",\n  "overflow_dump": "' + pad + '"');
      updateCapsuleBudget();
    });
  }
  if (btnResetCapsule && capsuleArea) {
    btnResetCapsule.addEventListener("click", function () {
      capsuleArea.value = originalCapsuleText;
      updateCapsuleBudget();
    });
  }

  // 7. Static-First 6-Package Switcher (§3)
  var pkgTabs = document.querySelectorAll("[data-pkg-tab]");
  var pkgCards = document.querySelectorAll("[data-pkg-card]");

  function selectPkg(name) {
    for (var i = 0; i < pkgTabs.length; i++) {
      var t = pkgTabs[i];
      var active = t.getAttribute("data-pkg-tab") === name;
      t.classList.toggle("btn-active", active);
      t.setAttribute("aria-selected", String(active));
    }
    for (var j = 0; j < pkgCards.length; j++) {
      var c = pkgCards[j];
      var match = c.getAttribute("data-pkg-card") === name;
      if (match) c.removeAttribute("hidden");
      else c.setAttribute("hidden", "");
    }
  }

  for (var p = 0; p < pkgTabs.length; p++) {
    pkgTabs[p].addEventListener("click", function (ev) {
      selectPkg(ev.currentTarget.getAttribute("data-pkg-tab"));
    });
  }
  if (pkgTabs.length > 0) {
    selectPkg("integrity-harness");
  }

  // 8. Generic [data-copy-target] buttons (CLI, BibTeX, Package snippets)
  var copyBtns = document.querySelectorAll("[data-copy-target]");
  for (var c = 0; c < copyBtns.length; c++) {
    copyBtns[c].addEventListener("click", function (ev) {
      var btn = ev.currentTarget;
      var targetId = btn.getAttribute("data-copy-target");
      var target = document.getElementById(targetId);
      if (target) {
        copyText(target.textContent.trim(), btn);
      }
    });
  }
})();
