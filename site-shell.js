/* Integrity Harness — Shared Site Shell JS (strict 'self' CSP, zero eval, zero inline handlers) */
(function () {
  "use strict";

  function initSiteShell() {
    var toggleBtn = document.getElementById("site-menu-toggle");
    var mobileNav = document.getElementById("site-mobile-nav");
    if (!toggleBtn || !mobileNav) return;

    function setOpen(open) {
      mobileNav.hidden = !open;
      toggleBtn.setAttribute("aria-expanded", open ? "true" : "false");
      toggleBtn.setAttribute("aria-label", open ? "Close navigation menu" : "Open navigation menu");
    }

    toggleBtn.addEventListener("click", function () {
      var isOpen = toggleBtn.getAttribute("aria-expanded") === "true";
      setOpen(!isOpen);
    });

    var links = mobileNav.querySelectorAll("a");
    for (var i = 0; i < links.length; i++) {
      links[i].addEventListener("click", function () {
        setOpen(false);
      });
    }

    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && toggleBtn.getAttribute("aria-expanded") === "true") {
        setOpen(false);
        toggleBtn.focus();
      }
    });

    window.addEventListener("resize", function () {
      if (window.innerWidth >= 1080 && !mobileNav.hidden) {
        setOpen(false);
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initSiteShell);
  } else {
    initSiteShell();
  }
})();

// ============================================================================
// Ambient FX Module 1/3: Winter Snowfall (strict 'self' CSP)
// ============================================================================
try {
/*!
 * Integrity Hub — Winter Snowfall FX
 * Zero-dependency, strict CSP 'self' compliant (no eval, no HTML string injection, no inline styles).
 * Respects prefers-reduced-motion, Page Visibility API, and localStorage 'ih_winter_fx'.
 */
(function () {
  "use strict";

  if (typeof window === "undefined" || typeof document === "undefined") {
    return;
  }

  // Idempotent guard against duplicate script inclusion.
  if (window.IHWinterSnow && window.IHWinterSnow._initialized) {
    return;
  }

  var STORAGE_KEY = "ih_winter_fx";
  var CANVAS_ID = "ih-snow-canvas";
  var TOGGLE_ID = "ih-snow-toggle";
  var SVG_NS = "http://www.w3.org/2000/svg";

  // Integrity Technical Monograph palette (RGB tuples for sprite rendering).
  var PALETTE = {
    frost: [241, 245, 249],   // #f1f5f9 crisp winter white
    ice: [186, 206, 228],     // #bacee4 icy blue-silver
    emerald: [16, 185, 129]   // #10b981 brand accent glint
  };

  var reducedMotionQuery =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;

  var state = {
    canvas: null,
    ctx: null,
    toggleBtn: null,
    sprites: null,
    flakes: [],
    width: 0,
    height: 0,
    dpr: 1,
    rafId: 0,
    running: false,
    enabled: true,
    reducedMotion: Boolean(reducedMotionQuery && reducedMotionQuery.matches),
    lastTs: 0,
    windClock: 0,
    scrollBreeze: 0,
    resizeTimer: 0,
    attrObserver: null,
    destroyed: false
  };

  function isOptedOut() {
    return (
      (document.documentElement && document.documentElement.getAttribute("data-winter-fx") === "off") ||
      (document.body && document.body.getAttribute("data-winter-fx") === "off")
    );
  }

  function readPreference() {
    if (isOptedOut()) {
      return false;
    }
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw === null) {
        return true; // Default ON
      }
      var normalized = String(raw).trim().toLowerCase();
      return !(normalized === "0" || normalized === "false" || normalized === "off");
    } catch (_) {
      return true;
    }
  }

  function writePreference(enabled) {
    try {
      window.localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off");
    } catch (_) {
      // Ignore storage quota or private-mode restrictions.
    }
    try {
      window.dispatchEvent(new CustomEvent("ih:winter-fx-change", { detail: { enabled: Boolean(enabled) } }));
    } catch (_) {
      // Ignore if CustomEvent is unavailable.
    }
  }

  function targetFlakeCount(width) {
    var coarse =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(pointer: coarse)").matches;

    if (width < 640 || coarse) {
      return Math.max(28, Math.min(42, Math.round(width / 13)));
    }
    if (width < 1024) {
      return Math.max(48, Math.min(68, Math.round(width / 15)));
    }
    return Math.max(76, Math.min(112, Math.round(width / 17)));
  }

  function createSprite(rgb, size, softBokeh) {
    var off = document.createElement("canvas");
    off.width = size;
    off.height = size;
    var octx = off.getContext("2d");
    if (!octx) {
      return off;
    }

    var half = size / 2;
    var grad = octx.createRadialGradient(half, half, 0, half, half, half);
    var r = rgb[0];
    var g = rgb[1];
    var b = rgb[2];

    if (softBokeh) {
      grad.addColorStop(0, "rgba(" + r + "," + g + "," + b + ",0.85)");
      grad.addColorStop(0.38, "rgba(" + r + "," + g + "," + b + ",0.42)");
      grad.addColorStop(0.72, "rgba(" + r + "," + g + "," + b + ",0.12)");
      grad.addColorStop(1, "rgba(" + r + "," + g + "," + b + ",0)");
    } else {
      grad.addColorStop(0, "rgba(" + r + "," + g + "," + b + ",1)");
      grad.addColorStop(0.55, "rgba(" + r + "," + g + "," + b + ",0.65)");
      grad.addColorStop(1, "rgba(" + r + "," + g + "," + b + ",0)");
    }

    octx.fillStyle = grad;
    octx.beginPath();
    octx.arc(half, half, half, 0, Math.PI * 2);
    octx.fill();
    return off;
  }

  function buildSprites() {
    return {
      frostCrisp: createSprite(PALETTE.frost, 16, false),
      iceCrisp: createSprite(PALETTE.ice, 16, false),
      emeraldCrisp: createSprite(PALETTE.emerald, 16, false),
      frostBokeh: createSprite(PALETTE.frost, 32, true),
      emeraldBokeh: createSprite(PALETTE.emerald, 32, true)
    };
  }

  function spawnFlake(randomY) {
    var roll = Math.random();
    var layer;
    var radius;
    var speedY;
    var driftAmp;
    var driftFreq;
    var alpha;
    var spriteKey;

    if (roll < 0.44) {
      // Far layer: fine winter frost particles
      layer = 0;
      radius = 1.2 + Math.random() * 1.0;
      speedY = 16 + Math.random() * 15;
      driftAmp = 8 + Math.random() * 12;
      driftFreq = 0.35 + Math.random() * 0.35;
      alpha = 0.30 + Math.random() * 0.22;
      spriteKey = Math.random() < 0.55 ? "iceCrisp" : "frostCrisp";
    } else if (roll < 0.85) {
      // Mid layer: crisp festive snow crystals + subtle emerald glint (~10%)
      layer = 1;
      radius = 2.0 + Math.random() * 1.6;
      speedY = 26 + Math.random() * 22;
      driftAmp = 14 + Math.random() * 18;
      driftFreq = 0.45 + Math.random() * 0.45;
      var isEmerald = Math.random() < 0.1;
      alpha = isEmerald ? 0.34 + Math.random() * 0.22 : 0.50 + Math.random() * 0.30;
      spriteKey = isEmerald ? "emeraldCrisp" : "frostCrisp";
    } else {
      // Near layer: soft glowing bokeh snowflakes
      layer = 2;
      radius = 4.2 + Math.random() * 2.8;
      speedY = 36 + Math.random() * 24;
      driftAmp = 20 + Math.random() * 22;
      driftFreq = 0.28 + Math.random() * 0.3;
      var isEmeraldBokeh = Math.random() < 0.15;
      alpha = isEmeraldBokeh ? 0.20 + Math.random() * 0.14 : 0.24 + Math.random() * 0.18;
      spriteKey = isEmeraldBokeh ? "emeraldBokeh" : "frostBokeh";
    }

    var w = state.width || window.innerWidth || 1280;
    var h = state.height || window.innerHeight || 720;

    return {
      layer: layer,
      x: Math.random() * w,
      y: randomY ? Math.random() * h : -radius * 3 - Math.random() * 24,
      radius: radius,
      speedY: speedY,
      driftAmp: driftAmp,
      driftFreq: driftFreq,
      phase: Math.random() * Math.PI * 2,
      alpha: alpha,
      spriteKey: spriteKey
    };
  }

  function syncFlakePool() {
    var desired = targetFlakeCount(state.width);
    while (state.flakes.length < desired) {
      state.flakes.push(spawnFlake(true));
    }
    if (state.flakes.length > desired) {
      state.flakes.length = desired;
    }
  }

  function resizeCanvas() {
    if (!state.canvas || !state.ctx) {
      return;
    }
    var w = window.innerWidth || document.documentElement.clientWidth || 1280;
    var h = window.innerHeight || document.documentElement.clientHeight || 720;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);

    state.width = w;
    state.height = h;
    state.dpr = dpr;

    state.canvas.width = Math.round(w * dpr);
    state.canvas.height = Math.round(h * dpr);
    state.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    syncFlakePool();
  }

  function clearCanvas() {
    if (!state.ctx) {
      return;
    }
    state.ctx.clearRect(0, 0, state.width, state.height);
  }

  function stepFrame(ts) {
    if (!state.running || state.destroyed) {
      return;
    }

    if (!state.lastTs) {
      state.lastTs = ts;
    }

    // Clamp delta-time to prevent jumps after focus/sleep transitions.
    var dt = Math.min((ts - state.lastTs) / 1000, 0.05);
    state.lastTs = ts;
    state.windClock += dt;

    var ctx = state.ctx;
    var w = state.width;
    var h = state.height;
    var sprites = state.sprites;
    var flakes = state.flakes;

    ctx.clearRect(0, 0, w, h);

    // Gentle global sinusoidal breeze (px/s).
    if (state.scrollBreeze !== 0) {
      state.scrollBreeze *= Math.exp(-3.2 * dt);
      if (Math.abs(state.scrollBreeze) < 0.05) {
        state.scrollBreeze = 0;
      }
    }
    var globalWind = Math.sin(state.windClock * 0.22) * 8 + Math.cos(state.windClock * 0.09) * 4 + state.scrollBreeze;

    for (var i = 0; i < flakes.length; i++) {
      var f = flakes[i];
      f.y += f.speedY * dt;

      var localSway = Math.sin(state.windClock * f.driftFreq + f.phase) * f.driftAmp;
      var windScale = f.layer === 0 ? 0.55 : f.layer === 1 ? 1.0 : 1.35;
      f.x += (globalWind * windScale + localSway) * dt;

      var margin = f.radius * 3 + 6;
      if (f.y > h + margin) {
        flakes[i] = spawnFlake(false);
        continue;
      }
      if (f.x < -margin) {
        f.x = w + margin;
      } else if (f.x > w + margin) {
        f.x = -margin;
      }

      var sprite = sprites[f.spriteKey];
      var drawSize = f.radius * 2.6;
      ctx.globalAlpha = f.alpha;
      ctx.drawImage(sprite, f.x - drawSize * 0.5, f.y - drawSize * 0.5, drawSize, drawSize);
    }

    ctx.globalAlpha = 1;
    state.rafId = window.requestAnimationFrame(stepFrame);
  }

  function shouldAnimate() {
    return !state.destroyed && !state.reducedMotion && !isOptedOut() && state.enabled && !document.hidden;
  }

  function startLoop() {
    if (state.running || !shouldAnimate()) {
      return;
    }
    if (!state.canvas) {
      ensureCanvas();
    }
    if (!state.sprites) {
      state.sprites = buildSprites();
    }
    resizeCanvas();
    state.running = true;
    state.lastTs = 0;
    state.canvas.classList.add("ih-snow-canvas--active");
    state.rafId = window.requestAnimationFrame(stepFrame);
  }

  function stopLoop(clear) {
    if (state.rafId) {
      window.cancelAnimationFrame(state.rafId);
      state.rafId = 0;
    }
    state.running = false;
    state.lastTs = 0;
    if (state.canvas && clear) {
      state.canvas.classList.remove("ih-snow-canvas--active");
      clearCanvas();
    }
  }

  function syncRuntimeState() {
    updateToggleUI();
    if (shouldAnimate()) {
      startLoop();
    } else {
      stopLoop(!state.enabled || state.reducedMotion || isOptedOut());
    }
  }

  function ensureCanvas() {
    var existing = document.getElementById(CANVAS_ID);
    if (existing && existing.tagName === "CANVAS") {
      state.canvas = existing;
    } else {
      var canvas = document.createElement("canvas");
      canvas.id = CANVAS_ID;
      canvas.className = "ih-snow-canvas";
      canvas.setAttribute("aria-hidden", "true");
      document.body.appendChild(canvas);
      state.canvas = canvas;
    }
    state.ctx = state.canvas.getContext("2d", { alpha: true });
  }

  function createSvgElement(tag, attrs) {
    var el = document.createElementNS(SVG_NS, tag);
    var keys = Object.keys(attrs);
    for (var i = 0; i < keys.length; i++) {
      el.setAttribute(keys[i], attrs[keys[i]]);
    }
    return el;
  }

  function buildSnowflakeSvg() {
    var svg = createSvgElement("svg", {
      viewBox: "0 0 24 24",
      width: "16",
      height: "16",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.5",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
      focusable: "false",
      "class": "ih-snow-toggle__icon"
    });

    // Crisp 6-spoke geometric frost crystal (consistent 1.5px stroke).
    var lines = [
      ["12", "2.5", "12", "21.5"],
      ["3.77", "7.25", "20.23", "16.75"],
      ["20.23", "7.25", "3.77", "16.75"]
    ];
    for (var i = 0; i < lines.length; i++) {
      svg.appendChild(
        createSvgElement("line", {
          x1: lines[i][0],
          y1: lines[i][1],
          x2: lines[i][2],
          y2: lines[i][3]
        })
      );
    }

    var chevrons = [
      "M9.5 4.8L12 7.2L14.5 4.8",
      "M9.5 19.2L12 16.8L14.5 19.2",
      "M5.2 10.6L7.9 9.6L7.4 6.8",
      "M18.8 13.4L16.1 14.4L16.6 17.2",
      "M16.6 6.8L16.1 9.6L18.8 10.6",
      "M7.4 17.2L7.9 14.4L5.2 13.4"
    ];
    for (var j = 0; j < chevrons.length; j++) {
      svg.appendChild(createSvgElement("path", { d: chevrons[j] }));
    }

    // Subtle off-state slash (toggled cleanly via CSS class).
    svg.appendChild(
      createSvgElement("line", {
        x1: "4",
        y1: "4",
        x2: "20",
        y2: "20",
        "class": "ih-snow-toggle__slash"
      })
    );

    return svg;
  }

  function ensureToggle() {
    var existing = document.getElementById(TOGGLE_ID);
    if (existing) {
      state.toggleBtn = existing;
      return;
    }

    var btn = document.createElement("button");
    btn.id = TOGGLE_ID;
    btn.type = "button";
    btn.className = "ih-snow-toggle";
    btn.setAttribute("aria-label", "Toggle winter snowfall effect");
    btn.appendChild(buildSnowflakeSvg());
    btn.addEventListener("click", handleToggleClick);

    var headerCta = document.querySelector(".site-header .site-cta");
    if (headerCta) {
      btn.classList.add("ih-snow-toggle--docked");
      var menuBtn = headerCta.querySelector(".site-menu-btn");
      if (menuBtn) {
        headerCta.insertBefore(btn, menuBtn);
      } else {
        headerCta.appendChild(btn);
      }
    } else {
      document.body.appendChild(btn);
    }
    state.toggleBtn = btn;
  }

  function updateToggleUI() {
    if (!state.toggleBtn) {
      return;
    }
    var active = state.enabled && !state.reducedMotion && !isOptedOut();
    state.toggleBtn.setAttribute("aria-pressed", active ? "true" : "false");
    state.toggleBtn.classList.toggle("ih-snow-toggle--on", active);
    state.toggleBtn.classList.toggle("ih-snow-toggle--off", !active);
    state.toggleBtn.title = active
      ? "Winter snowfall: On (click to pause)"
      : "Winter snowfall: Off (click to enable)";
  }

  function handleToggleClick() {
    if (state.reducedMotion) {
      return;
    }
    state.enabled = !state.enabled;
    writePreference(state.enabled);
    syncRuntimeState();
  }

  function handleVisibilityChange() {
    if (document.hidden) {
      stopLoop(false);
    } else {
      syncRuntimeState();
    }
  }

  function handleResize() {
    if (state.resizeTimer) {
      window.clearTimeout(state.resizeTimer);
    }
    state.resizeTimer = window.setTimeout(function () {
      state.resizeTimer = 0;
      if (!state.destroyed && state.canvas) {
        resizeCanvas();
      }
    }, 150);
  }

  function handleReducedMotionChange(event) {
    state.reducedMotion = Boolean(event && event.matches);
    if (!state.reducedMotion && !state.destroyed) {
      ensureCanvas();
      ensureToggle();
    }
    syncRuntimeState();
  }

  function handleScrollBreeze(event) {
    if (!state.running || state.destroyed || !event || !event.detail) {
      return;
    }
    var vel = Number(event.detail.velocity);
    if (!isFinite(vel)) {
      return;
    }
    state.scrollBreeze = Math.max(-28, Math.min(28, state.scrollBreeze + vel * 14));
  }

  function bindEvents() {
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("resize", handleResize, { passive: true });
    window.addEventListener("ih:scroll-breeze", handleScrollBreeze, { passive: true });
    if (reducedMotionQuery) {
      if (typeof reducedMotionQuery.addEventListener === "function") {
        reducedMotionQuery.addEventListener("change", handleReducedMotionChange);
      } else if (typeof reducedMotionQuery.addListener === "function") {
        reducedMotionQuery.addListener(handleReducedMotionChange);
      }
    }
    if (typeof window.MutationObserver === "function" && !state.attrObserver) {
      state.attrObserver = new window.MutationObserver(function () {
        syncRuntimeState();
      });
      var obsOpts = { attributes: true, attributeFilter: ["data-winter-fx"] };
      if (document.documentElement) state.attrObserver.observe(document.documentElement, obsOpts);
      if (document.body) state.attrObserver.observe(document.body, obsOpts);
    }
  }

  function destroy() {
    if (state.destroyed) {
      return;
    }
    state.destroyed = true;
    stopLoop(true);

    if (state.resizeTimer) {
      window.clearTimeout(state.resizeTimer);
      state.resizeTimer = 0;
    }

    document.removeEventListener("visibilitychange", handleVisibilityChange);
    window.removeEventListener("resize", handleResize);
    window.removeEventListener("ih:scroll-breeze", handleScrollBreeze);
    if (reducedMotionQuery) {
      if (typeof reducedMotionQuery.removeEventListener === "function") {
        reducedMotionQuery.removeEventListener("change", handleReducedMotionChange);
      } else if (typeof reducedMotionQuery.removeListener === "function") {
        reducedMotionQuery.removeListener(handleReducedMotionChange);
      }
    }

    if (state.attrObserver) {
      state.attrObserver.disconnect();
      state.attrObserver = null;
    }
    if (state.toggleBtn) {
      state.toggleBtn.removeEventListener("click", handleToggleClick);
      if (state.toggleBtn.parentNode) {
        state.toggleBtn.parentNode.removeChild(state.toggleBtn);
      }
      state.toggleBtn = null;
    }

    if (state.canvas && state.canvas.parentNode) {
      state.canvas.parentNode.removeChild(state.canvas);
    }
    state.canvas = null;
    state.ctx = null;
    state.flakes = [];
  }

  function init() {
    if (state.destroyed) {
      return;
    }
    state.enabled = readPreference();
    bindEvents();

    if (!state.reducedMotion) {
      ensureCanvas();
      ensureToggle();
    }
    syncRuntimeState();
  }

  window.IHWinterSnow = {
    _initialized: true,
    enable: function () {
      if (state.reducedMotion || state.destroyed) {
        return;
      }
      state.enabled = true;
      writePreference(true);
      ensureCanvas();
      ensureToggle();
      syncRuntimeState();
    },
    disable: function () {
      if (state.destroyed) {
        return;
      }
      state.enabled = false;
      writePreference(false);
      syncRuntimeState();
    },
    toggle: handleToggleClick,
    isEnabled: function () {
      return state.enabled && !state.reducedMotion && !state.destroyed && !isOptedOut();
    },
    destroy: destroy
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
} catch (_) {}

// ============================================================================
// Ambient FX Module 2/3: Desktop-Only Precision Cursor (pointer: fine)
// ============================================================================
try {
/* Integrity Harness — Desktop-Only Precision Cursor Micro-FX
 * Strict CSP 'self' (zero eval, zero inline handlers, zero inline style attributes).
 * Activates ONLY on fine-pointer desktop devices: (hover: hover) and (pointer: fine).
 * Never hides or replaces the native OS cursor.
 * Disabled 100% under prefers-reduced-motion: reduce or ih_winter_fx === 'off'.
 */
(function () {
  "use strict";

  var STORAGE_KEY = "ih_winter_fx";
  var POOL_SIZE = 18; // Pooled delicate frost specks (glide micro-trail + click puff, zero DOM churn)
  var SPARK_DURATION_MS = 520;
  var TRAIL_STEP_PX = 36;
  var LERP_SPEED = 10; // Smooth ambient spotlight glide
  var SETTLE_EPSILON = 0.25;

  var INTERACTIVE_SELECTOR =
    'a, button, summary, [role="button"], .btn, .site-btn, input[type="submit"], input[type="button"], [data-cursor-interactive]';
  var CARD_SELECTOR =
    ".card, .metric-box, .tier, .feature-card, .tool-card, .bench-card, .faq-item, [data-cursor-card]";

  if (typeof window === "undefined" || typeof document === "undefined" || !window.matchMedia) {
    return;
  }

  var finePointerMQ = window.matchMedia("(hover: hover) and (pointer: fine)");
  var reducedMotionMQ = window.matchMedia("(prefers-reduced-motion: reduce)");

  var state = {
    active: false,
    visible: false,
    pressed: false,
    rafId: 0,
    lastFrameTime: 0,
    targetX: 0,
    targetY: 0,
    currentX: 0,
    currentY: 0,
    lastTrailX: 0,
    lastTrailY: 0,
    hasTrailOrigin: false,
    layer: null,
    aura: null,
    sparks: [],
    sparkCursor: 0,
    activeSparkCount: 0,
    listenersBound: false,
  };

  function isWinterFxOff() {
    var root = document.documentElement;
    if (root && root.getAttribute("data-winter-fx") === "off") return true;
    if (document.body && document.body.getAttribute("data-winter-fx") === "off") return true;
    try {
      if (window.localStorage) {
        var v = window.localStorage.getItem(STORAGE_KEY);
        if (v !== null) {
          var norm = String(v).trim().toLowerCase();
          if (norm === "off" || norm === "0" || norm === "false") return true;
        }
      }
    } catch (_) {
      // Sandboxed/private contexts without localStorage remain safe
    }
    return false;
  }

  function shouldEnable() {
    return Boolean(finePointerMQ.matches) && !reducedMotionMQ.matches && !isWinterFxOff();
  }

  function buildLayer() {
    if (state.layer) return;

    var layer = document.createElement("div");
    layer.className = "ih-cursor-layer";
    layer.setAttribute("aria-hidden", "true");

    var aura = document.createElement("div");
    aura.className = "ih-cursor-aura";

    var glow = document.createElement("div");
    glow.className = "ih-cursor-glow";

    aura.appendChild(glow);
    layer.appendChild(aura);

    var sparks = [];
    for (var i = 0; i < POOL_SIZE; i++) {
      var el = document.createElement("span");
      el.className = "ih-cursor-spark";
      layer.appendChild(el);
      sparks.push({
        el: el,
        alive: false,
        startTime: 0,
        x0: 0,
        y0: 0,
        vx: 0,
        vy: 0,
        rot0: 0,
        rotSpeed: 0,
        scale0: 1,
      });
    }

    document.body.appendChild(layer);
    state.layer = layer;
    state.aura = aura;
    state.sparks = sparks;
  }

  function clearSparks() {
    for (var i = 0; i < state.sparks.length; i++) {
      var s = state.sparks[i];
      if (s.alive) {
        s.alive = false;
        s.el.style.opacity = "0";
      }
    }
    state.activeSparkCount = 0;
  }

  function stopLoop() {
    if (state.rafId) {
      window.cancelAnimationFrame(state.rafId);
      state.rafId = 0;
    }
    state.lastFrameTime = 0;
  }

  function hideAura() {
    state.visible = false;
    state.pressed = false;
    if (state.layer) {
      state.layer.classList.remove("is-visible", "is-interactive", "is-card", "is-pressed");
    }
  }

  function startLoop() {
    if (state.rafId || !state.active || document.hidden) return;
    state.lastFrameTime = 0;
    state.rafId = window.requestAnimationFrame(tick);
  }

  function spawnFrostSpeck(x, y, vx, vy, scale0) {
    if (!state.active || !state.layer || document.hidden) return;
    var now = window.performance ? window.performance.now() : Date.now();
    var slot = state.sparks[state.sparkCursor];
    state.sparkCursor = (state.sparkCursor + 1) % POOL_SIZE;
    if (!slot.alive) {
      state.activeSparkCount += 1;
    }
    slot.alive = true;
    slot.startTime = now;
    slot.x0 = x;
    slot.y0 = y;
    slot.vx = vx;
    slot.vy = vy;
    slot.rot0 = 0;
    slot.rotSpeed = 0;
    slot.scale0 = scale0;
    startLoop();
  }

  function spawnClickSparks(x, y) {
    if (!state.active || !state.layer || document.hidden) return;
    var count = 3;
    var baseAngle = Math.random() * Math.PI * 2;
    for (var i = 0; i < count; i++) {
      var angle = baseAngle + (i * (Math.PI * 2)) / count + (Math.random() - 0.5) * 0.4;
      var dist = 10 + Math.random() * 10;
      spawnFrostSpeck(
        x,
        y,
        Math.cos(angle) * dist,
        Math.sin(angle) * dist + 14,
        0.95 + Math.random() * 0.45
      );
    }
  }

  function tick(now) {
    state.rafId = 0;
    if (!state.active || document.hidden) {
      return;
    }

    var dt = state.lastFrameTime ? Math.min((now - state.lastFrameTime) / 1000, 0.05) : 1 / 60;
    state.lastFrameTime = now;

    var needsNextFrame = false;

    if (state.visible && state.aura) {
      var alpha = 1 - Math.exp(-LERP_SPEED * dt);
      var dx = state.targetX - state.currentX;
      var dy = state.targetY - state.currentY;

      if (Math.abs(dx) > SETTLE_EPSILON || Math.abs(dy) > SETTLE_EPSILON) {
        state.currentX += dx * alpha;
        state.currentY += dy * alpha;
        needsNextFrame = true;
      } else {
        state.currentX = state.targetX;
        state.currentY = state.targetY;
      }

      state.aura.style.transform =
        "translate3d(" + state.currentX.toFixed(2) + "px, " + state.currentY.toFixed(2) + "px, 0)";
    }

    if (state.activeSparkCount > 0) {
      var aliveCount = 0;
      for (var i = 0; i < state.sparks.length; i++) {
        var s = state.sparks[i];
        if (!s.alive) continue;

        var elapsed = now - s.startTime;
        var t = elapsed / SPARK_DURATION_MS;
        if (t >= 1) {
          s.alive = false;
          s.el.style.opacity = "0";
          continue;
        }

        // Smooth winter drift + soft fade
        var ease = 1 - Math.pow(1 - t, 2.4);
        var px = s.x0 + s.vx * ease;
        var py = s.y0 + s.vy * ease + 8 * t * t; // gentle snow gravity
        var scale = s.scale0 * (1 - 0.55 * t);
        var opacity = (1 - t) * (1 - t) * 0.72;

        s.el.style.transform =
          "translate3d(" +
          px.toFixed(2) +
          "px, " +
          py.toFixed(2) +
          "px, 0) scale(" +
          scale.toFixed(3) +
          ")";
        s.el.style.opacity = opacity.toFixed(3);
        aliveCount += 1;
      }
      state.activeSparkCount = aliveCount;
      if (aliveCount > 0) {
        needsNextFrame = true;
      }
    }

    if (needsNextFrame) {
      state.rafId = window.requestAnimationFrame(tick);
    } else {
      state.lastFrameTime = 0;
    }
  }

  function updateHoverTarget(target) {
    if (!state.layer || !target || typeof target.closest !== "function") return;
    var isInteractive = Boolean(target.closest(INTERACTIVE_SELECTOR));
    var isCard = !isInteractive && Boolean(target.closest(CARD_SELECTOR));
    state.layer.classList.toggle("is-interactive", isInteractive);
    state.layer.classList.toggle("is-card", isCard);
  }

  function onPointerMove(ev) {
    if (!state.active || document.hidden) return;
    // Ignore touch/pen pointers even on hybrid touchscreen laptops
    if (ev.pointerType && ev.pointerType !== "mouse") {
      hideAura();
      stopLoop();
      return;
    }

    state.targetX = ev.clientX;
    state.targetY = ev.clientY;

    if (!state.visible) {
      // Snap on re-entry so spotlight never streaks across the viewport from (0,0)
      state.currentX = ev.clientX;
      state.currentY = ev.clientY;
      state.lastTrailX = ev.clientX;
      state.lastTrailY = ev.clientY;
      state.hasTrailOrigin = true;
      state.visible = true;
      if (state.aura) {
        state.aura.style.transform =
          "translate3d(" + state.currentX.toFixed(2) + "px, " + state.currentY.toFixed(2) + "px, 0)";
      }
      if (state.layer) {
        state.layer.classList.add("is-visible");
      }
    } else if (state.hasTrailOrigin) {
      var tdx = ev.clientX - state.lastTrailX;
      var tdy = ev.clientY - state.lastTrailY;
      if (tdx * tdx + tdy * tdy >= TRAIL_STEP_PX * TRAIL_STEP_PX) {
        state.lastTrailX = ev.clientX;
        state.lastTrailY = ev.clientY;
        spawnFrostSpeck(
          ev.clientX + (Math.random() - 0.5) * 6,
          ev.clientY + (Math.random() - 0.5) * 6,
          (Math.random() - 0.5) * 14,
          12 + Math.random() * 14,
          0.75 + Math.random() * 0.55
        );
      }
    }

    updateHoverTarget(ev.target);
    startLoop();
  }

  function onPointerDown(ev) {
    if (!state.active || document.hidden) return;
    if (ev.pointerType && ev.pointerType !== "mouse") return;
    if (ev.button !== 0) return;

    state.pressed = true;
    if (state.layer) {
      state.layer.classList.add("is-pressed");
    }
    spawnClickSparks(ev.clientX, ev.clientY);
  }

  function onPointerUp() {
    if (!state.pressed) return;
    state.pressed = false;
    if (state.layer) {
      state.layer.classList.remove("is-pressed");
    }
  }

  function onMouseOut(ev) {
    // Only hide when leaving the browser viewport
    if (!ev.relatedTarget && !ev.toElement) {
      hideAura();
      if (state.activeSparkCount === 0) {
        stopLoop();
      }
    }
  }

  function onWindowBlur() {
    hideAura();
    clearSparks();
    stopLoop();
  }

  function onVisibilityChange() {
    if (document.hidden) {
      hideAura();
      clearSparks();
      stopLoop();
    }
  }

  function bindPointerListeners() {
    if (state.listenersBound) return;
    document.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("pointerup", onPointerUp, { passive: true });
    window.addEventListener("pointercancel", onPointerUp, { passive: true });
    document.addEventListener("mouseout", onMouseOut, { passive: true });
    window.addEventListener("blur", onWindowBlur, { passive: true });
    document.addEventListener("visibilitychange", onVisibilityChange, { passive: true });
    state.listenersBound = true;
  }

  function unbindPointerListeners() {
    if (!state.listenersBound) return;
    document.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("pointerdown", onPointerDown);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerUp);
    document.removeEventListener("mouseout", onMouseOut);
    window.removeEventListener("blur", onWindowBlur);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    state.listenersBound = false;
  }

  function enable() {
    if (state.active) return;
    if (!shouldEnable()) return;
    buildLayer();
    bindPointerListeners();
    state.active = true;
  }

  function disable() {
    state.active = false;
    hideAura();
    clearSparks();
    stopLoop();
    unbindPointerListeners();
    if (state.layer && state.layer.parentNode) {
      state.layer.parentNode.removeChild(state.layer);
      state.layer = null;
      state.aura = null;
      state.sparks = [];
      state.sparkCursor = 0;
    }
  }

  function refresh() {
    if (shouldEnable()) {
      enable();
    } else {
      disable();
    }
  }

  function bindMediaQuery(mq, fn) {
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", fn);
    } else if (typeof mq.addListener === "function") {
      mq.addListener(fn);
    }
  }

  function init() {
    bindMediaQuery(finePointerMQ, refresh);
    bindMediaQuery(reducedMotionMQ, refresh);

    window.addEventListener("storage", function (ev) {
      if (!ev || ev.key === null || ev.key === STORAGE_KEY) {
        refresh();
      }
    });

    window.addEventListener("ih:winter-fx-change", refresh);

    refresh();
  }

  window.IHDesktopCursorFX = {
    enable: enable,
    disable: disable,
    refresh: refresh,
    isActive: function () {
      return state.active;
    },
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
} catch (_) {}

// ============================================================================
// Ambient FX Module 3/3: Mobile/Touch Frost Micro-Interactions (pointer: coarse)
// ============================================================================
try {
/* Integrity Harness — Dedicated Mobile/Touch Micro-Interactions
 * Strictly coarse-pointer / no-hover touch devices only.
 * Zero desktop cursor logic, passive listeners only, strict CSP 'self' safe.
 */
(function () {
  'use strict';

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }

  var TOUCH_QUERY = '(hover: none), (pointer: coarse)';
  var REDUCED_QUERY = '(prefers-reduced-motion: reduce)';
  var STORAGE_KEY = 'ih_winter_fx';
  var POOL_SIZE = 6;
  var RIPPLE_MS = 420;
  var MAX_VELOCITY = 1.5; // px/ms clamp for gentle snow breeze
  var MAX_DELTA_Y = 120;  // px/frame clamp

  // Precomputed radial angles (radians) for 3 frost motes, rotated slightly per tap
  var BASE_ANGLES = [-0.96, 1.24, 3.42];
  var MOTE_DISTANCES = [24, 19, 27];

  var mqTouch = typeof window.matchMedia === 'function' ? window.matchMedia(TOUCH_QUERY) : null;
  var mqReduced = typeof window.matchMedia === 'function' ? window.matchMedia(REDUCED_QUERY) : null;

  var active = false;
  var layerEl = null;
  var barEl = null;
  var barFillEl = null;
  var pool = [];
  var poolCursor = 0;
  var tapCounter = 0;

  var scrollRaf = 0;
  var scrollIdleTimer = 0;
  var lastScrollY = 0;
  var lastScrollTs = 0;

  function isWinterFxOff() {
    if (
      (document.documentElement && document.documentElement.getAttribute('data-winter-fx') === 'off') ||
      (document.body && document.body.getAttribute('data-winter-fx') === 'off')
    ) {
      return true;
    }
    try {
      if (window.localStorage) {
        var v = window.localStorage.getItem(STORAGE_KEY);
        if (v !== null) {
          var norm = String(v).trim().toLowerCase();
          return norm === 'off' || norm === '0' || norm === 'false';
        }
      }
      return false;
    } catch (_err) {
      return false;
    }
  }

  function shouldActivate() {
    if (!mqTouch || !mqTouch.matches) {
      return false;
    }
    if (mqReduced && mqReduced.matches) {
      return false;
    }
    if (isWinterFxOff()) {
      return false;
    }
    return true;
  }

  function createPoolNode() {
    var tap = document.createElement('div');
    tap.className = 'ih-mtfx-tap';
    tap.setAttribute('aria-hidden', 'true');

    var ring = document.createElement('span');
    ring.className = 'ih-mtfx-ring';
    tap.appendChild(ring);

    var motes = [];
    for (var i = 0; i < 3; i += 1) {
      var mote = document.createElement('span');
      mote.className = 'ih-mtfx-mote ih-mtfx-mote-' + (i + 1);
      tap.appendChild(mote);
      motes.push(mote);
    }

    return {
      el: tap,
      motes: motes,
      toggle: false,
      timer: 0
    };
  }

  function spawnTapRipple(clientX, clientY) {
    if (!active || !layerEl || document.hidden) {
      return;
    }

    var vw = window.innerWidth || 0;
    var vh = window.innerHeight || 0;
    if (vw <= 0 || vh <= 0) {
      return;
    }

    var x = Math.max(0, Math.min(vw, Math.round(clientX)));
    var y = Math.max(0, Math.min(vh, Math.round(clientY)));

    var slot = pool[poolCursor];
    poolCursor = (poolCursor + 1) % POOL_SIZE;
    tapCounter = (tapCounter + 1) % 12;

    if (slot.timer) {
      window.clearTimeout(slot.timer);
      slot.timer = 0;
    }

    // Slight deterministic angle offset per tap for organic crystalline feel
    var angleOffset = tapCounter * 0.52;
    for (var i = 0; i < 3; i += 1) {
      var angle = BASE_ANGLES[i] + angleOffset;
      var dist = MOTE_DISTANCES[i];
      var mx = Math.round(Math.cos(angle) * dist);
      var my = Math.round(Math.sin(angle) * dist);
      slot.motes[i].style.setProperty('--ih-mx', mx + 'px');
      slot.motes[i].style.setProperty('--ih-my', my + 'px');
    }

    slot.el.style.transform = 'translate3d(' + x + 'px, ' + y + 'px, 0)';

    // Alternate a/b animation classes to restart keyframes with zero forced layout
    slot.toggle = !slot.toggle;
    slot.el.classList.remove('is-a', 'is-b');
    slot.el.classList.add(slot.toggle ? 'is-a' : 'is-b');

    slot.timer = window.setTimeout(function () {
      slot.timer = 0;
      slot.el.classList.remove('is-a', 'is-b');
    }, RIPPLE_MS + 30);
  }

  function onPointerDown(ev) {
    if (!ev || ev.isPrimary === false) {
      return;
    }
    // Strictly touch/pen pointers (ignore mouse even on hybrid devices)
    if (ev.pointerType && ev.pointerType !== 'touch' && ev.pointerType !== 'pen') {
      return;
    }
    spawnTapRipple(ev.clientX, ev.clientY);
  }

  function onTouchStart(ev) {
    if (!ev || !ev.touches || ev.touches.length !== 1) {
      return;
    }
    var t = ev.touches[0];
    if (t) {
      spawnTapRipple(t.clientX, t.clientY);
    }
  }

  function getScrollProgress(scrollY) {
    var doc = document.documentElement;
    var maxScroll = Math.max(0, (doc ? doc.scrollHeight : 0) - (window.innerHeight || 0));
    if (maxScroll <= 0) {
      return 0;
    }
    var ratio = scrollY / maxScroll;
    return ratio < 0 ? 0 : ratio > 1 ? 1 : ratio;
  }

  function updateScrollBar(progress, isScrolling) {
    if (!barEl || !barFillEl) {
      return;
    }
    barFillEl.style.transform = 'scaleX(' + progress.toFixed(4) + ')';
    if (progress > 0.002) {
      barEl.classList.add('is-visible');
    } else {
      barEl.classList.remove('is-visible');
    }
    if (isScrolling) {
      barEl.classList.add('is-scrolling');
    } else {
      barEl.classList.remove('is-scrolling');
    }
  }

  function flushScrollFrame(now) {
    scrollRaf = 0;
    if (!active || document.hidden) {
      return;
    }

    var currentY = window.scrollY || window.pageYOffset || 0;
    var rawDelta = currentY - lastScrollY;
    var dt = Math.max(8, now - lastScrollTs);
    lastScrollY = currentY;
    lastScrollTs = now;

    var progress = getScrollProgress(currentY);
    var moved = Math.abs(rawDelta) >= 1;

    updateScrollBar(progress, moved);

    if (moved) {
      var clampedDelta = Math.max(-MAX_DELTA_Y, Math.min(MAX_DELTA_Y, rawDelta));
      var rawVel = clampedDelta / dt; // px/ms
      var velocity = Math.max(-MAX_VELOCITY, Math.min(MAX_VELOCITY, rawVel));
      var direction = clampedDelta > 0 ? 1 : -1;

      try {
        window.dispatchEvent(
          new CustomEvent('ih:scroll-breeze', {
            detail: {
              velocity: Number(velocity.toFixed(4)),
              deltaY: Math.round(clampedDelta),
              direction: direction,
              progress: Number(progress.toFixed(4)),
              timestamp: now
            }
          })
        );
      } catch (_err) {
        // Ignore if CustomEvent is unavailable in minimal environments
      }

      if (scrollIdleTimer) {
        window.clearTimeout(scrollIdleTimer);
      }
      scrollIdleTimer = window.setTimeout(function () {
        scrollIdleTimer = 0;
        if (barEl) {
          barEl.classList.remove('is-scrolling');
        }
      }, 160);
    }
  }

  function onScroll() {
    if (!active || scrollRaf || document.hidden) {
      return;
    }
    scrollRaf = window.requestAnimationFrame(flushScrollFrame);
  }

  function onResize() {
    if (!active || document.hidden) {
      return;
    }
    var currentY = window.scrollY || window.pageYOffset || 0;
    updateScrollBar(getScrollProgress(currentY), false);
  }

  function mount() {
    if (active || !document.body) {
      return;
    }

    active = true;
    lastScrollY = window.scrollY || window.pageYOffset || 0;
    lastScrollTs = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();

    // 1. Pooled tap-ripple overlay
    layerEl = document.createElement('div');
    layerEl.className = 'ih-mtfx-layer';
    layerEl.setAttribute('aria-hidden', 'true');

    pool = [];
    for (var i = 0; i < POOL_SIZE; i += 1) {
      var slot = createPoolNode();
      pool.push(slot);
      layerEl.appendChild(slot.el);
    }

    // 2. Subtle 2px icy top scroll-progress shimmer bar
    barEl = document.createElement('div');
    barEl.className = 'ih-mtfx-bar';
    barEl.setAttribute('aria-hidden', 'true');

    barFillEl = document.createElement('div');
    barFillEl.className = 'ih-mtfx-bar-fill';
    barEl.appendChild(barFillEl);

    document.body.appendChild(layerEl);
    document.body.appendChild(barEl);

    updateScrollBar(getScrollProgress(lastScrollY), false);

    // Passive listeners only — zero scroll or touch blocking
    if (typeof window.PointerEvent === 'function') {
      window.addEventListener('pointerdown', onPointerDown, { passive: true });
    } else {
      window.addEventListener('touchstart', onTouchStart, { passive: true });
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
  }

  function unmount() {
    if (!active) {
      return;
    }
    active = false;

    if (scrollRaf) {
      window.cancelAnimationFrame(scrollRaf);
      scrollRaf = 0;
    }
    if (scrollIdleTimer) {
      window.clearTimeout(scrollIdleTimer);
      scrollIdleTimer = 0;
    }

    if (typeof window.PointerEvent === 'function') {
      window.removeEventListener('pointerdown', onPointerDown);
    } else {
      window.removeEventListener('touchstart', onTouchStart);
    }
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onResize);

    for (var i = 0; i < pool.length; i += 1) {
      if (pool[i].timer) {
        window.clearTimeout(pool[i].timer);
      }
    }
    pool = [];
    poolCursor = 0;

    if (layerEl && layerEl.parentNode) {
      layerEl.parentNode.removeChild(layerEl);
    }
    if (barEl && barEl.parentNode) {
      barEl.parentNode.removeChild(barEl);
    }
    layerEl = null;
    barEl = null;
    barFillEl = null;
  }

  function syncState() {
    if (shouldActivate()) {
      mount();
    } else {
      unmount();
    }
  }

  function addMediaListener(mq, fn) {
    if (!mq) {
      return;
    }
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', fn);
    } else if (typeof mq.addListener === 'function') {
      mq.addListener(fn);
    }
  }

  function init() {
    syncState();
    addMediaListener(mqTouch, syncState);
    addMediaListener(mqReduced, syncState);

    window.addEventListener('storage', function (ev) {
      if (!ev || ev.key === STORAGE_KEY) {
        syncState();
      }
    });
    window.addEventListener('ih:winter-fx-change', syncState);
  }

  window.__ihMobileTouchFx = {
    isActive: function () {
      return active;
    },
    refresh: syncState,
    destroy: unmount
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
} catch (_) {}
