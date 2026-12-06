(() => {
  "use strict";

  const form = document.getElementById("radar-form");
  const input = document.getElementById("handle-input");
  const scanBtn = document.getElementById("scan-btn");
  const statusBanner = document.getElementById("status-banner");
  const resultArea = document.getElementById("result-area");
  const coverageNote = document.getElementById("coverage-note");
  const endpointPreview = document.getElementById("endpoint-preview");
  const pasteInput = document.getElementById("paste-posts-input");
  const pasteScanBtn = document.getElementById("paste-scan-btn");
  const resHandle = document.getElementById("res-handle");
  const resProfileLink = document.getElementById("res-profile-link");
  const resDisplayName = document.getElementById("res-display-name");
  const resVerdictBadge = document.getElementById("res-verdict-badge");
  const resActorMeta = document.getElementById("res-actor-meta");
  const resArchetype = document.getElementById("res-archetype");
  const resAction = document.getElementById("res-action");
  const resScore = document.getElementById("res-score");
  const resProb = document.getElementById("res-prob");
  const resGaugeFill = document.getElementById("res-gauge-fill");
  const resActiveFamilies = document.getElementById("res-active-families");
  const resSynergy = document.getElementById("res-synergy");
  const resDampening = document.getElementById("res-dampening");
  const signalsGrid = document.getElementById("signals-grid");
  const resFingerprint = document.getElementById("res-fingerprint");
  const resScannedAt = document.getElementById("res-scanned-at");
  const copyVerdictBtn = document.getElementById("copy-verdict-btn");
  const copyFeedback = document.getElementById("copy-feedback");

  let activePlatform = "x";
  let lastResult = null;
  let activeController = null;

  const PLATFORM_CONFIG = {
    x: { placeholder: "levelsio, grok, or https://x.com/handle", label: "x.com", prefix: "x/@" },
    bluesky: { placeholder: "themartygriffin.bsky.social or did:plc:...", label: "bsky.app", prefix: "@" },
    github: { placeholder: "tonydzi or https://github.com/username", label: "github.com", prefix: "gh/@" },
    openai_community: { placeholder: "logankilpatrick or community.openai.com/u/user", label: "community.openai.com", prefix: "openai/@" },
    cursor_forum: { placeholder: "Colin or forum.cursor.com/u/user", label: "forum.cursor.com", prefix: "cursor/@" },
    google_ai_forum: { placeholder: "Vincent_Nallatamby or discuss.ai.google.dev/u/user", label: "discuss.ai.google.dev", prefix: "google/@" },
    habr: { placeholder: "TimurTukaev or habr.com/en/users/user/", label: "habr.com", prefix: "habr/@" },
  };

  function setPlatform(plat) {
    activePlatform = PLATFORM_CONFIG[plat] ? plat : "x";
    document.querySelectorAll(".plat-tab").forEach((btn) => {
      const isMatch = btn.getAttribute("data-platform") === activePlatform;
      btn.classList.toggle("is-active", isMatch);
      btn.setAttribute("aria-selected", isMatch ? "true" : "false");
    });
    const cfg = PLATFORM_CONFIG[activePlatform];
    input.placeholder = cfg.placeholder;
    endpointPreview.textContent =
      activePlatform === "bluesky"
        ? "GET /api/v1/bot-radar?handle=<actor>&limit=30"
        : "GET /api/v1/bot-radar?platform=" + activePlatform + "&handle=<handle>";
  }

  document.querySelectorAll(".plat-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      setPlatform(btn.getAttribute("data-platform") || "x");
    });
  });

  function detectInputPlatform(raw, fallbackPlat) {
    const s = String(raw || "").trim();
    if (/^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x\.com|twitter\.com)\//i.test(s)) return "x";
    if (/^(?:https?:\/\/)?(?:www\.)?github\.com\//i.test(s)) return "github";
    if (/^(?:https?:\/\/)?community\.openai\.com\//i.test(s)) return "openai_community";
    if (/^(?:https?:\/\/)?forum\.cursor\.com\//i.test(s)) return "cursor_forum";
    if (/^(?:https?:\/\/)?discuss\.ai\.google\.dev\//i.test(s)) return "google_ai_forum";
    if (/^(?:https?:\/\/)?(?:www\.)?habr\.com\//i.test(s)) return "habr";
    if (/^(?:https?:\/\/)?bsky\.app\/profile\//i.test(s)) return "bluesky";
    if (/^did:(?:plc|web):/i.test(s) || /\.(?:bsky\.social|app|ca|dev|io|love|xyz|com|org|net)$/i.test(s.replace(/^@+/, ""))) return "bluesky";
    return fallbackPlat || activePlatform;
  }

  const SIGNAL_META = [
    {
      key: "S1_temporal",
      code: "S1",
      name: "Temporal Cadence",
      summarize: (m) => {
        if (!m || m.insufficient_data) return ["n=" + (m?.post_count ?? 0) + " (sparse)"];
        const lines = [];
        if (m.dominant_cron_period_sec) {
          lines.push("cron: " + m.dominant_cron_period_sec + "s (" + Math.round((m.exact_period_ratio || 0) * 100) + "%)");
        }
        if (m.burst_cv !== null && m.burst_cv !== undefined) lines.push("burst CV: " + m.burst_cv);
        if (m.max_sleep_gap_hours !== undefined) lines.push("max gap: " + m.max_sleep_gap_hours + "h");
        lines.push("sec H: " + (m.second_of_minute_entropy ?? "—"));
        return lines;
      },
    },
    {
      key: "S2_protocol",
      code: "S2",
      name: "ATProto Forensics",
      summarize: (m) => {
        if (!m) return [];
        const mal = (m.malformed_root_eq_parent || 0) + (m.malformed_root_mismatch || 0);
        return [
          "bad root: " + mal + "/" + (m.nested_replies_checked || 0),
          "microsec ts: " + Math.round((m.script_microsec_ts_ratio || 0) * 100) + "%",
          "no langs: " + Math.round((m.missing_langs_ratio || 0) * 100) + "%",
          "ext cards: " + Math.round((m.external_card_ratio || 0) * 100) + "%",
        ];
      },
    },
    {
      key: "S3_graph",
      code: "S3",
      name: "Graph Topology",
      summarize: (m) => {
        if (!m || m.insufficient_data) return ["n=" + (m?.post_count ?? 0) + " (sparse)"];
        return [
          "ext replies: " + Math.round((m.external_reply_ratio || 0) * 100) + "%",
          "fanout: " + Math.round((m.unique_target_fanout || 0) * 100) + "%",
          "drive-by: " + Math.round((m.drive_by_ratio || 0) * 100) + "%",
          "self-thread: " + Math.round((m.self_thread_ratio || 0) * 100) + "%",
        ];
      },
    },
    {
      key: "S4_stylometry",
      code: "S4",
      name: "Stylometry & Spam",
      summarize: (m) => {
        if (!m) return [];
        return [
          "len CV: " + (m.char_len_cv ?? "—") + " (mean " + (m.char_len_mean ?? 0) + ")",
          "sent lock: " + Math.round((m.sentence_count_lock_ratio || 0) * 100) + "%",
          "DM hits: " + (m.dm_funnel_hits || 0) + " · slop: " + (m.llm_slop_hits || 0),
          "specificity: " + Math.round((m.specificity_rate || 0) * 100) + "%",
        ];
      },
    },
    {
      key: "S5_velocity",
      code: "S5",
      name: "Velocity & Skew",
      summarize: (m) => {
        if (!m) return [];
        return [
          "posts/day: " + (m.posts_per_day ?? "—"),
          "recent/day: " + (m.recent_posts_per_day ?? "—"),
          "follow skew: " + (m.follows_to_followers_ratio ?? "—"),
          "age: " + (m.account_age_days !== null && m.account_age_days !== undefined ? m.account_age_days + "d" : "—"),
        ];
      },
    },
  ];

  function cleanHandle(raw) {
    return String(raw || "").trim().replace(/^@+/, "");
  }

  function setStatus(kind, text) {
    if (!kind) {
      statusBanner.className = "status-banner";
      statusBanner.textContent = "";
      return;
    }
    statusBanner.className = "status-banner " + kind;
    statusBanner.textContent = text;
  }

  function formatNum(val) {
    if (val === null || val === undefined) return "—";
    return Number(val).toLocaleString("en-US");
  }

  function verdictClass(verdict) {
    if (verdict === "likely_bot") return "bot";
    if (verdict === "suspicious") return "suspicious";
    if (verdict === "insufficient_data") return "insufficient";
    return "human";
  }

  function verdictLabel(verdict) {
    if (verdict === "likely_bot") return "LIKELY BOT";
    if (verdict === "suspicious") return "SUSPICIOUS";
    if (verdict === "insufficient_data") return "PROFILE ONLY (n=0)";
    return "LIKELY HUMAN";
  }

  function actionClass(action) {
    if (action === "ignore_zero_tokens") return "action-ignore";
    if (action === "quarantine_log") return "action-quarantine";
    if (action === "flag_review") return "action-review";
    return "action-allow";
  }

  function renderResult(data) {
    lastResult = data;
    const actor = data.actor || {};
    const vClass = verdictClass(data.verdict);
    const plat = data.platform || actor.platform || activePlatform;

    const cfg = PLATFORM_CONFIG[plat] || PLATFORM_CONFIG.bluesky;
    resHandle.textContent = cfg.prefix + (actor.handle || actor.actor_id || "unknown");
    resDisplayName.textContent = actor.display_name ? actor.display_name : "";

    const profUrl = data.profile_url || "";
    if (profUrl) {
      resProfileLink.href = profUrl;
      resProfileLink.textContent = "Open on " + cfg.label + " \u2197";
      resProfileLink.hidden = false;
    } else {
      resProfileLink.hidden = true;
    }

    if (data.scan_coverage === "profile_only_x_rate_limited" || data.scan_coverage === "x_oembed_minimal_paste_recommended") {
      coverageNote.textContent =
        "Prototype Notice (X Profile Forensics): X currently rate-limits unauthenticated public timelines. " +
        "Velocity, ratio & bio heuristics ran live; expand 'Deep 5-Family X Scan' above and paste recent replies for full S1-S4 stylometry.";
      coverageNote.classList.add("visible");
    } else if (data.scan_coverage === "discourse_profile_hidden_404") {
      coverageNote.textContent =
        "Prototype Notice: This forum user has hidden public activity (404/403). Profile metadata analyzed only — low confidence.";
      coverageNote.classList.add("visible");
    } else if (data.scan_coverage === "user_pasted_posts_5family") {
      coverageNote.textContent =
        "Prototype Deep Scan: Analyzed " + (data.sample_size ?? 0) + " pasted posts deterministically (zero LLM tokens, nothing stored). Preliminary telemetry only.";
      coverageNote.classList.add("visible");
    } else {
      coverageNote.classList.remove("visible");
      coverageNote.textContent = "";
    }

    resVerdictBadge.className = "badge " + vClass;
    resVerdictBadge.textContent = verdictLabel(data.verdict);

    resActorMeta.textContent = "";
    const metaPairs = [
      ["Followers", formatNum(actor.followers_count)],
      ["Follows", formatNum(actor.follows_count)],
      ["Total Posts", formatNum(actor.posts_count)],
      ["Analyzed Sample", "n=" + (data.sample_size ?? 0)],
    ];
    for (const [k, v] of metaPairs) {
      const span = document.createElement("span");
      span.appendChild(document.createTextNode(k + ": "));
      const strong = document.createElement("strong");
      strong.textContent = v;
      span.appendChild(strong);
      resActorMeta.appendChild(span);
    }

    resArchetype.textContent = "archetype: " + (data.archetype || "unknown");
    resAction.className = "badge " + actionClass(data.recommended_action);
    resAction.textContent = "action: " + (data.recommended_action || "allow_engage");

    const score = Number(data.bot_score || 0);
    const probPct = (Number(data.bot_probability || 0) * 100).toFixed(1) + "%";
    resScore.textContent = score.toFixed(1);
    resProb.textContent = probPct;
    resGaugeFill.className = "gauge-fill " + (vClass === "human" ? "" : vClass);
    resGaugeFill.style.width = Math.max(2, Math.min(100, score)) + "%";

    resActiveFamilies.textContent = (data.active_signal_families ?? 0) + " / 5";
    resSynergy.textContent = "+" + Number(data.synergy_bonus || 0).toFixed(0);
    resDampening.textContent = "-" + Number(data.human_dampening || 0).toFixed(1);

    signalsGrid.textContent = "";
    const signals = data.signals || {};
    for (const meta of SIGNAL_META) {
      const sig = signals[meta.key] || { score: 0, max_score: 1, metrics: {}, fired_rules: [] };
      const ratio = sig.max_score > 0 ? Math.min(1, sig.score / sig.max_score) : 0;
      const heat = ratio >= 0.65 ? "hot" : ratio >= 0.25 ? "warm" : "";

      const card = document.createElement("div");
      card.className = "sig-card" + (heat ? " " + heat : "");

      const head = document.createElement("div");
      head.className = "sig-head";
      const codeEl = document.createElement("span");
      codeEl.className = "sig-code";
      codeEl.textContent = meta.code;
      const scoreEl = document.createElement("span");
      scoreEl.className = "sig-score";
      scoreEl.textContent = Number(sig.score || 0).toFixed(1) + " / " + Number(sig.max_score || 0).toFixed(0);
      head.appendChild(codeEl);
      head.appendChild(scoreEl);
      card.appendChild(head);

      const nameEl = document.createElement("div");
      nameEl.className = "sig-name";
      nameEl.textContent = meta.name;
      card.appendChild(nameEl);

      const track = document.createElement("div");
      track.className = "sig-track";
      const fill = document.createElement("div");
      fill.className = "sig-fill" + (heat ? " " + heat : "");
      fill.style.width = Math.round(ratio * 100) + "%";
      track.appendChild(fill);
      card.appendChild(track);

      const metricsEl = document.createElement("div");
      metricsEl.className = "sig-metrics";
      for (const line of meta.summarize(sig.metrics)) {
        const div = document.createElement("div");
        div.textContent = line;
        metricsEl.appendChild(div);
      }
      card.appendChild(metricsEl);

      const rulesEl = document.createElement("div");
      rulesEl.className = "sig-rules";
      const rules = Array.isArray(sig.fired_rules) ? sig.fired_rules : [];
      if (rules.length === 0) {
        const chip = document.createElement("span");
        chip.className = "rule-chip none";
        chip.textContent = "no rules fired";
        rulesEl.appendChild(chip);
      } else {
        for (const r of rules) {
          const chip = document.createElement("span");
          chip.className = "rule-chip";
          chip.textContent = r;
          rulesEl.appendChild(chip);
        }
      }
      card.appendChild(rulesEl);
      signalsGrid.appendChild(card);
    }

    resFingerprint.textContent = data.campaign_fingerprint || "—";
    resScannedAt.textContent = data.scanned_at ? "scanned " + data.scanned_at : "";
    copyFeedback.textContent = "";
    resultArea.classList.add("visible");
  }

  async function runScan(rawHandle, updateUrl, explicitPlatform) {
    const plat = explicitPlatform || detectInputPlatform(rawHandle, activePlatform);
    setPlatform(plat);
    const handle = cleanHandle(rawHandle)
      .replace(/^https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com|github\.com)\//i, "")
      .replace(/^(?:www\.|mobile\.)?(?:x\.com|twitter\.com|github\.com)\//i, "")
      .replace(/^https?:\/\/(?:community\.openai\.com|forum\.cursor\.com|discuss\.ai\.google\.dev)\/(?:u|users)\//i, "")
      .replace(/^(?:community\.openai\.com|forum\.cursor\.com|discuss\.ai\.google\.dev)\/(?:u|users)\//i, "")
      .replace(/^https?:\/\/(?:www\.)?habr\.com\/(?:[a-z]{2}\/)?users\//i, "")
      .replace(/^(?:www\.)?habr\.com\/(?:[a-z]{2}\/)?users\//i, "")
      .replace(/^https?:\/\/bsky\.app\/profile\//i, "")
      .replace(/\/.*$/, "")
      .replace(/^@+/, "");
    if (!handle) {
      setStatus("error", plat === "x"
        ? "Enter an X (x.com) handle (e.g. levelsio, grok) or URL (https://x.com/handle)."
        : "Enter a Bluesky handle (e.g. b0rk.jvns.ca) or DID (did:plc:...).");
      return;
    }

    input.value = handle;
    if (updateUrl && window.history && typeof window.history.replaceState === "function") {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set("platform", plat);
      nextUrl.searchParams.set("handle", handle);
      window.history.replaceState({}, "", nextUrl.toString());
    }

    if (activeController) activeController.abort();
    activeController = new AbortController();

    scanBtn.disabled = true;
    setStatus("loading", "Scanning " + (plat === "x" ? "x/@" : "@") + handle + " via /api/v1/bot-radar (zero LLM tokens)...");

    try {
      const reqUrl =
        "/api/v1/bot-radar?handle=" + encodeURIComponent(handle) +
        "&platform=" + encodeURIComponent(plat) +
        "&limit=30";
      const resp = await fetch(reqUrl, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: activeController.signal,
      });
      const payload = await resp.json().catch(() => null);
      if (!resp.ok || !payload || payload.ok !== true) {
        const msg = (payload && payload.error) ? payload.error : ("Scan failed (HTTP " + resp.status + ")");
        setStatus("error", msg);
        resultArea.classList.remove("visible");
        return;
      }
      setStatus("", "");
      renderResult(payload);
    } catch (err) {
      if (err && err.name === "AbortError") return;
      setStatus("error", "Network error while contacting /api/v1/bot-radar. Please retry.");
      resultArea.classList.remove("visible");
    } finally {
      scanBtn.disabled = false;
    }
  }

  async function runPastedPostsScan() {
    const rawLines = String(pasteInput.value || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (rawLines.length === 0) {
      setStatus("error", "Paste at least 1 post/reply line into the Deep X Scan box first.");
      return;
    }
    const handle = cleanHandle(input.value) || "pasted_x_account";
    pasteScanBtn.disabled = true;
    setStatus("loading", "Running zero-LLM 5-family analysis on " + rawLines.length + " pasted posts...");
    try {
      const resp = await fetch("/api/v1/bot-radar", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ platform: activePlatform, handle, posts: rawLines.slice(0, 40) }),
      });
      const payload = await resp.json().catch(() => null);
      if (!resp.ok || !payload || payload.ok !== true) {
        setStatus("error", (payload && payload.error) || ("Paste scan failed (HTTP " + resp.status + ")"));
        return;
      }
      setStatus("", "");
      renderResult(payload);
    } catch {
      setStatus("error", "Network error during pasted-post analysis.");
    } finally {
      pasteScanBtn.disabled = false;
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    runScan(input.value, true);
  });

  if (pasteScanBtn) {
    pasteScanBtn.addEventListener("click", runPastedPostsScan);
  }

  document.querySelectorAll(".preset-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      const preset = btn.getAttribute("data-preset") || "";
      const plat = btn.getAttribute("data-platform") || "";
      runScan(preset, true, plat || undefined);
    });
  });

  copyVerdictBtn.addEventListener("click", async () => {
    if (!lastResult) return;
    const h = lastResult.actor?.handle || "";
    const plat = lastResult.platform || lastResult.actor?.platform || activePlatform;
    const probPct = (Number(lastResult.bot_probability || 0) * 100).toFixed(1) + "%";
    const shareUrl =
      "https://integrityharness.dev/bot-radar?platform=" + encodeURIComponent(plat) +
      "&handle=" + encodeURIComponent(h);
    const rules = (lastResult.fired_rules || []).slice(0, 3).join(", ") || "none";
    const summary =
      "Bot Radar (Zero-LLM Prototype): " + (plat === "x" ? "x/@" : "@") + h +
      " -> " + verdictLabel(lastResult.verdict) +
      " (" + Number(lastResult.bot_score || 0).toFixed(1) + "/100, P=" + probPct + ")" +
      " | archetype=" + lastResult.archetype +
      " | fp=" + lastResult.campaign_fingerprint +
      " | rules=[" + rules + "] " + shareUrl;

    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(summary);
      } else {
        const ta = document.createElement("textarea");
        ta.value = summary;
        ta.setAttribute("readonly", "");
        ta.style.position = "absolute";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      copyFeedback.textContent = "Copied!";
    } catch {
      copyFeedback.textContent = "Copy failed";
    }
  });

  // -------------------------------------------------------------------------
  // Public Prototype Database & Benchmarks Explorer (/data/bot-radar-index.json)
  // -------------------------------------------------------------------------
  const dbTbody = document.getElementById("db-tbody");
  const dbTablePanel = document.getElementById("db-table-panel");
  const dbBenchPanel = document.getElementById("db-benchmarks-panel");
  const dbCountInfo = document.getElementById("db-count-info");
  const dbLoadMoreBtn = document.getElementById("db-load-more");
  const dbToggleAllBtn = document.getElementById("db-toggle-all");
  const dbVerdictFilter = document.getElementById("db-verdict-filter");
  const dbSearch = document.getElementById("db-search");
  const dbClustersList = document.getElementById("db-clusters-list");
  const dbRulesList = document.getElementById("db-rules-list");
  const kpiTotal = document.getElementById("kpi-total");
  const kpiPlatforms = document.getElementById("kpi-platforms");
  const kpiBots = document.getElementById("kpi-bots");
  const kpiHumans = document.getElementById("kpi-humans");
  const kpiClusters = document.getElementById("kpi-clusters");

  let indexData = null;
  let dbTab = "all";
  let dbLimit = 10;
  let dbExpandedAll = false;

  function prettyPlatform(p) {
    if (p === "x") return "X (x.com)";
    if (p === "bluesky") return "Bluesky";
    if (p === "openai_community") return "OpenAI Forum";
    if (p === "cursor_forum") return "Cursor Forum";
    if (p === "google_ai_forum") return "Google AI";
    if (p === "habr") return "Habr";
    if (p === "github") return "GitHub";
    return p || "other";
  }

  function matchesDbTab(entry) {
    if (dbTab === "all") return true;
    if (dbTab === "forums") {
      return entry.platform === "openai_community" || entry.platform === "cursor_forum" || entry.platform === "google_ai_forum";
    }
    return entry.platform === dbTab;
  }

  function renderBenchmarksPanel() {
    if (!indexData || !indexData.benchmarks) return;
    const b = indexData.benchmarks;
    dbClustersList.textContent = "";
    const clusters = Array.isArray(b.top_clusters) ? b.top_clusters : [];
    for (const c of clusters) {
      const row = document.createElement("div");
      row.style.cssText = "padding: 8px 0; border-bottom: 1px solid rgba(255,255,255,0.06);";
      const top = document.createElement("div");
      top.style.cssText = "display:flex; justify-content:space-between; gap:8px; margin-bottom:3px;";
      const fp = document.createElement("code");
      fp.className = "fp-code";
      fp.textContent = c.fingerprint;
      const cnt = document.createElement("strong");
      cnt.textContent = c.count + " accounts (" + c.archetype + ")";
      top.appendChild(fp);
      top.appendChild(cnt);
      row.appendChild(top);
      const samples = document.createElement("div");
      samples.style.cssText = "color: var(--text-muted); font-size: 11px;";
      samples.textContent = "Samples: " + (c.sample_handles || []).map((h) => "@" + h).join(", ");
      row.appendChild(samples);
      dbClustersList.appendChild(row);
    }

    dbRulesList.textContent = "";
    const rules = Array.isArray(b.top_fired_rules) ? b.top_fired_rules : [];
    const maxHits = rules.length > 0 ? Math.max(1, rules[0].hits) : 1;
    for (const r of rules) {
      const row = document.createElement("div");
      row.className = "rule-bar-row";
      const nm = document.createElement("span");
      nm.className = "rule-bar-name";
      nm.title = r.rule;
      nm.textContent = r.rule;
      const wrap = document.createElement("div");
      wrap.className = "rule-bar-wrap";
      const fill = document.createElement("div");
      fill.className = "rule-bar-val";
      fill.style.width = Math.max(3, Math.round((r.hits / maxHits) * 100)) + "%";
      wrap.appendChild(fill);
      const val = document.createElement("span");
      val.style.cssText = "min-width: 40px; text-align: right; color: var(--text);";
      val.textContent = String(r.hits);
      row.appendChild(nm);
      row.appendChild(wrap);
      row.appendChild(val);
      dbRulesList.appendChild(row);
    }
  }

  function renderDbTable() {
    if (!indexData) return;
    if (dbTab === "benchmarks") {
      dbTablePanel.hidden = true;
      dbBenchPanel.hidden = false;
      dbLoadMoreBtn.hidden = true;
      if (dbToggleAllBtn) dbToggleAllBtn.hidden = true;
      renderBenchmarksPanel();
      dbCountInfo.textContent =
        "Prototype snapshot " + (indexData.generated_at || "") +
        " · " + (indexData.benchmarks?.total_indexed_actors || 0) + " total actors across " +
        (indexData.benchmarks?.platforms_count || 0) + " platforms";
      return;
    }
    dbTablePanel.hidden = false;
    dbBenchPanel.hidden = true;

    const vFilter = dbVerdictFilter.value;
    const q = String(dbSearch.value || "").trim().toLowerCase();
    const filtered = (indexData.entries || []).filter((e) => {
      if (!matchesDbTab(e)) return false;
      if (vFilter !== "all" && e.verdict !== vFilter) return false;
      if (q) {
        const hay = (
          (e.handle || "") + " " + (e.archetype || "") + " " +
          (e.campaign_fingerprint || "") + " " + (e.fired_rules || []).join(" ")
        ).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    dbTbody.textContent = "";
    const effectiveLimit = dbExpandedAll ? filtered.length : dbLimit;
    const slice = filtered.slice(0, effectiveLimit);
    if (slice.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 7;
      td.style.cssText = "padding: 18px; color: var(--text-dim);";
      td.textContent = "No matching entries in this prototype slice.";
      tr.appendChild(td);
      dbTbody.appendChild(tr);
    } else {
      slice.forEach((e, idx) => {
        const tr = document.createElement("tr");
        const vc = verdictClass(e.verdict);

        const tdRank = document.createElement("td");
        tdRank.style.color = "var(--text-dim)";
        tdRank.textContent = String(idx + 1);
        tr.appendChild(tdRank);

        const tdUser = document.createElement("td");
        const uCell = document.createElement("div");
        uCell.className = "user-cell";
        if (e.profile_url && /^https:\/\//i.test(e.profile_url)) {
          const a = document.createElement("a");
          a.className = "user-link";
          a.href = e.profile_url;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.textContent = "@" + e.handle + " \u2197";
          uCell.appendChild(a);
        } else {
          const sp = document.createElement("span");
          sp.textContent = "@" + e.handle;
          uCell.appendChild(sp);
        }
        const barTrack = document.createElement("div");
        barTrack.className = "mini-bar-track";
        const barFill = document.createElement("div");
        barFill.className = "mini-bar-fill " + (vc === "human" ? "" : vc);
        barFill.style.width = Math.max(4, Math.min(100, Number(e.bot_score || 0))) + "%";
        barTrack.appendChild(barFill);
        uCell.appendChild(barTrack);
        tdUser.appendChild(uCell);
        tr.appendChild(tdUser);

        const tdPlat = document.createElement("td");
        const pill = document.createElement("span");
        pill.className = "plat-pill " + (e.platform === "x" ? "x" : e.platform === "bluesky" ? "bluesky" : "");
        pill.textContent = prettyPlatform(e.platform);
        tdPlat.appendChild(pill);
        tr.appendChild(tdPlat);

        const tdScore = document.createElement("td");
        const scStrong = document.createElement("strong");
        scStrong.textContent = Number(e.bot_score || 0).toFixed(1);
        tdScore.appendChild(scStrong);
        const pSpan = document.createElement("div");
        pSpan.style.cssText = "font-size: 10.5px; color: var(--text-dim);";
        pSpan.textContent = "P=" + (Number(e.bot_probability || 0) * 100).toFixed(0) + "%";
        tdScore.appendChild(pSpan);
        tr.appendChild(tdScore);

        const tdVerdict = document.createElement("td");
        const vBadge = document.createElement("span");
        vBadge.className = "badge " + vc;
        vBadge.textContent = verdictLabel(e.verdict);
        tdVerdict.appendChild(vBadge);
        const archDiv = document.createElement("div");
        archDiv.style.cssText = "font-size: 10.5px; color: var(--text-muted); margin-top: 4px;";
        archDiv.textContent = e.archetype || "unknown";
        tdVerdict.appendChild(archDiv);
        tr.appendChild(tdVerdict);

        const tdFp = document.createElement("td");
        const fpCode = document.createElement("code");
        fpCode.className = "fp-code";
        fpCode.textContent = e.campaign_fingerprint || "—";
        tdFp.appendChild(fpCode);
        const ruleDiv = document.createElement("div");
        ruleDiv.style.cssText = "font-size: 10.5px; color: var(--text-dim); margin-top: 4px; max-width: 210px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;";
        ruleDiv.textContent = (e.fired_rules && e.fired_rules[0]) ? e.fired_rules[0] : "no rules fired";
        tdFp.appendChild(ruleDiv);
        tr.appendChild(tdFp);

        const tdAct = document.createElement("td");
        if (PLATFORM_CONFIG[e.platform]) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "btn btn-secondary btn-sm";
          btn.textContent = "Scan";
          btn.addEventListener("click", () => {
            window.scrollTo({ top: 0, behavior: "smooth" });
            runScan(e.handle, true, e.platform);
          });
          tdAct.appendChild(btn);
        } else {
          const span = document.createElement("span");
          span.style.color = "var(--text-dim)";
          span.textContent = "ledger";
          tdAct.appendChild(span);
        }
        tr.appendChild(tdAct);

        dbTbody.appendChild(tr);
      });
    }

    dbLoadMoreBtn.hidden = dbExpandedAll || slice.length >= filtered.length;
    if (dbToggleAllBtn) {
      dbToggleAllBtn.hidden = filtered.length <= 10;
      dbToggleAllBtn.textContent = dbExpandedAll
        ? "Collapse to Top 10"
        : "Show All (" + filtered.length + ")";
    }
    dbCountInfo.textContent =
      "Showing " + slice.length + " of " + filtered.length + " matching (" +
      (indexData.entries || []).length + " total in prototype snapshot " + (indexData.generated_at || "") + ")";
  }

  document.querySelectorAll(".db-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      dbTab = btn.getAttribute("data-db-tab") || "all";
      dbLimit = 10;
      dbExpandedAll = false;
      document.querySelectorAll(".db-tab").forEach((b) => b.classList.toggle("is-active", b === btn));
      renderDbTable();
    });
  });
  if (dbVerdictFilter) dbVerdictFilter.addEventListener("change", () => { dbLimit = 10; dbExpandedAll = false; renderDbTable(); });
  if (dbSearch) dbSearch.addEventListener("input", () => { dbLimit = 10; dbExpandedAll = false; renderDbTable(); });
  if (dbLoadMoreBtn) dbLoadMoreBtn.addEventListener("click", () => { dbLimit += 25; renderDbTable(); });
  if (dbToggleAllBtn) dbToggleAllBtn.addEventListener("click", () => {
    dbExpandedAll = !dbExpandedAll;
    if (!dbExpandedAll) dbLimit = 10;
    renderDbTable();
  });

  async function loadPrototypeIndex() {
    try {
      const resp = await fetch("/data/bot-radar-index.json", { headers: { Accept: "application/json" } });
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      indexData = await resp.json();
      const b = indexData.benchmarks || {};
      kpiTotal.textContent = formatNum(b.total_indexed_actors || 0);
      kpiPlatforms.textContent = (b.platforms_count || 0) + " platforms (X, Bluesky, GitHub...)";
      kpiBots.textContent = formatNum((b.by_verdict?.likely_bot || 0) + (b.by_verdict?.suspicious || 0));
      kpiHumans.textContent = formatNum(b.by_verdict?.likely_human || 0) + " likely_human";
      kpiClusters.textContent = formatNum(b.unique_bot_clusters || 0);
      renderDbTable();
    } catch {
      dbCountInfo.textContent = "Prototype index snapshot unavailable.";
    }
  }
  loadPrototypeIndex();

  const params = new URLSearchParams(window.location.search);
  const initialPlatform = params.get("platform") || "";
  const initialHandle = params.get("handle") || params.get("actor");
  if (initialPlatform) setPlatform(initialPlatform);
  if (initialHandle && cleanHandle(initialHandle)) {
    runScan(initialHandle, false, initialPlatform || undefined);
  }
})();
