(function () {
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
      const openDashBtn = document.getElementById("open-dashboard-btn");
      const statusBadge = document.getElementById("license-status-badge");
      const metaOrder = document.getElementById("meta-order");
      const metaProduct = document.getElementById("meta-product");
      const copyKeyBtn = document.getElementById("copy-key-btn");
      const copyCmdBtn = document.getElementById("copy-cmd-btn");
      const quickstartCode = document.getElementById("quickstart-code");
      const tabBtns = document.querySelectorAll(".tab-btn");

      let claimedKey = "";
      let claimedOwnerToken = "";
      let activeShell = "bash";

      const baseUrl =
        window.location.protocol === "http:" || window.location.protocol === "https:"
          ? window.location.origin
          : "https://integrityharness.dev";

      // Support optional Creem redirect query params (?order_id=...&email=...) and strip from URL bar immediately
      const params = new URLSearchParams(window.location.search);
      if (params.get("order_id")) orderInput.value = params.get("order_id").trim();
      if (params.get("email")) emailInput.value = params.get("email").trim();
      if (window.location.search && window.history && typeof history.replaceState === "function") {
        history.replaceState({}, "", location.pathname);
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
            "# 1. Install from PyPI & wire all AI coding agents to Big Red PANIC",
            "pipx install integrity-killswitch",
            `$env:INTEGRITY_CLOUD_URL = "${baseUrl}"`,
            `$env:INTEGRITY_LICENSE_KEY = "${safeKey}"`,
            "agent-killswitch install-hooks --all",
            "agent-killswitch cloud-sync --json",
            "",
            "# Optional: 1-file Witness & Heartbeat CLI (Python 3.10+ stdlib)",
            `# Invoke-WebRequest -Uri "${baseUrl}/clients/integrity_cloud_cli.py" -OutFile "integrity_cloud_cli.py"`,
            `# $env:INTEGRITY_BASE_URL = "${baseUrl}"`,
            "# python integrity_cloud_cli.py heartbeat --agents claude,codex,antigravity",
            "# python integrity_cloud_cli.py witness-notarize --agent-id codex-cli --file .\\deploy.yaml",
          ].join("\n");
        }
        return [
          "# 1. Install from PyPI & wire all AI coding agents to Big Red PANIC",
          "pipx install integrity-killswitch",
          `export INTEGRITY_CLOUD_URL="${baseUrl}"`,
          `export INTEGRITY_LICENSE_KEY="${safeKey}"`,
          "agent-killswitch install-hooks --all",
          "agent-killswitch cloud-sync --json",
          "",
          "# Optional: 1-file Witness & Heartbeat CLI (Python 3.10+ stdlib)",
          `# curl -fsSL -A "integrity-harness-cli/1.3" "${baseUrl}/clients/integrity_cloud_cli.py" -o integrity_cloud_cli.py`,
          `# export INTEGRITY_BASE_URL="${baseUrl}"`,
          "# python3 integrity_cloud_cli.py heartbeat --agents claude,codex,antigravity",
          "# python3 integrity_cloud_cli.py witness-notarize --agent-id claude-code --file ./deploy.yaml",
        ].join("\n");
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

      if (copyKeyBtn) copyKeyBtn.addEventListener("click", () => copyText(claimedKey, copyKeyBtn, "Copy License Key"));
      if (copyOwnerBtn) copyOwnerBtn.addEventListener("click", () => copyText(claimedOwnerToken, copyOwnerBtn, "Copy Owner Token"));
      if (openDashBtn) {
        openDashBtn.addEventListener("click", () => {
          if (claimedKey) sessionStorage.setItem("ih_lic", claimedKey);
          if (claimedOwnerToken) sessionStorage.setItem("ih_own", claimedOwnerToken);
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
        resultPanel.classList.remove("show");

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
            keyText.textContent = claimedKey;
            if (claimedOwnerToken) {
              ownerText.textContent = claimedOwnerToken;
              ownerWrap.style.display = "block";
              ownerClaimedNote.style.display = "none";
            } else {
              ownerWrap.style.display = "none";
              ownerClaimedNote.style.display = data.owner_token_already_claimed ? "block" : "none";
            }
            statusBadge.textContent = "STATUS: " + String(data.status || "active").toUpperCase();
            metaOrder.textContent = String(data.order_id || orderId);
            metaProduct.textContent = String(data.plan || data.product_id || "Cloud Control Plane");
            renderQuickStart();
            resultPanel.classList.add("show");
            showAlert("ok", "License verified and ready. Click 'Open Cloud Fleet Dashboard' below or copy your keys into your vault.");
          } else {
            const msg = escapeHtml(data.error || "Unable to verify order and email.");
            showAlert(
              "err",
              msg +
                ' Check your Creem receipt or contact <a href="mailto:support@integrityharness.dev">support@integrityharness.dev</a> with your Order ID.'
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
