import {
  parseSessionJsonl,
  analyzeSession,
  formatMarkdownReport,
  SAMPLE_SESSIONS,
} from "/token-audit-engine.js";

const dropZone = document.getElementById("drop-zone");
const fileInput = document.getElementById("file-input");
const browseBtn = document.getElementById("browse-btn");
const clearBtn = document.getElementById("clear-btn");
const sampleLeakyBtn = document.getElementById("sample-leaky-btn");
const sampleHealthyBtn = document.getElementById("sample-healthy-btn");
const statusBanner = document.getElementById("status-banner");
const auditResults = document.getElementById("audit-results");

const resFiles = document.getElementById("res-files");
const resVerdict = document.getElementById("res-verdict");
const kpiSpend = document.getElementById("kpi-spend");
const kpiSpendSub = document.getElementById("kpi-spend-sub");
const kpiWasteCard = document.getElementById("kpi-waste-card");
const kpiWasted = document.getElementById("kpi-wasted");
const kpiWastedSub = document.getElementById("kpi-wasted-sub");
const kpiTeamSavings = document.getElementById("kpi-team-savings");
const kpiTeamSub = document.getElementById("kpi-team-sub");
const kpiCacheEff = document.getElementById("kpi-cache-eff");
const kpiCacheSub = document.getElementById("kpi-cache-sub");

const barApparent = document.getElementById("bar-apparent");
const barEffective = document.getElementById("bar-effective");
const pctApparent = document.getElementById("pct-apparent");
const pctEffective = document.getElementById("pct-effective");
const cacheGapNote = document.getElementById("cache-gap-note");

const detectorsGrid = document.getElementById("detectors-grid");
const timelineChartWrap = document.getElementById("timeline-chart-wrap");
const turnInspect = document.getElementById("turn-inspect");
const resModelSummary = document.getElementById("res-model-summary");
const copyMdBtn = document.getElementById("copy-md-btn");
const copyFeedback = document.getElementById("copy-feedback");
const ctaDynamicSub = document.getElementById("cta-dynamic-sub");

let lastReport = null;
let lastLabel = "Session Audit";

function fmtUsd(val) {
  const n = Number(val) || 0;
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtUsdWhole(val) {
  const n = Math.round(Number(val) || 0);
  return "$" + n.toLocaleString("en-US");
}

function fmtTok(val) {
  const n = Number(val) || 0;
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(2) + "M";
  if (n >= 1_000) return (n / 1_000).toFixed(1) + "k";
  return String(Math.round(n));
}

function setStatus(kind, message) {
  if (!kind) {
    statusBanner.className = "status-banner";
    statusBanner.textContent = "";
    return;
  }
  statusBanner.className = "status-banner " + kind;
  statusBanner.textContent = message;
}

function clearEl(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function renderDetectorCard({ code, title, wastedUsd, count, events, renderEvent }) {
  const stateClass = count === 0 ? "clean" : wastedUsd >= 0.15 ? "fired" : "warn";
  const card = createEl("div", "det-card " + stateClass);

  const head = createEl("div", "det-head");
  const titleWrap = createEl("div");
  titleWrap.appendChild(createEl("div", "det-code", code + " · " + (count === 0 ? "PASS" : count + " FINDING" + (count > 1 ? "S" : ""))));
  titleWrap.appendChild(createEl("div", "det-title", title));
  head.appendChild(titleWrap);
  head.appendChild(createEl("div", "det-cost", count === 0 ? "$0.00" : "-" + fmtUsd(wastedUsd)));
  card.appendChild(head);

  const list = createEl("ul", "det-events");
  if (count === 0) {
    list.appendChild(createEl("li", "", "No waste detected in this category — context & tool discipline look clean."));
  } else {
    for (const ev of events.slice(0, 4)) {
      const li = document.createElement("li");
      renderEvent(li, ev);
      if (ev.fix) {
        li.appendChild(createEl("span", "det-fix", "Fix: " + ev.fix));
      }
      list.appendChild(li);
    }
    if (events.length > 4) {
      list.appendChild(createEl("li", "", "+ " + (events.length - 4) + " additional finding(s) in this session."));
    }
  }
  card.appendChild(list);
  return card;
}

function renderTimelineSvg(timeline, compactThreshold) {
  clearEl(timelineChartWrap);
  if (!timeline.length) return;

  const svgNS = "http://www.w3.org/2000/svg";
  const padL = 48;
  const padR = 16;
  const padT = 22;
  const padB = 28;
  const maxCtx = Math.max(compactThreshold * 1.15, ...timeline.map((t) => t.total_context), 10_000);
  const barStep = Math.max(18, Math.min(34, Math.floor(860 / Math.max(1, timeline.length))));
  const chartW = Math.max(540, padL + padR + timeline.length * barStep);
  const chartH = 220;
  const plotH = chartH - padT - padB;
  const barW = Math.max(10, barStep - 6);

  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("class", "chart-svg");
  svg.setAttribute("viewBox", `0 0 ${chartW} ${chartH}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Turn-by-turn token context and prompt-cache timeline chart");

  const yFor = (tok) => padT + plotH - (Math.min(tok, maxCtx) / maxCtx) * plotH;

  for (const tk of [0, Math.round(maxCtx * 0.5), maxCtx]) {
    const y = yFor(tk);
    const line = document.createElementNS(svgNS, "line");
    line.setAttribute("x1", String(padL));
    line.setAttribute("x2", String(chartW - padR));
    line.setAttribute("y1", y.toFixed(1));
    line.setAttribute("y2", y.toFixed(1));
    line.setAttribute("stroke", "#222a38");
    line.setAttribute("stroke-width", "1");
    svg.appendChild(line);

    const lbl = document.createElementNS(svgNS, "text");
    lbl.setAttribute("x", String(padL - 6));
    lbl.setAttribute("y", (y + 3).toFixed(1));
    lbl.setAttribute("text-anchor", "end");
    lbl.setAttribute("fill", "#6b778a");
    lbl.setAttribute("font-size", "10");
    lbl.setAttribute("font-family", "monospace");
    lbl.textContent = fmtTok(tk);
    svg.appendChild(lbl);
  }

  const y80 = yFor(compactThreshold);
  const dash = document.createElementNS(svgNS, "line");
  dash.setAttribute("x1", String(padL));
  dash.setAttribute("x2", String(chartW - padR));
  dash.setAttribute("y1", y80.toFixed(1));
  dash.setAttribute("y2", y80.toFixed(1));
  dash.setAttribute("stroke", "#f87171");
  dash.setAttribute("stroke-width", "1.2");
  dash.setAttribute("stroke-dasharray", "5,4");
  svg.appendChild(dash);

  const lbl80 = document.createElementNS(svgNS, "text");
  lbl80.setAttribute("x", String(chartW - padR));
  lbl80.setAttribute("y", (y80 - 4).toFixed(1));
  lbl80.setAttribute("text-anchor", "end");
  lbl80.setAttribute("fill", "#fca5a5");
  lbl80.setAttribute("font-size", "10");
  lbl80.setAttribute("font-family", "monospace");
  lbl80.textContent = fmtTok(compactThreshold) + " compact line";
  svg.appendChild(lbl80);

  const showTurnInfo = (t) => {
    clearEl(turnInspect);
    const flagsText = t.flags.length ? " | flags: " + t.flags.join(", ") : " | clean";
    const toolsText = t.tools.length ? " | tools: " + t.tools.join(", ") : "";
    turnInspect.appendChild(createEl("strong", "", `Turn #${t.turn_index} (${t.model})`));
    turnInspect.appendChild(
      document.createTextNode(
        ` — ctx ${t.total_context.toLocaleString("en-US")} (cache_read ${fmtTok(t.cache_read_tokens)}, cache_write ${fmtTok(t.cache_write_tokens)}, uncached ${fmtTok(t.input_tokens)}) | hit ${(t.cache_hit_ratio * 100).toFixed(1)}% | cost ${fmtUsd(t.cost_usd)}${toolsText}${flagsText}`
      )
    );
  };

  timeline.forEach((t, idx) => {
    const x = padL + idx * barStep + 3;
    const hCr = (t.cache_read_tokens / maxCtx) * plotH;
    const hCw = (t.cache_write_tokens / maxCtx) * plotH;
    const hIn = (t.input_tokens / maxCtx) * plotH;
    const base = padT + plotH;

    const g = document.createElementNS(svgNS, "g");
    g.setAttribute("tabindex", "0");
    g.setAttribute("role", "button");
    g.setAttribute("aria-label", `Turn ${t.turn_index}: ${t.total_context} context tokens, ${fmtUsd(t.cost_usd)}`);
    g.style.cursor = "pointer";

    const addRect = (y, h, fill) => {
      if (h <= 0.4) return;
      const r = document.createElementNS(svgNS, "rect");
      r.setAttribute("x", x.toFixed(1));
      r.setAttribute("y", y.toFixed(1));
      r.setAttribute("width", String(barW));
      r.setAttribute("height", Math.max(1, h).toFixed(1));
      r.setAttribute("fill", fill);
      r.setAttribute("rx", "1.5");
      g.appendChild(r);
    };

    addRect(base - hCr, hCr, "#10b981");
    addRect(base - hCr - hCw, hCw, "#f59e0b");
    addRect(base - hCr - hCw - hIn, hIn, "#ef4444");

    const topY = base - (hCr + hCw + hIn);
    if (t.flags.length > 0) {
      const dotColor = t.flags.includes("cache_bust")
        ? "#ef4444"
        : t.flags.includes("retry_loop")
          ? "#f97316"
          : t.flags.includes("tool_bloat")
            ? "#f59e0b"
            : "#60a5fa";
      const dot = document.createElementNS(svgNS, "circle");
      dot.setAttribute("cx", (x + barW / 2).toFixed(1));
      dot.setAttribute("cy", Math.max(8, topY - 7).toFixed(1));
      dot.setAttribute("r", "3.5");
      dot.setAttribute("fill", dotColor);
      g.appendChild(dot);
    }

    const labelEvery = timeline.length > 35 ? 5 : timeline.length > 20 ? 2 : 1;
    if (idx % labelEvery === 0 || idx === timeline.length - 1) {
      const xl = document.createElementNS(svgNS, "text");
      xl.setAttribute("x", (x + barW / 2).toFixed(1));
      xl.setAttribute("y", String(chartH - 9));
      xl.setAttribute("text-anchor", "middle");
      xl.setAttribute("fill", "#6b778a");
      xl.setAttribute("font-size", "10");
      xl.setAttribute("font-family", "monospace");
      xl.textContent = "T" + t.turn_index;
      g.appendChild(xl);
    }

    g.addEventListener("mouseenter", () => showTurnInfo(t));
    g.addEventListener("focus", () => showTurnInfo(t));
    g.addEventListener("click", () => showTurnInfo(t));
    svg.appendChild(g);
  });

  timelineChartWrap.appendChild(svg);
  const worst = [...timeline].sort((a, b) => b.wasted_usd - a.wasted_usd)[0];
  if (worst && worst.wasted_usd > 0) showTurnInfo(worst);
  else showTurnInfo(timeline[timeline.length - 1]);
}

function renderAudit(report, fileLabels, sessionLabel) {
  lastReport = report;
  lastLabel = sessionLabel;

  clearEl(resFiles);
  for (const fl of fileLabels) {
    resFiles.appendChild(createEl("span", "file-chip", fl));
  }
  resFiles.appendChild(createEl("span", "", `${report.turns} turns · peak ${fmtTok(report.peak_context_tokens)} ctx`));

  if (report.verdict === "critical_leak") {
    resVerdict.className = "verdict-pill critical";
    resVerdict.textContent = "CRITICAL TOKEN LEAK";
  } else if (report.verdict === "moderate_waste") {
    resVerdict.className = "verdict-pill moderate";
    resVerdict.textContent = "MODERATE WASTE";
  } else {
    resVerdict.className = "verdict-pill healthy";
    resVerdict.textContent = "HEALTHY COMPACTED";
  }

  kpiSpend.textContent = fmtUsd(report.estimated_cost_usd);
  kpiSpendSub.textContent = `${report.turns} turns · ${fmtTok(report.total_context_tokens)} total ctx · ${fmtTok(report.output_tokens)} out`;

  kpiWasted.textContent = fmtUsd(report.estimated_wasted_usd);
  kpiWastedSub.textContent = `${report.wasted_pct.toFixed(1)}% of spend recoverable`;
  kpiWasteCard.className = "kpi-card " + (report.estimated_wasted_usd > 0 ? "waste-hot" : "waste-ok");

  const devMonthlyPace = report.estimated_wasted_usd * 20;
  const firstInflection = (report.compaction_recommendations || [])[0];
  kpiTeamSavings.textContent = fmtTok(report.peak_context_tokens) + " tok";
  kpiTeamSub.textContent = firstInflection
    ? `Crossed 80k at turn #${firstInflection.compact_after_turn} · 1-dev 20d pace: ${fmtUsdWhole(devMonthlyPace)}/mo`
    : `Stayed under 80k · 1-dev 20d pace: ${fmtUsdWhole(devMonthlyPace)}/mo`;

  const appPct = report.apparent_cache_hit_ratio * 100;
  const effPct = report.effective_cache_hit_ratio * 100;
  kpiCacheEff.textContent = effPct.toFixed(1) + "%";
  kpiCacheSub.textContent = `Apparent dashboard hit: ${appPct.toFixed(1)}%`;

  barApparent.style.width = Math.min(100, appPct).toFixed(1) + "%";
  barEffective.style.width = Math.min(100, effPct).toFixed(1) + "%";
  barEffective.className = "bar-fill effective" + (effPct < 45 ? " critical" : effPct < 70 ? " low" : "");
  pctApparent.textContent = appPct.toFixed(1) + "%";
  pctEffective.textContent = effPct.toFixed(1) + "%";

  const gap = Math.max(0, appPct - effPct);
  cacheGapNote.textContent =
    gap >= 5
      ? `${gap.toFixed(1)} percentage points of "cache hits" were re-reading wasted bloat or retry loops.`
      : "No cache mirage detected: cached context is doing real productive work.";

  clearEl(detectorsGrid);
  detectorsGrid.appendChild(
    renderDetectorCard({
      code: "D1",
      title: "Prompt-Cache Busts",
      wastedUsd: report.detectors.cache_busts.wasted_usd,
      count: report.detectors.cache_busts.count,
      events: report.detectors.cache_busts.events,
      renderEvent: (li, ev) => {
        li.appendChild(createEl("code", "", `Turn #${ev.turn}`));
        li.appendChild(document.createTextNode(` (${ev.file}): cache hit collapsed ${(ev.prev_cache_hit_ratio * 100).toFixed(0)}% → ${(ev.cache_hit_ratio * 100).toFixed(1)}% on ${fmtTok(ev.context_tokens)} ctx (${fmtUsd(ev.wasted_usd)} wasted).`));
      },
    })
  );

  detectorsGrid.appendChild(
    renderDetectorCard({
      code: "D2",
      title: "Consecutive Retry / Bash Loops",
      wastedUsd: report.detectors.retry_loops.wasted_usd,
      count: report.detectors.retry_loops.count,
      events: report.detectors.retry_loops.events,
      renderEvent: (li, ev) => {
        li.appendChild(createEl("code", "", `Turns #${ev.start_turn}–#${ev.end_turn}`));
        li.appendChild(document.createTextNode(` (${ev.file}): ${ev.repeats}× consecutive [${ev.tools.join(", ")}] loop (${fmtUsd(ev.wasted_usd)} wasted on ${ev.repeats - 1} redundant retries).`));
      },
    })
  );

  detectorsGrid.appendChild(
    renderDetectorCard({
      code: "D3",
      title: "Uncompacted Context Tail (>80k)",
      wastedUsd: report.detectors.compaction_tail.wasted_usd,
      count: report.detectors.compaction_tail.count,
      events: report.detectors.compaction_tail.events,
      renderEvent: (li, ev) => {
        li.appendChild(createEl("code", "", `After Turn #${ev.compact_after_turn}`));
        li.appendChild(document.createTextNode(` (${ev.file}): crossed ${fmtTok(ev.context_at_inflection)} and rode ${ev.tail_turns} tail turns up to ${fmtTok(ev.peak_context)} (${fmtTok(ev.saveable_context_tokens)} saveable tokens · ${fmtUsd(ev.wasted_usd)}).`));
      },
    })
  );

  detectorsGrid.appendChild(
    renderDetectorCard({
      code: "D4",
      title: "Oversized Tool Output Blobs",
      wastedUsd: report.detectors.oversized_tool_outputs.wasted_usd,
      count: report.detectors.oversized_tool_outputs.count,
      events: report.detectors.oversized_tool_outputs.events,
      renderEvent: (li, ev) => {
        li.appendChild(createEl("code", "", `Turn #${ev.turn} · ${ev.source_tool}`));
        li.appendChild(document.createTextNode(` (${ev.file}): ~${fmtTok(ev.blob_tokens)} token blob carried across ${ev.subsequent_turns} subsequent turns (${fmtUsd(ev.wasted_usd)} wasted).`));
      },
    })
  );

  renderTimelineSvg(report.turn_timeline, report.compact_threshold);

  const modelParts = Object.entries(report.by_model).map(([m, s]) => `${m} (${s.turns}t · ${fmtUsd(s.est_usd)})`);
  clearEl(resModelSummary);
  resModelSummary.appendChild(createEl("strong", "", "Models: "));
  resModelSummary.appendChild(document.createTextNode(modelParts.join(" · ") || "—"));

  if (report.estimated_wasted_usd > 0) {
    ctaDynamicSub.textContent = `This session had ${fmtUsd(report.estimated_wasted_usd)} (${report.wasted_pct.toFixed(1)}%) of recoverable waste. Run the free MIT CLI locally or in CI to flag these early, or add optional multi-host killswitch & alerts below.`;
  } else {
    ctaDynamicSub.textContent = "Clean session: zero cache busts, loops, or >80k tail bloat detected. Run the free MIT local CLI in CI to keep it that way, or see optional multi-host sync tiers below.";
  }

  copyFeedback.textContent = "";
  auditResults.classList.add("visible");
  clearBtn.hidden = false;
}

function runSample(key) {
  const sample = SAMPLE_SESSIONS[key];
  if (!sample) return;
  const turns = parseSessionJsonl(sample.jsonl, sample.filename);
  const report = analyzeSession(turns);
  setStatus("info", `Loaded built-in sample offline: ${sample.filename} (${turns.length} turns · 0 bytes sent over network).`);
  renderAudit(report, [sample.filename], sample.label);
}

async function handleFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;

  setStatus("info", `Reading ${files.length} local file(s) in browser memory (0 bytes uploaded)...`);
  const allTurns = [];
  const labels = [];

  for (const file of files) {
    try {
      const text = await file.text();
      const parsed = parseSessionJsonl(text, file.name);
      allTurns.push(...parsed);
      labels.push(`${file.name} (${parsed.length}t)`);
    } catch {
      labels.push(`${file.name} (unreadable)`);
    }
  }

  if (allTurns.length === 0) {
    setStatus("error", "No model usage turns found in the selected file(s). Ensure the file is a Claude Code, Codex CLI, Gemini, or generic JSONL transcript with token usage fields.");
    auditResults.classList.remove("visible");
    return;
  }

  const report = analyzeSession(allTurns);
  setStatus("info", `Audited ${files.length} local file(s) (${allTurns.length} turns) 100% offline — 0 bytes left your machine.`);
  renderAudit(report, labels, files.length === 1 ? files[0].name : `${files.length} Local JSONL Logs`);
}

browseBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  fileInput.click();
});
dropZone.addEventListener("click", (e) => {
  if (e.target === clearBtn) return;
  fileInput.click();
});
dropZone.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    fileInput.click();
  }
});
fileInput.addEventListener("change", () => {
  if (fileInput.files && fileInput.files.length > 0) {
    handleFiles(fileInput.files);
    fileInput.value = "";
  }
});

["dragenter", "dragover"].forEach((evt) => {
  dropZone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropZone.classList.add("is-dragover");
  });
});
["dragleave", "drop"].forEach((evt) => {
  dropZone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropZone.classList.remove("is-dragover");
  });
});
dropZone.addEventListener("drop", (e) => {
  const dt = e.dataTransfer;
  if (dt && dt.files && dt.files.length > 0) handleFiles(dt.files);
});

clearBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  lastReport = null;
  auditResults.classList.remove("visible");
  clearBtn.hidden = true;
  setStatus("", "");
});

sampleLeakyBtn.addEventListener("click", () => runSample("leaky"));
sampleHealthyBtn.addEventListener("click", () => runSample("healthy"));

copyMdBtn.addEventListener("click", async () => {
  if (!lastReport) return;
  const md = formatMarkdownReport(lastReport, lastLabel);
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(md);
    } else {
      const ta = document.createElement("textarea");
      ta.value = md;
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

document.querySelectorAll(".cli-copy-btn[data-copy-cmd]").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const cmd = btn.getAttribute("data-copy-cmd") || "";
    if (!cmd) return;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(cmd);
      }
      const prev = btn.textContent;
      btn.textContent = "Copied!";
      setTimeout(() => { btn.textContent = prev; }, 1600);
    } catch {
      btn.textContent = "Failed";
    }
  });
});
