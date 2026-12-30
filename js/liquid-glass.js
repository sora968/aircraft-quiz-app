(function () {
  window.AeroQuiz = window.AeroQuiz || {};

  // Subtle dynamic specular highlight tracking (inspired by rdev/liquid-glass-react)
  function initLiquidGlass() {
    var rafId = 0;
    var lastX = 0;
    var lastY = 0;
    var activeEl = null;

    function applyHighlight() {
      rafId = 0;
      if (!activeEl) return;
      var rect = activeEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      var x = ((lastX - rect.left) / rect.width) * 100;
      var y = ((lastY - rect.top) / rect.height) * 100;
      activeEl.style.setProperty('--lg-x', x.toFixed(1) + '%');
      activeEl.style.setProperty('--lg-y', y.toFixed(1) + '%');
    }

    function onMove(e) {
      if (document.documentElement.getAttribute('data-glass') === 'off') return;
      var target = e.target && e.target.closest ? e.target.closest('.card, .mode-btn, .option-item, .wrong-card, .q-list-item') : null;
      if (!target) {
        if (activeEl) {
          activeEl.classList.remove('lg-lit');
          activeEl = null;
        }
        return;
      }
      if (activeEl && activeEl !== target) {
        activeEl.classList.remove('lg-lit');
      }
      activeEl = target;
      activeEl.classList.add('lg-lit');

      var pt = e.touches && e.touches[0] ? e.touches[0] : e;
      lastX = pt.clientX;
      lastY = pt.clientY;
      if (!rafId) {
        rafId = requestAnimationFrame(applyHighlight);
      }
    }

    function onEnd() {
      if (activeEl) {
        activeEl.classList.remove('lg-lit');
        activeEl = null;
      }
    }

    document.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerdown', onMove, { passive: true });
    document.addEventListener('pointerup', onEnd, { passive: true });
    document.addEventListener('pointercancel', onEnd, { passive: true });
    document.addEventListener('mouseleave', onEnd, { passive: true });
  }

  window.AeroQuiz.LiquidGlass = { init: initLiquidGlass };
})();
