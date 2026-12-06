(function () {
      const VENDORS = ["claude", "codex", "cursor", "antigravity", "copilot", "aider", "cline", "windsurf", "gemini", "grok"];
      const SCOPES = ["deploy", "db_write", "git_push", "ssh", "secrets"];
      const V2_ROLE_SCOPES = {
        daemon: ["hosts:heartbeat", "hosts:read", "witness:notarize", "killswitch:read", "killswitch:tighten", "go:verify"],
        agent: ["witness:notarize", "killswitch:read", "killswitch:tighten"],
        operator: ["hosts:read", "hosts:heartbeat", "hosts:delete", "overview:read", "witness:notarize", "killswitch:read", "killswitch:tighten", "go:issue", "go:verify"],
        auditor: ["hosts:read", "overview:read", "killswitch:read", "keys:read", "audit:export"],
        tenant_owner: ["*"],
      };

      function defaultV2Base() {
        return window.location.protocol === "http:" || window.location.protocol === "https:"
          ? window.location.origin
          : "https://integrityharness.dev";
      }

      const state = {
        mode: "v1",
        demo: false,
        licenseKey: "",
        ownerToken: "",
        v2Tenant: "",
        v2Token: "",
        v2Jwks: null,
        v2Keys: [],
        v2KeysDenied: false,
        data: null,
        cliShell: "bash",
        lastMintedKey: "",
        lastMintedGoToken: "",
        lastMintedGoCmd: "",
        autoRefreshTimer: null,
      };

      const $ = (id) => document.getElementById(id);

      function toast(msg, kind = "ok") {
        const el = $("toast");
        el.textContent = msg;
        el.className = "toast " + kind;
        el.style.display = "block";
        clearTimeout(toast._t);
        toast._t = setTimeout(() => { el.style.display = "none"; }, 4200);
      }

      function esc(str) {
        return String(str == null ? "" : str)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
      }

      function shortHash(h) {
        if (!h || h.length < 16) return h || "—";
        return h.slice(0, 10) + "…" + h.slice(-6);
      }

      function fmtTime(iso) {
        if (!iso) return "—";
        return String(iso).replace("T", " ").replace(/\.\d+Z$/, "Z");
      }

      async function sha256HexBrowser(text) {
        const bytes = new TextEncoder().encode(String(text || "").trim());
        const digest = await crypto.subtle.digest("SHA-256", bytes);
        return Array.from(new Uint8Array(digest))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
      }

      function hostStatusBadge(lastSeenIso) {
        if (!lastSeenIso) return '<span class="badge">unknown</span>';
        const ageSec = (Date.now() - Date.parse(lastSeenIso)) / 1000;
        if (ageSec < 300) return '<span class="badge green">online</span>';
        if (ageSec < 3600) return '<span class="badge amber">stale</span>';
        return '<span class="badge">offline</span>';
      }

      async function copyText(text, btn, defaultLabel) {
        try {
          await navigator.clipboard.writeText(text);
          if (btn) {
            btn.textContent = "Copied!";
            setTimeout(() => { btn.textContent = defaultLabel; }, 1600);
          }
          toast("Copied to clipboard", "ok");
        } catch {
          toast("Copy failed — select and copy manually", "err");
        }
      }

      function downloadFile(filename, content, mimeType) {
        const blob = new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }

      function csvEscape(val) {
        const s = String(val == null ? "" : val);
        return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }

      function setAuthMode(mode) {
        const isV2 = mode === "v2";
        state.mode = isV2 ? "v2" : "v1";
        $("mode-btn-v1").classList.toggle("active", !isV2);
        $("mode-btn-v2").classList.toggle("active", isV2);
        $("mode-btn-v1").setAttribute("aria-selected", String(!isV2));
        $("mode-btn-v2").setAttribute("aria-selected", String(isV2));
        $("login-fields-v1").classList.toggle("hidden", isV2);
        $("login-fields-v2").classList.toggle("hidden", !isV2);
        $("signin-desc-v1").classList.toggle("hidden", isV2);
        $("signin-desc-v2").classList.toggle("hidden", !isV2);
        $("in-license").required = !isV2;
        $("in-v2-tenant").required = isV2;
        $("in-v2-token").required = isV2;
        $("in-v2-base").value = defaultV2Base();
        $("signin-arch-badge").textContent = isV2
          ? "Zero Source-Code Upload · SQLite DO + Ed25519 JWKS"
          : "Zero Source-Code Upload · HMAC-Signed Control Plane";
        $("btn-connect").textContent = isV2 ? "Connect to Platform 2.0" : "Connect to Control Plane";
        $("login-err").textContent = "";
      }

      function renderCliSnippet() {
        const baseUrl = defaultV2Base();

        if (state.mode === "v2") {
          const tenantId = state.v2Tenant || state.data?.tenant_id || "tenant-acme-prod";
          $("cli-snippet-title").textContent = "Connect a New Machine with Platform 2.0 Go Daemon (integrityd + integrity)";
          if (state.cliShell === "pwsh") {
            $("cli-connect-snippet").textContent = [
              `# 1. Install local IDE/CLI hooks for all supported agents`,
              `integrity install-hooks --all`,
              ``,
              `# 2. Start integrityd connected to your TenantDO + Ed25519 JWKS`,
              `$env:INTEGRITY_BEARER_TOKEN = "intg_v2_your_daemon_subkey"`,
              `integrityd --control-plane "${baseUrl}" --tenant "${tenantId}" --jwks-url "${baseUrl}/.well-known/jwks.json"`,
            ].join("\n");
          } else {
            $("cli-connect-snippet").textContent = [
              `# 1. Install local IDE/CLI hooks for all supported agents`,
              `integrity install-hooks --all`,
              ``,
              `# 2. Start integrityd connected to your TenantDO + Ed25519 JWKS`,
              `export INTEGRITY_BEARER_TOKEN="intg_v2_your_daemon_subkey"`,
              `integrityd --control-plane "${baseUrl}" --tenant "${tenantId}" --jwks-url "${baseUrl}/.well-known/jwks.json"`,
            ].join("\n");
          }
          return;
        }

        $("cli-snippet-title").textContent = "Connect a New Machine to Big Red PANIC (2-Line Workflow)";
        if (state.cliShell === "pwsh") {
          $("cli-connect-snippet").textContent = [
            `# 1. Wire all AI coding agents to the Big Red PANIC button`,
            `$env:INTEGRITY_CLOUD_URL = "${baseUrl}"`,
            `$env:INTEGRITY_LICENSE_KEY = "IHA-your-scoped-agent-key"`,
            `agent-killswitch install-hooks --all`,
            `agent-killswitch cloud-sync --json`,
            ``,
            `# Optional: 1-file Witness & Heartbeat CLI`,
            `# Invoke-WebRequest -Uri "${baseUrl}/clients/integrity_cloud_cli.py" -OutFile "integrity_cloud_cli.py"`,
            `# python integrity_cloud_cli.py heartbeat --agents claude,codex,antigravity`,
          ].join("\n");
        } else {
          $("cli-connect-snippet").textContent = [
            `# 1. Wire all AI coding agents to the Big Red PANIC button`,
            `export INTEGRITY_CLOUD_URL="${baseUrl}"`,
            `export INTEGRITY_LICENSE_KEY="IHA-your-scoped-agent-key"`,
            `agent-killswitch install-hooks --all`,
            `agent-killswitch cloud-sync --json`,
            ``,
            `# Optional: 1-file Witness & Heartbeat CLI`,
            `# curl -fsSL -A "integrity-harness-cli/1.3" -O ${baseUrl}/clients/integrity_cloud_cli.py`,
            `# python3 integrity_cloud_cli.py heartbeat --agents claude,codex,antigravity`,
          ].join("\n");
        }
      }

      function stopAutoRefresh() {
        if (state.autoRefreshTimer) {
          clearInterval(state.autoRefreshTimer);
          state.autoRefreshTimer = null;
        }
        const btn = $("btn-auto-refresh");
        if (btn) {
          btn.textContent = "Auto-Refresh 30s: OFF";
          btn.classList.remove("active-toggle");
          btn.setAttribute("aria-pressed", "false");
        }
      }

      function toggleAutoRefresh() {
        if (state.autoRefreshTimer) {
          stopAutoRefresh();
          toast("Auto-refresh disabled", "ok");
          return;
        }
        const btn = $("btn-auto-refresh");
        btn.textContent = "Auto-Refresh 30s: ON";
        btn.classList.add("active-toggle");
        btn.setAttribute("aria-pressed", "true");
        state.autoRefreshTimer = setInterval(() => {
          const hasAuth = state.mode === "v2" ? Boolean(state.v2Token && state.v2Tenant) : Boolean(state.licenseKey);
          if (!state.demo && hasAuth) {
            loadOverview().catch(() => {});
          }
        }, 30000);
        toast("Auto-refresh enabled (every 30s)", "ok");
      }

      function makeDemoData() {
        const now = Date.now();
        const iso = (minAgo) => new Date(now - minAgo * 60000).toISOString();
        return {
          ok: true,
          tenant_id: "demo9a4c1e8b2f01",
          role: "license",
          owner_unlocked: true,
          license: {
            plan: "Team ($49/mo)",
            product_id: "prod_4Wxomxb6RNjMzwblxKPkNe",
            email: "c***@acme-demo.dev",
            status: "active",
            order_ref: "...m_01",
            limits: { tier: "team", label: "Team", max_hosts: 15, max_subkeys: 30 },
          },
          killswitch: {
            schema: "integrity-fleet-killswitch/v1",
            version: 7,
            master_panic: false,
            reason: "Cleared after staging drill",
            disabled_vendors: ["cline"],
            disabled_scopes: ["db_write"],
            updated_utc: iso(14),
            updated_by: "owner:cto-web",
          },
          hosts: [
            { host_id: "prod-ops-eu-01", os: "Ubuntu 24.04 (Linux)", agents: ["claude", "codex"], witness_seq: 42, last_event: "witness_notarize", last_seen_utc: iso(1) },
            { host_id: "dev-win11-lead", os: "Windows 11 (pwsh 7)", agents: ["antigravity", "cursor"], witness_seq: 19, last_event: "heartbeat", last_seen_utc: iso(3) },
            { host_id: "ci-runner-us-04", os: "Ubuntu 24.04 (Docker)", agents: ["claude"], witness_seq: 88, last_event: "block", last_seen_utc: iso(22) },
          ],
          recent_witness: [
            { seq: 42, host_id: "prod-ops-eu-01", agent_id: "claude-code", turn_id: "turn-8841a", event_sha256: "7f4e91a2c3d8b01928374655a91bcde201928374655a91bcde201928374655ab", receipt_sha256: "e1928374655a91bcde201928374655ab7f4e91a2c3d8b01928374655a91bcde2", signed: true, tool_count: 6, tokens_total: 18420, notarized_utc: iso(1) },
            { seq: 19, host_id: "dev-win11-lead", agent_id: "antigravity", turn_id: "turn-5102f", event_sha256: "3c1a88e0b942d71234567890abcdef1234567890abcdef1234567890abcdef12", receipt_sha256: "9b8a7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b", signed: true, tool_count: 4, tokens_total: 11200, notarized_utc: iso(6) },
          ],
          audit_logs: [
            { ts_utc: iso(14), type: "resume", actor: "owner:cto-web", host_id: null, target: null, detail: "Cleared after staging drill" },
            { ts_utc: iso(22), type: "block", actor: "claude", host_id: "ci-runner-us-04", target: "db_write", detail: "Blocked scope 'db_write' on production RDS migration attempt" },
            { ts_utc: iso(35), type: "panic", actor: "ci-watcher", host_id: "ci-runner-us-04", target: null, detail: "Retry loop detected (14x git push)" },
            { ts_utc: iso(90), type: "key_created", actor: "owner:dashboard", host_id: "ci-runner-us-04", target: "sk_9c21aa04fe12", detail: "Issued scoped agent sub-key 'ci-runner-us-04' (IHA-9C21...FE12)" },
          ],
          subkeys: [
            { subkey_id: "sk_9c21aa04fe12", label: "ci-runner-us-04", host_id: "ci-runner-us-04", prefix: "IHA-9C21-AA...FE12", status: "active", created_utc: iso(90) },
            { subkey_id: "sk_4410bc88a901", label: "alex-macbook", host_id: "dev-mac-alex", prefix: "IHA-4410-BC...A901", status: "active", created_utc: iso(240) },
          ],
          alerts: {
            telegram_configured: true,
            telegram_chat_id: "-100198442100",
            slack_configured: true,
            slack_host: "hooks.slack.com",
            events: ["panic", "resume", "block"],
            updated_utc: iso(120),
          },
        };
      }

      function makeV2DemoData() {
        const now = Date.now();
        const iso = (minAgo) => new Date(now - minAgo * 60000).toISOString();
        return {
          overview: {
            tenant_id: "tenant-acme-prod",
            plan: { configured: true, plan_tier: "enterprise", max_hosts: 500, subscription_id: "sub_demo_v2", reason: "design_partner", updated_at: iso(120) },
            killswitch: {
              tenant_id: "tenant-acme-prod",
              mode: "OPEN",
              severity: 0,
              version: 4,
              reason: "Post-drill normal operation verified",
              updated_by: "tenant_owner:key_00aa11bb",
              updated_at: iso(12),
              expires_at: null,
            },
            host_count: 2,
            hosts: [
              { host_id: "prod-eu-k8s-01", hostname: "prod-eu-k8s-01.internal", os: "linux", arch: "amd64", daemon_version: "2.0.0", agent_count: 3, status: "online", policy_sha256: "9a4c1e8b2f018842aa10bb22cc33dd44ee55ff6600112233445566778899aabb", first_seen_at: iso(400), last_seen_at: iso(1), metadata: {} },
              { host_id: "dev-mac-sec-02", hostname: "sec-lead.local", os: "darwin", arch: "arm64", daemon_version: "2.0.0", agent_count: 2, status: "online", policy_sha256: "9a4c1e8b2f018842aa10bb22cc33dd44ee55ff6600112233445566778899aabb", first_seen_at: iso(300), last_seen_at: iso(2), metadata: {} },
            ],
            recent_witness: [
              { version: "2.0", tenant_id: "tenant-acme-prod", host_id: "prod-eu-k8s-01", seq: 14, event_sha256: "7f4e91a2c3d8b01928374655a91bcde201928374655a91bcde201928374655ab", prev_receipt_sha256: "3c1a88e0b942d71234567890abcdef1234567890abcdef1234567890abcdef12", notarized_at: iso(1), kid: "witness-staging-2026-11-30", signature: "ed25519_demo_sig_verified", receipt_sha256: "e1928374655a91bcde201928374655ab7f4e91a2c3d8b01928374655a91bcde2" },
              { version: "2.0", tenant_id: "tenant-acme-prod", host_id: "dev-mac-sec-02", seq: 9, event_sha256: "3c1a88e0b942d71234567890abcdef1234567890abcdef1234567890abcdef12", prev_receipt_sha256: "0000000000000000000000000000000000000000000000000000000000000000", notarized_at: iso(8), kid: "witness-staging-2026-11-30", signature: "ed25519_demo_sig_verified", receipt_sha256: "9b8a7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b" },
            ],
            recent_audit: [
              { seq: 41, event_id: "evt_demo_0041", ts: iso(2), actor_type: "tenant_owner", actor_id: "key_00aa11bb", action: "go_token.issue", target: "go_nonce_8a7b...", outcome: "success", ocsf_class_uid: 3002, severity_id: 2, details: { category: "terraform", ttl_seconds: 300, kid: "witness-staging-2026-11-30" } },
              { seq: 40, event_id: "evt_demo_0040", ts: iso(9), actor_type: "daemon", actor_id: "prod-eu-k8s-01", action: "witness.notarize", target: "prod-eu-k8s-01#14", outcome: "success", ocsf_class_uid: 6003, severity_id: 1, details: { seq: 14, kid: "witness-staging-2026-11-30" } },
              { seq: 39, event_id: "evt_demo_0039", ts: iso(12), actor_type: "tenant_owner", actor_id: "key_00aa11bb", action: "killswitch.loosen", target: "killswitch", outcome: "success", ocsf_class_uid: 3004, severity_id: 2, details: { previous_mode: "LOCKDOWN", new_mode: "OPEN", new_version: 4 } },
              { seq: 38, event_id: "evt_demo_0038", ts: iso(25), actor_type: "agent", actor_id: "ci-bot", action: "go_nonce.replay_blocked", target: "go_nonce_11cc...", outcome: "denied", ocsf_class_uid: 2001, severity_id: 4, details: { scope: "deploy" } },
            ],
          },
          jwks: {
            keys: [{ kty: "OKP", crv: "Ed25519", kid: "witness-staging-2026-11-30", use: "sig", alg: "EdDSA", x: "demoPublicKeyBase64Url" }],
          },
          keys: [
            { key_id: "key_00aa11bb", label: "ciso-owner-key", role: "tenant_owner", scopes: ["*"], created_by: "system:one-time-bootstrap", created_at: iso(500), revoked_at: null, expires_at: null },
            { key_id: "key_22cc33dd", label: "prod-eu-k8s-01-daemon", role: "daemon", scopes: V2_ROLE_SCOPES.daemon, created_by: "key_00aa11bb", created_at: iso(400), revoked_at: null, expires_at: null },
          ],
        };
      }

      async function api(path, opts = {}) {
        const headers = { Accept: "application/json", ...(opts.headers || {}) };
        if (state.licenseKey) headers["Authorization"] = "Bearer " + state.licenseKey;
        if (state.ownerToken) headers["X-Owner-Admin-Token"] = state.ownerToken;
        if (opts.body !== undefined) headers["Content-Type"] = "application/json";
        const resp = await fetch(path, {
          method: opts.method || "GET",
          headers,
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        });
        const data = await resp.json().catch(() => ({ ok: false, error: "Invalid JSON response" }));
        return { status: resp.status, ok: resp.ok && data.ok !== false, data };
      }

      async function apiV2(path, opts = {}) {
        const headers = { Accept: opts.rawText ? "application/x-ndjson, text/plain" : "application/json", ...(opts.headers || {}) };
        if (!opts.public) {
          if (state.v2Token) headers["Authorization"] = "Bearer " + state.v2Token;
          if (state.v2Tenant) headers["X-Integrity-Tenant"] = state.v2Tenant;
        }
        if (opts.body !== undefined) headers["Content-Type"] = "application/json";
        // Strictly same-origin fetch so browsers never violate `connect-src 'self'` CSP
        const resp = await fetch(path, {
          method: opts.method || "GET",
          headers,
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        });
        if (opts.rawText) {
          const text = await resp.text();
          return { status: resp.status, ok: resp.ok, text, data: null };
        }
        const data = await resp.json().catch(() => ({ error: "INVALID_JSON", message: "Invalid JSON response" }));
        return { status: resp.status, ok: resp.ok && !data.error, data };
      }

      function resolvePrimaryJwksKid() {
        const keys = Array.isArray(state.v2Jwks?.keys) ? state.v2Jwks.keys : [];
        const edKeys = keys.filter((k) => k && k.kty === "OKP" && k.crv === "Ed25519" && k.kid);
        if (!edKeys.length) return null;
        const latestWitKid = state.data?.recent_witness?.[0]?.kid;
        if (latestWitKid && edKeys.some((k) => k.kid === latestWitKid)) return latestWitKid;
        return edKeys[0].kid;
      }

      function renderV1() {
        const d = state.data;
        if (!d) return;

        // Show v1.3 panels, hide v2.0-only panels
        $("ks-panel-v1").classList.remove("hidden");
        $("ks-panel-v2").classList.add("hidden");
        $("badge-jwks-header").classList.add("hidden");
        $("badge-jwks-witness").classList.add("hidden");
        $("btn-open-go-modal").classList.add("hidden");
        $("btn-view-jwks").classList.add("hidden");
        $("btn-export-ocsf-ndjson").classList.add("hidden");
        $("wrap-key-host-v1").classList.remove("hidden");
        $("wrap-key-role-v2").classList.add("hidden");
        $("alerts-card-v1").classList.remove("hidden");
        $("v2-trust-card").classList.add("hidden");

        $("th-hosts-col4").textContent = "Agents";
        $("th-hosts-col5").textContent = "Witness Seq";
        $("th-hosts-col6").textContent = "Last Event";
        $("th-wit-col3").textContent = "Agent";
        $("th-wit-col4").textContent = "Turn ID";
        $("th-wit-col8").textContent = "Tools / Tokens";
        $("th-audit-col4").textContent = "Host";
        $("th-keys-col2").textContent = "Key Prefix";
        $("th-keys-col3").textContent = "Host";
        $("keys-card-title").innerHTML = 'Team Scoped Agent Sub-Keys (<code>IHA-...</code>)';
        $("keys-card-desc").innerHTML = 'Give each developer laptop or CI runner its own scoped <code>IHA-...</code> key. Agent sub-keys can send heartbeats, notarize Witness digests, and trigger Panic — but can <strong>never</strong> resume or modify settings. Revoke any stolen key in 1 click.';
        $("btn-create-key").textContent = "Issue Scoped Agent Key (Owner)";
        $("audit-card-desc").textContent = "Latest 100 fleet events: panic triggers, owner resumes, blocked agent actions, host lifecycle, key lifecycle, and alert changes.";
        $("witness-card-desc").textContent = "Immutable hash-only receipts notarized from your machines. Source code and credentials never leave your hosts.";

        const ks = d.killswitch || {};
        const panic = Boolean(ks.master_panic);
        const banner = $("status-banner");
        banner.className = "banner" + (panic ? " panic" : "");
        $("banner-title").textContent = panic
          ? "MASTER PANIC ACTIVE — ALL AI AGENTS HALTED"
          : "FLEET ARMED — NORMAL OPERATION";
        const orderSuffix = d.license?.order_ref ? ` · Order ${d.license.order_ref}` : "";
        $("banner-sub").textContent = `Tenant ${d.tenant_id}${orderSuffix} · Killswitch v${ks.version || 0} · Updated ${fmtTime(ks.updated_utc)} by ${ks.updated_by || "—"}`;

        const limits = (d.license && d.license.limits) || { label: "Pro", max_hosts: 3, max_subkeys: 5 };
        $("badge-plan").textContent = `${limits.label} · ${d.license?.email || ""}`;
        const ownerBadge = $("badge-owner");
        if (d.owner_unlocked) {
          ownerBadge.className = "badge green";
          ownerBadge.textContent = "Owner Unlocked";
          $("btn-unlock-inline").classList.add("hidden");
          $("unlock-bar").classList.add("hidden");
        } else {
          ownerBadge.className = "badge amber";
          ownerBadge.textContent = d.role === "agent" ? "Scoped Agent Key (Tighten-Only)" : "Read + Panic Only";
          $("btn-unlock-inline").classList.toggle("hidden", d.role === "agent");
        }

        // KPIs
        $("kpi-ks").textContent = panic ? "HALTED" : "ARMED";
        $("kpi-ks").style.color = panic ? "var(--red)" : "var(--green)";
        const dv = Array.isArray(ks.disabled_vendors) ? ks.disabled_vendors : [];
        const ds = Array.isArray(ks.disabled_scopes) ? ks.disabled_scopes : [];
        $("kpi-ks-sub").textContent = `${dv.length} vendors / ${ds.length} scopes blocked`;

        const hosts = Array.isArray(d.hosts) ? d.hosts : [];
        const onlineCount = hosts.filter((h) => h.last_seen_utc && (Date.now() - Date.parse(h.last_seen_utc)) < 300000).length;
        const maxH = limits.max_hosts >= 9999 ? "∞" : limits.max_hosts;
        $("kpi-hosts").textContent = `${hosts.length} / ${maxH}`;
        $("kpi-hosts-sub").textContent = `${onlineCount} online (<5m)`;
        $("host-quota-badge").textContent = `${hosts.length} / ${maxH} hosts`;

        const wit = Array.isArray(d.recent_witness) ? d.recent_witness : [];
        $("kpi-witness").textContent = String(wit.length);
        $("kpi-witness-sub").textContent = wit.length ? `Latest seq #${wit[0].seq} (${wit[0].host_id})` : "No receipts yet";

        const logs = Array.isArray(d.audit_logs) ? d.audit_logs : [];
        $("kpi-audit").textContent = String(logs.length);
        const al = d.alerts || {};
        const alList = [al.telegram_configured ? "Telegram" : "", al.slack_configured ? "Slack" : ""].filter(Boolean);
        $("kpi-audit-sub").textContent = alList.length ? `Alerts active: ${alList.join(" + ")}` : "Telegram/Slack alerts: off";

        // Resume & alert-clear buttons state
        $("btn-resume").disabled = !d.owner_unlocked;
        $("btn-resume").textContent = d.owner_unlocked
          ? "RESUME FLEET (Clear Master Panic)"
          : "RESUME FLEET (Owner Unlock Token Required)";
        $("btn-clear-tg").disabled = !d.owner_unlocked;
        $("btn-clear-slack").disabled = !d.owner_unlocked;

        // Vendors & Scopes grids
        $("vendor-grid").innerHTML = VENDORS.map((v) => {
          const blocked = dv.includes(v);
          return `<div class="toggle-tile ${blocked ? "blocked" : ""}">
            <span>${esc(v)}</span>
            <button type="button" class="btn sm ${blocked ? "primary" : "danger"}" data-ks-action="${blocked ? "on" : "off"}" data-ks-target="${esc(v)}" ${blocked && !d.owner_unlocked ? "disabled" : ""}>
              ${blocked ? "Enable" : "Disable"}
            </button>
          </div>`;
        }).join("");

        $("scope-grid").innerHTML = SCOPES.map((s) => {
          const blocked = ds.includes(s);
          return `<div class="toggle-tile ${blocked ? "blocked" : ""}">
            <span>${esc(s)}</span>
            <button type="button" class="btn sm ${blocked ? "primary" : "danger"}" data-ks-action="${blocked ? "scope-on" : "scope-off"}" data-ks-target="${esc(s)}" ${blocked && !d.owner_unlocked ? "disabled" : ""}>
              ${blocked ? "Allow" : "Block"}
            </button>
          </div>`;
        }).join("");

        // Hosts table (with Owner-only Remove Host button)
        $("hosts-tbody").innerHTML = hosts.length
          ? hosts.map((h) => `<tr>
              <td><code>${esc(h.host_id)}</code></td>
              <td>${hostStatusBadge(h.last_seen_utc)}</td>
              <td>${esc(h.os || "unknown")}</td>
              <td>${(h.agents || []).map((a) => `<span class="badge">${esc(a)}</span>`).join(" ") || "—"}</td>
              <td><code>#${Number(h.witness_seq || 0)}</code></td>
              <td><code>${esc(h.last_event || "—")}</code></td>
              <td><code>${esc(fmtTime(h.last_seen_utc))}</code></td>
              <td><button type="button" class="btn sm danger" data-remove-host="${esc(h.host_id)}" ${!d.owner_unlocked ? "disabled" : ""}>Remove</button></td>
            </tr>`).join("")
          : '<tr><td colspan="8" class="muted">No hosts connected yet. Run the heartbeat command below from any machine.</td></tr>';

        renderCliSnippet();

        // Witness table
        $("witness-tbody").innerHTML = wit.length
          ? wit.map((w) => `<tr>
              <td><code>#${esc(w.seq)}</code></td>
              <td><code>${esc(w.host_id)}</code></td>
              <td><code>${esc(w.agent_id)}</code></td>
              <td><code>${esc(w.turn_id)}</code></td>
              <td><code title="${esc(w.event_sha256)}">${esc(shortHash(w.event_sha256))}</code></td>
              <td><code title="${esc(w.receipt_sha256)}">${esc(shortHash(w.receipt_sha256))}</code></td>
              <td>${w.signed ? '<span class="badge green">HMAC-SHA256</span>' : '<span class="badge">unsigned</span>'}</td>
              <td><code>${Number(w.tool_count || 0)}t / ${Number(w.tokens_total || 0).toLocaleString()}tok</code></td>
              <td><code>${esc(fmtTime(w.notarized_utc))}</code></td>
            </tr>`).join("")
          : '<tr><td colspan="9" class="muted">No Witness receipts yet. Run <code>integrity_cloud_cli.py witness-notarize</code>.</td></tr>';

        // Audit table
        renderAudit();

        // Keys table
        const keys = Array.isArray(d.subkeys) ? d.subkeys : [];
        $("keys-tbody").innerHTML = keys.length
          ? keys.map((k) => `<tr>
              <td>${esc(k.label)}</td>
              <td><code>${esc(k.prefix)}</code></td>
              <td><code>${esc(k.host_id || "any")}</code></td>
              <td><span class="badge ${k.status === "active" ? "green" : "red"}">${esc(k.status)}</span></td>
              <td>${k.status === "active"
                ? `<button type="button" class="btn sm danger" data-revoke-key="${esc(k.subkey_id)}" ${!d.owner_unlocked ? "disabled" : ""}>Revoke</button>`
                : '<span class="dim">revoked</span>'}</td>
            </tr>`).join("")
          : '<tr><td colspan="5" class="muted">No scoped agent sub-keys issued yet.</td></tr>';

        // Alerts badges
        $("badge-tg").className = "badge " + (al.telegram_configured ? "green" : "");
        $("badge-tg").textContent = al.telegram_configured ? `Telegram: active (chat ${al.telegram_chat_id})` : "Telegram: not configured";
        $("badge-slack").className = "badge " + (al.slack_configured ? "green" : "");
        $("badge-slack").textContent = al.slack_configured ? `Webhook: active (${al.slack_host})` : "Slack/Webhook: not configured";
        if (al.telegram_chat_id && !$("al-tg-chat").value) $("al-tg-chat").value = al.telegram_chat_id;
        const evs = Array.isArray(al.events) ? al.events : ["panic", "resume", "block"];
        $("ev-panic").checked = evs.includes("panic");
        $("ev-resume").checked = evs.includes("resume");
        $("ev-block").checked = evs.includes("block");
      }

      function renderV2() {
        const d = state.data;
        if (!d) return;

        // Show v2.0 panels, hide v1.3-only panels
        $("ks-panel-v1").classList.add("hidden");
        $("ks-panel-v2").classList.remove("hidden");
        $("badge-jwks-header").classList.remove("hidden");
        $("badge-jwks-witness").classList.remove("hidden");
        $("btn-open-go-modal").classList.remove("hidden");
        $("btn-view-jwks").classList.remove("hidden");
        $("btn-export-ocsf-ndjson").classList.remove("hidden");
        $("btn-unlock-inline").classList.add("hidden");
        $("unlock-bar").classList.add("hidden");
        $("wrap-key-host-v1").classList.add("hidden");
        $("wrap-key-role-v2").classList.remove("hidden");
        $("alerts-card-v1").classList.add("hidden");
        $("v2-trust-card").classList.remove("hidden");

        $("th-hosts-col4").textContent = "Daemon / Agents";
        $("th-hosts-col5").textContent = "Policy SHA-256";
        $("th-hosts-col6").textContent = "Hostname";
        $("th-wit-col3").textContent = "Tenant";
        $("th-wit-col4").textContent = "Key ID (kid)";
        $("th-wit-col8").textContent = "Prev Receipt";
        $("th-audit-col4").textContent = "OCSF Class";
        $("th-keys-col2").textContent = "Key ID";
        $("th-keys-col3").textContent = "Role & Scopes";
        $("keys-card-title").innerHTML = 'Platform 2.0 Scoped Sub-Keys (<code>intg_v2_...</code>)';
        $("keys-card-desc").innerHTML = 'Issue role-scoped Bearer tokens stored strictly as SHA-256 hashes inside TenantDO SQLite. Non-owner keys can tighten killswitch severity or notarize hashes, never loosen. Revoke any key immediately.';
        $("btn-create-key").textContent = "Issue Platform 2.0 Key";
        $("audit-card-desc").textContent = "Unlimited linearizable SQLite DO audit log (latest 25 previewed below). Download the complete OCSF v1.3 NDJSON stream in 1 click for SIEM ingestion.";
        $("witness-card-desc").textContent = "Strictly monotonic, Ed25519-signed SHA-256 hash chains persisted per host in TenantDO SQLite. Offline-verifiable via /.well-known/jwks.json.";

        const ks = d.killswitch || { mode: "OPEN", severity: 0, version: 1 };
        const ksMode = String(ks.mode || "OPEN").toUpperCase();
        const banner = $("status-banner");
        const modeMeta = {
          OPEN: { cls: "", title: "PLATFORM 2.0 — OPEN (NORMAL OPERATION)", color: "var(--green)" },
          READ_ONLY: { cls: " readonly", title: "READ_ONLY MODE — MUTATING AGENT WRITES BLOCKED", color: "var(--accent)" },
          LOCKDOWN: { cls: " warn", title: "LOCKDOWN ACTIVE — SINGLE-USE JIT GO-TOKEN REQUIRED", color: "var(--amber)" },
          KILL: { cls: " panic", title: "FLEET KILL ACTIVE — ALL CONNECTED DAEMONS HALTED", color: "var(--red)" },
        };
        const mm = modeMeta[ksMode] || modeMeta.OPEN;
        banner.className = "banner" + mm.cls;
        $("banner-title").textContent = mm.title;
        $("banner-sub").textContent = `Tenant ${d.tenant_id || state.v2Tenant} · CAS v${ks.version || 1} (${ksMode}) · Updated ${fmtTime(ks.updated_at)} by ${ks.updated_by || "—"}`;

        const plan = d.plan || { plan_tier: "default", max_hosts: 25 };
        $("badge-plan").textContent = `v2.0 DO · ${plan.plan_tier || "default"}`;
        $("badge-owner").className = "badge green";
        $("badge-owner").textContent = "Platform 2.0 · Ed25519";

        // JWKS verified badges
        const primaryKid = resolvePrimaryJwksKid();
        const jwksCount = Array.isArray(state.v2Jwks?.keys) ? state.v2Jwks.keys.length : 0;
        const jwksLabel = primaryKid
          ? `Ed25519 JWKS Verified · kid: ${primaryKid}`
          : "Ed25519 JWKS Unavailable";
        const jwksCls = primaryKid ? "badge green" : "badge amber";
        for (const id of ["badge-jwks-header", "badge-jwks-witness", "badge-jwks-keys"]) {
          $(id).className = jwksCls;
          $(id).textContent = jwksLabel;
        }
        const jwksUrl = `${defaultV2Base()}/.well-known/jwks.json`;
        $("btn-view-jwks").href = "/.well-known/jwks.json";
        $("link-v2-jwks-card").href = "/.well-known/jwks.json";
        $("badge-v2-plan-tier").textContent = `Plan: ${plan.plan_tier || "default"} (${plan.max_hosts || 25} hosts)`;
        $("v2-jwks-summary").textContent = primaryKid
          ? [
              `JWKS Endpoint: ${jwksUrl}`,
              `Active Ed25519 Key ID: ${primaryKid}`,
              `Published Public Keys: ${jwksCount} (private key 'd' never exposed)`,
              `Offline Verify CLI: node control-plane/cli/integrity-verify.mjs --chain witness.json --jwks jwks.json`,
            ].join("\n")
          : `JWKS endpoint (${jwksUrl}) returned 0 active Ed25519 keys. Signing fails closed until a key is active.`;

        // KPIs
        $("kpi-ks").textContent = ksMode;
        $("kpi-ks").style.color = mm.color;
        $("kpi-ks-sub").textContent = `CAS v${ks.version || 1} · severity ${ks.severity ?? 0}/3`;

        const hosts = Array.isArray(d.hosts) ? d.hosts : [];
        const onlineCount = hosts.filter((h) => h.last_seen_at && (Date.now() - Date.parse(h.last_seen_at)) < 300000).length;
        const maxH = plan.max_hosts >= 9999 ? "∞" : (plan.max_hosts ?? 25);
        $("kpi-hosts").textContent = `${hosts.length} / ${maxH}`;
        $("kpi-hosts-sub").textContent = `${onlineCount} online (<5m)`;
        $("host-quota-badge").textContent = `${hosts.length} / ${maxH} hosts`;

        const wit = Array.isArray(d.recent_witness) ? d.recent_witness : [];
        $("kpi-witness").textContent = String(wit.length);
        $("kpi-witness-sub").textContent = wit.length
          ? `Latest #${wit[0].seq} · kid: ${wit[0].kid}`
          : (primaryKid ? `Ed25519 · kid: ${primaryKid}` : "No receipts yet");

        const logs = Array.isArray(d.recent_audit) ? d.recent_audit : [];
        $("kpi-audit").textContent = String(logs.length);
        $("kpi-audit-sub").textContent = "OCSF v1.3 · streaming SQLite DO";

        // 4-tier CAS Killswitch UI
        $("v2-ks-version-badge").textContent = `CAS v${ks.version || 1} · ${ksMode}`;
        document.querySelectorAll("[data-v2-mode]").forEach((btn) => {
          btn.classList.toggle("active-tier", btn.dataset.v2Mode === ksMode);
        });
        $("v2-ks-meta").textContent = [
          `Current Mode: ${ksMode} (severity ${ks.severity ?? 0}/3)`,
          `CAS Version:  v${ks.version || 1}`,
          `Updated By:   ${ks.updated_by || "—"}`,
          `Updated At:   ${fmtTime(ks.updated_at)}`,
          `Reason:       ${ks.reason || "—"}`,
        ].join("\n");

        // Hosts table
        $("hosts-tbody").innerHTML = hosts.length
          ? hosts.map((h) => `<tr>
              <td><code>${esc(h.host_id)}</code></td>
              <td>${hostStatusBadge(h.last_seen_at)}</td>
              <td>${esc(h.os || "unknown")} / ${esc(h.arch || "—")}</td>
              <td><span class="badge blue">v${esc(h.daemon_version || "2.0.0")}</span> <span class="badge">${Number(h.agent_count || 0)} agents</span></td>
              <td><code title="${esc(h.policy_sha256 || "")}">${esc(shortHash(h.policy_sha256))}</code></td>
              <td><code>${esc(h.hostname || h.host_id)}</code></td>
              <td><code>${esc(fmtTime(h.last_seen_at))}</code></td>
              <td><button type="button" class="btn sm danger" data-remove-host="${esc(h.host_id)}">Remove</button></td>
            </tr>`).join("")
          : '<tr><td colspan="8" class="muted">No Platform 2.0 daemons connected yet. Run <code>integrityd</code> with the snippet below.</td></tr>';

        renderCliSnippet();

        // Witness table
        $("witness-tbody").innerHTML = wit.length
          ? wit.map((w) => `<tr>
              <td><code>#${esc(w.seq)}</code></td>
              <td><code>${esc(w.host_id)}</code></td>
              <td><code>${esc(w.tenant_id || d.tenant_id)}</code></td>
              <td><code>${esc(w.kid || "—")}</code></td>
              <td><code title="${esc(w.event_sha256)}">${esc(shortHash(w.event_sha256))}</code></td>
              <td><code title="${esc(w.receipt_sha256)}">${esc(shortHash(w.receipt_sha256))}</code></td>
              <td><span class="badge green" title="${esc(w.signature || "")}">Ed25519</span></td>
              <td><code title="${esc(w.prev_receipt_sha256)}">${esc(shortHash(w.prev_receipt_sha256))}</code></td>
              <td><code>${esc(fmtTime(w.notarized_at))}</code></td>
            </tr>`).join("")
          : '<tr><td colspan="9" class="muted">No Ed25519 Witness receipts notarized yet.</td></tr>';

        // Audit table
        renderAudit();

        // Keys table
        const keys = Array.isArray(state.v2Keys) ? state.v2Keys : [];
        $("keys-tbody").innerHTML = state.v2KeysDenied
          ? '<tr><td colspan="5" class="muted">Current token lacks <code>keys:read</code> scope (sign in with <code>tenant_owner</code> or <code>auditor</code> key to inspect sub-keys).</td></tr>'
          : keys.length
            ? keys.map((k) => {
                const active = !k.revoked_at;
                const scopePreview = Array.isArray(k.scopes) ? k.scopes.slice(0, 3).join(", ") + (k.scopes.length > 3 ? ` (+${k.scopes.length - 3})` : "") : "";
                return `<tr>
                  <td>${esc(k.label)}</td>
                  <td><code>${esc(k.key_id)}</code></td>
                  <td><span class="badge blue">${esc(k.role)}</span> <span class="dim" title="${esc((k.scopes || []).join(", "))}">${esc(scopePreview)}</span></td>
                  <td><span class="badge ${active ? "green" : "red"}">${active ? "active" : "revoked"}</span></td>
                  <td>${active
                    ? `<button type="button" class="btn sm danger" data-revoke-key="${esc(k.key_id)}">Revoke</button>`
                    : '<span class="dim">revoked</span>'}</td>
                </tr>`;
              }).join("")
            : '<tr><td colspan="5" class="muted">No sub-keys returned for this tenant.</td></tr>';
      }

      function render() {
        if (!state.data) return;
        $("auth-section").classList.add("hidden");
        $("app-section").classList.remove("hidden");
        $("demo-banner").classList.toggle("hidden", !state.demo);
        if (state.mode === "v2") renderV2();
        else renderV1();
      }

      function getFilteredAuditLogs() {
        const f = $("audit-filter").value;
        if (state.mode === "v2") {
          const logs = Array.isArray(state.data?.recent_audit) ? state.data.recent_audit : [];
          return logs.filter((ev) => {
            const act = String(ev.action || "");
            if (f === "block") return ev.outcome === "denied" || act.includes("block") || act.includes("rejected") || act.includes("violation");
            if (f === "panic") return act.startsWith("killswitch.");
            if (f === "keys") return act.startsWith("subkey.") || act.startsWith("host.") || act.startsWith("tenant.") || act.startsWith("go_token.") || act.startsWith("billing.");
            return true;
          });
        }
        const logs = Array.isArray(state.data?.audit_logs) ? state.data.audit_logs : [];
        return logs.filter((ev) => {
          if (f === "block") return ev.type === "block" || ev.type === "restore_denied";
          if (f === "panic") return ["panic", "resume", "vendor_off", "vendor_on", "scope-off", "scope-on"].includes(ev.type);
          if (f === "keys") return ["key_created", "key_revoked", "host_removed", "alert_updated"].includes(ev.type);
          return true;
        });
      }

      function renderAudit() {
        const filtered = getFilteredAuditLogs();
        if (state.mode === "v2") {
          $("audit-tbody").innerHTML = filtered.length
            ? filtered.map((ev) => {
                const isErr = ev.outcome === "denied" || ev.outcome === "conflict" || String(ev.action || "").includes("revoke") || String(ev.action || "").includes("delete");
                const isOk = ev.outcome === "success" && (String(ev.action || "").includes("issue") || String(ev.action || "").includes("loosen") || String(ev.action || "").includes("create"));
                const cls = isErr ? "red" : isOk ? "green" : "blue";
                const detailStr = ev.details && typeof ev.details === "object"
                  ? Object.entries(ev.details).map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : v}`).join(" · ")
                  : "";
                return `<tr>
                  <td><code>${esc(fmtTime(ev.ts))}</code></td>
                  <td><span class="badge ${cls}">${esc(ev.action)}</span> <span class="dim">${esc(ev.outcome || "")}</span></td>
                  <td><code>${esc(ev.actor_type)}:${esc(ev.actor_id)}</code></td>
                  <td><code>OCSF ${esc(ev.ocsf_class_uid)} (sev ${esc(ev.severity_id)})</code></td>
                  <td><code>${esc(ev.target || "—")}</code></td>
                  <td style="font-size: 12px;">${esc(detailStr || "—")}</td>
                </tr>`;
              }).join("")
            : '<tr><td colspan="6" class="muted">No matching OCSF audit events.</td></tr>';
          return;
        }
        $("audit-tbody").innerHTML = filtered.length
          ? filtered.map((ev) => {
              const cls = ["panic", "block", "restore_denied", "vendor_off", "scope-off", "key_revoked", "host_removed"].includes(ev.type)
                ? "red"
                : ["resume", "vendor_on", "scope-on", "key_created"].includes(ev.type)
                  ? "green"
                  : "blue";
              return `<tr>
                <td><code>${esc(fmtTime(ev.ts_utc))}</code></td>
                <td><span class="badge ${cls}">${esc(ev.type)}</span></td>
                <td><code>${esc(ev.actor)}</code></td>
                <td><code>${esc(ev.host_id || "—")}</code></td>
                <td><code>${esc(ev.target || "—")}</code></td>
                <td>${esc(ev.detail || "")}</td>
              </tr>`;
            }).join("")
          : '<tr><td colspan="6" class="muted">No matching audit events.</td></tr>';
      }

      async function loadOverview() {
        if (state.demo) { render(); return; }
        if (state.mode === "v2") {
          const [ovRes, jwksRes, keysRes] = await Promise.all([
            apiV2("/api/v2/overview"),
            apiV2("/.well-known/jwks.json", { public: true }).catch(() => ({ ok: false, data: null })),
            apiV2("/api/v2/keys").catch(() => ({ ok: false, status: 0, data: null })),
          ]);
          if (!ovRes.ok) {
            throw new Error(ovRes.data?.message || ovRes.data?.error || `HTTP ${ovRes.status}`);
          }
          state.data = ovRes.data;
          state.v2Jwks = jwksRes && jwksRes.ok && Array.isArray(jwksRes.data?.keys) ? jwksRes.data : null;
          state.v2Keys = keysRes && keysRes.ok && Array.isArray(keysRes.data?.keys) ? keysRes.data.keys : [];
          state.v2KeysDenied = Boolean(keysRes && keysRes.status === 403);
          render();
          return;
        }
        const res = await api("/api/v1/dashboard/overview");
        if (!res.ok) {
          throw new Error(res.data?.error || `HTTP ${res.status}`);
        }
        state.data = res.data;
        render();
      }

      async function runKillswitch(action, target = "") {
        const reason = $("panic-reason").value.trim();
        if (state.demo) {
          const ks = state.data.killswitch;
          const dv = new Set(ks.disabled_vendors);
          const ds = new Set(ks.disabled_scopes);
          if (action === "panic") ks.master_panic = true;
          else if (action === "resume") ks.master_panic = false;
          else if (action === "off") dv.add(target);
          else if (action === "on") dv.delete(target);
          else if (action === "scope-off") ds.add(target);
          else if (action === "scope-on") ds.delete(target);
          ks.disabled_vendors = [...dv].sort();
          ks.disabled_scopes = [...ds].sort();
          ks.version += 1;
          ks.updated_utc = new Date().toISOString();
          ks.updated_by = "owner:demo";
          state.data.audit_logs.unshift({
            ts_utc: ks.updated_utc,
            type: action === "off" ? "vendor_off" : action === "on" ? "vendor_on" : action,
            actor: "owner:demo",
            host_id: null,
            target: target || null,
            detail: reason || `Demo ${action} ${target}`.trim(),
          });
          render();
          toast(`Demo: ${action.toUpperCase()} applied (v${ks.version})`, "ok");
          return;
        }
        const res = await api("/api/v1/killswitch/state", {
          method: "POST",
          body: { action, target, reason, actor: "dashboard-web" },
        });
        if (!res.ok) {
          toast(res.data?.error || `Action failed (HTTP ${res.status})`, "err");
          return;
        }
        toast(`Killswitch ${action.toUpperCase()} applied (v${res.data.state?.version || "?"})`, "ok");
        await loadOverview();
      }

      async function runV2Killswitch(targetMode) {
        const currentKs = state.data?.killswitch || { mode: "OPEN", version: 1, severity: 0 };
        const expectedVersion = Number(currentKs.version || 1);
        const rawReason = $("v2-ks-reason").value.trim();
        const reason = rawReason.length >= 3 ? rawReason : `Dashboard CAS transition to ${targetMode}`;
        const sevMap = { OPEN: 0, READ_ONLY: 1, LOCKDOWN: 2, KILL: 3 };

        if (state.demo) {
          const prevMode = currentKs.mode;
          currentKs.mode = targetMode;
          currentKs.severity = sevMap[targetMode] ?? 0;
          currentKs.version = expectedVersion + 1;
          currentKs.reason = reason;
          currentKs.updated_at = new Date().toISOString();
          currentKs.updated_by = "tenant_owner:demo";
          state.data.recent_audit.unshift({
            seq: (state.data.recent_audit[0]?.seq || 1) + 1,
            event_id: "evt_demo_" + Date.now().toString(36),
            ts: currentKs.updated_at,
            actor_type: "tenant_owner",
            actor_id: "demo",
            action: (sevMap[targetMode] ?? 0) > (sevMap[prevMode] ?? 0) ? "killswitch.tighten" : "killswitch.loosen",
            target: "killswitch",
            outcome: "success",
            ocsf_class_uid: 3004,
            severity_id: targetMode === "KILL" ? 4 : 2,
            details: { previous_mode: prevMode, new_mode: targetMode, new_version: currentKs.version, reason },
          });
          render();
          toast(`Demo v2.0: Killswitch -> ${targetMode} (CAS v${currentKs.version})`, "ok");
          return;
        }

        const res = await apiV2("/api/v2/killswitch", {
          method: "POST",
          body: { mode: targetMode, expectedVersion, reason },
        });
        if (!res.ok) {
          const msg = res.data?.message || res.data?.error || `CAS update failed (HTTP ${res.status})`;
          toast(msg, "err");
          if (res.status === 409) {
            await loadOverview().catch(() => {});
          }
          return;
        }
        toast(`Killswitch -> ${res.data.mode} (CAS v${res.data.version})`, "ok");
        await loadOverview();
      }

      async function downloadV2OcsfAudit() {
        const tenantId = state.data?.tenant_id || state.v2Tenant || "tenant";
        if (state.demo) {
          const rows = Array.isArray(state.data?.recent_audit) ? state.data.recent_audit : [];
          const ndjson = rows.map((r) => JSON.stringify({
            ocsf_version: "1.3.0",
            class_uid: r.ocsf_class_uid,
            category_uid: Math.floor(r.ocsf_class_uid / 1000),
            severity_id: r.severity_id,
            time: r.ts,
            seq: r.seq,
            metadata: { uid: r.event_id, product: { name: "Integrity Platform", vendor_name: "Integrity", version: "2.0.0" }, tenant_uid: tenantId },
            actor: { type: r.actor_type, uid: r.actor_id },
            activity_name: r.action,
            target: r.target,
            status: r.outcome,
            unmapped: r.details || {},
          })).join("\n") + "\n";
          downloadFile(`integrity-ocsf-v1.3-${tenantId}.ndjson`, ndjson, "application/x-ndjson;charset=utf-8");
          toast(`Demo: downloaded ${rows.length} OCSF v1.3 NDJSON events`, "ok");
          return;
        }
        const res = await apiV2("/api/v2/audit/export", { rawText: true });
        if (!res.ok) {
          toast(`OCSF export failed (HTTP ${res.status})`, "err");
          return;
        }
        const lineCount = res.text ? res.text.trim().split(/\r?\n/).filter(Boolean).length : 0;
        downloadFile(`integrity-ocsf-v1.3-${tenantId}.ndjson`, res.text || "", "application/x-ndjson;charset=utf-8");
        toast(`Downloaded OCSF v1.3 NDJSON (${lineCount} events)`, "ok");
      }

      function openGoModal() {
        $("go-mint-err").textContent = "";
        $("go-mint-result").classList.add("hidden");
        $("go-modal").classList.remove("hidden");
        $("go-category").focus();
      }

      function closeGoModal() {
        $("go-modal").classList.add("hidden");
      }

      // Sign-in mode toggle & auto-switch on intg_v2_ paste
      document.querySelectorAll("[data-auth-mode]").forEach((btn) => {
        btn.addEventListener("click", () => setAuthMode(btn.dataset.authMode));
      });

      $("in-license").addEventListener("input", () => {
        const val = $("in-license").value.trim();
        if (val.startsWith("intg_v2_")) {
          setAuthMode("v2");
          $("in-v2-token").value = val;
          $("in-license").value = "";
          $("in-v2-tenant").focus();
          toast("Detected Platform 2.0 token (intg_v2_...) — switched to v2.0 Ed25519 mode", "ok");
        }
      });

      // Live SHA-256 preview in Mint JIT GO-Token modal
      $("go-command").addEventListener("input", async () => {
        const cmd = $("go-command").value.trim();
        if (!cmd) {
          $("go-cmd-hash-preview").textContent = "No command binding (valid for any command in selected category)";
          return;
        }
        try {
          const hex = await sha256HexBrowser(cmd);
          $("go-cmd-hash-preview").textContent = `Local command_sha256: ${hex}`;
        } catch {
          $("go-cmd-hash-preview").textContent = "Web Crypto SHA-256 unavailable in this context";
        }
      });

      // Event listeners
      $("login-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        $("login-err").textContent = "";
        state.demo = false;

        if (state.mode === "v2") {
          state.v2Tenant = $("in-v2-tenant").value.trim();
          state.v2Token = $("in-v2-token").value.trim();
          if (!state.v2Tenant || !state.v2Token) {
            $("login-err").textContent = "Tenant ID and Bearer Token (intg_v2_...) are required.";
            return;
          }
          try {
            await loadOverview();
            sessionStorage.setItem("ih_mode", "v2");
            sessionStorage.setItem("ih_v2_tenant", state.v2Tenant);
            sessionStorage.setItem("ih_v2_token", state.v2Token);
            toast("Connected to Platform 2.0 (SQLite DO + Ed25519)", "ok");
          } catch (err) {
            $("login-err").textContent = err.message;
          }
          return;
        }

        state.licenseKey = $("in-license").value.trim();
        state.ownerToken = $("in-owner").value.trim();
        try {
          await loadOverview();
          sessionStorage.setItem("ih_mode", "v1");
          sessionStorage.setItem("ih_lic", state.licenseKey);
          if (state.ownerToken) sessionStorage.setItem("ih_own", state.ownerToken);
          else sessionStorage.removeItem("ih_own");
          toast("Connected to Integrity Harness Control Plane", "ok");
        } catch (err) {
          $("login-err").textContent = err.message;
        }
      });

      $("btn-demo").addEventListener("click", () => {
        stopAutoRefresh();
        state.demo = true;
        if (state.mode === "v2") {
          const demoV2 = makeV2DemoData();
          state.v2Tenant = demoV2.overview.tenant_id;
          state.v2Jwks = demoV2.jwks;
          state.v2Keys = demoV2.keys;
          state.v2KeysDenied = false;
          state.data = demoV2.overview;
          render();
          toast("Platform 2.0 Demo Mode active — 4-tier CAS, Ed25519 JWKS & JIT GO-Tokens work locally", "ok");
        } else {
          state.data = makeDemoData();
          render();
          toast("Demo Mode active — all controls work locally", "ok");
        }
      });

      $("btn-exit-demo").addEventListener("click", () => {
        stopAutoRefresh();
        state.demo = false;
        state.data = null;
        $("app-section").classList.add("hidden");
        $("auth-section").classList.remove("hidden");
      });

      $("btn-signout").addEventListener("click", () => {
        stopAutoRefresh();
        sessionStorage.removeItem("ih_mode");
        sessionStorage.removeItem("ih_lic");
        sessionStorage.removeItem("ih_own");
        sessionStorage.removeItem("ih_v2_tenant");
        sessionStorage.removeItem("ih_v2_token");
        sessionStorage.removeItem("ih_v2_base");
        state.demo = false;
        state.licenseKey = "";
        state.ownerToken = "";
        state.v2Tenant = "";
        state.v2Token = "";
        state.v2Jwks = null;
        state.v2Keys = [];
        state.v2KeysDenied = false;
        state.data = null;
        state.lastMintedKey = "";
        state.lastMintedGoToken = "";
        state.lastMintedGoCmd = "";
        $("in-license").value = "";
        $("in-owner").value = "";
        $("in-v2-tenant").value = "";
        $("in-v2-token").value = "";
        $("in-v2-base").value = defaultV2Base();
        $("in-unlock-token").value = "";
        $("unlock-bar").classList.add("hidden");
        $("minted-key-wrap").classList.add("hidden");
        $("go-modal").classList.add("hidden");
        $("app-section").classList.add("hidden");
        $("auth-section").classList.remove("hidden");
        toast("Signed out and cleared session keys", "ok");
      });

      // Clean inline masked password unlock bar (replaces window.prompt)
      $("btn-unlock-inline").addEventListener("click", () => {
        $("unlock-bar").classList.toggle("hidden");
        if (!$("unlock-bar").classList.contains("hidden")) {
          $("in-unlock-token").focus();
        }
      });

      $("btn-unlock-cancel").addEventListener("click", () => {
        $("in-unlock-token").value = "";
        $("unlock-bar").classList.add("hidden");
      });

      $("unlock-bar").addEventListener("submit", async (e) => {
        e.preventDefault();
        const tok = $("in-unlock-token").value.trim();
        if (!tok) return;
        state.ownerToken = tok;
        sessionStorage.setItem("ih_own", state.ownerToken);
        $("in-unlock-token").value = "";
        try {
          await loadOverview();
          toast(
            state.data?.owner_unlocked ? "Owner controls unlocked!" : "Owner token did not match this license.",
            state.data?.owner_unlocked ? "ok" : "err"
          );
        } catch (err) {
          toast(err.message, "err");
        }
      });

      $("btn-auto-refresh").addEventListener("click", toggleAutoRefresh);

      $("btn-refresh").addEventListener("click", async () => {
        try { await loadOverview(); toast("Dashboard refreshed", "ok"); } catch (e) { toast(e.message, "err"); }
      });

      // Big Red PANIC confirmation modal (works for both v1.3 Master Panic and v2.0 KILL CAS)
      function openPanicConfirmModal() {
        const isV2 = state.mode === "v2";
        const reason = isV2
          ? ($("v2-ks-reason").value.trim() || "Emergency fleet KILL triggered from Platform 2.0 Dashboard")
          : ($("panic-reason").value.trim() || "Fleet panic triggered from Cloud Dashboard");
        $("panic-modal-title").textContent = isV2 ? "Confirm Fleet KILL (CAS Panic)" : "Confirm Fleet Master PANIC";
        $("panic-modal-desc").innerHTML = isV2
          ? `This will immediately transition TenantDO killswitch to <strong>KILL</strong> (CAS v${Number(state.data?.killswitch?.version || 1)} &rarr; v${Number(state.data?.killswitch?.version || 1) + 1}). Agents and operators cannot loosen KILL — only a <code>tenant_owner</code> key can restore.`
          : `This will immediately activate <strong>Master Panic</strong> across all connected hosts and dispatch configured Telegram/Slack alerts. Agents cannot clear Panic — restoring access requires your <code>IHO-...</code> Owner Unlock Token.`;
        $("btn-panic-confirm").textContent = isV2 ? "CONFIRM FLEET KILL" : "CONFIRM MASTER PANIC";
        $("panic-modal-reason").textContent = `Reason: ${reason}`;
        $("panic-modal").classList.remove("hidden");
      }

      $("btn-panic").addEventListener("click", openPanicConfirmModal);
      $("btn-v2-panic").addEventListener("click", openPanicConfirmModal);
      $("btn-panic-cancel").addEventListener("click", () => {
        $("panic-modal").classList.add("hidden");
      });
      $("panic-modal").addEventListener("click", (e) => {
        if (e.target === $("panic-modal")) $("panic-modal").classList.add("hidden");
      });
      $("btn-panic-confirm").addEventListener("click", async () => {
        $("panic-modal").classList.add("hidden");
        if (state.mode === "v2") await runV2Killswitch("KILL");
        else await runKillswitch("panic");
      });

      $("btn-resume").addEventListener("click", () => runKillswitch("resume"));

      // Mint JIT GO-Token modal triggers & form
      $("btn-open-go-modal").addEventListener("click", openGoModal);
      $("btn-open-go-modal-card").addEventListener("click", openGoModal);
      $("btn-go-cancel").addEventListener("click", closeGoModal);
      $("go-modal").addEventListener("click", (e) => {
        if (e.target === $("go-modal")) closeGoModal();
      });

      $("go-mint-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        $("go-mint-err").textContent = "";
        const category = $("go-category").value;
        const rawTtl = Number($("go-ttl").value);
        const ttl_seconds = Math.min(900, Math.max(60, Number.isFinite(rawTtl) ? Math.floor(rawTtl) : 300));
        const rawCmd = $("go-command").value.trim();
        const issued_to = $("go-issued-to").value.trim() || undefined;
        let command_sha256;
        if (rawCmd) {
          command_sha256 = await sha256HexBrowser(rawCmd);
        }

        let issued;
        if (state.demo) {
          const fakeHeader = btoa(JSON.stringify({ alg: "EdDSA", typ: "IGOT+jwt", kid: "witness-staging-2026-11-30" })).replace(/=+$/, "");
          const iat = Math.floor(Date.now() / 1000);
          const exp = iat + ttl_seconds;
          const nonce = "go_nonce_demo_" + Math.random().toString(16).slice(2, 18);
          const fakePayload = btoa(JSON.stringify({ tenant_id: state.v2Tenant || "tenant-acme-prod", nonce, category, ...(command_sha256 ? { command_sha256 } : {}), iat, exp })).replace(/=+$/, "");
          issued = {
            token: `${fakeHeader}.${fakePayload}.DEMO_ED25519_SIG_PREVIEW_ONLY`,
            kid: "witness-staging-2026-11-30",
            nonce,
            category,
            ttl_seconds,
            expires_at: new Date(exp * 1000).toISOString(),
          };
        } else {
          const body = { category, ttl_seconds };
          if (command_sha256) body.command_sha256 = command_sha256;
          if (issued_to) body.issued_to = issued_to;
          const res = await apiV2("/api/v2/go/issue", { method: "POST", body });
          if (!res.ok) {
            $("go-mint-err").textContent = res.data?.message || res.data?.error || `Mint failed (HTTP ${res.status})`;
            return;
          }
          issued = res.data;
        }

        const tokenStr = String(issued.token || "");
        const cmdArg = rawCmd ? rawCmd.replace(/"/g, '\\"') : `<your-${category}-command>`;
        const cliCmd = [
          `integrity hook --format claude --go-token "${tokenStr}" --command "${cmdArg}"`,
          ``,
          `# Or export for an active agent session (single-use nonce burned on 1st call):`,
          `export INTEGRITY_GO_TOKEN="${tokenStr}"`,
        ].join("\n");

        state.lastMintedGoToken = tokenStr;
        state.lastMintedGoCmd = `integrity hook --format claude --go-token "${tokenStr}" --command "${cmdArg}"`;
        $("go-result-meta").textContent = `kid: ${issued.kid || "—"} · expires: ${fmtTime(issued.expires_at)}`;
        $("go-token-box").textContent = tokenStr;
        $("go-cmd-box").textContent = cliCmd;
        $("go-mint-result").classList.remove("hidden");
        toast(`Minted single-use ${category} JIT GO-Token (${issued.ttl_seconds || ttl_seconds}s)`, "ok");
        if (!state.demo) {
          loadOverview().catch(() => {});
        }
      });

      $("btn-copy-go-token").addEventListener("click", () => {
        if (state.lastMintedGoToken) {
          copyText(state.lastMintedGoToken, $("btn-copy-go-token"), "Copy Token");
        }
      });
      $("btn-copy-go-cmd").addEventListener("click", () => {
        if (state.lastMintedGoCmd) {
          copyText(state.lastMintedGoCmd, $("btn-copy-go-cmd"), "Copy Command");
        }
      });

      // OCSF v1.3 NDJSON export buttons (v2.0)
      $("btn-export-ocsf-ndjson").addEventListener("click", downloadV2OcsfAudit);
      $("btn-v2-export-ocsf-quick").addEventListener("click", downloadV2OcsfAudit);
      $("btn-v2-export-ocsf-keys").addEventListener("click", downloadV2OcsfAudit);

      // CLI snippet shell toggle & copy
      $("btn-copy-cli").addEventListener("click", () => {
        copyText($("cli-connect-snippet").textContent || "", $("btn-copy-cli"), "Copy Snippet");
      });
      $("btn-copy-minted-key").addEventListener("click", () => {
        if (state.lastMintedKey) {
          copyText(state.lastMintedKey, $("btn-copy-minted-key"), "Copy Agent Key");
        }
      });

      // Export Witness JSON & Audit JSON/CSV
      $("btn-export-witness-json").addEventListener("click", () => {
        const wit = Array.isArray(state.data?.recent_witness) ? state.data.recent_witness : [];
        downloadFile(
          `integrity-witness-${state.data?.tenant_id || "fleet"}.json`,
          JSON.stringify(wit, null, 2),
          "application/json;charset=utf-8"
        );
        toast(`Exported ${wit.length} Witness receipts (JSON)`, "ok");
      });

      $("btn-export-audit-json").addEventListener("click", () => {
        const logs = getFilteredAuditLogs();
        downloadFile(
          `integrity-audit-${state.data?.tenant_id || "fleet"}.json`,
          JSON.stringify(logs, null, 2),
          "application/json;charset=utf-8"
        );
        toast(`Exported ${logs.length} audit events (JSON)`, "ok");
      });

      $("btn-export-audit-csv").addEventListener("click", () => {
        const logs = getFilteredAuditLogs();
        if (state.mode === "v2") {
          const header = ["ts", "action", "outcome", "actor_type", "actor_id", "ocsf_class_uid", "target", "details"].join(",");
          const rows = logs.map((ev) =>
            [ev.ts, ev.action, ev.outcome, ev.actor_type, ev.actor_id, ev.ocsf_class_uid, ev.target || "", JSON.stringify(ev.details || {})].map(csvEscape).join(",")
          );
          downloadFile(
            `integrity-audit-${state.data?.tenant_id || "fleet"}.csv`,
            [header, ...rows].join("\n"),
            "text/csv;charset=utf-8"
          );
          toast(`Exported ${logs.length} audit events (CSV)`, "ok");
          return;
        }
        const header = ["ts_utc", "type", "actor", "host_id", "target", "detail"].join(",");
        const rows = logs.map((ev) =>
          [ev.ts_utc, ev.type, ev.actor, ev.host_id || "", ev.target || "", ev.detail || ""].map(csvEscape).join(",")
        );
        downloadFile(
          `integrity-audit-${state.data?.tenant_id || "fleet"}.csv`,
          [header, ...rows].join("\n"),
          "text/csv;charset=utf-8"
        );
        toast(`Exported ${logs.length} audit events (CSV)`, "ok");
      });

      document.addEventListener("click", async (e) => {
        const tabBtn = e.target.closest(".tab");
        if (tabBtn) {
          document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
          document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
          tabBtn.classList.add("active");
          $(tabBtn.dataset.tab).classList.add("active");
          return;
        }
        const shellBtn = e.target.closest("[data-cli-shell]");
        if (shellBtn) {
          state.cliShell = shellBtn.dataset.cliShell || "bash";
          document.querySelectorAll("[data-cli-shell]").forEach((b) => {
            b.classList.toggle("active", b === shellBtn);
          });
          renderCliSnippet();
          return;
        }
        const v2ModeBtn = e.target.closest("[data-v2-mode]");
        if (v2ModeBtn) {
          const targetMode = v2ModeBtn.dataset.v2Mode;
          if (targetMode === "KILL") {
            openPanicConfirmModal();
          } else {
            await runV2Killswitch(targetMode);
          }
          return;
        }
        const ksBtn = e.target.closest("[data-ks-action]");
        if (ksBtn) {
          await runKillswitch(ksBtn.dataset.ksAction, ksBtn.dataset.ksTarget);
          return;
        }
        const rmHostBtn = e.target.closest("[data-remove-host]");
        if (rmHostBtn) {
          const hostId = rmHostBtn.dataset.removeHost;
          if (!confirm(`Remove host '${hostId}' from Connected Hosts? This frees 1 plan host slot.`)) return;
          if (state.demo) {
            state.data.hosts = state.data.hosts.filter((h) => h.host_id !== hostId);
            if (state.mode === "v2") {
              state.data.host_count = state.data.hosts.length;
              state.data.recent_audit.unshift({
                seq: (state.data.recent_audit[0]?.seq || 1) + 1,
                event_id: "evt_demo_" + Date.now().toString(36),
                ts: new Date().toISOString(),
                actor_type: "tenant_owner",
                actor_id: "demo",
                action: "host.delete",
                target: hostId,
                outcome: "success",
                ocsf_class_uid: 6003,
                severity_id: 2,
                details: {},
              });
            } else {
              state.data.audit_logs.unshift({
                ts_utc: new Date().toISOString(),
                type: "host_removed",
                actor: "owner:demo",
                host_id: hostId,
                target: hostId,
                detail: `Removed host '${hostId}' from connected fleet`,
              });
            }
            render();
            toast(`Demo: removed host ${hostId}`, "ok");
            return;
          }
          if (state.mode === "v2") {
            const res = await apiV2(`/api/v2/hosts/${encodeURIComponent(hostId)}`, { method: "DELETE" });
            if (!res.ok) { toast(res.data?.message || res.data?.error || "Host removal failed", "err"); return; }
            toast(`Removed host ${hostId}`, "ok");
            await loadOverview();
            return;
          }
          const res = await api(`/api/v1/hosts/heartbeat?host_id=${encodeURIComponent(hostId)}`, { method: "DELETE" });
          if (!res.ok) { toast(res.data?.error || "Host removal failed", "err"); return; }
          toast(`Removed host ${hostId}`, "ok");
          await loadOverview();
          return;
        }
        const revBtn = e.target.closest("[data-revoke-key]");
        if (revBtn) {
          const id = revBtn.dataset.revokeKey;
          if (!confirm(`Revoke scoped key ${id}? That machine or operator will lose access immediately.`)) return;
          if (state.demo) {
            if (state.mode === "v2") {
              const k = state.v2Keys.find((x) => x.key_id === id);
              if (k) k.revoked_at = new Date().toISOString();
              state.data.recent_audit.unshift({
                seq: (state.data.recent_audit[0]?.seq || 1) + 1,
                event_id: "evt_demo_" + Date.now().toString(36),
                ts: new Date().toISOString(),
                actor_type: "tenant_owner",
                actor_id: "demo",
                action: "subkey.revoke",
                target: id,
                outcome: "success",
                ocsf_class_uid: 3004,
                severity_id: 3,
                details: { label: k?.label },
              });
            } else {
              const k = state.data.subkeys.find((x) => x.subkey_id === id);
              if (k) k.status = "revoked";
              state.data.audit_logs.unshift({ ts_utc: new Date().toISOString(), type: "key_revoked", actor: "owner:demo", host_id: k?.host_id || null, target: id, detail: `Revoked ${k?.label}` });
            }
            render();
            toast(`Demo: revoked ${id}`, "ok");
            return;
          }
          if (state.mode === "v2") {
            const res = await apiV2(`/api/v2/keys/${encodeURIComponent(id)}`, { method: "DELETE" });
            if (!res.ok) { toast(res.data?.message || res.data?.error || "Revoke failed", "err"); return; }
            toast(`Revoked key ${id}`, "ok");
            await loadOverview();
            return;
          }
          const res = await api(`/api/v1/keys/manage?subkey_id=${encodeURIComponent(id)}`, { method: "DELETE" });
          if (!res.ok) { toast(res.data?.error || "Revoke failed", "err"); return; }
          toast(`Revoked sub-key ${id}`, "ok");
          await loadOverview();
        }
      });

      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          $("panic-modal").classList.add("hidden");
          $("go-modal").classList.add("hidden");
        }
      });

      $("audit-filter").addEventListener("change", renderAudit);

      $("create-key-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const label = $("new-key-label").value.trim();
        if (!label) return;

        if (state.mode === "v2") {
          const role = $("new-key-role").value || "daemon";
          const scopes = V2_ROLE_SCOPES[role] || V2_ROLE_SCOPES.daemon;
          if (state.demo) {
            const fake = "intg_v2_demo_" + Math.random().toString(16).slice(2) + Math.random().toString(16).slice(2);
            state.lastMintedKey = fake;
            state.v2Keys.unshift({
              key_id: "key_demo_" + Date.now().toString(36),
              label,
              role,
              scopes,
              created_by: "demo",
              created_at: new Date().toISOString(),
              revoked_at: null,
              expires_at: null,
            });
            $("minted-key-box").textContent = `NEW DEMO PLATFORM 2.0 KEY (shown once · role=${role}):\n${fake}`;
            $("minted-key-wrap").classList.remove("hidden");
            $("new-key-label").value = "";
            render();
            toast(`Demo v2.0: issued ${role} key`, "ok");
            return;
          }
          const res = await apiV2("/api/v2/keys", { method: "POST", body: { label, role, scopes } });
          if (!res.ok) { toast(res.data?.message || res.data?.error || "Key creation failed", "err"); return; }
          state.lastMintedKey = String(res.data.token || "");
          $("minted-key-box").textContent = `COPY NOW — SHOWN ONCE ONLY (${res.data.label} · role=${res.data.role}):\n${res.data.token}\n\nexport INTEGRITY_BEARER_TOKEN="${res.data.token}"`;
          $("minted-key-wrap").classList.remove("hidden");
          $("new-key-label").value = "";
          toast(`Issued Platform 2.0 ${res.data.role} key!`, "ok");
          await loadOverview();
          return;
        }

        const hostId = $("new-key-host").value.trim() || null;
        if (state.demo) {
          const fake = "IHA-DEMO-7A2F-91C0-44B8-E112-8801-33FA-9012";
          state.lastMintedKey = fake;
          state.data.subkeys.unshift({ subkey_id: "sk_demo_" + Date.now().toString(36), label, host_id: hostId, prefix: "IHA-DEMO-7A...9012", status: "active", created_utc: new Date().toISOString() });
          $("minted-key-box").textContent = `NEW DEMO AGENT KEY (shown once):\n${fake}`;
          $("minted-key-wrap").classList.remove("hidden");
          $("new-key-label").value = "";
          $("new-key-host").value = "";
          render();
          toast("Demo: issued scoped agent sub-key", "ok");
          return;
        }
        const res = await api("/api/v1/keys/manage", { method: "POST", body: { label, host_id: hostId } });
        if (!res.ok) { toast(res.data?.error || "Key creation failed", "err"); return; }
        state.lastMintedKey = String(res.data.agent_key || "");
        $("minted-key-box").textContent = `COPY NOW — SHOWN ONCE ONLY (${res.data.label}):\n${res.data.agent_key}\n\nexport INTEGRITY_LICENSE_KEY="${res.data.agent_key}"`;
        $("minted-key-wrap").classList.remove("hidden");
        $("new-key-label").value = "";
        $("new-key-host").value = "";
        toast("Issued scoped agent sub-key!", "ok");
        await loadOverview();
      });

      $("alerts-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const events = [];
        if ($("ev-panic").checked) events.push("panic");
        if ($("ev-resume").checked) events.push("resume");
        if ($("ev-block").checked) events.push("block");
        const body = { events };
        const tgTok = $("al-tg-token").value.trim();
        const tgChat = $("al-tg-chat").value.trim();
        const slack = $("al-slack-url").value.trim();
        if (tgTok) body.telegram_bot_token = tgTok;
        if (tgChat) body.telegram_chat_id = tgChat;
        if (slack) body.slack_webhook_url = slack;

        if (state.demo) {
          state.data.alerts.events = events;
          if (tgChat) { state.data.alerts.telegram_configured = true; state.data.alerts.telegram_chat_id = tgChat; }
          if (slack) { state.data.alerts.slack_configured = true; state.data.alerts.slack_host = "hooks.slack.com"; }
          render();
          toast("Demo: alert settings saved", "ok");
          return;
        }
        const res = await api("/api/v1/alerts/config", { method: "POST", body });
        if (!res.ok) { toast(res.data?.error || "Failed to save alerts", "err"); return; }
        $("al-tg-token").value = "";
        $("al-slack-url").value = "";
        toast("Alert webhook settings saved!", "ok");
        await loadOverview();
      });

      $("btn-clear-tg").addEventListener("click", async () => {
        if (!confirm("Clear saved Telegram bot token and chat ID?")) return;
        if (state.demo) {
          state.data.alerts.telegram_configured = false;
          state.data.alerts.telegram_chat_id = "";
          $("al-tg-token").value = "";
          $("al-tg-chat").value = "";
          render();
          toast("Demo: Telegram alert credentials cleared", "ok");
          return;
        }
        const res = await api("/api/v1/alerts/config", {
          method: "POST",
          body: { telegram_bot_token: "", telegram_chat_id: "" },
        });
        if (!res.ok) { toast(res.data?.error || "Failed to clear Telegram", "err"); return; }
        $("al-tg-token").value = "";
        $("al-tg-chat").value = "";
        toast("Telegram alert credentials cleared", "ok");
        await loadOverview();
      });

      $("btn-clear-slack").addEventListener("click", async () => {
        if (!confirm("Clear saved Slack / Discord webhook URL?")) return;
        if (state.demo) {
          state.data.alerts.slack_configured = false;
          state.data.alerts.slack_host = "";
          $("al-slack-url").value = "";
          render();
          toast("Demo: Slack/Webhook URL cleared", "ok");
          return;
        }
        const res = await api("/api/v1/alerts/config", {
          method: "POST",
          body: { slack_webhook_url: "" },
        });
        if (!res.ok) { toast(res.data?.error || "Failed to clear Slack webhook", "err"); return; }
        $("al-slack-url").value = "";
        toast("Slack / Discord webhook URL cleared", "ok");
        await loadOverview();
      });

      $("btn-test-alert").addEventListener("click", async () => {
        if (state.demo) { toast("Demo: test alert simulated (Telegram: sent, Slack: sent)", "ok"); return; }
        const res = await api("/api/v1/alerts/config", { method: "POST", body: { action: "test" } });
        if (!res.ok) { toast(res.data?.error || "Test alert failed", "err"); return; }
        const r = res.data.test_result || {};
        const tg = r.telegram || "skipped";
        const sl = r.slack || "skipped";
        const isErr =
          tg === "error" ||
          sl === "error" ||
          String(tg).startsWith("http_") ||
          String(sl).startsWith("http_") ||
          (tg === "skipped" && sl === "skipped");
        toast(`Test alert — Telegram: ${tg}, Slack: ${sl}`, isErr ? "err" : "ok");
      });

      // Initialize default mode & restore session if present or open demo via ?demo=1
      setAuthMode("v1");
      const params = new URLSearchParams(location.search);
      const savedMode = sessionStorage.getItem("ih_mode");
      const savedLic = sessionStorage.getItem("ih_lic");
      const savedV2Tok = sessionStorage.getItem("ih_v2_token");
      const savedV2Ten = sessionStorage.getItem("ih_v2_tenant");
      if (params.get("mode") === "v2") {
        setAuthMode("v2");
      }
      if (params.get("demo") === "1") {
        $("btn-demo").click();
      } else if (savedMode === "v2" && savedV2Tok && savedV2Ten) {
        setAuthMode("v2");
        state.v2Tenant = savedV2Ten;
        state.v2Token = savedV2Tok;
        loadOverview().catch(() => {
          sessionStorage.removeItem("ih_mode");
          sessionStorage.removeItem("ih_v2_tenant");
          sessionStorage.removeItem("ih_v2_token");
        });
      } else if (savedLic) {
        state.licenseKey = savedLic;
        state.ownerToken = sessionStorage.getItem("ih_own") || "";
        loadOverview().catch(() => {
          sessionStorage.removeItem("ih_lic");
          sessionStorage.removeItem("ih_own");
        });
      }
    })();
