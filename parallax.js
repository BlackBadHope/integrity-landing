(() => {
  "use strict";

  const params = new URLSearchParams(window.location.search);
  const forcedP = params.has("p") ? Math.max(0, Math.min(1, parseFloat(params.get("p")) || 0)) : null;
  const screenshotMode = params.get("screenshot") === "1";
  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  const coarsePointerQuery = window.matchMedia("(pointer: coarse)");

  const isReducedMotion = () =>
    params.get("reducedMotion") === "1" || reducedMotionQuery.matches;

  const els = {
    loader: document.getElementById("stage-loader"),
    chrome: document.getElementById("corner-chrome"),
    brandTop: document.getElementById("brand-top-link"),
    progressFill: document.getElementById("progress-fill"),
    scene1: document.getElementById("scene-1"),
    scene2: document.getElementById("scene-2"),
    scene3: document.getElementById("scene-3"),
    s1Bg: document.getElementById("s1-bg"),
    s1Title: document.getElementById("s1-title"),
    s1GateWhole: document.getElementById("s1-gate-whole"),
    s1GateLeft: document.getElementById("s1-gate-left"),
    s1GateRight: document.getElementById("s1-gate-right"),
    s2Bg: document.getElementById("s2-bg"),
    s2Copy: document.getElementById("s2-copy"),
    s3Bg: document.getElementById("s3-bg"),
    s3Copy: document.getElementById("s3-copy"),
    seam12: document.getElementById("seam-12"),
    seam23: document.getElementById("seam-23"),
    copyBtn: document.getElementById("copy-install-btn"),
    installCmd: document.getElementById("install-cmd"),
  };

  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const seg = (p, a, b) => clamp01((p - a) / (b - a));
  const smooth = (t) => t * t * (3 - 2 * t);

  let targetP = forcedP !== null ? forcedP : 0;
  let currentP = targetP;
  let pointerTargetX = 0;
  let pointerTargetY = 0;
  let pointerX = 0;
  let pointerY = 0;
  let rafId = 0;

  function readScrollP() {
    if (forcedP !== null) return forcedP;
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    return clamp01(window.scrollY / maxScroll);
  }

  function jumpToProgress(p) {
    const clamped = clamp01(p);
    if (forcedP !== null) {
      targetP = clamped;
      currentP = clamped;
      render(currentP);
      return;
    }
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    window.scrollTo({
      top: Math.round(clamped * maxScroll),
      behavior: isReducedMotion() ? "auto" : "smooth",
    });
  }

  function setPlaneTransform(el, txPx, tyPx, scale) {
    el.style.transform = `translate3d(calc(-50% + ${txPx.toFixed(2)}px), calc(-50% + ${tyPx.toFixed(2)}px), 0) scale(${scale.toFixed(4)})`;
  }

  function render(p) {
    const reduced = isReducedMotion();
    const px = reduced ? 0 : pointerX;
    const py = reduced ? 0 : pointerY;

    // Corner header stays completely hidden at p = 0 and enters cleanly once scrolling begins
    const showChrome = p >= 0.06;
    els.chrome.classList.toggle("is-visible", showChrome);
    if (showChrome) {
      els.chrome.removeAttribute("inert");
    } else {
      els.chrome.setAttribute("inert", "");
    }

    els.progressFill.style.width = `${(p * 100).toFixed(2)}%`;

    // Transition windows (strictly one-way, zero pre-wipe flashes)
    const w12 = smooth(seg(p, 0.30, 0.44));
    const w23 = smooth(seg(p, 0.68, 0.80));

    // --- SCENE 1 ---
    const s1Active = p < 0.44;
    els.scene1.classList.toggle("is-active", s1Active);
    if (s1Active) {
      const s1Local = seg(p, 0.0, 0.38);
      const gatePart = smooth(seg(p, 0.14, 0.38));

      const bgScale = reduced ? 1.02 : 1.02 + s1Local * 0.18;
      const bgTx = px * -12;
      const bgTy = (reduced ? 0 : -s1Local * 20) + py * -8;
      setPlaneTransform(els.s1Bg, bgTx, bgTy, bgScale);

      const titleFade = 1 - smooth(seg(p, 0.16, 0.31));
      const titleTy = reduced ? 0 : s1Local * 56 + py * 4;
      const titleTx = px * 5;
      els.s1Title.style.opacity = titleFade.toFixed(3);
      els.s1Title.style.transform = `translate3d(${titleTx.toFixed(2)}px, ${titleTy.toFixed(2)}px, 0) scale(${(1 + (reduced ? 0 : s1Local * 0.05)).toFixed(4)})`;

      const gateScale = reduced ? 1.0 : 1.0 + gatePart * 0.62;
      const partOffsetPx = reduced ? 0 : gatePart * Math.max(window.innerWidth * 0.44, 240);
      const dropY = reduced ? 0 : gatePart * Math.max(window.innerHeight * 0.22, 120);
      const isParting = partOffsetPx > 0.5;
      els.s1GateWhole.style.visibility = isParting ? "hidden" : "visible";
      els.s1GateLeft.style.visibility = isParting ? "visible" : "hidden";
      els.s1GateRight.style.visibility = isParting ? "visible" : "hidden";
      if (!isParting) {
        setPlaneTransform(els.s1GateWhole, px * 22, dropY + py * 14, gateScale);
      } else {
        setPlaneTransform(els.s1GateLeft, -partOffsetPx + px * 22, dropY + py * 14, gateScale);
        setPlaneTransform(els.s1GateRight, partOffsetPx + px * 22, dropY + py * 14, gateScale);
      }
    }

    // --- SCENE 2 ---
    const s2Active = p >= 0.30 && p < 0.80;
    els.scene2.classList.toggle("is-active", s2Active);
    if (s2Active) {
      const s2Local = seg(p, 0.34, 0.72);
      const topInsetPct = (1 - w12) * 100;
      els.scene2.style.clipPath = topInsetPct > 0.05 ? `inset(${topInsetPct.toFixed(2)}% 0 0 0)` : "none";

      const s2Scale = reduced ? 1.02 : 1.02 + s2Local * 0.10;
      const s2Tx = (reduced ? 0 : -s2Local * 26) + px * -14;
      const s2Ty = (reduced ? 0 : -s2Local * 10) + py * -9;
      setPlaneTransform(els.s2Bg, s2Tx, s2Ty, s2Scale);

      const copyIn = smooth(seg(p, 0.38, 0.48));
      const copyOut = 1 - smooth(seg(p, 0.66, 0.75));
      const copyVis = Math.min(copyIn, copyOut);
      const copyDriftY = reduced ? 0 : (1 - copyIn) * 24 - (1 - copyOut) * 16;
      els.s2Copy.style.opacity = copyVis.toFixed(3);
      els.s2Copy.style.transform = window.innerWidth <= 820
        ? `translate3d(0, ${copyDriftY.toFixed(2)}px, 0)`
        : `translate3d(0, calc(-50% + ${copyDriftY.toFixed(2)}px), 0)`;
    } else {
      els.scene2.style.clipPath = "inset(100% 0 0 0)";
    }

    // Shutter seam 1 -> 2
    const showSeam12 = p > 0.302 && p < 0.438;
    els.seam12.style.visibility = showSeam12 ? "visible" : "hidden";
    if (showSeam12) {
      const yPx = (1 - w12) * window.innerHeight;
      els.seam12.style.transform = `translate3d(0, ${yPx.toFixed(1)}px, 0)`;
    }

    // --- SCENE 3 ---
    const s3Active = p >= 0.68;
    els.scene3.classList.toggle("is-active", s3Active);
    if (s3Active) {
      const s3Local = seg(p, 0.72, 1.0);
      const leftInsetPct = (1 - w23) * 100;
      els.scene3.style.clipPath = leftInsetPct > 0.05 ? `inset(0 0 0 ${leftInsetPct.toFixed(2)}%)` : "none";

      const s3Scale = reduced ? 1.02 : 1.08 - s3Local * 0.06;
      const s3Tx = px * -10;
      const s3Ty = (reduced ? 0 : (1 - s3Local) * 14) + py * -7;
      setPlaneTransform(els.s3Bg, s3Tx, s3Ty, s3Scale);

      const fIn = smooth(seg(p, 0.76, 0.86));
      const fDrift = reduced ? 0 : (1 - fIn) * 22;
      els.s3Copy.style.opacity = fIn.toFixed(3);
      els.s3Copy.style.transform = `translate3d(-50%, ${fDrift.toFixed(2)}px, 0)`;
    } else {
      els.scene3.style.clipPath = "inset(0 0 0 100%)";
    }

    // Shutter seam 2 -> 3
    const showSeam23 = p > 0.682 && p < 0.798;
    els.seam23.style.visibility = showSeam23 ? "visible" : "hidden";
    if (showSeam23) {
      const xPx = (1 - w23) * window.innerWidth;
      els.seam23.style.transform = `translate3d(${xPx.toFixed(1)}px, 0, 0)`;
    }
  }

  function tick() {
    rafId = 0;
    const damp = isReducedMotion() || screenshotMode ? 1 : 0.14;
    currentP += (targetP - currentP) * damp;
    pointerX += (pointerTargetX - pointerX) * 0.1;
    pointerY += (pointerTargetY - pointerY) * 0.1;

    render(currentP);

    const pDelta = Math.abs(targetP - currentP);
    const ptrDelta = Math.abs(pointerTargetX - pointerX) + Math.abs(pointerTargetY - pointerY);
    if (pDelta > 0.0002 || ptrDelta > 0.001) {
      rafId = requestAnimationFrame(tick);
    } else {
      currentP = targetP;
      pointerX = pointerTargetX;
      pointerY = pointerTargetY;
      render(currentP);
    }
  }

  function scheduleTick() {
    if (!rafId) rafId = requestAnimationFrame(tick);
  }

  window.addEventListener("scroll", () => {
    targetP = readScrollP();
    scheduleTick();
  }, { passive: true });

  window.addEventListener("resize", () => {
    render(currentP);
  }, { passive: true });

  window.addEventListener("pointermove", (ev) => {
    if (coarsePointerQuery.matches || isReducedMotion() || screenshotMode) return;
    pointerTargetX = (ev.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
    pointerTargetY = (ev.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
    scheduleTick();
  }, { passive: true });

  els.brandTop.addEventListener("click", (ev) => {
    ev.preventDefault();
    jumpToProgress(0);
  });

  document.querySelectorAll("[data-jump]").forEach((btn) => {
    btn.addEventListener("click", () => {
      jumpToProgress(parseFloat(btn.getAttribute("data-jump")) || 0);
    });
  });

  document.querySelectorAll("[data-open-dialog]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const dlg = document.getElementById(btn.getAttribute("data-open-dialog"));
      if (dlg && typeof dlg.showModal === "function") dlg.showModal();
    });
  });

  document.querySelectorAll("[data-close-dialog]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const dlg = btn.closest("dialog");
      if (dlg) dlg.close();
    });
  });

  document.querySelectorAll("dialog.modal-sheet").forEach((dlg) => {
    dlg.addEventListener("click", (ev) => {
      if (ev.target === dlg) dlg.close();
    });
  });

  if (els.copyBtn && els.installCmd) {
    els.copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(els.installCmd.textContent.trim());
        els.copyBtn.textContent = "Copied";
        setTimeout(() => { els.copyBtn.textContent = "Copy command"; }, 1800);
      } catch (_) {
        els.copyBtn.textContent = "Select and copy above";
      }
    });
  }

  function collectVisibleTextBoxes() {
    const selectors = [
      ["cover_top", ".cover-word-top"],
      ["cover_bottom", ".cover-word-bottom"],
      ["s2_heading", "#s2-copy h2"],
      ["s2_body", "#s2-copy p"],
      ["s3_heading", "#s3-copy h2"],
      ["s3_body", "#s3-copy p"],
      ["brand_wordmark", ".brand-wordmark"],
    ];
    const out = [];
    for (const [label, sel] of selectors) {
      const node = document.querySelector(sel);
      if (!node) continue;
      const scene = node.closest(".scene");
      if (scene && !scene.classList.contains("is-active")) continue;
      const cs = getComputedStyle(node);
      if (cs.visibility === "hidden" || parseFloat(cs.opacity) < 0.25) continue;
      const parent = node.closest(".editorial-beat, .cover-title-layer, .corner-chrome");
      if (parent) {
        const pcs = getComputedStyle(parent);
        if (pcs.visibility === "hidden" || parseFloat(pcs.opacity) < 0.25) continue;
      }
      const r = node.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      out.push({
        label,
        color: cs.color,
        fontSize: parseFloat(cs.fontSize),
        fontWeight: cs.fontWeight,
        x0: Math.round(r.left),
        y0: Math.round(r.top),
        x1: Math.round(r.right),
        y1: Math.round(r.bottom),
      });
    }
    return out;
  }

  function boot() {
    const beat0Imgs = Array.from(document.querySelectorAll("#scene-1 img"));
    const ready = (img) =>
      img.complete && img.naturalWidth > 0
        ? Promise.resolve()
        : new Promise((res) => {
            img.addEventListener("load", res, { once: true });
            img.addEventListener("error", res, { once: true });
            setTimeout(res, 3000);
          });

    Promise.all(beat0Imgs.map(ready)).then(async () => {
      targetP = readScrollP();
      currentP = targetP;
      render(currentP);

      if (screenshotMode) {
        els.loader.style.display = "none";
        if (document.fonts && document.fonts.ready) {
          await document.fonts.ready;
        }
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            window.__QA_TEXT_BOXES__ = collectVisibleTextBoxes();
            document.body.id = "screenshot-ready";
          });
        });
      } else {
        els.loader.classList.add("is-ready");
        document.querySelectorAll("#scene-2 img, #scene-3 img").forEach((img) => {
          if (typeof img.decode === "function") img.decode().catch(() => {});
        });
      }
    });
  }

  boot();
})();
