// Site behavior: theme switch, mobile nav, reveal-on-scroll, and the scroll
// progress bar.
// Pages stay fully readable without this script (see .reveal in style.css).
(function () {
  var root = document.documentElement;
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Light/dark theme. The page head has already applied the saved choice or
  // the system setting; the button switches and remembers it. Other scripts
  // (cosmos.js) redraw on the "themechange" event.
  var themeButton = document.querySelector('.theme-toggle');
  var systemDark = window.matchMedia('(prefers-color-scheme: dark)');

  function savedTheme() {
    try { return localStorage.getItem('theme'); } catch (e) { return null; }
  }

  function setTheme(theme) {
    // Every color changes at once, also where it would fade on hover.
    root.classList.add('theme-switching');
    root.setAttribute('data-theme', theme);
    document.body.offsetHeight; // applies the styles before the class goes
    root.classList.remove('theme-switching');
    var label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
    themeButton.setAttribute('aria-label', label);
    themeButton.title = label;
    document.dispatchEvent(new CustomEvent('themechange'));
  }

  // Let the new theme spread from the button (style.css). Fading from one to
  // the other would not do: text and page pass through the same gray halfway,
  // and the text vanishes.
  function switchTheme(theme) {
    if (reduceMotion || !document.startViewTransition) return setTheme(theme);
    document.startViewTransition(function () { setTheme(theme); })
      .ready.catch(function () {}); // not shown, e.g. in a hidden tab
  }

  if (themeButton) {
    setTheme(root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
    themeButton.addEventListener('click', function () {
      var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('theme', next); } catch (e) {}
      switchTheme(next);
    });
    // Until the visitor picks a theme, follow changes to the system setting
    // (addListener: Safari before 14).
    var onSystemChange = function (event) {
      if (!savedTheme()) switchTheme(event.matches ? 'dark' : 'light');
    };
    if (systemDark.addEventListener) systemDark.addEventListener('change', onSystemChange);
    else if (systemDark.addListener) systemDark.addListener(onSystemChange);

    // Catch up with a choice made elsewhere: in another tab, or on another
    // page before this one was restored by the browser's Back button.
    var syncTheme = function () {
      var saved = savedTheme();
      if ((saved === 'dark' || saved === 'light') && saved !== root.getAttribute('data-theme')) setTheme(saved);
    };
    window.addEventListener('pageshow', function (event) {
      if (event.persisted) syncTheme();
    });
    window.addEventListener('storage', function (event) {
      if (event.key === 'theme') syncTheme();
    });
  }

  // Mobile nav: the toggle opens the panel; the mask or Escape closes it.
  var toggle = document.querySelector('.nav-toggle');
  var mask = document.querySelector('.nav-mask');

  function setNavOpen(open) {
    root.classList.toggle('nav-open', open);
    toggle.setAttribute('aria-expanded', String(open));
  }

  if (toggle) {
    toggle.addEventListener('click', function () {
      setNavOpen(!root.classList.contains('nav-open'));
    });
    mask.addEventListener('click', function () {
      setNavOpen(false);
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') setNavOpen(false);
    });
    // The Back button may bring this page back just as it was left.
    window.addEventListener('pagehide', function () {
      setNavOpen(false);
    });
  }

  // Fade each block in once, the first time it enters the viewport.
  var blocks = document.querySelectorAll('.reveal');
  if (reduceMotion || !('IntersectionObserver' in window)) {
    blocks.forEach(function (el) {
      el.classList.add('is-visible');
    });
  } else {
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    }, { rootMargin: '0px 0px -5% 0px' });
    blocks.forEach(function (el) {
      observer.observe(el);
    });
  }
  root.classList.add('reveal-ready');

  // Scroll progress bar, hidden when the page has nothing to scroll.
  var bar = document.querySelector('.scroll-progress');
  if (!bar || reduceMotion) return;

  var pending = false;
  function updateProgress() {
    pending = false;
    var max = root.scrollHeight - window.innerHeight;
    bar.hidden = max <= 0;
    if (max > 0) {
      bar.style.transform = 'scaleX(' + Math.min(window.scrollY / max, 1) + ')';
    }
  }
  function requestUpdate() {
    if (!pending) {
      pending = true;
      window.requestAnimationFrame(updateProgress);
    }
  }
  window.addEventListener('scroll', requestUpdate, { passive: true });
  window.addEventListener('resize', requestUpdate);
  updateProgress();
})();
