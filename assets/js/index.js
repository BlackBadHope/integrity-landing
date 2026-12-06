// =========================================================================
  // OWNER LAUNCH CONFIG — Creem.io approved for live Pro ($19/mo) & Team ($49/mo).
  // Flip CREEM_LIVE_ENABLED = false at any time to fall back to the Early-Access modal.
  // =========================================================================
  const CREEM_LIVE_ENABLED = true;
  const CONFIG = {
    CREEM_PRO_URL: "https://www.creem.io/product/prod_5bmtq9jfGJRYYdafSPO0N3",
    CREEM_TEAM_URL: "https://www.creem.io/product/prod_4Wxomxb6RNjMzwblxKPkNe",
    CREEM_ORG_URL: "https://www.creem.io/product/prod_22iLsWuuHUdHmTNwYABzs5",
    AGENSI_URL: "https://www.agensi.io/r/BLACKHOPE",
  };

  if (!CREEM_LIVE_ENABLED) {
    const wlTitle = document.getElementById("waitlist-title");
    const wlDesc = document.getElementById("waitlist-desc");
    if (wlTitle) wlTitle.textContent = "Join the Pro/Team Launch List or Request a Pilot";
    if (wlDesc) {
      wlDesc.textContent = "Monthly billing launching shortly — grab instant lifetime packs on Agensi or join the Pro/Team launch list below.";
    }
  }

  // 1. Interactive Terminal Demos
  const DEMOS = {
    killswitch: {
      title: "agent-killswitch · OS process-tree enforcement",
      html: `<span class="t-dim"># Scenario: Claude Code hits a tripped killswitch and tries to re-enable itself</span>
<span class="t-cmd">$ agent-killswitch resume --reason "need to finish deploy"</span>

<span class="t-dim">[ancestry] walking OS process tree (Win32 CreateToolhelp32Snapshot / /proc / ps)...</span>
<span class="t-key">  pid 18422</span> python.exe  <span class="t-dim">&lt;- current process</span>
<span class="t-key">  pid 18104</span> bash.exe    <span class="t-dim">&lt;- msys bridge resolved</span>
<span class="t-err">  pid 14092 claude.exe  &lt;- LLM ANCESTOR DETECTED</span>

<span class="t-err">REFUSED (exit 3): restoring access is owner-only (caller detected as 'claude')</span>
<span class="t-ok">[audit] appended local audit event #9412 -> killswitch.log (sha256:8f3c...a91e)</span>
<span class="t-dim"># Only an interactive owner shell or browser without an LLM ancestor can restore.</span>`
    },
    quota: {
      title: "evidence-gate · SHA-256 digest-bound PASS cache",
      html: `<span class="t-dim"># Scenario: Agent retries full test suite a 3rd time without editing source files</span>
<span class="t-cmd">$ evidence-gate run --kind targeted --suite-id unit --reason "verify" --artifact ./src --artifact ./tests -- pytest -q</span>

<span class="t-dim">[hash]   42 files -> artifact_digest=sha256:4d91a0f8c21b...</span>
<span class="t-dim">[lock]   acquired single-flight FileLease (O_CREAT|O_EXCL)</span>
<span class="t-ok">[cache]  EXACT PASS HIT from 14m ago (record_id=7a2e..., 63 tests passed)</span>

<span class="t-ok">evidence decision=SKIP_CACHED_PASS status=pass executed=0 cached=1 duration=0.00s</span>
<span class="t-key">quota_saved: ~18,400 tokens · 19.7s compute skipped</span>
<span class="t-dim"># Edit any single byte in ./src and the digest changes -> tests run automatically.</span>`
    },
    witness: {
      title: "integrity_cloud_cli.py · Local Data Plane -> Cloud Witness",
      html: `<span class="t-dim"># Scenario: Notarize a verified release artifact hash without uploading source code</span>
<span class="t-cmd">$ python3 integrity_cloud_cli.py witness-notarize --host-id prod-ops-01 --agent-id claude-code --file ./deploy.yaml</span>

<span class="t-key">[local]  sha256 computed locally · source_code_uploaded: 0 bytes (&le;16 KB metadata)</span>
<span class="t-key">[relay]  HTTPS Bearer + HMAC-SHA256 -&gt; integrityharness.dev/api/v1/witness/notarize</span>
<span class="t-ok">[cloud]  pin-chain notarized: seq=#42 receipt_sha256=767e...4197 (hmac-sha256 signed)</span>

<span class="t-ok">STATUS: NOTARIZED · COVERAGE_DEBT=0 · DASHBOARD_FEED=UPDATED</span>
<span class="t-dim"># Even if a rogue script wipes local logs, Cloud Witness preserves the signed chain off-host.</span>`
    }
  };

  const termOut = document.getElementById("term-output");
  const termTitle = document.getElementById("term-title");
  function setDemo(key) {
    const d = DEMOS[key] || DEMOS.killswitch;
    termTitle.textContent = d.title;
    termOut.innerHTML = d.html;
    document.querySelectorAll(".term-tab").forEach((b) => {
      const isActive = b.dataset.demo === key;
      b.classList.toggle("active", isActive);
      b.setAttribute("aria-selected", isActive ? "true" : "false");
    });
  }
  document.querySelectorAll(".term-tab").forEach((b) => {
    b.addEventListener("click", () => setDemo(b.dataset.demo));
  });
  setDemo("killswitch");

  // 2. ROI Calculator
  const inDevs = document.getElementById("in-devs");
  const inSpend = document.getElementById("in-spend");
  function updateROI() {
    const devs = Number(inDevs.value);
    const spend = Number(inSpend.value);
    const total = devs * spend;
    const saved = Math.round(total * 0.30);

    document.getElementById("val-devs").textContent = `${devs} ${devs === 1 ? "dev" : "devs"}`;
    document.getElementById("val-spend").textContent = `$${spend} / mo`;
    document.getElementById("out-current").textContent = `$${total.toLocaleString()}/mo`;
    document.getElementById("out-saved").textContent = `$${saved.toLocaleString()}/mo`;

    const netEl = document.getElementById("out-net");
    if (devs > 15) {
      document.getElementById("out-net-label").textContent = "Estimated monthly quota waste recovered (Enterprise Pilot)";
      netEl.textContent = `+$${saved.toLocaleString()} / mo`;
      netEl.style.color = "var(--green)";
      document.getElementById("out-note").textContent =
        "16+ engineers? Book a 15-min Security Pilot for Custom / Design Partner Enterprise pricing (unlimited hosts).";
      return;
    }

    const planCost = devs <= 1 ? 0 : 49;
    const planLabel = devs <= 1 ? "Core ($0 MIT — or Integrity Pro $79 one-time)" : "Team Spend & Safety ($49/mo flat)";
    const net = saved - planCost;
    document.getElementById("out-net-label").textContent = `Net monthly savings after ${planLabel}`;
    netEl.textContent = `${net >= 0 ? "+" : "-"}$${Math.abs(net).toLocaleString()} / mo`;
    netEl.style.color = net >= 0 ? "var(--green)" : "var(--amber)";
    document.getElementById("out-note").textContent =
      devs <= 1
        ? "Solo developers start 100% free with MIT Core; Integrity Pro ($79 one-time) pays back in days."
        : "Compared against Team Spend & Safety ($49/mo flat waitlist — 5–15 seats, zero per-seat traps).";
  }
  inDevs.addEventListener("input", updateROI);
  inSpend.addEventListener("input", updateROI);
  updateROI();

  // Modal helpers
  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add("open");
    const firstInput = el.querySelector('input[type="email"]');
    if (firstInput) firstInput.focus();
  }
  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove("open");
  }
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) backdrop.classList.remove("open");
    });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      document.querySelectorAll(".modal-backdrop.open").forEach((m) => m.classList.remove("open"));
    }
  });

  // 3. Pricing Checkout / Early-Access Modal / Enterprise Pilot Routing
  document.querySelectorAll("[data-checkout]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tier = btn.dataset.checkout;
      const urlMap = {
        pro: CONFIG.CREEM_PRO_URL,
        team: CONFIG.CREEM_TEAM_URL,
        org: CONFIG.CREEM_ORG_URL,
      };
      if (CREEM_LIVE_ENABLED && urlMap[tier]) {
        window.open(urlMap[tier], "_blank", "noopener,noreferrer");
        return;
      }
      const planCode = tier === "pro" ? "pro-19" : "team-49";
      const planTitle = tier === "pro" ? "Pro Solo ($19/mo) — Early Access" : "Team Control Plane ($49/mo flat) — Early Access";
      document.getElementById("ea-plan").value = planCode;
      document.getElementById("ea-modal-title").textContent = planTitle;
      document.getElementById("ea-msg").textContent = "";
      document.getElementById("ea-msg").className = "form-msg";
      const planSelect = document.getElementById("wl-plan");
      if (planSelect) planSelect.value = planCode;
      openModal("early-access-modal");
    });
  });

  document.querySelectorAll("[data-early-access]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const planCode = btn.getAttribute("data-early-access") || "pro-local-79";
      const planTitle = planCode === "pro-local-79"
        ? "Integrity Pro ($79 one-time, Offline) — Early Access"
        : "Team Spend & Safety Cloud ($49–$79/mo) — Waitlist";
      const eaPlan = document.getElementById("ea-plan");
      const eaTitle = document.getElementById("ea-modal-title");
      const eaMsg = document.getElementById("ea-msg");
      if (eaPlan) eaPlan.value = planCode;
      if (eaTitle) eaTitle.textContent = planTitle;
      if (eaMsg) {
        eaMsg.textContent = "";
        eaMsg.className = "form-msg";
      }
      const planSelect = document.getElementById("wl-plan");
      if (planSelect) planSelect.value = planCode;
      openModal("early-access-modal");
    });
  });

  // 1-Click Demand Poll (Pro Local vs Team Cloud) + ?interest= deep-link pre-selection
  const pollMsg = document.getElementById("poll-msg");
  const pollBtns = Array.from(document.querySelectorAll("[data-poll-vote]"));
  pollBtns.forEach((btn) => {
    btn.addEventListener("click", async () => {
      const choice = btn.getAttribute("data-poll-vote") || "poll_pro_local";
      const planSelect = document.getElementById("wl-plan");
      if (planSelect) {
        planSelect.value = choice === "poll_team_cloud" ? "team-cloud-49" : "pro-local-79";
      }
      await submitWaitlistPayload(
        {
          mode: "poll",
          plan: choice,
          pain: "token-audit-demand-poll",
          agents: [],
          website_hp: "",
        },
        pollMsg,
        btn,
        choice === "poll_team_cloud"
          ? "Vote recorded for B (Team Spend & Safety Cloud)! Optionally add your email below for early access."
          : "Vote recorded for A (Integrity Pro $79 one-time offline)! Optionally add your email below for early access.",
        null
      );
    });
  });

  try {
    const params = new URLSearchParams(window.location.search);
    const interest = params.get("interest");
    if (interest === "pro_local" || interest === "team_cloud") {
      const planSelect = document.getElementById("wl-plan");
      if (planSelect) {
        planSelect.value = interest === "team_cloud" ? "team-cloud-49" : "pro-local-79";
      }
      if (pollMsg) {
        pollMsg.className = "form-msg ok";
        pollMsg.textContent =
          interest === "team_cloud"
            ? "Selected Team Spend & Safety Cloud — click B above for an instant 1-click vote or join the waitlist below."
            : "Selected Integrity Pro ($79 one-time offline) — click A above for an instant 1-click vote or join early access below.";
      }
    }
  } catch {
    // Ignore malformed query strings.
  }

  document.querySelectorAll("[data-enterprise-pilot]").forEach((link) => {
    link.addEventListener("click", (e) => {
      e.preventDefault();
      document.getElementById("pilot-msg").textContent = "";
      document.getElementById("pilot-msg").className = "form-msg";
      const planSelect = document.getElementById("wl-plan");
      if (planSelect) planSelect.value = "enterprise-pilot";
      openModal("pilot-modal");
    });
  });

  // 4. Install Environment Switcher & Copy Install Command
  const INSTALL_PRESETS = {
    "uvx": {
      cmd: "uvx --from integrity-killswitch agent-killswitch status",
      hint: 'Try each tool with zero global install: <code>uvx --from integrity-killswitch agent-killswitch status</code> · <code>uvx agent-token-forensics analyze</code> · <code>uvx --from integrity-evidence-gate evidence-gate run -- pytest</code>',
    },
    "pip-win": {
      cmd: "python -m pip install --user integrity-killswitch agent-token-forensics integrity-evidence-gate",
      hint: "Works on Windows PowerShell (5.1 &amp; 7), macOS, and standard Python virtualenvs — installs all 3 CLIs with 0 runtime dependencies.",
    },
    "pipx-unix": {
      cmd: "pipx install integrity-killswitch && pipx install agent-token-forensics && pipx install integrity-evidence-gate",
      hint: "Recommended on Ubuntu 24.04 / Debian 12+ (PEP 668 safe) and macOS with pipx — isolates each CLI cleanly on PATH.",
    },
  };
  const installCmdEl = document.getElementById("install-cmd");
  const installHintEl = document.getElementById("install-hint");
  document.querySelectorAll("[data-install-tab]").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => {
      const key = tabBtn.getAttribute("data-install-tab");
      const preset = INSTALL_PRESETS[key];
      if (!preset) return;
      document.querySelectorAll("[data-install-tab]").forEach((b) => b.classList.remove("active"));
      tabBtn.classList.add("active");
      if (installCmdEl) installCmdEl.textContent = preset.cmd;
      if (installHintEl) installHintEl.innerHTML = preset.hint;
    });
  });

  document.getElementById("copy-btn").addEventListener("click", async () => {
    const cmd = document.getElementById("install-cmd").textContent;
    const btn = document.getElementById("copy-btn");
    try {
      await navigator.clipboard.writeText(cmd);
      btn.textContent = "Copied";
      setTimeout(() => (btn.textContent = "Copy"), 1600);
    } catch {
      btn.textContent = "Select & Copy";
    }
  });

  const heroCopyBtn = document.getElementById("hero-copy-btn");
  if (heroCopyBtn) {
    heroCopyBtn.addEventListener("click", async () => {
      const cmd = document.getElementById("hero-install-cmd").textContent;
      try {
        await navigator.clipboard.writeText(cmd);
        heroCopyBtn.textContent = "Copied";
        setTimeout(() => (heroCopyBtn.textContent = "Copy"), 1600);
      } catch {
        heroCopyBtn.textContent = "Select & Copy";
      }
    });
  }

  // 5. Shared Waitlist / Pilot Submission Helper (POST /api/waitlist)
  async function submitWaitlistPayload(payload, msgEl, btnEl, okMessage, resetForm) {
    msgEl.className = "form-msg";
    msgEl.textContent = "Submitting...";
    btnEl.disabled = true;

    if (window.location.protocol === "file:") {
      msgEl.className = "form-msg ok";
      msgEl.textContent = "[LOCAL PREVIEW] Validated payload for " + payload.email + " (" + payload.plan + "). Deploy to Cloudflare Pages to activate /api/waitlist.";
      btnEl.disabled = false;
      return;
    }

    try {
      const res = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        msgEl.className = "form-msg ok";
        msgEl.textContent = okMessage;
        if (resetForm) resetForm.reset();
      } else if (res.status === 404 || res.status === 405) {
        msgEl.className = "form-msg ok";
        msgEl.textContent = "Static preview mode active — grab instant lifetime packs on Agensi (link above) or email support@integrityharness.dev.";
      } else {
        msgEl.className = "form-msg err";
        msgEl.textContent = data.error || "Submission failed. Please check your email and retry.";
      }
    } catch {
      msgEl.className = "form-msg err";
      msgEl.textContent = "Network error. Please retry in a moment.";
    } finally {
      btnEl.disabled = false;
    }
  }

  const form = document.getElementById("waitlist-form");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    await submitWaitlistPayload(
      {
        email: String(fd.get("email") || "").trim(),
        plan: String(fd.get("plan") || ""),
        pain: String(fd.get("pain") || ""),
        agents: fd.getAll("agents").map(String),
        website_hp: String(fd.get("website_hp") || ""),
      },
      document.getElementById("wl-msg"),
      document.getElementById("wl-submit"),
      "You're on the list! We'll send release updates or follow up directly on your Security Pilot.",
      form
    );
  });

  const eaForm = document.getElementById("ea-modal-form");
  eaForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(eaForm);
    await submitWaitlistPayload(
      {
        email: String(fd.get("email") || "").trim(),
        plan: String(fd.get("plan") || "team-49"),
        pain: "monthly-billing-launch",
        agents: [],
        website_hp: String(fd.get("website_hp") || ""),
      },
      document.getElementById("ea-msg"),
      document.getElementById("ea-submit"),
      "You're on the Pro/Team launch list! We'll email you the moment monthly billing goes live.",
      eaForm
    );
  });

  const pilotForm = document.getElementById("pilot-modal-form");
  pilotForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(pilotForm);
    await submitWaitlistPayload(
      {
        email: String(fd.get("email") || "").trim(),
        plan: "enterprise-pilot",
        pain: "security-pilot-15min",
        agents: [],
        website_hp: String(fd.get("website_hp") || ""),
      },
      document.getElementById("pilot-msg"),
      document.getElementById("pilot-submit"),
      "Pilot request received! We'll send 15-min slot options directly from support@integrityharness.dev.",
      pilotForm
    );
  });
