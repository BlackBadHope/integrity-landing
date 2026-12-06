(function () {
    "use strict";

    // Sandbox Tab Switching
    const tabBtns = document.querySelectorAll(".sb-tab");
    const panels = document.querySelectorAll(".sb-panel");
    function selectTab(name) {
      tabBtns.forEach((b) => {
        const active = b.dataset.tab === name;
        b.classList.toggle("active", active);
        b.setAttribute("aria-selected", active ? "true" : "false");
      });
      panels.forEach((p) => p.classList.toggle("active", p.id === "panel-" + name));
    }
    tabBtns.forEach((b) => b.addEventListener("click", () => selectTab(b.dataset.tab)));

    // Scenario 1: Kahn Swarm & Fleet Dispatch (Simulated Preview)
    const SWARM_STEPS = [
      { cls: "t-cmd", txt: "$ neon-studio swarm \"harden webhook signature verify\" --backend api" },
      { cls: "t-dim", txt: "[hud]    127.0.0.1:18955 · UnifiedStore (SQLite WAL) · lock_strict_p0=true · killswitch=OPEN · brake @85%" },
      { cls: "t-key", txt: "[stage-0: Repo Index] indexing 38 tracked files (skipping .env, .git, .neon-studio, secrets/)" },
      { cls: "t-ok",  txt: "[stage-0: Repo Index] found timing-attack equality check in src/auth/token_guard.py:44" },
      { cls: "t-key", txt: "[stage-1: Official API · gemini-2.5-pro] generating atomic CAS patch (expected_sha256=9f4e71b2...e5c12a)" },
      { cls: "t-ok",  txt: "[stage-1: Official API · gemini-2.5-pro] patch drafted + SQLite WAL checkpoint stored (/api/diffs, /api/rewind)" },
      { cls: "t-key", txt: "[stage-2: RO Auditor · gemini-2.5-flash] reviewing diff in read-only sandbox (blocked_ro enforced)..." },
      { cls: "t-ok",  txt: "[stage-2: RO Auditor · gemini-2.5-flash] PASS: constant-time check verified, 0 behavioral regressions" },
      { cls: "t-warn", txt: "[go-gate] patch queued for explicit owner approval -> switch to tab 02 to test GO-Gate!" }
    ];
    let swarmTimers = [];
    const swarmLog = document.getElementById("swarm-log");
    const swarmVerdict = document.getElementById("swarm-verdict");
    function runSwarmDemo() {
      swarmTimers.forEach(clearTimeout);
      swarmTimers = [];
      swarmLog.textContent = "";
      swarmVerdict.style.opacity = "0.45";
      SWARM_STEPS.forEach((step, idx) => {
        const t = setTimeout(() => {
          const line = document.createElement("div");
          line.className = step.cls;
          line.textContent = step.txt;
          swarmLog.appendChild(line);
          swarmLog.scrollTop = swarmLog.scrollHeight;
          if (idx === SWARM_STEPS.length - 1) swarmVerdict.style.opacity = "1";
        }, idx * 240);
        swarmTimers.push(t);
      });
    }
    document.getElementById("replay-swarm").addEventListener("click", runSwarmDemo);
    runSwarmDemo();

    // Scenario 2: Atomic CAS Patch + GO-Gate + P0 Audit Ledger
    const ledgerList = document.getElementById("ledger-list");
    const ledgerCount = document.getElementById("ledger-count");
    const casBadge = document.getElementById("cas-badge");
    let ledgerSeq = 4090;
    let prevHash = "0000genesis0";

    function pseudoSha(seed) {
      let h1 = 0xdeadbeef ^ seed.length;
      let h2 = 0x41c6ce57 ^ seed.length;
      for (let i = 0; i < seed.length; i++) {
        const ch = seed.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
      }
      h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
      h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
      return ((h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0")).slice(0, 12);
    }

    function appendLedger(kind, action, detail) {
      ledgerSeq += 1;
      const ts = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
      const hash = pseudoSha(prevHash + "|" + ledgerSeq + "|" + action + "|" + ts);
      const entry = document.createElement("div");
      entry.className = "ledger-entry " + kind;
      entry.innerHTML =
        "<div><strong>#" + ledgerSeq + "</strong> · " + action + " · <span class='t-dim'>" + ts + "</span></div>" +
        "<div class='t-dim'>" + detail + "</div>" +
        "<div class='t-cmd'>sha256:" + hash + " &lt;- prev:" + prevHash + "</div>";
      prevHash = hash;
      ledgerList.prepend(entry);
      const count = ledgerList.children.length;
      ledgerCount.textContent = count + (count === 1 ? " event" : " events");
    }

    function resetCas() {
      ledgerSeq = 4090;
      prevHash = "0000genesis0";
      ledgerList.innerHTML = "";
      casBadge.className = "t-warn";
      casBadge.textContent = "AWAITING OWNER GO";
      appendLedger("warn", "PATCH_QUEUED", "src/auth/token_guard.py · expected_sha256 verified");
    }
    resetCas();

    document.querySelectorAll("[data-go-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const act = btn.dataset.goAction;
        if (act === "approve_once") {
          casBadge.className = "t-ok";
          casBadge.textContent = "APPLIED (CAS + .bak SAVED)";
          appendLedger("ok", "GO_APPROVE_ONCE", "atomic write ok · rollback: .bak saved · single-use token consumed");
        } else if (act === "session_files") {
          casBadge.className = "t-ok";
          casBadge.textContent = "SESSION LEASE ACTIVE (15m TTL · src/auth/)";
          appendLedger("ok", "GO_SESSION_FILES", "scoped 15m TTL (900s) write/rename lease for path_prefix=src/auth/ · secret paths still blocked");
        } else {
          casBadge.className = "t-err";
          casBadge.textContent = "DENIED & LEASE REVOKED";
          appendLedger("deny", "GO_DENY_REVOKE", "write rejected (0 bytes changed) · active session leases revoked");
        }
      });
    });
    document.getElementById("reset-cas").addEventListener("click", resetCas);

    // Scenario 3: Secret Scrubber Block
    const scrubIntercept = document.getElementById("scrub-intercept");
    const scrubOutbound = document.getElementById("scrub-outbound");
    const SCRUB_CASES = {
      env: {
        left: "<span class='t-cmd'>GET /local/read?path=.env</span>\n<span class='t-err'>[BLOCKED] fail-closed path rule matched: **/.env*</span>\n<span class='t-warn'>[pattern] detected STRIPE_SECRET_KEY=sk_live_*** (entropy 4.8)</span>\n<span class='t-ok'>[audit]   logged SECRET_READ_DENIED -> local P0 ledger</span>",
        right: "<span class='t-err'>{\n  \"ok\": false,\n  \"error\": \"SECRET_PATH_BLOCKED\",\n  \"path\": \".env\",\n  \"bytes_sent_to_gemini\": 0,\n  \"hint\": \"Provide redacted schema or mock fixtures instead.\"\n}</span>"
      },
      ssh: {
        left: "<span class='t-cmd'>GET /local/read?path=~/.ssh/id_ed25519</span>\n<span class='t-err'>[BLOCKED] outside repo root + private key header detected</span>\n<span class='t-warn'>[policy]  root jail enforces realpath inside ./payments-api</span>\n<span class='t-ok'>[audit]   logged ROOT_JAIL_VIOLATION -> local P0 ledger</span>",
        right: "<span class='t-err'>{\n  \"ok\": false,\n  \"error\": \"OUTSIDE_REPO_ROOT_AND_SECRET_BLOCKED\",\n  \"bytes_sent_to_gemini\": 0\n}</span>"
      },
      safe: {
        left: "<span class='t-cmd'>GET /local/read?path=src/config.py</span>\n<span class='t-ok'>[ALLOW]   inside repo root · 0 secret patterns matched</span>\n<span class='t-dim'>[hash]    sha256:41a0d8f2...993b (24 lines)</span>\n<span class='t-ok'>[scrub]   0 credentials found · safe to forward to backend (API / CLI / HITL)</span>",
        right: "<span class='t-ok'>{\n  \"ok\": true,\n  \"path\": \"src/config.py\",\n  \"sha256\": \"41a0d8f2...993b\",\n  \"content\": \"TIMEOUT_SEC = 15\\nRETRY_LIMIT = 3\\nLOG_LEVEL = 'INFO'\"\n}</span>"
      }
    };
    function setScrub(key) {
      const c = SCRUB_CASES[key] || SCRUB_CASES.env;
      scrubIntercept.innerHTML = c.left;
      scrubOutbound.innerHTML = c.right;
    }
    document.querySelectorAll("[data-scrub]").forEach((b) => b.addEventListener("click", () => setScrub(b.dataset.scrub)));
    setScrub("env");

    // Scenario 4: Multi-Tab & /usage Monitor
    let q5h = 34;
    let qWk = 22;
    const q5hTxt = document.getElementById("q-5h-txt");
    const q5hBar = document.getElementById("q-5h-bar");
    const qWkTxt = document.getElementById("q-wk-txt");
    const qWkBar = document.getElementById("q-wk-bar");
    document.getElementById("sim-burst").addEventListener("click", () => {
      q5h = q5h >= 85 ? 34 : Math.min(90, q5h + 9);
      qWk = qWk >= 46 ? 22 : Math.min(50, qWk + 3);
      q5hBar.style.width = q5h + "%";
      qWkBar.style.width = qWk + "%";
      const warn = q5h >= 85;
      q5hBar.classList.toggle("warn", warn);
      q5hTxt.className = warn ? "t-warn" : "t-ok";
      q5hTxt.textContent = warn ? q5h + "% (AUTO-BRAKE ACTIVE >=85%)" : q5h + "% used";
      qWkTxt.textContent = qWk + "% used";
    });

    // OS Install Tabs + Copy (v0.5.0 1-click installers + manual pip)
    const OS_CMDS = {
      win: {
        oneclick: "irm https://raw.githubusercontent.com/BlackBadHope/neon-studio/main/install.ps1 | iex",
        pip: "pip install git+https://github.com/BlackBadHope/neon-studio.git && neon-studio doctor"
      },
      mac: {
        oneclick: "curl -fsSL https://raw.githubusercontent.com/BlackBadHope/neon-studio/main/install.sh | sh",
        pip: "pip install git+https://github.com/BlackBadHope/neon-studio.git && neon-studio doctor"
      },
      linux: {
        oneclick: "curl -fsSL https://raw.githubusercontent.com/BlackBadHope/neon-studio/main/install.sh | sh",
        pip: "python3 -m venv .venv && .venv/bin/pip install git+https://github.com/BlackBadHope/neon-studio.git && .venv/bin/neon-studio doctor"
      }
    };
    const oneClickEl = document.getElementById("install-oneclick-cmd");
    const pipEl = document.getElementById("install-pip-cmd");
    document.querySelectorAll(".os-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".os-tab").forEach((b) => b.classList.toggle("active", b === btn));
        const c = OS_CMDS[btn.dataset.os] || OS_CMDS.mac;
        oneClickEl.textContent = c.oneclick;
        pipEl.textContent = c.pip;
      });
    });

    document.querySelectorAll("[data-copy-target]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const el = document.getElementById(btn.dataset.copyTarget);
        if (!el) return;
        let ok = false;
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          try { await navigator.clipboard.writeText(el.textContent); ok = true; } catch (_) {}
        }
        if (!ok) {
          try {
            const ta = document.createElement("textarea");
            ta.value = el.textContent;
            ta.setAttribute("readonly", "");
            ta.style.position = "fixed";
            ta.style.top = "-9999px";
            document.body.appendChild(ta);
            ta.select();
            ok = Boolean(document.execCommand("copy"));
            document.body.removeChild(ta);
          } catch (_) {}
        }
        if (btn._copyTimer) clearTimeout(btn._copyTimer);
        btn.textContent = ok ? "Copied" : "Select & Copy";
        btn._copyTimer = setTimeout(() => { btn.textContent = "Copy"; btn._copyTimer = null; }, 1600);
      });
    });

    // Waitlist Form (POST /api/waitlist)
    const form = document.getElementById("neon-waitlist-form");
    const msgEl = document.getElementById("ns-msg");
    const btnEl = document.getElementById("ns-submit");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const payload = {
        email: String(fd.get("email") || "").trim(),
        plan: String(fd.get("plan") || "neon-studio-updates"),
        pain: String(fd.get("pain") || "gemini-web-quota-local-sync"),
        agents: ["Neon Studio v0.5", "Gemini Official API/CLI"],
        website_hp: String(fd.get("website_hp") || "")
      };
      msgEl.className = "form-msg";
      msgEl.textContent = "Submitting...";
      btnEl.disabled = true;
      if (window.location.protocol === "file:") {
        msgEl.className = "form-msg ok";
        msgEl.textContent = "[LOCAL PREVIEW] Validated " + payload.email + " (" + payload.plan + "). Live on Cloudflare Pages.";
        btnEl.disabled = false;
        return;
      }
      try {
        const res = await fetch("/api/waitlist", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) {
          msgEl.className = "form-msg ok";
          msgEl.textContent = "You're subscribed! Check your inbox for Neon Studio release alerts & installer drops.";
          form.reset();
        } else {
          msgEl.className = "form-msg err";
          msgEl.textContent = data.error || "Please enter a valid email address and retry.";
        }
      } catch {
        msgEl.className = "form-msg err";
        msgEl.textContent = "Network error. Please retry in a moment.";
      } finally {
        btnEl.disabled = false;
      }
    });
  })();
