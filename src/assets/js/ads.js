/*
 * ProdKeys ad controller.
 *
 * Restrained Adsterra setup:
 *  - one content banner per page (rendered by banner.njk, hidden until filled)
 *  - a 300x250 gate ad before zip downloads: preloaded on page load,
 *    3s countdown, can be closed to stay on page, 90s per-session cooldown,
 *    skipped entirely when no creative is available
 *  - a 300x250 idle card after 75s without interaction (10 min cooldown)
 *  - no popunder / social bar, nothing auto-opens
 */
(function () {
  'use strict';

  var SOURCE = 'pk-ad';
  var GATE_COOLDOWN_KEY = 'pk_adgate_at';
  var IDLE_COOLDOWN_KEY = 'pk_idle_ad_at';
  var GATE_COOLDOWN_MS = 90 * 1000;
  var IDLE_MS = Number(window.__AD_IDLE_MS__) > 0 ? Number(window.__AD_IDLE_MS__) : 75 * 1000;
  var IDLE_COOLDOWN_MS = 10 * 60 * 1000;
  var COUNTDOWN_SECONDS = 3;
  var AD_TIMEOUT_MS = 10 * 1000;

  var COPY = {
    en: {
      ad: 'Ad',
      close: 'Close',
      loading: 'Loading ad…',
      hint: 'Close the ad to stay on this page.',
      download: 'Continue to download'
    }
  };

  function copy() {
    return COPY.en;
  }

  function storeGet(key) {
    try {
      return window.sessionStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }

  function storeSet(key, value) {
    try {
      window.sessionStorage.setItem(key, value);
    } catch (e) {
      /* private mode / storage disabled */
    }
  }

  function whenVisible(frame, timeoutMs, onFilled, onEmpty) {
    var done = false;
    var startedAt = Date.now();
    var timer = window.setInterval(function () {
      if (done) return;
      var doc = null;
      try {
        doc = frame.contentDocument;
      } catch (e) {
        doc = null;
      }
      if (doc && doc.querySelector('iframe')) {
        done = true;
        window.clearInterval(timer);
        onFilled();
      } else if (Date.now() - startedAt > timeoutMs) {
        done = true;
        window.clearInterval(timer);
        onEmpty();
      }
    }, 300);
    return function cancel() {
      done = true;
      window.clearInterval(timer);
    };
  }

  /* ------------------------------------------------------------------ *
   * Download gate (300x250)
   * ------------------------------------------------------------------ */
  var gate = (function () {
    var root = null;
    var adBox = null;
    var loadingEl = null;
    var button = null;
    var closeButton = null;
    var labelEl = null;
    var hintEl = null;
    var frame = null;
    var cancelWatch = null;
    var status = 'loading';
    var pending = null;
    var secondsLeft = COUNTDOWN_SECONDS;
    var tickId = null;

    function loadFrame() {
      if (cancelWatch) {
        cancelWatch();
        cancelWatch = null;
      }
      status = 'loading';
      if (frame) {
        frame.src = 'about:blank';
        if (frame.parentNode) frame.parentNode.removeChild(frame);
      }
      frame = document.createElement('iframe');
      frame.title = copy().ad;
      frame.width = '300';
      frame.height = '250';
      frame.scrolling = 'no';
      frame.className = 'ad-gate__iframe';
      frame.src = '/ad-frame.html?slot=gate&r=' + Date.now();
      adBox.appendChild(frame);
      syncAdBox();
      cancelWatch = whenVisible(frame, AD_TIMEOUT_MS, setFilled, setEmpty);
    }

    function syncAdBox() {
      if (!adBox) return;
      adBox.classList.toggle('is-filled', status === 'filled');
      adBox.classList.toggle('is-empty', status === 'empty');
      adBox.classList.toggle('is-loading', status === 'loading');
      if (frame) frame.style.opacity = status === 'filled' ? '1' : '0';
      loadingEl.textContent = status === 'loading' ? copy().loading : '';
    }

    function setFilled() {
      if (status === 'filled') return;
      status = 'filled';
      syncAdBox();
    }

    function setEmpty() {
      if (status === 'empty') return;
      status = 'empty';
      syncAdBox();
      if (pending && secondsLeft > 0) {
        secondsLeft = 0;
        render();
      }
    }

    function ensureDom() {
      if (root) return;
      root = document.createElement('div');
      root.className = 'ad-gate';
      root.setAttribute('aria-hidden', 'true');
      root.innerHTML =
        '<div class="ad-gate__card" role="dialog" aria-modal="true">' +
          '<div class="ad-gate__head">' +
            '<span class="ad-gate__tag"></span>' +
            '<button type="button" class="ad-gate__close">×</button>' +
          '</div>' +
          '<div class="ad-gate__ad"><span class="ad-gate__loading"></span></div>' +
          '<button type="button" class="ad-gate__btn"></button>' +
          '<p class="ad-gate__hint"></p>' +
        '</div>';
      document.body.appendChild(root);
      labelEl = root.querySelector('.ad-gate__tag');
      closeButton = root.querySelector('.ad-gate__close');
      adBox = root.querySelector('.ad-gate__ad');
      loadingEl = root.querySelector('.ad-gate__loading');
      button = root.querySelector('.ad-gate__btn');
      hintEl = root.querySelector('.ad-gate__hint');
      closeButton.addEventListener('click', close);
      button.addEventListener('click', continueTo);
      document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && pending) close();
      });
      loadFrame();
    }

    function withinCooldown() {
      var last = Number(storeGet(GATE_COOLDOWN_KEY) || 0);
      return Date.now() - last < GATE_COOLDOWN_MS;
    }

    function skip() {
      return withinCooldown() || status === 'empty';
    }

    function render() {
      if (!pending) return;
      var c = copy();
      var base = c[pending.kind] || c.download;
      root.querySelector('.ad-gate__card').setAttribute('aria-label', c.ad);
      labelEl.textContent = c.ad;
      closeButton.setAttribute('aria-label', c.close);
      hintEl.textContent = c.hint;
      if (frame) frame.title = c.ad;
      button.textContent = secondsLeft > 0 ? base + ' (' + secondsLeft + ')' : base;
      button.disabled = secondsLeft > 0;
      syncAdBox();
    }

    function run(kind, proceed) {
      ensureDom();
      if (skip()) {
        proceed();
        return;
      }
      storeSet(GATE_COOLDOWN_KEY, String(Date.now()));
      pending = { kind: kind, proceed: proceed };
      secondsLeft = COUNTDOWN_SECONDS;
      render();
      root.classList.add('is-open');
      root.setAttribute('aria-hidden', 'false');
      document.body.classList.add('ad-gate-open');
      window.setTimeout(function () {
        if (pending) closeButton.focus();
      }, 30);
      if (tickId) window.clearInterval(tickId);
      tickId = window.setInterval(function () {
        if (secondsLeft > 0) {
          secondsLeft -= 1;
          render();
        }
        if (secondsLeft <= 0) {
          window.clearInterval(tickId);
          tickId = null;
        }
      }, 1000);
    }

    function hideModal() {
      if (tickId) {
        window.clearInterval(tickId);
        tickId = null;
      }
      pending = null;
      root.classList.remove('is-open');
      root.setAttribute('aria-hidden', 'true');
      document.body.classList.remove('ad-gate-open');
    }

    function close() {
      if (!pending) return;
      hideModal();
      // Preload a fresh creative in the background for the next gated click.
      loadFrame();
    }

    function continueTo() {
      var task = pending;
      if (!task) return;
      hideModal();
      task.proceed();
      loadFrame();
    }

    function handleMessage(data) {
      if (data.status === 'filled') setFilled();
      else setEmpty();
    }

    return {
      preload: ensureDom,
      run: run,
      skip: skip,
      handleMessage: handleMessage
    };
  })();

  /* ------------------------------------------------------------------ *
   * Idle card (300x250), only after 75s of no interaction
   * ------------------------------------------------------------------ */
  var idle = (function () {
    var root = null;
    var frame = null;
    var cancelWatch = null;
    var shown = false;
    var visible = false;
    var timer = null;
    var EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'];

    function inCooldown() {
      var last = Number(storeGet(IDLE_COOLDOWN_KEY) || 0);
      return Date.now() - last < IDLE_COOLDOWN_MS;
    }

    function teardown() {
      if (cancelWatch) {
        cancelWatch();
        cancelWatch = null;
      }
      if (root && root.parentNode) root.parentNode.removeChild(root);
      root = null;
      frame = null;
    }

    function hide() {
      visible = false;
      if (root) root.hidden = true;
    }

    function build() {
      var c = copy();
      root = document.createElement('div');
      root.className = 'ad-idle';
      root.hidden = true;
      root.innerHTML =
        '<div class="ad-idle__card">' +
          '<div class="ad-idle__head">' +
            '<span class="ad-idle__tag"></span>' +
            '<button type="button" class="ad-idle__close">×</button>' +
          '</div>' +
          '<div class="ad-idle__ad"></div>' +
        '</div>';
      document.body.appendChild(root);
      root.querySelector('.ad-idle__tag').textContent = c.ad;
      var closeBtn = root.querySelector('.ad-idle__close');
      closeBtn.setAttribute('aria-label', c.close);
      closeBtn.addEventListener('click', hide);

      frame = document.createElement('iframe');
      frame.title = c.ad;
      frame.width = '300';
      frame.height = '250';
      frame.scrolling = 'no';
      frame.className = 'ad-idle__iframe';
      frame.src = '/ad-frame.html?slot=idle&r=' + Date.now();
      root.querySelector('.ad-idle__ad').appendChild(frame);
      cancelWatch = whenVisible(frame, AD_TIMEOUT_MS, onFilled, onEmpty);
    }

    function onFilled() {
      if (!root) return;
      root.classList.add('is-filled');
      root.hidden = false;
      visible = true;
    }

    function onEmpty() {
      hide();
      teardown();
    }

    function show() {
      if (shown || visible || inCooldown()) return;
      shown = true;
      storeSet(IDLE_COOLDOWN_KEY, String(Date.now()));
      build();
    }

    function clear() {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    }

    function schedule() {
      clear();
      if (shown || document.hidden) return;
      timer = window.setTimeout(function () {
        timer = null;
        if (shown || document.hidden) return;
        show();
      }, IDLE_MS);
    }

    function onActivity() {
      if (visible) {
        hide();
        return;
      }
      schedule();
    }

    function onVisibility() {
      if (document.hidden) clear();
      else if (!shown) schedule();
    }

    function handleMessage(data) {
      if (!frame) return;
      if (data.status === 'filled') onFilled();
      else if (data.status === 'empty') onEmpty();
    }

    function init() {
      if (inCooldown()) return;
      schedule();
      EVENTS.forEach(function (ev) {
        document.addEventListener(ev, onActivity, { passive: true });
      });
      document.addEventListener('visibilitychange', onVisibility);
    }

    return { init: init, handleMessage: handleMessage };
  })();

  window.addEventListener('message', function (event) {
    if (event.origin !== window.location.origin) return;
    var data = event.data;
    if (!data || data.source !== SOURCE) return;
    if (data.slot === 'gate') gate.handleMessage(data);
    else if (data.slot === 'idle') idle.handleMessage(data);
  });

  /* ------------------------------------------------------------------ *
   * Intercept zip downloads
   * ------------------------------------------------------------------ */
  function isDownloadLink(anchor, url) {
    if (url.origin !== window.location.origin) return false;
    if (anchor.hasAttribute('download')) return true;
    if (/\.zip$/i.test(url.pathname)) return true;
    return url.pathname.indexOf('/prodkeys/') === 0;
  }

  function interceptClicks() {
    document.addEventListener('click', function (event) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      var anchor = event.target && event.target.closest ? event.target.closest('a[href]') : null;
      if (!anchor || anchor.dataset.noAdgate === '1') return;

      var url;
      try {
        url = new URL(anchor.getAttribute('href'), window.location.href);
      } catch (e) {
        return;
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
      if (!isDownloadLink(anchor, url)) return;
      if (gate.skip()) return;

      event.preventDefault();
      event.stopPropagation();
      var href = url.href;
      gate.run('download', function () {
        // The zip is served with Content-Disposition: attachment, so navigating
        // triggers the download without leaving the page.
        window.location.href = href;
      });
    }, true);
  }

  function init() {
    gate.preload();
    idle.init();
    interceptClicks();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
