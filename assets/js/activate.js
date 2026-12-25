(function () {
      const IH_VERSION = "1.0.2";
      const IH_WHL_SHA256 = "27ed6debe4c3d36bd49745b700add6efba9ac1ba96c3d06e8cd703605fbc8a40";
      const IH_SDIST_SHA256 = "b2925dd7c807e6c7b6d92724b665520c6b86d4dd60de356464bf4fa4af1f3067";
      const IK_VERSION = "0.3.4";
      const IK_WHL_SHA256 = "ee3d2684a7ac52288455f376f021c0bec4284641879bcab350c354a89016afe8";
      const IK_SDIST_SHA256 = "5e677501ae020081a951f99e3eaad325867ac1423c522a0fda8615b899046b11";
      const CLOUD_CLI_URL =
        "https://raw.githubusercontent.com/BlackBadHope/integrity-landing/2460349b1eccbb3fe2db60b4ff83aa7464d6983c/clients/integrity_cloud_cli.py";
      const CLOUD_CLI_SHA256 = "391a6d279dfb35ffc7023a5887a5bc0160fd1d60ee5c1ddc75acb20230eccc7d";

      const form = document.getElementById("claim-form");
      const orderInput = document.getElementById("order-id");
      const emailInput = document.getElementById("checkout-email");
      const submitBtn = document.getElementById("claim-submit");
      const alertBox = document.getElementById("claim-alert");
      const resultPanel = document.getElementById("result-panel");
      const keyText = document.getElementById("license-key-text");
      const ownerWrap = document.getElementById("owner-token-wrap");
      const ownerClaimedNote = document.getElementById("owner-token-claimed-note");
      const ownerText = document.getElementById("owner-token-text");
      const copyOwnerBtn = document.getElementById("copy-owner-btn");
      const recoveryWrap = document.getElementById("recovery-codes-wrap");
      const recoveryList = document.getElementById("recovery-codes-text");
      const recoveryPendingNote = document.getElementById("recovery-codes-pending-note");
      const downloadEnvBtn = document.getElementById("download-env-btn");
      const downloadCodesBtn = document.getElementById("download-codes-btn");
      const saveAckCheck = document.getElementById("save-ack-checkbox");
      const dismissBtn = document.getElementById("dismiss-secrets-btn");
      const statusBadge = document.getElementById("license-status-badge");
      const metaOrder = document.getElementById("meta-order");
      const metaProduct = document.getElementById("meta-product");
      const copyKeyBtn = document.getElementById("copy-key-btn");
      const copyCmdBtn = document.getElementById("copy-cmd-btn");
      const quickstartCode = document.getElementById("quickstart-code");
      const tabBtns = document.querySelectorAll(".tab-btn");
      const recoverSection = document.getElementById("recover");
      const recoverExpiredPanel = document.getElementById("recover-expired-panel");
      const recoverClaimedPanel = document.getElementById("recover-claimed-panel");
      const recoverCodeForm = document.getElementById("recover-code-form");
      const recoverDisabledNote = document.getElementById("recover-disabled-note");
      const recoverAlert = document.getElementById("recover-alert");

      let claimedKey = "";
      let claimedOwnerToken = "";
      let claimedRecoveryCodes = [];
      let claimedOrderId = "";
      let activeShell = "bash";
      let hasSensitiveShown = false;
      const recoveryUiEnabled = Boolean(
        recoverSection && recoverSection.getAttribute("data-recovery-ui-enabled") === "true"
      );

      const baseUrl =
        window.location.protocol === "http:" || window.location.protocol === "https:"
          ? window.location.origin
          : "https://integrityharness.dev";

      // Support optional Creem redirect query params (?order_id=...&email=...&reason=...) and strip from URL bar immediately
      const params = new URLSearchParams(window.location.search);
      const initialReason = String(params.get("reason") || "").trim().toLowerCase();
      if (params.get("order_id")) orderInput.value = params.get("order_id").trim();
      if (params.get("email")) emailInput.value = params.get("email").trim();
      if (window.location.search && window.history && typeof history.replaceState === "function") {
        history.replaceState({}, "", location.pathname + location.hash);
      }

      function showAlert(kind, htmlMessage) {
        alertBox.className = "alert show " + (kind === "ok" ? "alert-ok" : "alert-err");
        alertBox.innerHTML = htmlMessage;
      }

      function clearAlert() {
        alertBox.className = "alert";
        alertBox.textContent = "";
      }

      function escapeHtml(str) {
        return String(str)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
      }

      function buildQuickStart(key, shell) {
        const safeKey = key || "IH-YOUR-LICENSE-KEY";
        if (shell === "pwsh") {
          return [
            "# 1. integrity-harness (Apache-2.0, Python >=3.11, zero-dep, hash-pinned)",
            '@"',
            `integrity-harness==${IH_VERSION} \\`,
            `    --hash=sha256:${IH_WHL_SHA256} \\`,
            `    --hash=sha256:${IH_SDIST_SHA256}`,
            '"@ | Set-Content -Encoding ascii requirements-ih.txt',
            "pip install --require-hashes -r requirements-ih.txt",
            "",
            "# 2. integrity-killswitch (MIT, Python >=3.10, zero-dep, PyPI-only, hash-pinned)",
            '@"',
            `integrity-killswitch==${IK_VERSION} \\`,
            `    --hash=sha256:${IK_WHL_SHA256} \\`,
            `    --hash=sha256:${IK_SDIST_SHA256}`,
            '"@ | Set-Content -Encoding ascii requirements-ik.txt',
            "pip install --require-hashes -r requirements-ik.txt",
            `$env:INTEGRITY_CLOUD_URL = "${baseUrl}"`,
            `$env:INTEGRITY_LICENSE_KEY = "${safeKey}"`,
            "agent-killswitch install-hooks --all",
            "agent-killswitch cloud-sync --json",
            "",
            "# 3. integrity_cloud_cli.py (1-file stdlib, immutable commit + SHA-256 verify)",
            `Invoke-WebRequest -Uri "${CLOUD_CLI_URL}" -OutFile "integrity_cloud_cli.py"`,
            `if ((Get-FileHash -Algorithm SHA256 integrity_cloud_cli.py).Hash.ToLower() -ne "${CLOUD_CLI_SHA256}") { throw "SHA-256 mismatch!" }`,
            `$env:INTEGRITY_BASE_URL = "${baseUrl}"`,
            "python integrity_cloud_cli.py heartbeat --agents claude,codex,antigravity",
            "python integrity_cloud_cli.py witness-notarize --agent-id codex-cli --file .\\deploy.yaml",
          ].join("\n");
        }
        return [
          "# 1. integrity-harness (Apache-2.0, Python >=3.11, zero-dep, hash-pinned)",
          "cat <<'EOF' > requirements-ih.txt",
          `integrity-harness==${IH_VERSION} \\`,
          `    --hash=sha256:${IH_WHL_SHA256} \\`,
          `    --hash=sha256:${IH_SDIST_SHA256}`,
          "EOF",
          "pip install --require-hashes -r requirements-ih.txt",
          "",
          "# 2. integrity-killswitch (MIT, Python >=3.10, zero-dep, PyPI-only, hash-pinned)",
          "cat <<'EOF' > requirements-ik.txt",
          `integrity-killswitch==${IK_VERSION} \\`,
          `    --hash=sha256:${IK_WHL_SHA256} \\`,
          `    --hash=sha256:${IK_SDIST_SHA256}`,
          "EOF",
          "pip install --require-hashes -r requirements-ik.txt",
          `export INTEGRITY_CLOUD_URL="${baseUrl}"`,
          `export INTEGRITY_LICENSE_KEY="${safeKey}"`,
          "agent-killswitch install-hooks --all",
          "agent-killswitch cloud-sync --json",
          "",
          "# 3. integrity_cloud_cli.py (1-file stdlib, immutable commit + SHA-256 verify)",
          `curl -fsSL "${CLOUD_CLI_URL}" -o integrity_cloud_cli.py`,
          `echo "${CLOUD_CLI_SHA256}  integrity_cloud_cli.py" | sha256sum -c -`,
          `export INTEGRITY_BASE_URL="${baseUrl}"`,
          "python3 integrity_cloud_cli.py heartbeat --agents claude,codex,antigravity",
          "python3 integrity_cloud_cli.py witness-notarize --agent-id claude-code --file ./deploy.yaml",
        ].join("\n");
      }

      function clearSensitiveState() {
        claimedKey = "";
        claimedOwnerToken = "";
        claimedRecoveryCodes = [];
        claimedOrderId = "";
        hasSensitiveShown = false;
        keyText.textContent = "";
        if (ownerText) ownerText.textContent = "";
        if (recoveryList) recoveryList.textContent = "";
        if (ownerWrap) ownerWrap.style.display = "none";
        if (recoveryWrap) recoveryWrap.style.display = "none";
        if (downloadCodesBtn) downloadCodesBtn.disabled = true;
        if (saveAckCheck) saveAckCheck.checked = false;
        if (dismissBtn) dismissBtn.disabled = true;
        resultPanel.classList.remove("show");
        renderQuickStart();
      }

      function triggerDownload(filename, content) {
        const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }

      function renderRecoveryBranch(reason) {
        if (!recoverSection) return;
        const isClaimed = reason === "claimed";
        if (recoverExpiredPanel) recoverExpiredPanel.style.display = isClaimed ? "none" : "block";
        if (recoverClaimedPanel) recoverClaimedPanel.style.display = isClaimed ? "block" : "none";
        if (recoverCodeForm && recoverDisabledNote) {
          recoverCodeForm.style.display = recoveryUiEnabled ? "block" : "none";
          recoverDisabledNote.style.display = recoveryUiEnabled ? "none" : "block";
        }
      }

      function renderQuickStart() {
        quickstartCode.textContent = buildQuickStart(claimedKey, activeShell);
      }

      tabBtns.forEach((btn) => {
        btn.addEventListener("click", () => {
          activeShell = btn.dataset.shell || "bash";
          tabBtns.forEach((b) => {
            const isActive = b === btn;
            b.classList.toggle("active", isActive);
            b.setAttribute("aria-selected", String(isActive));
          });
          renderQuickStart();
        });
      });

      async function copyText(text, btn, defaultLabel) {
        try {
          await navigator.clipboard.writeText(text);
          btn.textContent = "Copied!";
          setTimeout(() => {
            btn.textContent = defaultLabel;
          }, 1800);
        } catch {
          btn.textContent = "Select & Copy";
        }
      }

      renderQuickStart();
      renderRecoveryBranch(initialReason);

      if (copyKeyBtn) copyKeyBtn.addEventListener("click", () => copyText(claimedKey, copyKeyBtn, "Copy License Key"));
      if (copyOwnerBtn) copyOwnerBtn.addEventListener("click", () => copyText(claimedOwnerToken, copyOwnerBtn, "Copy Owner Token"));
      if (downloadEnvBtn) {
        downloadEnvBtn.addEventListener("click", () => {
          if (!claimedKey) return;
          const lines = [
            "# Integrity Harness Cloud Control Plane credentials (keep private)",
            `INTEGRITY_CLOUD_URL=${baseUrl}`,
            `INTEGRITY_BASE_URL=${baseUrl}`,
            `INTEGRITY_LICENSE_KEY=${claimedKey}`,
          ];
          if (claimedOwnerToken) lines.push(`INTEGRITY_OWNER_TOKEN=${claimedOwnerToken}`);
          triggerDownload("integrity-harness.env", lines.join("\n") + "\n");
        });
      }
      if (downloadCodesBtn) {
        downloadCodesBtn.addEventListener("click", () => {
          if (!claimedRecoveryCodes.length) return;
          const lines = [
            "# Integrity Harness — One-Time Recovery Codes (3 single-use codes)",
            `# Order: ${claimedOrderId || "unknown"}`,
            "",
            ...claimedRecoveryCodes,
            "",
          ];
          triggerDownload("integrity-recovery-codes.txt", lines.join("\n"));
        });
      }
      if (saveAckCheck && dismissBtn) {
        saveAckCheck.addEventListener("change", () => {
          dismissBtn.disabled = !saveAckCheck.checked;
        });
        dismissBtn.addEventListener("click", () => {
          if (!saveAckCheck.checked) return;
          clearSensitiveState();
          showAlert("ok", "On-screen credentials cleared from page memory.");
        });
      }
      window.addEventListener("beforeunload", (e) => {
        if (hasSensitiveShown && saveAckCheck && !saveAckCheck.checked) {
          e.preventDefault();
          e.returnValue = "";
        }
      });
      window.addEventListener("pagehide", clearSensitiveState);
      if (recoverCodeForm) {
        recoverCodeForm.addEventListener("submit", (e) => {
          e.preventDefault();
          if (!recoveryUiEnabled && recoverAlert) {
            recoverAlert.className = "alert show alert-err";
            recoverAlert.innerHTML =
              'Self-serve 3-code recovery activates with Platform 2.0. Email <a href="mailto:support@integrityharness.dev">support@integrityharness.dev</a> (&le;24h SLA).';
          }
        });
      }
      if (copyCmdBtn) {
        copyCmdBtn.addEventListener("click", () =>
          copyText(quickstartCode.textContent || "", copyCmdBtn, "Copy Commands")
        );
      }

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        clearAlert();
        clearSensitiveState();

        const orderId = orderInput.value.trim();
        const email = emailInput.value.trim().toLowerCase();

        if (!orderId || !email) {
          showAlert("err", "Please enter both your Creem Order ID and checkout email.");
          return;
        }

        submitBtn.disabled = true;
        submitBtn.textContent = "Verifying receipt...";

        try {
          const res = await fetch("/api/v1/license/claim", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            body: JSON.stringify({ order_id: orderId, email }),
          });
          const data = await res.json().catch(() => ({}));

          if (res.ok && data.ok && data.license_key) {
            claimedKey = String(data.license_key);
            claimedOwnerToken = data.owner_token ? String(data.owner_token) : "";
            claimedRecoveryCodes = Array.isArray(data.recovery_codes)
              ? data.recovery_codes.map((c) => String(c)).filter(Boolean)
              : [];
            claimedOrderId = String(data.order_id || orderId);
            hasSensitiveShown = true;
            keyText.textContent = claimedKey;
            if (claimedOwnerToken) {
              ownerText.textContent = claimedOwnerToken;
              ownerWrap.style.display = "block";
              ownerClaimedNote.style.display = "none";
            } else {
              ownerWrap.style.display = "none";
              ownerClaimedNote.style.display = data.owner_token_already_claimed ? "block" : "none";
            }
            if (recoveryWrap && recoveryList && recoveryPendingNote && downloadCodesBtn) {
              if (claimedRecoveryCodes.length > 0) {
                recoveryList.textContent = claimedRecoveryCodes.join("\n");
                recoveryWrap.style.display = "block";
                recoveryPendingNote.style.display = "none";
                downloadCodesBtn.disabled = false;
              } else {
                recoveryWrap.style.display = "none";
                recoveryPendingNote.style.display = "block";
                downloadCodesBtn.disabled = true;
              }
            }
            statusBadge.textContent = "STATUS: " + String(data.status || "active").toUpperCase();
            metaOrder.textContent = claimedOrderId;
            metaProduct.textContent = String(data.plan || data.product_id || "Cloud Control Plane");
            renderQuickStart();
            resultPanel.classList.add("show");
            showAlert("ok", 'License verified. Download your one-time <code>.env</code> below (and recovery codes when issued), check the save acknowledgment, then follow <a href="#quickstart">Quick Start</a>.');
          } else if (res.status === 410) {
            renderRecoveryBranch("expired");
            showAlert("err", 'Claim envelope expired (410 Gone). Use <a href="#recover">Receipt / Email Re-issue (&le;24h SLA)</a> below.');
            if (recoverSection) recoverSection.scrollIntoView({ behavior: "smooth" });
          } else if (res.status === 409) {
            renderRecoveryBranch("claimed");
            showAlert("err", 'One-time owner credentials were already claimed (409 Conflict). Use <a href="#recover">Recovery below</a>.');
            if (recoverSection) recoverSection.scrollIntoView({ behavior: "smooth" });
          } else {
            const msg = escapeHtml(data.error || "Unable to verify order and email.");
            showAlert(
              "err",
              msg +
                ' Check your Creem receipt or contact <a href="mailto:support@integrityharness.dev">support@integrityharness.dev</a> (&le;24h SLA) with your Order ID.'
            );
          }
        } catch {
          showAlert(
            "err",
            'Network error contacting /api/v1/license/claim. Please retry or email <a href="mailto:support@integrityharness.dev">support@integrityharness.dev</a>.'
          );
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = "Retrieve License Key";
        }
      });
    })();
