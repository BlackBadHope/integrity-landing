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
      if (window.innerWidth >= 1040 && !mobileNav.hidden) {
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
