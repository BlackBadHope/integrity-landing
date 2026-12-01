// Integrity Harness — 100% Client-Side Token Forensics Engine (Zero-Dep ESM)
// Runs identically in browser <script type="module"> and Node.js (node:test).
// ZERO network calls, ZERO external dependencies, strict CSP safe.

// Verified USD per 1M tokens: [input, output, cache_read, cache_write]
// Mirrors agent_token_forensics/analyzer.py DEFAULT_PRICING_PER_M
export const DEFAULT_PRICING_PER_M = Object.freeze({
  opus: Object.freeze([15.0, 75.0, 1.5, 18.75]),
  sonnet: Object.freeze([3.0, 15.0, 0.3, 3.75]),
  haiku: Object.freeze([0.8, 4.0, 0.08, 1.0]),
  "gpt-4o": Object.freeze([2.5, 10.0, 1.25, 2.5]),
  codex: Object.freeze([2.0, 8.0, 0.5, 2.0]),
  o3: Object.freeze([2.0, 8.0, 0.5, 2.0]),
  gemini: Object.freeze([1.25, 10.0, 0.31, 1.25]),
  default: Object.freeze([3.0, 15.0, 0.3, 3.75]),
});

export const TEAM_PROJECTION_ASSUMPTIONS = Object.freeze({
  devs: 8,
  sessions_per_dev_per_day: 3,
  workdays_per_month: 22,
  months_per_year: 12,
});

function asInt(value) {
  if (typeof value === "boolean" || value === null || value === undefined) return 0;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.trunc(value);
  }
  return 0;
}

function round4(n) {
  return Math.round((Number(n) || 0) * 10000) / 10000;
}

function round3(n) {
  return Math.round((Number(n) || 0) * 1000) / 1000;
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function resolvePricing(model, pricing = null) {
  const table = pricing || DEFAULT_PRICING_PER_M;
  const low = String(model || "").toLowerCase();
  for (const [key, rates] of Object.entries(table)) {
    if (key !== "default" && low.includes(key)) {
      return rates;
    }
  }
  return table.default || DEFAULT_PRICING_PER_M.default;
}

export function estimateTurnCost(turn, pricing = null) {
  const [inR, outR, crR, cwR] = resolvePricing(turn?.model || "unknown", pricing);
  const inTok = asInt(turn?.input_tokens);
  const outTok = asInt(turn?.output_tokens);
  const crTok = asInt(turn?.cache_read_tokens);
  const cwTok = asInt(turn?.cache_write_tokens);
  return (inTok * inR + outTok * outR + crTok * crR + cwTok * cwR) / 1_000_000;
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function extractModel(obj, defaultModel = "unknown") {
  const containers = [
    obj,
    obj?.message,
    obj?.response,
    obj?.payload,
    obj?.step_update,
    obj?.init,
  ];
  for (const c of containers) {
    if (isPlainObject(c)) {
      const m = c.model || c.modelVersion || c.model_name;
      if (typeof m === "string" && m.trim()) {
        return m.trim();
      }
    }
  }
  return defaultModel;
}

function extractTools(obj) {
  const names = [];
  const rawTc = obj?.tool_calls || obj?.message?.tool_calls || obj?.payload?.tool_calls;
  if (Array.isArray(rawTc)) {
    for (const item of rawTc) {
      if (isPlainObject(item)) {
        const name = item.name || item?.function?.name;
        if (typeof name === "string" && name.trim()) {
          names.push(name.trim());
        }
      }
    }
  }
  const content = isPlainObject(obj?.message)
    ? obj.message.content
    : Array.isArray(obj?.content)
      ? obj.content
      : null;
  if (Array.isArray(content)) {
    for (const block of content) {
      if (
        isPlainObject(block) &&
        (block.type === "tool_use" || block.type === "function_call")
      ) {
        const name = block.name;
        if (typeof name === "string" && name.trim()) {
          names.push(name.trim());
        }
      }
    }
  }
  return names;
}

function measureContentLength(val) {
  if (typeof val === "string") return val.length;
  if (Array.isArray(val)) {
    let total = 0;
    for (const item of val) {
      if (typeof item === "string") {
        total += item.length;
      } else if (isPlainObject(item)) {
        if (typeof item.text === "string") total += item.text.length;
        else if (typeof item.content === "string") total += item.content.length;
        else if (typeof item.output === "string") total += item.output.length;
      }
    }
    return total;
  }
  if (isPlainObject(val)) {
    if (typeof val.text === "string") return val.text.length;
    if (typeof val.output === "string") return val.output.length;
    if (typeof val.content === "string") return val.content.length;
  }
  return 0;
}

function extractToolResultChars(obj) {
  let chars = 0;
  const content = isPlainObject(obj?.message) ? obj.message.content : obj?.content;
  if (Array.isArray(content)) {
    for (const block of content) {
      if (isPlainObject(block) && block.type === "tool_result") {
        const explicitLen = asInt(block.content_length || block.char_length);
        chars += explicitLen || measureContentLength(block.content);
      }
    }
  }
  if (obj?.type === "tool_result" || obj?.role === "tool") {
    const explicitLen = asInt(obj.content_length || obj.char_length);
    chars += explicitLen || measureContentLength(obj.content ?? obj.output);
  }
  if (
    obj?.type === "response_item" &&
    isPlainObject(obj.payload) &&
    obj.payload.type === "function_call_output"
  ) {
    const explicitLen = asInt(obj.payload.output_length);
    chars += explicitLen || measureContentLength(obj.payload.output);
  }
  return chars;
}

function extractUsageDict(obj) {
  for (const key of ["usage", "usageMetadata"]) {
    if (isPlainObject(obj?.[key])) return obj[key];
  }
  for (const nestedKey of ["message", "response", "payload", "step_update"]) {
    const nested = obj?.[nestedKey];
    if (isPlainObject(nested)) {
      for (const key of ["usage", "usageMetadata"]) {
        if (isPlainObject(nested[key])) return nested[key];
      }
    }
  }
  return obj;
}

function extractTokens(usage) {
  if (!isPlainObject(usage)) return [0, 0, 0, 0];

  // Anthropic / Claude Code / Antigravity / Codex Responses API
  let inTok = asInt(usage.input_tokens);
  let outTok = asInt(usage.output_tokens);
  let cacheRead = asInt(
    usage.cache_read_input_tokens ?? usage.cache_read_tokens
  );
  let cacheWrite = asInt(
    usage.cache_creation_input_tokens ?? usage.cache_creation_tokens
  );

  // OpenAI Responses / Codex token_count: cached_input_tokens is a subset of input_tokens
  if (
    cacheRead === 0 &&
    usage.cached_input_tokens !== undefined &&
    usage.cache_read_input_tokens === undefined
  ) {
    cacheRead = asInt(usage.cached_input_tokens);
    inTok = Math.max(0, inTok - cacheRead);
  }

  // OpenAI Chat / Codex legacy / Cursor
  if (
    inTok === 0 &&
    outTok === 0 &&
    ("prompt_tokens" in usage || "completion_tokens" in usage)
  ) {
    const promptTok = asInt(usage.prompt_tokens);
    outTok = asInt(usage.completion_tokens);
    const details = usage.prompt_tokens_details;
    if (isPlainObject(details)) {
      cacheRead = asInt(details.cached_tokens);
    }
    inTok = Math.max(0, promptTok - cacheRead);
  }

  // Gemini API
  if (
    inTok === 0 &&
    outTok === 0 &&
    ("promptTokenCount" in usage || "candidatesTokenCount" in usage)
  ) {
    const promptTok = asInt(usage.promptTokenCount);
    outTok = asInt(usage.candidatesTokenCount);
    cacheRead = asInt(usage.cachedContentTokenCount);
    inTok = Math.max(0, promptTok - cacheRead);
  }

  return [inTok, outTok, cacheRead, cacheWrite];
}

function makeTurnRecord({
  source_file,
  line_number,
  turn_index,
  model,
  input_tokens,
  output_tokens,
  cache_read_tokens,
  cache_write_tokens,
  tools,
  is_error,
  tool_output_chars = 0,
  message_id = null,
}) {
  const total_context = input_tokens + cache_read_tokens + cache_write_tokens;
  const cache_hit_ratio = total_context > 0 ? cache_read_tokens / total_context : 0;
  return {
    source_file,
    line_number,
    turn_index,
    model,
    input_tokens,
    output_tokens,
    cache_read_tokens,
    cache_write_tokens,
    total_context,
    cache_hit_ratio,
    tools: Array.isArray(tools) ? [...tools] : [],
    is_error: Boolean(is_error),
    tool_output_chars: asInt(tool_output_chars),
    message_id: message_id || null,
  };
}

/**
 * Safely parse Claude Code, Codex CLI, Gemini, Antigravity, or generic JSONL transcripts.
 * Never throws on malformed lines, binary garbage, or empty inputs.
 */
export function parseSessionJsonl(text, filename = "session.jsonl") {
  if (typeof text !== "string" || !text.trim()) return [];
  const label = String(filename || "session.jsonl");
  const lines = text.split(/\r?\n/);
  const turns = [];

  let idx = 0;
  let sessionModel = "unknown";
  let pendingTools = [];
  let pendingToolOutputChars = 0;
  let fallbackResult = null;
  let prevCodexTotals = null;

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const stripped = lines[i].trim();
    if (!stripped || stripped[0] !== "{") continue;

    let obj;
    try {
      obj = JSON.parse(stripped);
    } catch {
      continue;
    }
    if (!isPlainObject(obj)) continue;

    const ev = String(obj.event || "").toLowerCase();
    const rowType = String(obj.type || "").toLowerCase();

    // Session initialization / metadata lines
    if (ev === "init" || rowType === "session_meta" || rowType === "turn_context") {
      sessionModel = extractModel(obj, sessionModel);
      continue;
    }

    // Codex response_item function calls and outputs
    if (rowType === "response_item" && isPlainObject(obj.payload)) {
      const pType = String(obj.payload.type || "").toLowerCase();
      if (pType === "function_call" && typeof obj.payload.name === "string" && obj.payload.name.trim()) {
        if (turns.length > 0 && turns[turns.length - 1].tools.length === 0) {
          turns[turns.length - 1].tools.push(obj.payload.name.trim());
        } else {
          pendingTools.push(obj.payload.name.trim());
        }
        continue;
      }
      if (pType === "function_call_output") {
        pendingToolOutputChars += extractToolResultChars(obj);
        continue;
      }
    }

    // Claude Code user tool_result lines (capture oversized tool output blobs)
    if (rowType === "user" || rowType === "tool_result" || obj.role === "tool") {
      const chars = extractToolResultChars(obj);
      if (chars > 0) {
        pendingToolOutputChars += chars;
      }
      // Continue only if this row carries no token usage of its own
      const probe = extractTokens(extractUsageDict(obj));
      if (probe[0] === 0 && probe[1] === 0 && probe[2] === 0 && probe[3] === 0) {
        continue;
      }
    }

    // Antigravity CLI step_update(step_type="tool")
    const su = obj.step_update;
    if (isPlainObject(su) && su.step_type === "tool") {
      if (su.state === "DONE" || su.state === "ERROR") {
        const tname = su.tool_name || su?.tool_info?.name;
        if (typeof tname === "string" && tname.trim()) {
          if (turns.length > 0) {
            const last = turns[turns.length - 1];
            last.tools.push(tname.trim());
            if (su.state === "ERROR") last.is_error = true;
          } else {
            pendingTools.push(tname.trim());
          }
        }
      }
      continue;
    }

    // Avoid double-counting aggregate `result` summary when per-step usage exists
    if (ev === "result" && isPlainObject(obj.result)) {
      const resUsage = obj.result.usage;
      if (isPlainObject(resUsage)) {
        const toks = extractTokens(resUsage);
        if (toks.some((x) => x > 0)) {
          fallbackResult = { lineNo, resObj: obj.result, toks };
        }
      }
      continue;
    }

    // Codex CLI `token_count` event_msg (supports last_token_usage and cumulative total_token_usage diff)
    if (
      (rowType === "event_msg" && isPlainObject(obj.payload) && obj.payload.type === "token_count") ||
      rowType === "token_count"
    ) {
      const info = obj.payload?.info || obj.info;
      if (!isPlainObject(info)) continue;
      let toks = [0, 0, 0, 0];
      if (isPlainObject(info.last_token_usage)) {
        toks = extractTokens(info.last_token_usage);
      } else if (isPlainObject(info.total_token_usage)) {
        const cur = extractTokens(info.total_token_usage);
        if (prevCodexTotals) {
          toks = [
            Math.max(0, cur[0] - prevCodexTotals[0]),
            Math.max(0, cur[1] - prevCodexTotals[1]),
            Math.max(0, cur[2] - prevCodexTotals[2]),
            Math.max(0, cur[3] - prevCodexTotals[3]),
          ];
        } else {
          toks = cur;
        }
        prevCodexTotals = cur;
      }
      if (toks[0] === 0 && toks[1] === 0 && toks[2] === 0 && toks[3] === 0) {
        continue;
      }
      idx += 1;
      const tools = [...pendingTools];
      pendingTools = [];
      const outChars = pendingToolOutputChars;
      pendingToolOutputChars = 0;
      turns.push(
        makeTurnRecord({
          source_file: label,
          line_number: lineNo,
          turn_index: idx,
          model: extractModel(obj, sessionModel === "unknown" ? "codex" : sessionModel),
          input_tokens: toks[0],
          output_tokens: toks[1],
          cache_read_tokens: toks[2],
          cache_write_tokens: toks[3],
          tools,
          is_error: Boolean(obj.error),
          tool_output_chars: outChars,
        })
      );
      continue;
    }

    // Generic / Claude Code / OpenAI / Gemini usage line
    const usage = extractUsageDict(obj);
    const [inTok, outTok, cacheRead, cacheWrite] = extractTokens(usage);
    if (inTok === 0 && outTok === 0 && cacheRead === 0 && cacheWrite === 0) {
      continue;
    }

    const msgId = typeof obj?.message?.id === "string" ? obj.message.id : null;
    const status = String(obj.status || (isPlainObject(su) ? su.state : "") || "").toUpperCase();
    const isErr = Boolean(obj.error || status === "ERROR");
    let tools = extractTools(obj);

    // Deduplicate multi-chunk Claude Code assistant rows sharing identical message.id
    if (msgId && turns.length > 0 && turns[turns.length - 1].message_id === msgId) {
      const prev = turns[turns.length - 1];
      const mergedTools = [...prev.tools];
      for (const t of tools) {
        if (!mergedTools.includes(t)) mergedTools.push(t);
      }
      turns[turns.length - 1] = makeTurnRecord({
        source_file: prev.source_file,
        line_number: prev.line_number,
        turn_index: prev.turn_index,
        model: extractModel(obj, prev.model),
        input_tokens: Math.max(prev.input_tokens, inTok),
        output_tokens: Math.max(prev.output_tokens, outTok),
        cache_read_tokens: Math.max(prev.cache_read_tokens, cacheRead),
        cache_write_tokens: Math.max(prev.cache_write_tokens, cacheWrite),
        tools: mergedTools,
        is_error: prev.is_error || isErr,
        tool_output_chars: prev.tool_output_chars,
        message_id: msgId,
      });
      continue;
    }

    if (pendingTools.length > 0) {
      tools = [...pendingTools, ...tools];
      pendingTools = [];
    }
    const outChars = pendingToolOutputChars + asInt(obj.tool_output_chars);
    pendingToolOutputChars = 0;

    idx += 1;
    const resolvedModel = extractModel(obj, sessionModel);
    if (resolvedModel !== "unknown") sessionModel = resolvedModel;

    turns.push(
      makeTurnRecord({
        source_file: label,
        line_number: lineNo,
        turn_index: idx,
        model: resolvedModel,
        input_tokens: inTok,
        output_tokens: outTok,
        cache_read_tokens: cacheRead,
        cache_write_tokens: cacheWrite,
        tools,
        is_error: isErr,
        tool_output_chars: outChars,
        message_id: msgId,
      })
    );
  }

  if (turns.length === 0 && fallbackResult !== null) {
    const { lineNo, resObj, toks } = fallbackResult;
    turns.push(
      makeTurnRecord({
        source_file: label,
        line_number: lineNo,
        turn_index: 1,
        model: extractModel(resObj, sessionModel),
        input_tokens: toks[0],
        output_tokens: toks[1],
        cache_read_tokens: toks[2],
        cache_write_tokens: toks[3],
        tools: pendingTools,
        is_error: String(resObj.status || "").toUpperCase() === "ERROR",
        tool_output_chars: pendingToolOutputChars,
      })
    );
  }

  return turns;
}

/**
 * Run complete token, cache-hit, compaction, retry-loop, and oversized-tool-output forensics.
 */
export function analyzeSession(turnsInput, options = {}) {
  const turns = Array.isArray(turnsInput) ? turnsInput : [];
  const compactThreshold = options.compactThreshold ?? 80_000;
  const postCompactTarget = options.postCompactTarget ?? 20_000;
  const loopThreshold = options.loopThreshold ?? 3;
  const bloatDeltaThreshold = options.bloatDeltaThreshold ?? 15_000;
  const bloatCharThreshold = options.bloatCharThreshold ?? 24_000;
  const pricing = options.pricing || DEFAULT_PRICING_PER_M;

  if (compactThreshold <= 0) throw new Error("compactThreshold must be positive");
  if (postCompactTarget < 0) throw new Error("postCompactTarget must be non-negative");

  let totalIn = 0;
  let totalOut = 0;
  let totalCr = 0;
  let totalCw = 0;
  let totalCostRaw = 0;
  let peakContext = 0;

  const byModel = {};
  const toolTokens = new Map();
  const toolCalls = new Map();
  const byFile = new Map();

  for (const raw of turns) {
    const t = makeTurnRecord({
      source_file: raw.source_file || "session.jsonl",
      line_number: asInt(raw.line_number) || 1,
      turn_index: asInt(raw.turn_index) || 1,
      model: raw.model || "unknown",
      input_tokens: asInt(raw.input_tokens),
      output_tokens: asInt(raw.output_tokens),
      cache_read_tokens: asInt(raw.cache_read_tokens),
      cache_write_tokens: asInt(raw.cache_write_tokens),
      tools: raw.tools || [],
      is_error: Boolean(raw.is_error),
      tool_output_chars: asInt(raw.tool_output_chars),
      message_id: raw.message_id || null,
    });

    const cost = estimateTurnCost(t, pricing);
    totalIn += t.input_tokens;
    totalOut += t.output_tokens;
    totalCr += t.cache_read_tokens;
    totalCw += t.cache_write_tokens;
    totalCostRaw += cost;
    if (t.total_context > peakContext) peakContext = t.total_context;

    if (!byModel[t.model]) {
      byModel[t.model] = {
        turns: 0,
        input_tokens: 0,
        output_tokens: 0,
        cache_read_tokens: 0,
        cache_write_tokens: 0,
        est_usd: 0,
      };
    }
    const mb = byModel[t.model];
    mb.turns += 1;
    mb.input_tokens += t.input_tokens;
    mb.output_tokens += t.output_tokens;
    mb.cache_read_tokens += t.cache_read_tokens;
    mb.cache_write_tokens += t.cache_write_tokens;
    mb.est_usd = round4(mb.est_usd + cost);

    for (const tool of t.tools) {
      toolCalls.set(tool, (toolCalls.get(tool) || 0) + 1);
      toolTokens.set(tool, (toolTokens.get(tool) || 0) + t.total_context + t.output_tokens);
    }

    if (!byFile.has(t.source_file)) byFile.set(t.source_file, []);
    byFile.get(t.source_file).push(t);
  }

  const totalCtx = totalIn + totalCr + totalCw;
  const apparentCacheHit = totalCtx > 0 ? round4(totalCr / totalCtx) : 0;
  const totalCost = round4(totalCostRaw);

  const cacheBusts = [];
  const retryLoops = [];
  const compactionRecommendations = [];
  const oversizedToolOutputs = [];
  const turnTimeline = [];

  let totalSaveableCtx = 0;
  let totalCompactionUsd = 0;
  let totalCacheBustUsd = 0;
  let totalRetryLoopUsd = 0;
  let totalOversizedUsd = 0;
  let deduplicatedWastedUsd = 0;
  let totalWastedCacheReadTokens = 0;

  const sortedFiles = [...byFile.keys()].sort();
  for (const fname of sortedFiles) {
    const fturns = byFile.get(fname);
    const n = fturns.length;

    const perTurnCost = fturns.map((t) => estimateTurnCost(t, pricing));
    const perTurnFlags = fturns.map(() => new Set());
    const perTurnBustWaste = new Array(n).fill(0);
    const perTurnLoopWaste = new Array(n).fill(0);
    const perTurnTailWaste = new Array(n).fill(0);
    const perTurnBloatWaste = new Array(n).fill(0);
    const perTurnWastedCr = new Array(n).fill(0);

    let prevWarm = false;
    let prevRatio = 0;
    let firstOverIdx = null;
    let runSig = null;
    let runLen = 0;
    let runStartPos = 0;

    const flushLoop = () => {
      if (runSig && runLen >= loopThreshold) {
        let loopWaste = 0;
        for (let k = runStartPos + 1; k < runStartPos + runLen; k++) {
          loopWaste += perTurnCost[k];
          perTurnLoopWaste[k] += perTurnCost[k];
          perTurnWastedCr[k] = Math.max(perTurnWastedCr[k], fturns[k].cache_read_tokens);
          perTurnFlags[k].add("retry_loop");
        }
        perTurnFlags[runStartPos].add("retry_loop");
        const wastedRounded = round4(loopWaste);
        totalRetryLoopUsd += wastedRounded;
        retryLoops.push({
          file: fname,
          start_turn: fturns[runStartPos].turn_index,
          end_turn: fturns[runStartPos + runLen - 1].turn_index,
          repeats: runLen,
          tools: runSig.split("|"),
          wasted_usd: wastedRounded,
          fix: "Add integrity-evidence-gate PASS caching + circuit-breaker rule after 2 identical failing tool calls.",
        });
      }
    };

    for (let pos = 0; pos < n; pos++) {
      const t = fturns[pos];
      const ctx = t.total_context;
      const ratio = t.cache_hit_ratio;
      const [inR, , crR, cwR] = resolvePricing(t.model, pricing);

      // 1. Prompt-cache bust detector
      const isCacheBust = prevWarm && ctx >= 10_000 && ratio < 0.3;
      if (isCacheBust) {
        const extraUsd = Math.max(
          0,
          (t.input_tokens * Math.max(0, inR - crR) +
            t.cache_write_tokens * Math.max(0, cwR - crR)) /
            1_000_000
        );
        const wastedRounded = round4(extraUsd);
        totalCacheBustUsd += wastedRounded;
        perTurnBustWaste[pos] += wastedRounded;
        perTurnFlags[pos].add("cache_bust");
        cacheBusts.push({
          file: fname,
          turn: t.turn_index,
          line: t.line_number,
          context_tokens: ctx,
          prev_cache_hit_ratio: round3(prevRatio),
          cache_hit_ratio: round3(ratio),
          wasted_usd: wastedRounded,
          fix: "Keep system prompts, MCP tool schemas, and timestamps static across turns; never idle past the 5m cache TTL.",
        });
      }
      prevWarm = ctx >= 10_000 && ratio >= 0.7;
      prevRatio = ratio;

      // 2. Compaction threshold inflection tracker
      if (firstOverIdx === null && ctx >= compactThreshold) {
        firstOverIdx = pos;
      }

      // 3. Consecutive retry / bash tool loop tracker
      const sig = t.tools.length > 0 ? t.tools.join("|") : null;
      if (sig && sig === runSig) {
        runLen += 1;
      } else {
        flushLoop();
        runSig = sig;
        runLen = sig ? 1 : 0;
        runStartPos = pos;
      }

      // 4. Oversized tool output blob detector
      const prevTurn = pos > 0 ? fturns[pos - 1] : null;
      const deltaCtx = prevTurn ? ctx - prevTurn.total_context : 0;
      const charHit = t.tool_output_chars >= bloatCharThreshold;
      const deltaHit =
        prevTurn !== null &&
        deltaCtx >= bloatDeltaThreshold &&
        prevTurn.tools.length > 0 &&
        !isCacheBust;

      if (charHit || deltaHit) {
        const estFromChars = Math.round(t.tool_output_chars / 4);
        const blobTokens = Math.max(estFromChars, Math.max(0, deltaCtx));
        const excessBlob = Math.max(0, blobTokens - 2_000);
        const subsequentTurns = n - 1 - pos;
        const ingestRate = t.cache_write_tokens > 0 ? cwR : inR;
        const ingestUsd = (excessBlob * ingestRate) / 1_000_000;
        let carryUsd = 0;

        perTurnBloatWaste[pos] += Math.min(perTurnCost[pos], ingestUsd);
        perTurnFlags[pos].add("tool_bloat");

        for (let k = pos + 1; k < n; k++) {
          const [, , kCrR] = resolvePricing(fturns[k].model, pricing);
          const stepCarry = (excessBlob * kCrR) / 1_000_000;
          const boundedStep = Math.min(perTurnCost[k] * 0.85, stepCarry);
          carryUsd += boundedStep;
          perTurnBloatWaste[k] += boundedStep;
          perTurnWastedCr[k] = Math.max(
            perTurnWastedCr[k],
            Math.min(fturns[k].cache_read_tokens, excessBlob)
          );
        }

        const totalBlobWaste = round4(ingestUsd + carryUsd);
        totalOversizedUsd += totalBlobWaste;
        const sourceTool =
          (prevTurn && prevTurn.tools.length > 0 ? prevTurn.tools[prevTurn.tools.length - 1] : null) ||
          (t.tools.length > 0 ? t.tools[0] : "tool_result");

        oversizedToolOutputs.push({
          file: fname,
          turn: t.turn_index,
          source_tool: sourceTool,
          blob_tokens: blobTokens,
          tool_output_chars: t.tool_output_chars,
          subsequent_turns: subsequentTurns,
          wasted_usd: totalBlobWaste,
          fix: `Pipe ${sourceTool} output through rg/tail/head or redirect large logs to scratch/ instead of dumping ${blobTokens.toLocaleString("en-US")} tokens into context.`,
        });
      }
    }
    flushLoop();

    // Compaction tail calculation (exact parity with agent_token_forensics/analyzer.py)
    if (firstOverIdx !== null) {
      const tail = fturns.slice(firstOverIdx + 1);
      if (tail.length > 0) {
        let excessCtx = 0;
        let tailCost = 0;
        let tailCtx = 0;
        let tailPeak = fturns[firstOverIdx].total_context;

        for (let k = firstOverIdx + 1; k < n; k++) {
          const tk = fturns[k];
          const ex = Math.max(0, tk.total_context - postCompactTarget);
          excessCtx += ex;
          tailCost += perTurnCost[k];
          tailCtx += tk.total_context;
          if (tk.total_context > tailPeak) tailPeak = tk.total_context;
          perTurnFlags[k].add("over_80k");

          const fracK = tk.total_context > 0 ? ex / tk.total_context : 0;
          perTurnTailWaste[k] += perTurnCost[k] * fracK * 0.85;
          perTurnWastedCr[k] = Math.max(
            perTurnWastedCr[k],
            Math.round(tk.cache_read_tokens * fracK)
          );
        }
        perTurnFlags[firstOverIdx].add("over_80k");

        const saveFrac = tailCtx > 0 ? excessCtx / tailCtx : 0;
        const estUsdSaved = round4(tailCost * saveFrac * 0.85);
        totalSaveableCtx += excessCtx;
        totalCompactionUsd += estUsdSaved;
        compactionRecommendations.push({
          file: fname,
          compact_after_turn: fturns[firstOverIdx].turn_index,
          context_at_inflection: fturns[firstOverIdx].total_context,
          peak_context: tailPeak,
          tail_turns: tail.length,
          saveable_context_tokens: excessCtx,
          wasted_usd: estUsdSaved,
          est_savings_usd: estUsdSaved,
          fix: `Run /compact right after turn ${fturns[firstOverIdx].turn_index} (when context crosses ${(compactThreshold / 1000).toFixed(0)}k) to shed ${excessCtx.toLocaleString("en-US")} redundant context tokens across ${tail.length} tail turns.`,
        });
      }
    }

    // Aggregate deduplicated waste + timeline rows per turn
    for (let pos = 0; pos < n; pos++) {
      const t = fturns[pos];
      const tCost = perTurnCost[pos];
      const combinedTurnWaste = Math.min(
        tCost * 0.95,
        Math.max(
          perTurnLoopWaste[pos],
          perTurnBustWaste[pos] + Math.max(perTurnTailWaste[pos], perTurnBloatWaste[pos])
        )
      );
      deduplicatedWastedUsd += combinedTurnWaste;
      totalWastedCacheReadTokens += Math.min(t.cache_read_tokens, perTurnWastedCr[pos]);

      turnTimeline.push({
        file: fname,
        turn_index: t.turn_index,
        model: t.model,
        input_tokens: t.input_tokens,
        output_tokens: t.output_tokens,
        cache_read_tokens: t.cache_read_tokens,
        cache_write_tokens: t.cache_write_tokens,
        total_context: t.total_context,
        cache_hit_ratio: round3(t.cache_hit_ratio),
        cost_usd: round4(tCost),
        wasted_usd: round4(combinedTurnWaste),
        tools: [...t.tools],
        flags: [...perTurnFlags[pos]],
      });
    }
  }

  const estimatedWastedUsd = round4(Math.min(totalCost, deduplicatedWastedUsd));
  const wastedPct = totalCost > 0 ? round2((estimatedWastedUsd / totalCost) * 100) : 0;
  const effectiveCacheHit =
    totalCtx > 0
      ? round4(Math.max(0, totalCr - totalWastedCacheReadTokens) / totalCtx)
      : 0;
  const estCompactionSavingsPct =
    totalCtx > 0 ? Math.round((totalSaveableCtx / totalCtx) * 1000) / 10 : 0;

  const sessionsPerMonthTeam =
    TEAM_PROJECTION_ASSUMPTIONS.devs *
    TEAM_PROJECTION_ASSUMPTIONS.sessions_per_dev_per_day *
    TEAM_PROJECTION_ASSUMPTIONS.workdays_per_month;
  const monthlyTeamSavingsUsd = round2(estimatedWastedUsd * sessionsPerMonthTeam);
  const annualizedTeamSavingsUsd = round2(
    monthlyTeamSavingsUsd * TEAM_PROJECTION_ASSUMPTIONS.months_per_year
  );

  const topTools = [...toolTokens.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 10)
    .map(([tool, attributed_tokens]) => ({
      tool,
      calls: toolCalls.get(tool) || 0,
      attributed_tokens,
    }));

  const detectorCount =
    cacheBusts.length +
    retryLoops.length +
    compactionRecommendations.length +
    oversizedToolOutputs.length;

  let verdict = "healthy";
  if (wastedPct >= 30 || detectorCount >= 3) verdict = "critical_leak";
  else if (wastedPct >= 12 || detectorCount >= 1) verdict = "moderate_waste";

  return {
    files_analyzed: byFile.size,
    turns: turns.length,
    uncached_input_tokens: totalIn,
    output_tokens: totalOut,
    cache_read_tokens: totalCr,
    cache_write_tokens: totalCw,
    total_context_tokens: totalCtx,
    peak_context_tokens: peakContext,
    cache_hit_ratio: apparentCacheHit,
    apparent_cache_hit_ratio: apparentCacheHit,
    effective_cache_hit_ratio: effectiveCacheHit,
    estimated_cost_usd: totalCost,
    estimated_wasted_usd: estimatedWastedUsd,
    wasted_pct: wastedPct,
    verdict,
    compact_threshold: compactThreshold,
    estimated_compaction_savings_pct: estCompactionSavingsPct,
    estimated_compaction_savings_usd: round4(totalCompactionUsd),
    monthly_team_savings_usd: monthlyTeamSavingsUsd,
    annualized_team_savings_usd: annualizedTeamSavingsUsd,
    team_projection: {
      ...TEAM_PROJECTION_ASSUMPTIONS,
      sessions_per_month_team: sessionsPerMonthTeam,
      monthly_savings_usd: monthlyTeamSavingsUsd,
      annualized_savings_usd: annualizedTeamSavingsUsd,
    },
    detectors: {
      cache_busts: {
        count: cacheBusts.length,
        wasted_usd: round4(totalCacheBustUsd),
        events: cacheBusts,
      },
      retry_loops: {
        count: retryLoops.length,
        wasted_usd: round4(totalRetryLoopUsd),
        events: retryLoops,
      },
      compaction_tail: {
        count: compactionRecommendations.length,
        wasted_usd: round4(totalCompactionUsd),
        events: compactionRecommendations,
      },
      oversized_tool_outputs: {
        count: oversizedToolOutputs.length,
        wasted_usd: round4(totalOversizedUsd),
        events: oversizedToolOutputs,
      },
    },
    cache_bust_events: cacheBusts,
    retry_loops: retryLoops,
    compaction_recommendations: compactionRecommendations,
    oversized_tool_outputs: oversizedToolOutputs,
    top_tools_by_tokens: topTools,
    by_model: byModel,
    turn_timeline: turnTimeline,
  };
}

export function formatMarkdownReport(report, label = "Session Audit") {
  const r = report || analyzeSession([]);
  const lines = [
    `## Token Forensics Audit — ${label}`,
    "",
    "| Metric | Value |",
    "|---|---:|",
    `| Files analyzed | ${r.files_analyzed} |`,
    `| Model turns | ${r.turns} |`,
    `| Total context tokens | ${r.total_context_tokens.toLocaleString("en-US")} |`,
    `| Peak turn context | ${r.peak_context_tokens.toLocaleString("en-US")} |`,
    `| Apparent vs Effective Cache Hit | ${(r.apparent_cache_hit_ratio * 100).toFixed(1)}% vs ${(r.effective_cache_hit_ratio * 100).toFixed(1)}% |`,
    `| Total session spend | $${r.estimated_cost_usd.toFixed(2)} |`,
    `| Estimated recoverable waste | **$${r.estimated_wasted_usd.toFixed(2)} (${r.wasted_pct.toFixed(1)}%)** |`,
    `| Annualized 8-dev team savings | $${r.annualized_team_savings_usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/yr |`,
    "",
    "### Waste Detectors",
    `- **Prompt-Cache Busts:** ${r.cache_bust_events.length} ($${r.detectors.cache_busts.wasted_usd.toFixed(2)})`,
    `- **Retry / Bash Loops:** ${r.retry_loops.length} ($${r.detectors.retry_loops.wasted_usd.toFixed(2)})`,
    `- **Uncompacted >80k Context Tail:** ${r.compaction_recommendations.length} ($${r.detectors.compaction_tail.wasted_usd.toFixed(2)})`,
    `- **Oversized Tool Output Blobs:** ${r.oversized_tool_outputs.length} ($${r.detectors.oversized_tool_outputs.wasted_usd.toFixed(2)})`,
    "",
    "_Audited 100% locally offline via https://integrityharness.dev/token-audit (0 bytes uploaded)._",
  ];
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Built-in Realistic Anonymized Sample Sessions (Valid JSONL Transcripts)
// ---------------------------------------------------------------------------

function buildLeakyClaudeBugfixJsonl() {
  const rows = [];
  const model = "claude-sonnet-4-6";
  const addAssistant = (id, input, cacheRead, cacheWrite, output, tools) => {
    rows.push(
      JSON.stringify({
        type: "assistant",
        message: {
          id,
          model,
          usage: {
            input_tokens: input,
            output_tokens: output,
            cache_read_input_tokens: cacheRead,
            cache_creation_input_tokens: cacheWrite,
          },
          content: tools.map((name) => ({ type: "tool_use", name })),
        },
      })
    );
  };
  const addToolResult = (charLength) => {
    rows.push(
      JSON.stringify({
        type: "user",
        message: {
          content: [
            {
              type: "tool_result",
              content_length: charLength,
              content: "[anonymized-tool-output]",
            },
          ],
        },
      })
    );
  };

  // Turns 1-5: Warmup with healthy cache hit rate (88-93%)
  addAssistant("msg_01", 2100, 0, 18500, 620, ["Glob"]);
  addAssistant("msg_02", 850, 19800, 2600, 540, ["Read"]);
  addAssistant("msg_03", 920, 22400, 3100, 710, ["Grep"]);
  addAssistant("msg_04", 780, 26100, 3400, 890, ["Read"]);
  addAssistant("msg_05", 810, 29800, 4200, 960, ["Edit"]);

  // Turn 6: PROMPT-CACHE BUST (idle >5m or dynamic tool schema mutation — cache_hit drops from 85% to 4%)
  addAssistant("msg_06", 2400, 1600, 36800, 1180, ["Bash"]);

  // Turns 7-11: Re-warmed cache, iterating on patch
  addAssistant("msg_07", 900, 38200, 2800, 820, ["Read"]);
  addAssistant("msg_08", 850, 41200, 2900, 910, ["Edit"]);
  addAssistant("msg_09", 940, 44300, 2600, 780, ["Read"]);
  addAssistant("msg_10", 880, 47100, 3100, 1020, ["Edit"]);
  addAssistant("msg_11", 920, 50400, 2400, 870, ["Bash"]);

  // Turn 12: OVERSIZED TOOL OUTPUT BLOB (96 KB raw pytest/docker log dumped into context -> +24,000 tokens!)
  addToolResult(96400);
  addAssistant("msg_12", 1600, 52600, 24400, 1150, ["Read"]);

  // Turn 13: Edit attempt
  addAssistant("msg_13", 980, 75200, 2100, 940, ["Edit"]);

  // Turns 14-17: 4x CONSECUTIVE BASH RETRY LOOP (burning full ~78k-83k context 4 times in a row!)
  addAssistant("msg_14", 1120, 77100, 1800, 880, ["Bash"]);
  addAssistant("msg_15", 1180, 78500, 1600, 920, ["Bash"]);
  addAssistant("msg_16", 1240, 79600, 1500, 970, ["Bash"]);
  addAssistant("msg_17", 1210, 80900, 1700, 1040, ["Bash"]);

  // Turns 18-28: UNCOMPACTED CONTEXT TAIL PAST 80K (rides from 83k up to 118k across 11 more turns)
  addAssistant("msg_18", 1100, 82400, 2600, 1120, ["Grep"]);
  addAssistant("msg_19", 1050, 85100, 2900, 980, ["Read"]);
  addAssistant("msg_20", 1150, 88200, 3200, 1180, ["Edit"]);
  addAssistant("msg_21", 1090, 91500, 2800, 1040, ["Bash"]);
  addAssistant("msg_22", 1120, 94400, 3100, 1210, ["Read"]);
  addAssistant("msg_23", 1180, 97600, 2900, 1160, ["Edit"]);
  addAssistant("msg_24", 1140, 100600, 3300, 1090, ["Bash"]);
  addAssistant("msg_25", 1220, 104100, 3200, 1260, ["Read"]);
  addAssistant("msg_26", 1190, 107400, 3400, 1340, ["Edit"]);
  addAssistant("msg_27", 1250, 110900, 3100, 1280, ["Bash"]);
  addAssistant("msg_28", 1180, 114200, 2600, 1450, ["Edit"]);

  return rows.join("\n");
}

function buildHealthyCompactedJsonl() {
  const rows = [];
  const model = "claude-sonnet-4-6";
  const addAssistant = (id, input, cacheRead, cacheWrite, output, tools) => {
    rows.push(
      JSON.stringify({
        type: "assistant",
        message: {
          id,
          model,
          usage: {
            input_tokens: input,
            output_tokens: output,
            cache_read_input_tokens: cacheRead,
            cache_creation_input_tokens: cacheWrite,
          },
          content: tools.map((name) => ({ type: "tool_use", name })),
        },
      })
    );
  };

  // Compact, disciplined 16-turn session staying well below 55k with steady >88% cache hit rate
  const sequence = [
    ["h_01", 1200, 0, 14200, 420, ["Glob"]],
    ["h_02", 480, 14100, 1600, 490, ["Read"]],
    ["h_03", 520, 15800, 1900, 540, ["Grep"]],
    ["h_04", 490, 17900, 2100, 620, ["Read"]],
    ["h_05", 510, 20100, 1800, 710, ["Edit"]],
    ["h_06", 460, 22000, 1400, 580, ["Bash"]],
    ["h_07", 520, 23600, 1900, 640, ["Read"]],
    ["h_08", 490, 25700, 2100, 760, ["Edit"]],
    ["h_09", 470, 27900, 1500, 590, ["Bash"]],
    ["h_10", 510, 29600, 1700, 630, ["Grep"]],
    ["h_11", 480, 31500, 1800, 680, ["Read"]],
    ["h_12", 520, 33400, 2000, 790, ["Edit"]],
    ["h_13", 490, 35600, 1400, 550, ["Bash"]],
    ["h_14", 460, 37200, 1600, 610, ["Read"]],
    ["h_15", 510, 38900, 1500, 690, ["Edit"]],
    ["h_16", 480, 40500, 1200, 740, ["Bash"]],
  ];

  for (const [id, i, cr, cw, o, tools] of sequence) {
    addAssistant(id, i, cr, cw, o, tools);
  }
  return rows.join("\n");
}

export const SAMPLE_SESSIONS = Object.freeze({
  leaky: Object.freeze({
    id: "leaky",
    label: "Leaky Claude Code Session (28 turns)",
    filename: "claude-code-bugfix-leaky.jsonl",
    description:
      "28-turn Claude Sonnet 4.6 bugfix with a Turn-6 prompt-cache bust, 96 KB raw log dump at Turn 12, 4x Bash retry loop (Turns 14-17), and uncompacted 80k-118k tail.",
    jsonl: buildLeakyClaudeBugfixJsonl(),
  }),
  healthy: Object.freeze({
    id: "healthy",
    label: "Healthy Compacted Session (16 turns)",
    filename: "claude-code-compacted-healthy.jsonl",
    description:
      "16-turn disciplined Claude Sonnet 4.6 session staying under 43k context with 88%+ cache hit rate, zero retry loops, and zero oversized log dumps.",
    jsonl: buildHealthyCompactedJsonl(),
  }),
});
