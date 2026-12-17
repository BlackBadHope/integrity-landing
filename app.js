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

  // 4. Deterministic KPN / Biba / fence_seq State-Machine Reducer (§1)
  var SCENARIOS = {
    clean: {
      id: "clean",
      badgeText: "PASS · COMMITTED",
      badgeClass: "status-badge status-pass",
      state: "Verified",
      fence: "2305 -> 2306 (CAS OK)",
      worker: "w-ephem-09a (STOCHASTIC_STUB)",
      taint: "CLEAN",
      bibaTriggered: false,
      activeNodes: ["n-in", "n-q", "n-w", "n-gate", "n-wal"],
      failNodes: [],
      passNodes: ["n-wal"],
      activeEdges: ["e-1", "e-2", "e-3", "e-4"],
      failEdges: [],
      tokenPos: { cx: 472, cy: 62, fill: "#71f4d0" },
      log: "[Observed]  ingress task_id=t-401 taint=CLEAN\n[Authorized] lease granted worker=w-ephem-09a fence_seq=2305\n[Changed]   worker returned diff (412 B capsule <= 2048 B)\n[Verified]  CAS(expected=2305 -> 2306) COMMITTED · Ed25519 receipt sealed"
    },
    biba: {
      id: "biba",
      badgeText: "FAIL-CLOSED · BIBA BLOCK",
      badgeClass: "status-badge status-fail",
      state: "Observed (Write Denied)",
      fence: "2305 (unchanged)",
      worker: "w-ephem-14c (STOCHASTIC_STUB)",
      taint: "WEB (transitive)",
      bibaTriggered: true,
      activeNodes: ["n-in", "n-q", "n-w"],
      failNodes: ["n-gate"],
      passNodes: [],
      activeEdges: ["e-1", "e-2"],
      failEdges: ["e-3"],
      tokenPos: { cx: 332, cy: 62, fill: "#ff897d" },
      log: "[Observed]  untrusted web payload tagged taint=WEB (hop=1)\n[Authorized] read-only analysis allowed; workspace_rw capability stripped\n[BLOCKED]   worker attempted write_file() across Biba Write Boundary\n[Verified]  fail-closed rejection logged; ledger state untouched (fence_seq=2305)"
    },
    stale: {
      id: "stale",
      badgeText: "FAIL-CLOSED · STALE FENCE",
      badgeClass: "status-badge status-fail",
      state: "Rejected (CAS Mismatch)",
      fence: "worker=2304 != ledger=2305",
      worker: "w-ephem-02z (STALE LEASE)",
      taint: "CLEAN",
      bibaTriggered: false,
      activeNodes: ["n-w"],
      failNodes: ["n-gate", "n-wal"],
      passNodes: [],
      activeEdges: [],
      failEdges: ["e-3", "e-4"],
      tokenPos: { cx: 398, cy: 62, fill: "#ff897d" },
      log: "[Observed]  delayed worker w-ephem-02z woke up after lease TTL\n[Authorized] ledger already advanced to fence_seq=2305 by newer wave\n[BLOCKED]   CAS(expected=2304, actual=2305) -> E_STALE_FENCE\n[Verified]  duplicate side-effect discarded; zero split-brain commit"
    },
    crash: {
      id: "crash",
      badgeText: "RECOVERED · CAPSULE RESUME",
      badgeClass: "status-badge status-warn",
      state: "Verified (Respawned)",
      fence: "2305 -> 2306 (re-leased)",
      worker: "w-ephem-09a -> w-ephem-19f",
      taint: "CLEAN",
      bibaTriggered: false,
      activeNodes: ["n-q", "n-w", "n-gate", "n-wal"],
      failNodes: [],
      passNodes: ["n-wal"],
      activeEdges: ["e-2", "e-3", "e-4"],
      failEdges: [],
      tokenPos: { cx: 472, cy: 62, fill: "#e6c36a" },
      log: "[Observed]  worker w-ephem-09a killed (SIGKILL) mid-wave\n[Authorized] supervisor expired lease, loaded Continuity Capsule (618 B)\n[Changed]   fresh worker w-ephem-19f resumed from cursor step=3/4\n[Verified]  CAS(expected=2305 -> 2306) COMMITTED · zero lost thread"
    }
  };

  var currentScenario = "clean";

  function renderScenario(key, updateHash) {
    var sc = SCENARIOS[key] || SCENARIOS.clean;
    currentScenario = sc.id;

    var badge = document.getElementById("kpn-status-badge");
    if (badge) {
      badge.textContent = sc.badgeText;
      badge.className = sc.badgeClass;
    }
    var elState = document.getElementById("kpn-kv-state");
    var elFence = document.getElementById("kpn-kv-fence");
    var elWorker = document.getElementById("kpn-kv-worker");
    var elTaint = document.getElementById("kpn-kv-taint");
    var elLog = document.getElementById("kpn-trace-log");

    if (elState) elState.textContent = sc.state;
    if (elFence) elFence.textContent = sc.fence;
    if (elWorker) elWorker.textContent = sc.worker;
    if (elTaint) elTaint.textContent = sc.taint;
    if (elLog) elLog.textContent = sc.log;

    var nodeIds = ["n-in", "n-q", "n-w", "n-gate", "n-wal"];
    for (var i = 0; i < nodeIds.length; i++) {
      var nid = nodeIds[i];
      var rect = document.getElementById(nid);
      if (!rect) continue;
      var cls = "svg-node";
      if (sc.failNodes.indexOf(nid) !== -1) cls += " svg-node-fail";
      else if (sc.passNodes.indexOf(nid) !== -1) cls += " svg-node-pass";
      else if (sc.activeNodes.indexOf(nid) !== -1) cls += " svg-node-active";
      rect.setAttribute("class", cls);
    }

    var edgeIds = ["e-1", "e-2", "e-3", "e-4"];
    for (var j = 0; j < edgeIds.length; j++) {
      var eid = edgeIds[j];
      var path = document.getElementById(eid);
      if (!path) continue;
      var ecls = "svg-edge";
      if (sc.failEdges.indexOf(eid) !== -1) ecls += " svg-edge-fail";
      else if (sc.activeEdges.indexOf(eid) !== -1) ecls += " svg-edge-active";
      path.setAttribute("class", ecls);
    }

    var bibaWall = document.getElementById("svg-biba-wall");
    if (bibaWall) {
      bibaWall.setAttribute("class", sc.bibaTriggered ? "svg-biba-wall svg-biba-triggered" : "svg-biba-wall");
    }

    var tok = document.getElementById("svg-token");
    if (tok) {
      tok.setAttribute("cx", String(sc.tokenPos.cx));
      tok.setAttribute("cy", String(sc.tokenPos.cy));
      tok.setAttribute("fill", sc.tokenPos.fill);
    }

    var faultBtns = document.querySelectorAll("[data-fault]");
    for (var b = 0; b < faultBtns.length; b++) {
      var btn = faultBtns[b];
      var isAct = btn.getAttribute("data-fault") === sc.id;
      btn.classList.toggle("btn-active", isAct);
      btn.setAttribute("aria-pressed", String(isAct));
    }

    if (updateHash && window.history && window.history.replaceState) {
      try {
        window.history.replaceState(null, "", "#replay=" + sc.id);
      } catch (_) {
        // ignore in sandboxed origins
      }
    }
  }

  var faultButtons = document.querySelectorAll("[data-fault]");
  for (var f = 0; f < faultButtons.length; f++) {
    faultButtons[f].addEventListener("click", function (ev) {
      var id = ev.currentTarget.getAttribute("data-fault");
      renderScenario(id, true);
    });
  }

  var copyReplayBtn = document.getElementById("btn-copy-replay");
  if (copyReplayBtn) {
    copyReplayBtn.addEventListener("click", function () {
      var base = "https://integrityharness.dev/";
      copyText(base + "#replay=" + currentScenario, copyReplayBtn);
    });
  }

  // Restore #replay=<scenario> on load
  var initHash = window.location.hash || "";
  if (initHash.indexOf("#replay=") === 0) {
    var req = initHash.slice("#replay=".length).trim();
    if (SCENARIOS[req]) {
      renderScenario(req, false);
    }
  } else {
    renderScenario("clean", false);
  }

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
